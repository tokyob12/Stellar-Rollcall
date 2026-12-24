//! Rollcall Treasury: one USDC balance on Stellar, paid out to people on any chain.
//!
//! A run is a list of (recipient, amount). When a run is proposed, the treasury
//! looks up each recipient's destination in the Rollcall Registry, where each
//! recipient signed it themselves, and freezes it into the run. Approvers sign
//! off on exactly those destinations. When the run executes:
//!
//! - Stellar destinations (G, M, C, W) are paid with a USDC transfer.
//! - Other chains are paid with Circle CCTP: the treasury burns USDC on
//!   Stellar and Circle's Forwarding Service mints it on the destination
//!   chain, so nobody needs gas there.
//!
//! If a recipient's destination changed after approval, that line is held
//! instead of paid: money only goes where the approvers saw it would.
//!
//! Every outflow goes through a run. There is no other way to move funds. The
//! admin cannot pay anyone, but could install code that does, so everything the
//! admin changes waits in public first, and the approvers can stop it.
//!
//! Nothing here extends storage lifetimes: the network archives what nobody
//! used for a while and restores it with the next call that needs it.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    Address, Bytes, BytesN, Env, Map, MuxedAddress, String, Vec,
};

/// Circle's version-0 Forwarding Service hook: "cctp-forward" then zeros.
pub const FORWARD_HOOK: [u8; 32] = *b"cctp-forward\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0";
/// Standard CCTP finality. Burns from Stellar always attest at 2000.
pub const FINALITY_STANDARD: u32 = 2000;
/// Stellar's CCTP domain.
pub const STELLAR_DOMAIN: u32 = 27;
/// Most lines in one run. Execution can be split across transactions.
pub const MAX_LINES: u32 = 40;
pub const HOUR_SECS: u64 = 3_600;
pub const DAY_SECS: u64 = 24 * HOUR_SECS;
/// A run that has not started executing expires after this long.
pub const RUN_TTL_SECS: u64 = 7 * DAY_SECS;
/// Longest wait an admin change can be given.
pub const MAX_ADMIN_DELAY_SECS: u64 = 30 * DAY_SECS;
const MAX_REFERENCE_LEN: u32 = 64;

/// Same shape as the Registry's `Person`, so values pass between them.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Person {
    Stellar(Address),
    Evm(BytesN<20>),
}

/// Same shape as the Registry's `Destination`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Destination {
    Stellar(String),
    Cctp(u32, BytesN<32>),
}

#[contractclient(name = "RegistryClient")]
pub trait RegistryInterface {
    fn destination(env: Env, person: Person) -> Option<Destination>;
}

/// The part of Circle's TokenMessengerMinter on Stellar that Rollcall calls.
#[contractclient(name = "TokenMessengerMinterClient")]
pub trait TokenMessengerMinter {
    #[allow(clippy::too_many_arguments)]
    fn deposit_for_burn_with_hook(
        env: Env,
        caller: Address,
        amount: i128,
        destination_domain: u32,
        mint_recipient: BytesN<32>,
        burn_token: Address,
        destination_caller: BytesN<32>,
        max_fee: i128,
        min_finality_threshold: u32,
        hook_data: Bytes,
    );
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    /// Can change what is in `AdminChange`, after `admin_delay_secs` and unless
    /// the approvers object. Cannot pay anyone.
    pub admin: Address,
    pub usdc: Address,
    pub token_messenger_minter: Address,
    pub registry: Address,
    pub approvers: Vec<Address>,
    pub threshold: u32,
    /// Largest cost of one run (amounts plus CCTP fee budgets), 7 decimals.
    pub max_per_run: i128,
    /// Largest total cost of the runs started in any 24 hours, 7 decimals.
    pub daily_limit: i128,
    /// How long an admin change waits in public before it can be applied.
    pub admin_delay_secs: u64,
}

/// Everything the admin can change.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum AdminChange {
    /// Hands over the admin role.
    Admin(Address),
    /// The approvers, and how many of them a run needs.
    Approvers(Vec<Address>, u32),
    /// `max_per_run` and `daily_limit`.
    Limits(i128, i128),
    /// Enables a CCTP domain with a fee budget per transfer in 7-decimal USDC,
    /// or disables it with -1.
    DomainFee(u32, i128),
    /// New contract code.
    Upgrade(BytesN<32>),
}

