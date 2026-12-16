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
//! Every outflow goes through a run. There is no other way to move funds.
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
/// A run that has not started executing expires after this long.
pub const RUN_TTL_SECS: u64 = 7 * 86_400;
/// The rolling window for the daily limit.
pub const DAY_SECS: u64 = 86_400;
const MAX_REFERENCE_LEN: u32 = 64;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

/// Same shape as the Registry's `Destination`, so values pass between them.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Destination {
    Stellar(String),
    Cctp(u32, BytesN<32>),
}

#[contractclient(name = "RegistryClient")]
pub trait RegistryInterface {
    fn destination(env: Env, owner: Address) -> Option<Destination>;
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
    /// Changes settings and approvers. Cannot move funds. Use a multisig.
    pub admin: Address,
    pub usdc: Address,
    pub token_messenger_minter: Address,
    pub registry: Address,
    pub approvers: Vec<Address>,
    pub threshold: u32,
    /// Largest cost of one run (amounts plus CCTP fee budgets), 7 decimals.
    pub max_per_run: i128,
    /// Largest total cost of runs started in any 24-hour window, 7 decimals.
    pub daily_limit: i128,
}

/// The input to `propose`: who gets paid and how much, in 7-decimal USDC.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub recipient: Address,
    pub amount: i128,
}

/// One line of a run, with the destination frozen at proposal time.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Line {
    pub recipient: Address,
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
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendWindow {
    pub start: u64,
    pub spent: i128,
}

#[contracttype]
enum DataKey {
    Config,
    Paused,
    NextRunId,
    Window,
    DomainFee(u32),
    Run(u64),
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
    pub recipient: Address,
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
    pub recipient: Address,
    pub index: u32,
    pub approved_destination: Destination,
    pub amount: i128,
}

#[contractevent(topics = ["line_failed"])]
pub struct LineFailed {
    #[topic]
    pub run_id: u64,
    #[topic]
    pub recipient: Address,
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

#[contractevent(topics = ["config_changed"])]
pub struct ConfigChanged {
    pub config: Config,
}

#[contractevent(topics = ["domain_fee_set"])]
pub struct DomainFeeSet {
    #[topic]
    pub domain: u32,
    pub fee: i128,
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
    /// transfer, in 7-decimal USDC. See `set_domain_fee`.
    pub fn __constructor(
        env: Env,
        config: Config,
        domain_fees: Map<u32, i128>,
    ) -> Result<(), Error> {
        check_config(&config)?;
        for (domain, fee) in domain_fees.iter() {
            if fee < 0 {
                return Err(Error::InvalidFee);
            }
            store_domain_fee(&env, domain, fee)?;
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

    /// Cancels a run that has not started. Any approver can cancel.
    pub fn cancel(env: Env, approver: Address, run_id: u64) -> Result<(), Error> {
        approver.require_auth();
        if !config(&env).approvers.contains(&approver) {
            return Err(Error::NotApprover);
        }
        let mut run = load_run(&env, run_id)?;
        if run.status != RunStatus::Proposed {
            return Err(Error::WrongStatus);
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
                charge_window(&env, &cfg, cost)?;
                if usdc.balance(&this) < cost {
                    return Err(Error::InsufficientFunds);
                }
                run.status = RunStatus::Executing;
            }
            RunStatus::Executing => {}
            _ => return Err(Error::WrongStatus),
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
                refund_window(&env, line.amount + line.fee);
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
                refund_window(&env, line.amount + line.fee);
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

    /// Any approver can stop all execution at once.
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

    pub fn set_approvers(env: Env, approvers: Vec<Address>, threshold: u32) -> Result<(), Error> {
        let mut cfg = config(&env);
        cfg.admin.require_auth();
        cfg.approvers = approvers;
        cfg.threshold = threshold;
        check_config(&cfg)?;
        save_config(&env, &cfg);
        Ok(())
    }

    pub fn set_limits(env: Env, max_per_run: i128, daily_limit: i128) -> Result<(), Error> {
        let mut cfg = config(&env);
        cfg.admin.require_auth();
        cfg.max_per_run = max_per_run;
        cfg.daily_limit = daily_limit;
        check_config(&cfg)?;
        save_config(&env, &cfg);
        Ok(())
    }

    /// Enables a CCTP destination domain with a per-transfer fee budget in
    /// 7-decimal USDC, or disables it with `fee` = -1.
    pub fn set_domain_fee(env: Env, domain: u32, fee: i128) -> Result<(), Error> {
        config(&env).admin.require_auth();
        store_domain_fee(&env, domain, fee)
    }

    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        config(&env).admin.require_auth();
        env.deployer()
            .update_current_contract(soroban_sdk::ContractExecutable::Wasm(wasm_hash));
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

    /// Spending in the current 24-hour window.
    pub fn spend_window(env: Env) -> SpendWindow {
        current_window(&env)
    }
}

fn config(env: &Env) -> Config {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn save_config(env: &Env, cfg: &Config) {
    env.storage().instance().set(&DataKey::Config, cfg);
    ConfigChanged {
        config: cfg.clone(),
    }
    .publish(env);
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
    Ok(())
}

fn store_domain_fee(env: &Env, domain: u32, fee: i128) -> Result<(), Error> {
    if domain == STELLAR_DOMAIN || fee < -1 || (fee >= 0 && fee % 10 != 0) {
        return Err(Error::InvalidFee);
    }
    let key = DataKey::DomainFee(domain);
    if fee == -1 {
        env.storage().instance().remove(&key);
    } else {
        env.storage().instance().set(&key, &fee);
    }
    DomainFeeSet { domain, fee }.publish(env);
    Ok(())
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
    let key = DataKey::Run(run_id);
    env.storage().persistent().set(&key, run);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn current_window(env: &Env) -> SpendWindow {
    let now = env.ledger().timestamp();
    match env
        .storage()
        .instance()
        .get::<_, SpendWindow>(&DataKey::Window)
    {
        Some(w) if now < w.start + DAY_SECS => w,
        _ => SpendWindow {
            start: now,
            spent: 0,
        },
    }
}

fn charge_window(env: &Env, cfg: &Config, cost: i128) -> Result<(), Error> {
    let mut w = current_window(env);
    if w.spent + cost > cfg.daily_limit {
        return Err(Error::OverDailyLimit);
    }
    w.spent += cost;
    env.storage().instance().set(&DataKey::Window, &w);
    Ok(())
}

fn refund_window(env: &Env, amount: i128) {
    let mut w = current_window(env);
    w.spent = (w.spent - amount).max(0);
    env.storage().instance().set(&DataKey::Window, &w);
}

#[cfg(test)]
mod cctp_testutils;
mod test;