/// An admin change that waits.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingChange {
    pub change: AdminChange,
    pub effective_at: u64,
    /// Approvers who object. Enough of them drop the change.
    pub objections: Vec<Address>,
}

/// The input to `propose`: who gets paid and how much, in 7-decimal USDC.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub recipient: Person,
    pub amount: i128,
}

/// One line of a run, with the destination frozen at proposal time.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Line {
    pub recipient: Person,
    pub amount: i128,
    pub destination: Destination,
    /// The CCTP fee budget added on top of `amount`. 0 for Stellar lines.
    pub fee: i128,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RunStatus {
    Proposed = 0,
    Executing = 1,
    Done = 2,
    Cancelled = 3,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum LineStatus {
    Pending = 0,
    Paid = 1,
    /// The destination changed after approval. Nothing was sent.
    Held = 2,
    /// The transfer or burn was refused, for example a Stellar account with
    /// no USDC trustline. Nothing was sent; the other lines still run.
    Failed = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Run {
    pub proposer: Address,
    pub reference: String,
    pub lines: Vec<Line>,
    pub line_status: Vec<LineStatus>,
    pub approvals: Vec<Address>,
    pub status: RunStatus,
    pub next_line: u32,
    /// Sum of line amounts.
    pub total: i128,
    /// Sum of CCTP fee budgets.
    pub fees: i128,
    pub created_at: u64,
    pub expires_at: u64,
    /// When the first line was executed, or 0.
    pub started_at: u64,
}

#[contracttype]
enum DataKey {
    Config,
    Paused,
    NextRunId,
    /// What the runs of the last day cost, by the hour they started in.
    Costs,
    DomainFee(u32),
    Run(u64),
    PendingChange,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotApprover = 1,
    InvalidThreshold = 2,
    DuplicateApprover = 3,
    EmptyRun = 4,
    TooManyLines = 5,
    InvalidAmount = 6,
    NotRegistered = 7,
    DomainNotEnabled = 8,
    OverRunLimit = 9,
    OverDailyLimit = 10,
    RunNotFound = 11,
    AlreadyApproved = 12,
    NotEnoughApprovals = 13,
    WrongStatus = 14,
    RunExpired = 15,
    Paused = 16,
    InsufficientFunds = 17,
    ReferenceTooLong = 18,
    InvalidFee = 19,
    InvalidLimits = 20,
    NoPendingChange = 21,
    ChangeNotReady = 22,
    AlreadyObjected = 23,
    InvalidDelay = 24,
}

#[contractevent(topics = ["run_proposed"])]
pub struct RunProposed {
    #[topic]
    pub run_id: u64,
    pub proposer: Address,
    pub reference: String,
    pub lines: u32,
    pub total: i128,
    pub fees: i128,
}

#[contractevent(topics = ["run_approved"])]
pub struct RunApproved {
    #[topic]
    pub run_id: u64,
    pub approver: Address,
    pub approvals: u32,
}

#[contractevent(topics = ["run_cancelled"])]
pub struct RunCancelled {
    #[topic]
    pub run_id: u64,
    pub by: Address,
}

#[contractevent(topics = ["line_paid"])]
pub struct LinePaid {
    #[topic]
    pub run_id: u64,
    #[topic]
    pub recipient: Person,
    pub index: u32,
    pub destination: Destination,
    pub amount: i128,
    pub fee: i128,
}

#[contractevent(topics = ["line_held"])]
pub struct LineHeld {
    #[topic]
    pub run_id: u64,
    #[topic]
    pub recipient: Person,
    pub index: u32,
    pub approved_destination: Destination,
    pub amount: i128,
}

#[contractevent(topics = ["line_failed"])]
pub struct LineFailed {
    #[topic]
    pub run_id: u64,
    #[topic]
    pub recipient: Person,
    pub index: u32,
    pub destination: Destination,
    pub amount: i128,
}

#[contractevent(topics = ["run_done"])]
pub struct RunDone {
    #[topic]
    pub run_id: u64,
    pub paid: u32,
    pub held: u32,
    pub failed: u32,
}

#[contractevent(topics = ["admin_change_requested"])]
pub struct AdminChangeRequested {
    pub change: AdminChange,
    pub effective_at: u64,
}

#[contractevent(topics = ["admin_change_applied"])]
pub struct AdminChangeApplied {
    pub change: AdminChange,
}

/// The admin withdrew it, or enough approvers objected.
#[contractevent(topics = ["admin_change_dropped"])]
pub struct AdminChangeDropped {
    pub change: AdminChange,
    pub objections: u32,
}

#[contractevent(topics = ["paused"])]
pub struct PausedEvent {
    pub by: Address,
    pub paused: bool,
}

#[contract]
pub struct Treasury;

#[contractimpl]
impl Treasury {
    /// `domain_fees` enables CCTP destinations: domain to fee budget per
    /// transfer, in 7-decimal USDC.
    pub fn __constructor(
        env: Env,
        config: Config,
        domain_fees: Map<u32, i128>,
    ) -> Result<(), Error> {
        check_config(&config)?;
        for (domain, fee) in domain_fees.iter() {
            check_domain_fee(domain, fee)?;
            store_domain_fee(&env, domain, fee);
        }
        env.storage().instance().set(&DataKey::Config, &config);
        env.storage().instance().set(&DataKey::NextRunId, &1u64);
        Ok(())
    }

    // ----- runs -----

    /// Proposes a run. The proposer must be an approver and counts as the
    /// first approval. Returns the run id.
    pub fn propose(
        env: Env,
        proposer: Address,
        reference: String,
        payments: Vec<Payment>,
    ) -> Result<u64, Error> {
        proposer.require_auth();
        let cfg = config(&env);
        if !cfg.approvers.contains(&proposer) {
            return Err(Error::NotApprover);
        }
        if reference.len() > MAX_REFERENCE_LEN {
            return Err(Error::ReferenceTooLong);
        }
        let n = payments.len();
        if n == 0 {
            return Err(Error::EmptyRun);
        }
        if n > MAX_LINES {
            return Err(Error::TooManyLines);
        }

        let registry = RegistryClient::new(&env, &cfg.registry);
        let mut lines = Vec::new(&env);
        let mut line_status = Vec::new(&env);
        let mut total: i128 = 0;
        let mut fees: i128 = 0;
        for p in payments.iter() {
            if p.amount <= 0 {
                return Err(Error::InvalidAmount);
            }
            let destination = registry
                .destination(&p.recipient)
                .ok_or(Error::NotRegistered)?;
            let fee = match &destination {
                Destination::Stellar(_) => 0,
                Destination::Cctp(domain, _) => {
                    // CCTP carries 6 decimals; Stellar USDC has 7. The burn must
                    // not leave a remainder behind.
                    if p.amount % 10 != 0 {
                        return Err(Error::InvalidAmount);
                    }
                    domain_fee(&env, *domain).ok_or(Error::DomainNotEnabled)?
                }
            };
            total = total.checked_add(p.amount).ok_or(Error::InvalidAmount)?;
            fees += fee;
            lines.push_back(Line {
                recipient: p.recipient,
                amount: p.amount,
                destination,
                fee,
            });
            line_status.push_back(LineStatus::Pending);
        }
        if total + fees > cfg.max_per_run {
            return Err(Error::OverRunLimit);
        }

        let run_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextRunId)
            .unwrap_or(1);
        env.storage()
            .instance()
            .set(&DataKey::NextRunId, &(run_id + 1));
        let now = env.ledger().timestamp();
        let mut approvals = Vec::new(&env);
        approvals.push_back(proposer.clone());
        let run = Run {
            proposer: proposer.clone(),
            reference: reference.clone(),
            lines,
            line_status,
            approvals,
            status: RunStatus::Proposed,
            next_line: 0,
            total,
            fees,
            created_at: now,
            expires_at: now + RUN_TTL_SECS,
            started_at: 0,
        };
        save_run(&env, run_id, &run);
        RunProposed {
            run_id,
            proposer,
            reference,
            lines: n,
            total,
            fees,
        }
        .publish(&env);
        Ok(run_id)
    }

    /// Adds `approver`'s approval to a run that has not started.
    pub fn approve(env: Env, approver: Address, run_id: u64) -> Result<u32, Error> {
        approver.require_auth();
        let cfg = config(&env);
        if !cfg.approvers.contains(&approver) {
            return Err(Error::NotApprover);
        }
        let mut run = load_run(&env, run_id)?;
        if run.status != RunStatus::Proposed {
            return Err(Error::WrongStatus);
        }
        if env.ledger().timestamp() > run.expires_at {
            return Err(Error::RunExpired);
        }
        if run.approvals.contains(&approver) {
            return Err(Error::AlreadyApproved);
        }
        run.approvals.push_back(approver.clone());
        let approvals = count_approvals(&cfg, &run);
        save_run(&env, run_id, &run);
        RunApproved {
            run_id,
            approver,
            approvals,
        }
        .publish(&env);
        Ok(approvals)
    }

    /// Cancels a run, or what is left of one that has started. Any approver can.
    pub fn cancel(env: Env, approver: Address, run_id: u64) -> Result<(), Error> {
        approver.require_auth();
        if !config(&env).approvers.contains(&approver) {
            return Err(Error::NotApprover);
        }
        let mut run = load_run(&env, run_id)?;
        match run.status {
            RunStatus::Proposed => {}
            RunStatus::Executing => refund(&env, &run, cost_left(&run)),
            _ => return Err(Error::WrongStatus),
        }
        run.status = RunStatus::Cancelled;
        save_run(&env, run_id, &run);
        RunCancelled {
            run_id,
            by: approver,
        }
        .publish(&env);
        Ok(())
    }

    /// Pays up to `max_lines` more lines of an approved run. Anyone can call
    /// this: what gets paid, to where, was fixed by the approvers. Returns the
    /// number of lines still to go.
    pub fn execute(env: Env, run_id: u64, max_lines: u32) -> Result<u32, Error> {
        if is_paused(&env) {
            return Err(Error::Paused);
        }
        let cfg = config(&env);
        let mut run = load_run(&env, run_id)?;
        let this = env.current_contract_address();
        let usdc = token::Client::new(&env, &cfg.usdc);

        match run.status {
            RunStatus::Proposed => {
                if env.ledger().timestamp() > run.expires_at {
                    return Err(Error::RunExpired);
                }
                if count_approvals(&cfg, &run) < cfg.threshold {
                    return Err(Error::NotEnoughApprovals);
                }
                let cost = run.total + run.fees;
                if cost > cfg.max_per_run {
                    return Err(Error::OverRunLimit);
                }
                charge(&env, &cfg, cost)?;
                run.status = RunStatus::Executing;
                run.started_at = env.ledger().timestamp();
            }
            RunStatus::Executing => {}
            _ => return Err(Error::WrongStatus),
        }
        // Without the money for every line left, the run waits. Nobody's line
        // should fail because another run was paid first.
        if usdc.balance(&this) < cost_left(&run) {
            return Err(Error::InsufficientFunds);
        }

        let registry = RegistryClient::new(&env, &cfg.registry);
        let tmm = TokenMessengerMinterClient::new(&env, &cfg.token_messenger_minter);
        let zero = BytesN::from_array(&env, &[0u8; 32]);
        let hook = Bytes::from_array(&env, &FORWARD_HOOK);

        let end = core::cmp::min(
            run.lines.len(),
            run.next_line.saturating_add(max_lines.max(1)),
        );
        for i in run.next_line..end {
            let line = run.lines.get_unchecked(i);
            let now_dest = registry.destination(&line.recipient);
            if now_dest.as_ref() != Some(&line.destination) {
                run.line_status.set(i, LineStatus::Held);
                refund(&env, &run, line.amount + line.fee);
                LineHeld {
                    run_id,
                    recipient: line.recipient.clone(),
                    index: i,
                    approved_destination: line.destination.clone(),
                    amount: line.amount,
                }
                .publish(&env);
                continue;
            }
            // A refused line must not block the rest of the run, so each
            // payment is a `try_` call whose failure is recorded, not raised.
            let ok = match &line.destination {
                Destination::Stellar(strkey) => {
                    let to = MuxedAddress::from_string(strkey);
                    matches!(usdc.try_transfer(&this, &to, &line.amount), Ok(Ok(())))
                }
                Destination::Cctp(domain, mint_recipient) => {
                    // The fee budget is burned on top of `amount` and Circle
                    // takes its forwarding fee (up to the budget) from the mint,
                    // so the recipient gets `amount`. Verified on testnet.
                    let burn = line.amount + line.fee;
                    let live_until = env.ledger().sequence() + 100;
                    usdc.approve(&this, &cfg.token_messenger_minter, &burn, &live_until);
                    let res = tmm.try_deposit_for_burn_with_hook(
                        &this,
                        &burn,
                        domain,
                        mint_recipient,
                        &cfg.usdc,
                        &zero,
                        &line.fee,
                        &FINALITY_STANDARD,
                        &hook,
                    );
                    let ok = matches!(res, Ok(Ok(())));
                    if !ok {
                        usdc.approve(&this, &cfg.token_messenger_minter, &0, &live_until);
                    }
                    ok
                }
            };
            if !ok {
                run.line_status.set(i, LineStatus::Failed);
                refund(&env, &run, line.amount + line.fee);
                LineFailed {
                    run_id,
                    recipient: line.recipient.clone(),
                    index: i,
                    destination: line.destination.clone(),
                    amount: line.amount,
                }
                .publish(&env);
                continue;
            }
            run.line_status.set(i, LineStatus::Paid);
            LinePaid {
                run_id,
                recipient: line.recipient.clone(),
                index: i,
                destination: line.destination.clone(),
                amount: line.amount,
                fee: line.fee,
            }
            .publish(&env);
        }
        run.next_line = end;

        let remaining = run.lines.len() - end;
        if remaining == 0 {
            run.status = RunStatus::Done;
            let (mut paid, mut held, mut failed) = (0u32, 0u32, 0u32);
            for s in run.line_status.iter() {
                match s {
                    LineStatus::Paid => paid += 1,
                    LineStatus::Held => held += 1,
                    LineStatus::Failed => failed += 1,
                    LineStatus::Pending => {}
                }
            }
            RunDone {
                run_id,
                paid,
                held,
                failed,
            }
            .publish(&env);
        }
        save_run(&env, run_id, &run);
        Ok(remaining)
    }

    // ----- safety -----

    /// Any approver can stop all execution at once. The admin cannot, so that
    /// a stolen admin key cannot freeze the money either.
    pub fn pause(env: Env, approver: Address) -> Result<(), Error> {
        approver.require_auth();
        if !config(&env).approvers.contains(&approver) {
            return Err(Error::NotApprover);
        }
        env.storage().instance().set(&DataKey::Paused, &true);
        PausedEvent {
            by: approver,
            paused: true,
        }
        .publish(&env);
        Ok(())
    }

    /// Only the admin can resume.
    pub fn unpause(env: Env) {
        let cfg = config(&env);
        cfg.admin.require_auth();
        env.storage().instance().set(&DataKey::Paused, &false);
        PausedEvent {
            by: cfg.admin,
            paused: false,
        }
        .publish(&env);
    }

    // ----- admin -----

    /// The admin announces a change. It can be applied after the delay. A new
    /// request replaces the one before it and starts the delay again.
    pub fn request_change(env: Env, change: AdminChange) -> Result<u64, Error> {
        let cfg = config(&env);
        cfg.admin.require_auth();
        after_change(&cfg, &change)?;
        let effective_at = env.ledger().timestamp() + cfg.admin_delay_secs;
        env.storage().instance().set(
            &DataKey::PendingChange,
            &PendingChange {
                change: change.clone(),
                effective_at,
                objections: Vec::new(&env),
            },
        );
        AdminChangeRequested {
            change,
            effective_at,
        }
        .publish(&env);
        Ok(effective_at)
    }

    /// An approver objects to the pending change. Enough objections drop it, see
    /// `objections_needed`. Returns how many there are.
    pub fn object(env: Env, approver: Address) -> Result<u32, Error> {
        approver.require_auth();
        let cfg = config(&env);
        if !cfg.approvers.contains(&approver) {
            return Err(Error::NotApprover);
        }
        let mut pending = pending_change(&env).ok_or(Error::NoPendingChange)?;
        if pending.objections.contains(&approver) {
            return Err(Error::AlreadyObjected);
        }
        pending.objections.push_back(approver);
        let objections = pending.objections.len();
        if objections >= objections_needed(&cfg) {
            drop_change(&env, pending);
        } else {
            env.storage()
                .instance()
                .set(&DataKey::PendingChange, &pending);
        }
        Ok(objections)
    }

    /// The admin takes a pending change back.
    pub fn withdraw_change(env: Env) -> Result<(), Error> {
        config(&env).admin.require_auth();
        let pending = pending_change(&env).ok_or(Error::NoPendingChange)?;
        drop_change(&env, pending);
        Ok(())
    }

    /// Applies the pending change once its delay is over. Anyone can call this.
    pub fn apply_change(env: Env) -> Result<(), Error> {
        let PendingChange {
            change,
            effective_at,
            ..
        } = pending_change(&env).ok_or(Error::NoPendingChange)?;
        if env.ledger().timestamp() < effective_at {
            return Err(Error::ChangeNotReady);
        }
        let cfg = after_change(&config(&env), &change)?;
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.storage().instance().remove(&DataKey::PendingChange);
        match &change {
            AdminChange::DomainFee(domain, fee) => store_domain_fee(&env, *domain, *fee),
            AdminChange::Upgrade(wasm_hash) => env
                .deployer()
                .update_current_contract(soroban_sdk::ContractExecutable::Wasm(wasm_hash.clone())),
            _ => {}
        }
        AdminChangeApplied { change }.publish(&env);
        Ok(())
    }

    // ----- views -----

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn domain_fee(env: Env, domain: u32) -> Option<i128> {
        domain_fee(&env, domain)
    }

    pub fn run(env: Env, run_id: u64) -> Option<Run> {
        env.storage().persistent().get(&DataKey::Run(run_id))
    }

    pub fn run_count(env: Env) -> u64 {
        env.storage()
            .instance()
            .get::<_, u64>(&DataKey::NextRunId)
            .unwrap_or(1)
            - 1
    }

    pub fn is_paused(env: Env) -> bool {
        is_paused(&env)
    }

    /// The admin change that waits, if any.
    pub fn pending_change(env: Env) -> Option<PendingChange> {
        pending_change(&env)
    }

    /// What counts against `daily_limit` right now.
    pub fn spent_last_day(env: Env) -> i128 {
        total(&recent_costs(&env))
    }
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn pending_change(env: &Env) -> Option<PendingChange> {
    env.storage().instance().get(&DataKey::PendingChange)
}

/// As many approvers as can approve a run, or as can keep one from ever being
/// approved, whichever is fewer. So whoever holds the admin key still needs the
/// approver keys that paying takes: with fewer, the other approvers can object.
fn objections_needed(cfg: &Config) -> u32 {
    cfg.threshold.min(cfg.approvers.len() - cfg.threshold + 1)
}

fn drop_change(env: &Env, pending: PendingChange) {
    env.storage().instance().remove(&DataKey::PendingChange);
    AdminChangeDropped {
        change: pending.change,
        objections: pending.objections.len(),
    }
    .publish(env);
}

/// The settings as they would be after `change`, if it is a valid one.
fn after_change(cfg: &Config, change: &AdminChange) -> Result<Config, Error> {
    let mut next = cfg.clone();
    match change {
        AdminChange::Admin(admin) => next.admin = admin.clone(),
        AdminChange::Approvers(approvers, threshold) => {
            next.approvers = approvers.clone();
            next.threshold = *threshold;
        }
        AdminChange::Limits(max_per_run, daily_limit) => {
            next.max_per_run = *max_per_run;
            next.daily_limit = *daily_limit;
        }
        AdminChange::DomainFee(_, -1) => {}
        AdminChange::DomainFee(domain, fee) => check_domain_fee(*domain, *fee)?,
        AdminChange::Upgrade(_) => {}
    }
    check_config(&next)?;
    Ok(next)
}

fn check_config(cfg: &Config) -> Result<(), Error> {
    let n = cfg.approvers.len();
    if cfg.threshold == 0 || cfg.threshold > n {
        return Err(Error::InvalidThreshold);
    }
    for i in 0..n {
        for j in (i + 1)..n {
            if cfg.approvers.get_unchecked(i) == cfg.approvers.get_unchecked(j) {
                return Err(Error::DuplicateApprover);
            }
        }
    }
    if cfg.max_per_run <= 0 || cfg.daily_limit <= 0 {
        return Err(Error::InvalidLimits);
    }
    if cfg.admin_delay_secs > MAX_ADMIN_DELAY_SECS {
        return Err(Error::InvalidDelay);
    }
    Ok(())
}

/// CCTP carries 6 decimals, so the last of Stellar's 7 must be zero.
fn check_domain_fee(domain: u32, fee: i128) -> Result<(), Error> {
    if domain == STELLAR_DOMAIN || fee < 0 || fee % 10 != 0 {
        return Err(Error::InvalidFee);
    }
    Ok(())
}

/// A fee of -1 disables the domain.
fn store_domain_fee(env: &Env, domain: u32, fee: i128) {
    let key = DataKey::DomainFee(domain);
    if fee == -1 {
        env.storage().instance().remove(&key);
    } else {
        env.storage().instance().set(&key, &fee);
    }
}

fn domain_fee(env: &Env, domain: u32) -> Option<i128> {
    env.storage().instance().get(&DataKey::DomainFee(domain))
}

fn is_paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::Paused)
        .unwrap_or(false)
}

/// Approvals from people who are approvers now. Removing an approver removes
/// their approval from runs that have not started.
fn count_approvals(cfg: &Config, run: &Run) -> u32 {
    run.approvals
        .iter()
        .filter(|a| cfg.approvers.contains(a))
        .count() as u32
}

fn load_run(env: &Env, run_id: u64) -> Result<Run, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Run(run_id))
        .ok_or(Error::RunNotFound)
}

fn save_run(env: &Env, run_id: u64, run: &Run) {
    env.storage().persistent().set(&DataKey::Run(run_id), run);
}

/// What the lines still to be executed cost, fee budgets included.
fn cost_left(run: &Run) -> i128 {
    run.lines
        .slice(run.next_line..)
        .iter()
        .map(|l| l.amount + l.fee)
        .sum()
}

/// The costs that count against the daily limit now, by hour. Hours count whole,
/// so this looks back between 24 and 25 hours, never less.
fn recent_costs(env: &Env) -> Map<u64, i128> {
    let oldest = (env.ledger().timestamp() / HOUR_SECS).saturating_sub(DAY_SECS / HOUR_SECS);
    let mut recent = Map::new(env);
    let stored: Option<Map<u64, i128>> = env.storage().instance().get(&DataKey::Costs);
    if let Some(stored) = stored {
        for (hour, cost) in stored.iter().filter(|(hour, _)| *hour >= oldest) {
            recent.set(hour, cost);
        }
    }
    recent
}

fn total(costs: &Map<u64, i128>) -> i128 {
    costs.values().iter().sum()
}

/// Counts a run that starts now against the daily limit.
fn charge(env: &Env, cfg: &Config, cost: i128) -> Result<(), Error> {
    let mut costs = recent_costs(env);
    if total(&costs) + cost > cfg.daily_limit {
        return Err(Error::OverDailyLimit);
    }
    let hour = env.ledger().timestamp() / HOUR_SECS;
    costs.set(hour, costs.get(hour).unwrap_or(0) + cost);
    env.storage().instance().set(&DataKey::Costs, &costs);
    Ok(())
}

/// Takes what was not paid off the hour the run was charged to. If that was more
/// than a day ago it no longer counts, and there is nothing to give back.
fn refund(env: &Env, run: &Run, amount: i128) {
    let mut costs = recent_costs(env);
    let hour = run.started_at / HOUR_SECS;
    if let Some(cost) = costs.get(hour) {
        costs.set(hour, cost - amount);
        env.storage().instance().set(&DataKey::Costs, &costs);
    }
}

#[cfg(test)]
mod cctp_testutils;
#[cfg(test)]
mod test;
