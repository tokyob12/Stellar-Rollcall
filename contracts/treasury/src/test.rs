//! These tests run against Circle's real CCTP contracts: the wasm in
//! `testdata/` was fetched from Stellar testnet with `stellar contract fetch`.

extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Events as _, Ledger};
use soroban_sdk::{bytesn, map, vec, Env, String, TryIntoVal};

use crate::cctp_testutils::{mt, tmm};

use registry::{Destination as RegDest, Registry, RegistryClient as RegClient};

const USDC: i128 = 10_000_000; // 1 USDC in 7-decimal units
const BASE: u32 = 6;
const ARBITRUM: u32 = 3;
const FEE: i128 = 2 * USDC / 10; // 0.2 USDC fee budget
const DELAY: u64 = 86_400;
/// A Stellar account with no USDC trustline: payments to it are refused.
const G_ADDR: &str = "GAPRSOKLYIODD35V7QAMMEBZ4VCOKIT7HCOEBO7AUNLHYLJEKULK3XGU";
const M_ADDR: &str = "MAPRSOKLYIODD35V7QAMMEBZ4VCOKIT7HCOEBO7AUNLHYLJEKULK2AAAAAAAAAAAFJRG2";
/// A contract address (contracts need no trustline) and its muxed W form, id 7.
const C_ADDR: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const W_ADDR: &str = "WBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQCAAAAAAAAAAAA5IQW";

struct T {
    env: Env,
    t: TreasuryClient<'static>,
    reg: RegClient<'static>,
    usdc: token::Client<'static>,
    usdc_admin: token::StellarAssetClient<'static>,
    tmm: Address,
    mt: Address,
    admin: Address,
    a1: Address,
    a2: Address,
    a3: Address,
}

fn evm(env: &Env, last: u8) -> BytesN<32> {
    let mut b = [0u8; 32];
    b[12] = 0xab;
    b[31] = last;
    BytesN::from_array(env, &b)
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_700_000_000);
    env.cost_estimate().budget().reset_unlimited();

    let issuer = Address::generate(&env);
    let usdc_sac = env.register_stellar_asset_contract_v2(issuer.clone());
    let usdc = token::Client::new(&env, &usdc_sac.address());
    let usdc_admin = token::StellarAssetClient::new(&env, &usdc_sac.address());

    let mt = env.register(
        mt::WASM,
        (mt::MessageTransmitterV2ContractInitParams {
            admin: issuer.clone(),
            attester_manager: issuer.clone(),
            attesters: vec![
                &env,
                bytesn!(&env, 0x8867a67cda4bc788c6e819baeaec60b867865287),
            ],
            local_domain: 27,
            max_message_body_size: 8192,
            owner: issuer.clone(),
            pauser: issuer.clone(),
            rescuer: issuer.clone(),
            signature_threshold: 1,
            version: 1,
        },),
    );
    let tmm = env.register(
        tmm::WASM,
        (tmm::TokenMessengerMinterV2ContractInitParams {
            admin: issuer.clone(),
            denylister: issuer.clone(),
            fee_recipient: issuer.clone(),
            message_body_version: 1,
            message_transmitter: mt.clone(),
            min_fee_controller: issuer.clone(),
            owner: issuer.clone(),
            pauser: issuer.clone(),
            remote_domains: vec![&env, BASE, ARBITRUM],
            remote_token_messengers: vec![
                &env,
                bytesn!(
                    &env,
                    0x00000000000000000000000028b5a0e9c621a5badaa536219b3a228c8168cf5d
                ),
                bytesn!(
                    &env,
                    0x00000000000000000000000028b5a0e9c621a5badaa536219b3a228c8168cf5d
                ),
            ],
            rescuer: issuer.clone(),
            token_controller: issuer.clone(),
        },),
    );
    let tmm_client = tmm::Client::new(&env, &tmm);
    tmm_client.set_token_decimal_config(&usdc.address, &7, &6);
    tmm_client.set_max_burn_amount_per_message(&usdc.address, &(1_000_000 * USDC));

    let reg_id = env.register(Registry, (86_400u64,));
    let reg = RegClient::new(&env, &reg_id);

    let admin = Address::generate(&env);
    let a1 = Address::generate(&env);
    let a2 = Address::generate(&env);
    let a3 = Address::generate(&env);
    let t_id = env.register(
        Treasury,
        (
            Config {
                admin: admin.clone(),
                usdc: usdc.address.clone(),
                token_messenger_minter: tmm.clone(),
                registry: reg_id,
                approvers: vec![&env, a1.clone(), a2.clone(), a3.clone()],
                threshold: 2,
                max_per_run: 10_000 * USDC,
                daily_limit: 20_000 * USDC,
                admin_delay_secs: DELAY,
            },
            map![&env, (BASE, FEE), (ARBITRUM, FEE)],
        ),
    );
    let t = TreasuryClient::new(&env, &t_id);
    usdc_admin.mint(&t.address, &(50_000 * USDC));

    T {
        env,
        t,
        reg,
        usdc,
        usdc_admin,
        tmm,
        mt,
        admin,
        a1,
        a2,
        a3,
    }
}

impl T {
    fn person_on_base(&self, last: u8) -> Address {
        let p = Address::generate(&self.env);
        self.reg
            .set_destination(&p, &RegDest::Cctp(BASE, evm(&self.env, last)));
        p
    }
    fn person_on_stellar(&self, strkey: &str) -> Address {
        let p = Address::generate(&self.env);
        self.reg
            .set_destination(&p, &RegDest::Stellar(String::from_str(&self.env, strkey)));
        p
    }
    fn reference(&self) -> String {
        String::from_str(&self.env, "December payroll")
    }
    fn pay(&self, list: &[(&Address, i128)]) -> Vec<Payment> {
        let mut v = Vec::new(&self.env);
        for (r, a) in list {
            v.push_back(Payment {
                recipient: Person::Stellar((*r).clone()),
                amount: *a,
            });
        }
        v
    }
    fn skip(&self, secs: u64) {
        self.env
            .ledger()
            .set_timestamp(self.env.ledger().timestamp() + secs);
    }
    /// Requests an admin change, waits out the delay and applies it.
    fn change(&self, change: AdminChange) {
        self.t.request_change(&change);
        self.skip(DELAY);
        self.t.apply_change();
    }
    fn events_from(&self, contract: &Address) -> usize {
        self.env
            .events()
            .all()
            .filter_by_contract(contract)
            .events()
            .len()
    }
}

#[test]
fn pays_stellar_and_base_recipients_in_one_run() {
    let s = setup();
    let alice = s.person_on_stellar(C_ADDR);
    let bob = s.person_on_base(1);
    let carol = s.person_on_stellar(W_ADDR);

    let run_id = s.t.propose(
        &s.a1,
        &s.reference(),
        &s.pay(&[(&alice, 100 * USDC), (&bob, 250 * USDC), (&carol, 5 * USDC)]),
    );
    assert_eq!(run_id, 1);
    assert_eq!(s.t.approve(&s.a2, &run_id), 2);

    let before = s.usdc.balance(&s.t.address);
    let remaining = s.t.execute(&run_id, &10);
    assert_eq!(remaining, 0);
    // Base got a CCTP burn: Circle's MessageTransmitter emitted a message.
    assert!(s.events_from(&s.mt) >= 1);

    let run = s.t.run(&run_id).unwrap();
    assert_eq!(run.status, RunStatus::Done);
    assert_eq!(
        run.line_status,
        vec![&s.env, LineStatus::Paid, LineStatus::Paid, LineStatus::Paid]
    );
    // The C and W lines both credit the same contract; the W id only
    // appears in the transfer event, for off-chain bookkeeping.
    let c = Address::from_str(&s.env, C_ADDR);
    assert_eq!(s.usdc.balance(&c), 105 * USDC);
    // Treasury paid amounts plus one fee budget; nothing was left with Circle.
    assert_eq!(before - s.usdc.balance(&s.t.address), 355 * USDC + FEE);
    assert_eq!(s.usdc.balance(&s.tmm), 0);
}

#[test]
fn needs_threshold_approvals() {
    let s = setup();
    let bob = s.person_on_base(1);
    let run_id =
        s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&bob, 10 * USDC)]));
    assert_eq!(
        s.t.try_execute(&run_id, &10),
        Err(Ok(Error::NotEnoughApprovals))
    );
    assert_eq!(
        s.t.try_approve(&s.a1, &run_id),
        Err(Ok(Error::AlreadyApproved))
    );
    s.t.approve(&s.a3, &run_id);
    assert_eq!(s.t.execute(&run_id, &10), 0);
}

#[test]
fn only_approvers_can_propose_approve_or_cancel() {
    let s = setup();
    let bob = s.person_on_base(1);
    let outsider = Address::generate(&s.env);
    assert_eq!(
        s.t.try_propose(&outsider, &s.reference(), &s.pay(&[(&bob, USDC)])),
        Err(Ok(Error::NotApprover))
    );
    let run_id = s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&bob, USDC)]));
    assert_eq!(
        s.t.try_approve(&outsider, &run_id),
        Err(Ok(Error::NotApprover))
    );
    assert_eq!(
        s.t.try_cancel(&outsider, &run_id),
        Err(Ok(Error::NotApprover))
    );
}

#[test]
fn holds_a_line_whose_destination_changed_after_approval() {
    let s = setup();
    let bob = s.person_on_base(1);
    let alice = s.person_on_stellar(C_ADDR);
    let run_id = s.t.propose(
        &s.a1,
        &s.reference(),
        &s.pay(&[(&bob, 40 * USDC), (&alice, 60 * USDC)]),
    );
    s.t.approve(&s.a2, &run_id);

    // Bob (or someone with Bob's key) switches to another address; the
    // cooldown passes before the run executes.
    s.reg
        .set_destination(&bob, &RegDest::Cctp(BASE, evm(&s.env, 99)));
    s.env
        .ledger()
        .set_timestamp(s.env.ledger().timestamp() + 86_400);

    let before = s.usdc.balance(&s.t.address);
    s.t.execute(&run_id, &10);
    let run = s.t.run(&run_id).unwrap();
    assert_eq!(
        run.line_status,
        vec![&s.env, LineStatus::Held, LineStatus::Paid]
    );
    // Only Alice's 60 left the treasury.
    assert_eq!(before - s.usdc.balance(&s.t.address), 60 * USDC);
    assert_eq!(s.events_from(&s.mt), 0);
    // Held money does not count against the daily limit.
    assert_eq!(s.t.spent_last_day(), 60 * USDC);
}

#[test]
fn a_pending_change_does_not_hold_the_line() {
    let s = setup();
    let bob = s.person_on_base(1);
    let run_id =
        s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&bob, 40 * USDC)]));
    s.t.approve(&s.a2, &run_id);
    // A change inside its cooldown is not in force yet.
    s.reg
        .set_destination(&bob, &RegDest::Cctp(BASE, evm(&s.env, 99)));
    s.t.execute(&run_id, &10);
    assert_eq!(
        s.t.run(&run_id).unwrap().line_status,
        vec![&s.env, LineStatus::Paid]
    );
}

#[test]
fn executes_large_runs_in_chunks() {
    let s = setup();
    let mut list = std::vec::Vec::new();
    let people: std::vec::Vec<Address> = (0..7u8).map(|i| s.person_on_base(i + 1)).collect();
    for p in &people {
        list.push((p, 10 * USDC));
    }
    let run_id = s.t.propose(&s.a1, &s.reference(), &s.pay(&list));
    s.t.approve(&s.a2, &run_id);
    assert_eq!(s.t.execute(&run_id, &3), 4);
    assert_eq!(s.t.run(&run_id).unwrap().status, RunStatus::Executing);
    assert_eq!(s.t.execute(&run_id, &3), 1);
    assert_eq!(s.t.execute(&run_id, &3), 0);
    assert_eq!(s.t.run(&run_id).unwrap().status, RunStatus::Done);
    assert_eq!(s.t.try_execute(&run_id, &3), Err(Ok(Error::WrongStatus)));
}

#[test]
fn rejects_unregistered_recipients_and_disabled_domains() {
    let s = setup();
    let nobody = Address::generate(&s.env);
    assert_eq!(
        s.t.try_propose(&s.a1, &s.reference(), &s.pay(&[(&nobody, USDC)])),
        Err(Ok(Error::NotRegistered))
    );
    let on_ethereum = Address::generate(&s.env);
    s.reg
        .set_destination(&on_ethereum, &RegDest::Cctp(0, evm(&s.env, 1)));
    assert_eq!(
        s.t.try_propose(&s.a1, &s.reference(), &s.pay(&[(&on_ethereum, USDC)])),
        Err(Ok(Error::DomainNotEnabled))
    );
}

#[test]
fn rejects_bad_amounts() {
    let s = setup();
    let bob = s.person_on_base(1);
    let alice = s.person_on_stellar(C_ADDR);
    assert_eq!(
        s.t.try_propose(&s.a1, &s.reference(), &s.pay(&[(&bob, 0)])),
        Err(Ok(Error::InvalidAmount))
    );
    // CCTP carries 6 decimals: a 7th-decimal remainder is refused.
    assert_eq!(
        s.t.try_propose(&s.a1, &s.reference(), &s.pay(&[(&bob, 10 * USDC + 3)])),
        Err(Ok(Error::InvalidAmount))
    );
    // On Stellar the 7th decimal is fine.
    s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&alice, 10 * USDC + 3)]));
    assert_eq!(
        s.t.try_propose(&s.a1, &s.reference(), &Vec::new(&s.env)),
        Err(Ok(Error::EmptyRun))
    );
}

#[test]
fn enforces_the_per_run_limit() {
    let s = setup();
    let bob = s.person_on_base(1);
    // 10,000 is the cap; the fee budget pushes it over.
    assert_eq!(
        s.t.try_propose(&s.a1, &s.reference(), &s.pay(&[(&bob, 10_000 * USDC)])),
        Err(Ok(Error::OverRunLimit))
    );
}

/// The limit holds for any 24 hours, not for days that start over: spending late
/// in one day leaves less for the start of the next.
#[test]
fn no_24_hours_cost_more_than_the_daily_limit() {
    let s = setup();
    let alice = s.person_on_stellar(C_ADDR);
    let start = |hours: u64, minutes: u64| {
        s.skip(hours * 3_600 + minutes * 60);
        let id =
            s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&alice, 9_000 * USDC)]));
        s.t.approve(&s.a2, &id);
        s.t.try_execute(&id, &10)
    };
    assert_eq!(start(0, 0), Ok(Ok(0)));
    assert_eq!(start(23, 58), Ok(Ok(0)));
    // By now the first run is over 24 hours old. The second still counts.
    assert_eq!(start(1, 4), Ok(Ok(0)));
    assert_eq!(start(0, 1), Err(Ok(Error::OverDailyLimit)));
}

/// Colluding approvers could start a run early, keep its lines back until their
/// destinations change, and use the refunds to pay more on a later day.
#[test]
fn a_line_held_days_later_does_not_raise_that_days_limit() {
    let s = setup();
    let alice = s.person_on_stellar(C_ADDR);
    let mallory = s.person_on_base(1);
    let approved = |list: &[(&Address, i128)]| {
        let id = s.t.propose(&s.a1, &s.reference(), &s.pay(list));
        s.t.approve(&s.a2, &id);
        id
    };
    let early = approved(&[(&alice, USDC), (&mallory, 9_000 * USDC)]);
    s.t.execute(&early, &1);
    s.reg
        .set_destination(&mallory, &RegDest::Cctp(BASE, evm(&s.env, 2)));

    s.skip(3 * DAY_SECS);
    for _ in 0..2 {
        s.t.execute(&approved(&[(&alice, 10_000 * USDC)]), &10);
    }
    s.t.execute(&early, &10);
    assert_eq!(
        s.t.run(&early).unwrap().line_status.get_unchecked(1),
        LineStatus::Held
    );
    assert_eq!(
        s.t.try_execute(&approved(&[(&alice, 9_000 * USDC)]), &10),
        Err(Ok(Error::OverDailyLimit))
    );
}

/// Two approved runs and money for one: whoever starts both first must not make
/// people's lines fail. The run waits instead.
#[test]
fn a_started_run_waits_for_money_instead_of_failing_people() {
    let s = setup();
    s.change(AdminChange::Limits(50_000 * USDC, 200_000 * USDC));
    let alice = s.person_on_stellar(C_ADDR);
    let bob = s.person_on_base(1);
    let approved = |list: &[(&Address, i128)]| {
        let id = s.t.propose(&s.a1, &s.reference(), &s.pay(list));
        s.t.approve(&s.a2, &id);
        id
    };
    // The treasury holds 50,000.
    let first = approved(&[(&alice, 10_000 * USDC), (&bob, 30_000 * USDC)]);
    let second = approved(&[(&alice, 35_000 * USDC)]);
    s.t.execute(&first, &1);
    s.t.execute(&second, &10);
    assert_eq!(
        s.t.try_execute(&first, &10),
        Err(Ok(Error::InsufficientFunds))
    );
    s.usdc_admin.mint(&s.t.address, &(30_000 * USDC));
    s.t.execute(&first, &10);
    assert_eq!(
        s.t.run(&first).unwrap().line_status,
        vec![&s.env, LineStatus::Paid, LineStatus::Paid]
    );
}

#[test]
fn refuses_to_start_without_funds() {
    let s = setup();
    s.change(AdminChange::Limits(100_000 * USDC, 200_000 * USDC));
    let alice = s.person_on_stellar(C_ADDR);
    // The treasury holds 50,000.
    let run_id =
        s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&alice, 60_000 * USDC)]));
    s.t.approve(&s.a2, &run_id);
    assert_eq!(
        s.t.try_execute(&run_id, &10),
        Err(Ok(Error::InsufficientFunds))
    );
    // A failed start does not use up the daily allowance.
    assert_eq!(s.t.spent_last_day(), 0);
    s.usdc_admin.mint(&s.t.address, &(10_000 * USDC));
    s.t.execute(&run_id, &10);
}

/// Approvers can stop a run halfway. What was not paid is free to spend again.
#[test]
fn cancelling_a_started_run_keeps_the_rest() {
    let s = setup();
    let alice = s.person_on_stellar(C_ADDR);
    let bob = s.person_on_base(1);
    let list = [(&alice, 10 * USDC), (&bob, 20 * USDC), (&alice, 5 * USDC)];
    let id = s.t.propose(&s.a1, &s.reference(), &s.pay(&list));
    s.t.approve(&s.a2, &id);
    let before = s.usdc.balance(&s.t.address);
    s.t.execute(&id, &1);
    assert_eq!(s.t.spent_last_day(), 35 * USDC + FEE);

    s.t.cancel(&s.a3, &id);
    assert_eq!(s.t.try_execute(&id, &10), Err(Ok(Error::WrongStatus)));
    assert_eq!(s.t.try_cancel(&s.a3, &id), Err(Ok(Error::WrongStatus)));
    assert_eq!(before - s.usdc.balance(&s.t.address), 10 * USDC);
    assert_eq!(s.t.spent_last_day(), 10 * USDC);
}

#[test]
fn runs_expire_and_can_be_cancelled() {
    let s = setup();
    let alice = s.person_on_stellar(C_ADDR);
    let r1 =
        s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&alice, USDC)]));
    let r2 =
        s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&alice, USDC)]));
    s.t.approve(&s.a2, &r1);
    s.t.cancel(&s.a3, &r2);
    assert_eq!(s.t.try_approve(&s.a2, &r2), Err(Ok(Error::WrongStatus)));
    assert_eq!(s.t.try_execute(&r2, &10), Err(Ok(Error::WrongStatus)));

    s.env
        .ledger()
        .set_timestamp(s.env.ledger().timestamp() + RUN_TTL_SECS + 1);
    assert_eq!(s.t.try_execute(&r1, &10), Err(Ok(Error::RunExpired)));
    assert_eq!(s.t.try_execute(&99, &10), Err(Ok(Error::RunNotFound)));
}

#[test]
fn removed_approvers_no_longer_count() {
    let s = setup();
    let alice = s.person_on_stellar(C_ADDR);
    let run_id =
        s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&alice, USDC)]));
    s.t.approve(&s.a2, &run_id);
    // a2 leaves the team before the run executes.
    s.change(AdminChange::Approvers(
        vec![&s.env, s.a1.clone(), s.a3.clone()],
        2,
    ));
    assert_eq!(
        s.t.try_execute(&run_id, &10),
        Err(Ok(Error::NotEnoughApprovals))
    );
    s.t.approve(&s.a3, &run_id);
    s.t.execute(&run_id, &10);
}

#[test]
fn pause_stops_execution_until_admin_resumes() {
    let s = setup();
    let alice = s.person_on_stellar(C_ADDR);
    let run_id =
        s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&alice, USDC)]));
    s.t.approve(&s.a2, &run_id);
    s.t.pause(&s.a3);
    assert!(s.t.is_paused());
    assert_eq!(s.t.try_execute(&run_id, &10), Err(Ok(Error::Paused)));
    s.t.unpause();
    s.t.execute(&run_id, &10);
}

#[test]
fn only_approvers_can_pause() {
    let s = setup();
    for by in [&s.admin, &Address::generate(&s.env)] {
        assert_eq!(s.t.try_pause(by), Err(Ok(Error::NotApprover)));
    }
    assert!(!s.t.is_paused());
}

#[test]
fn refuses_settings_that_make_no_sense() {
    let s = setup();
    let refused = |change: AdminChange, error: Error| {
        assert_eq!(s.t.try_request_change(&change), Err(Ok(error)));
    };
    refused(
        AdminChange::Approvers(vec![&s.env, s.a1.clone()], 2),
        Error::InvalidThreshold,
    );
    refused(
        AdminChange::Approvers(vec![&s.env, s.a1.clone()], 0),
        Error::InvalidThreshold,
    );
    refused(
        AdminChange::Approvers(vec![&s.env, s.a1.clone(), s.a1.clone()], 1),
        Error::DuplicateApprover,
    );
    refused(AdminChange::Limits(0, 1), Error::InvalidLimits);
    refused(AdminChange::Limits(1, 0), Error::InvalidLimits);
    refused(AdminChange::DomainFee(27, FEE), Error::InvalidFee);
    refused(AdminChange::DomainFee(BASE, 15), Error::InvalidFee);
    refused(AdminChange::DomainFee(BASE, -2), Error::InvalidFee);
    assert_eq!(s.t.pending_change(), None);
}

#[test]
fn admin_changes_wait_out_the_delay() {
    let s = setup();
    let before = s.t.config();
    let new_admin = Address::generate(&s.env);

    let at = s.t.request_change(&AdminChange::Limits(7 * USDC, 8 * USDC));
    assert_eq!(at, s.env.ledger().timestamp() + DELAY);
    assert_eq!(s.t.config(), before);
    s.skip(DELAY - 1);
    assert_eq!(s.t.try_apply_change(), Err(Ok(Error::ChangeNotReady)));
    assert_eq!(s.t.config(), before);
    s.skip(1);
    // Anyone can apply it: no signature is needed.
    s.env.set_auths(&[]);
    s.t.apply_change();
    s.env.mock_all_auths();
    assert_eq!(s.t.config().max_per_run, 7 * USDC);
    assert_eq!(s.t.config().daily_limit, 8 * USDC);
    assert_eq!(s.t.pending_change(), None);
    assert_eq!(s.t.try_apply_change(), Err(Ok(Error::NoPendingChange)));

    s.change(AdminChange::DomainFee(BASE, -1));
    assert_eq!(s.t.domain_fee(&BASE), None);
    s.change(AdminChange::DomainFee(BASE, 0));
    assert_eq!(s.t.domain_fee(&BASE), Some(0));
    s.change(AdminChange::Admin(new_admin.clone()));
    assert_eq!(s.t.config().admin, new_admin);
}

/// Swapping the code is how a stolen admin key would take the money.
#[test]
fn new_code_waits_and_approvers_can_stop_it() {
    let s = setup();
    let other_code = s.env.deployer().upload_contract_wasm(mt::WASM);
    let upgrade = AdminChange::Upgrade(other_code);

    s.t.request_change(&upgrade);
    assert_eq!(s.t.object(&s.a1), 1);
    assert_eq!(s.t.try_object(&s.a1), Err(Ok(Error::AlreadyObjected)));
    assert_eq!(
        s.t.try_object(&Address::generate(&s.env)),
        Err(Ok(Error::NotApprover))
    );
    // One of three is not enough; two are, as for paying a run.
    assert!(s.t.pending_change().is_some());
    assert_eq!(s.t.object(&s.a3), 2);
    assert_eq!(s.t.pending_change(), None);
    s.skip(DELAY);
    assert_eq!(s.t.try_apply_change(), Err(Ok(Error::NoPendingChange)));

    // Unopposed, it goes through after the delay and the code is replaced.
    s.change(upgrade);
    assert!(s.t.try_config().is_err());
}

/// A thief with the admin key and one approver key too few to pay anyone must
/// not get their change through, whatever the team's size and threshold.
#[test]
fn the_honest_approvers_can_always_stop_a_change() {
    let s = setup();
    let change = AdminChange::Limits(USDC, USDC);
    for team in 1..=6u32 {
        for threshold in 1..=team {
            let approvers: std::vec::Vec<Address> =
                (0..team).map(|_| Address::generate(&s.env)).collect();
            s.change(AdminChange::Approvers(
                Vec::from_slice(&s.env, &approvers),
                threshold,
            ));
            s.t.request_change(&change);
            let honest = &approvers[threshold as usize - 1..];
            let dropped = honest.iter().any(|a| {
                s.t.object(a);
                s.t.pending_change().is_none()
            });
            assert!(dropped, "{threshold} of {team}");
        }
    }
}

#[test]
fn a_new_request_starts_the_delay_and_the_objections_again() {
    let s = setup();
    s.t.request_change(&AdminChange::Limits(USDC, USDC));
    s.t.object(&s.a1);
    s.skip(DELAY - 1);
    s.t.request_change(&AdminChange::Limits(2 * USDC, 2 * USDC));
    assert_eq!(s.t.pending_change().unwrap().objections.len(), 0);
    s.skip(DELAY - 1);
    assert_eq!(s.t.try_apply_change(), Err(Ok(Error::ChangeNotReady)));

    s.t.withdraw_change();
    assert_eq!(s.t.try_withdraw_change(), Err(Ok(Error::NoPendingChange)));
    assert_eq!(s.t.try_object(&s.a1), Err(Ok(Error::NoPendingChange)));
}

#[test]
fn admin_actions_need_the_admin_signature() {
    let s = setup();
    s.t.request_change(&AdminChange::Limits(USDC, USDC));
    s.env.set_auths(&[]);
    assert!(s.t.try_request_change(&AdminChange::Limits(1, 1)).is_err());
    assert!(s.t.try_withdraw_change().is_err());
    assert!(s.t.try_unpause().is_err());
    assert!(s.t.try_object(&s.a1).is_err());
}

/// Ben has an Ethereum wallet and no Stellar account. He signed a text.
#[test]
fn pays_someone_who_has_no_stellar_account() {
    let s = setup();
    let wallet = k256::ecdsa::SigningKey::from_slice(&[7; 32]).unwrap();
    let keccak = |b: &[u8]| {
        s.env
            .crypto()
            .keccak256(&Bytes::from_slice(&s.env, b))
            .to_array()
    };
    let key = wallet.verifying_key().to_encoded_point(false);
    let address: [u8; 20] = keccak(&key.as_bytes()[1..])[12..].try_into().unwrap();
    let ben = BytesN::from_array(&s.env, &address);
    let request = registry::Request::Set(RegDest::Cctp(BASE, evm(&s.env, 1)));
    let until = s.env.ledger().timestamp() + 600;

    let pay = vec![
        &s.env,
        Payment {
            recipient: Person::Evm(ben.clone()),
            amount: 35 * USDC,
        },
    ];
    assert_eq!(
        s.t.try_propose(&s.a1, &s.reference(), &pay),
        Err(Ok(Error::NotRegistered))
    );

    let text = std::string::ToString::to_string(&s.reg.text_to_sign(&ben, &request, &until));
    let signed = std::format!("\x19Ethereum Signed Message:\n{}{text}", text.len());
    let (sig, id) = wallet
        .sign_prehash_recoverable(&keccak(signed.as_bytes()))
        .unwrap();
    let mut signature = [27 + id.to_byte(); 65];
    signature[..64].copy_from_slice(&sig.to_bytes());
    s.reg.submit(
        &ben,
        &request,
        &until,
        &BytesN::from_array(&s.env, &signature),
    );

    let run_id = s.t.propose(&s.a1, &s.reference(), &pay);
    s.t.approve(&s.a2, &run_id);
    s.t.execute(&run_id, &10);
    assert!(s.events_from(&s.mt) >= 1); // Circle took the burn
    let run = s.t.run(&run_id).unwrap();
    assert_eq!(run.line_status, vec![&s.env, LineStatus::Paid]);
    assert_eq!(run.lines.get_unchecked(0).recipient, Person::Evm(ben));
}

/// The treasury has its own copies of two registry types. They must encode
/// the same way, or the two contracts stop understanding each other.
#[test]
fn shared_types_match_the_registry() {
    let env = Env::default();
    let a = Address::generate(&env);
    let e = BytesN::from_array(&env, &[7; 20]);
    let same = |ours: soroban_sdk::Val, theirs: soroban_sdk::Val| {
        let ours: soroban_sdk::xdr::ScVal = ours.try_into_val(&env).unwrap();
        let theirs: soroban_sdk::xdr::ScVal = theirs.try_into_val(&env).unwrap();
        assert_eq!(ours, theirs);
    };
    use soroban_sdk::IntoVal;
    same(
        Person::Stellar(a.clone()).into_val(&env),
        registry::Person::Stellar(a).into_val(&env),
    );
    same(
        Person::Evm(e.clone()).into_val(&env),
        registry::Person::Evm(e).into_val(&env),
    );
    same(
        Destination::Cctp(6, evm(&env, 1)).into_val(&env),
        RegDest::Cctp(6, evm(&env, 1)).into_val(&env),
    );
    let g = String::from_str(&env, G_ADDR);
    same(
        Destination::Stellar(g.clone()).into_val(&env),
        RegDest::Stellar(g).into_val(&env),
    );
}

/// Random payrolls with random trouble. Whatever happens, the treasury loses
/// exactly what its paid lines say, and every paid line went to the address the
/// approvers saw, which was still the registered one at that moment.
#[test]
fn random_payrolls_never_lose_or_misdirect_money() {
    // A small random generator with a fixed seed, so a failure repeats.
    let mut x = 0x2545_f491_4f6c_dd1d_u64;
    let mut below = move |n: u64| {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        x % n
    };
    let s = setup();
    let people: std::vec::Vec<Address> = (0..6)
        .map(|i| match i % 3 {
            0 => s.person_on_stellar(C_ADDR),
            1 => s.person_on_base(i + 1),
            _ => s.person_on_stellar(G_ADDR), // no trustline: always refused
        })
        .collect();
    let mut seen = [0u32; 4];
    // The hour each run started in, and what it cost in the end.
    let mut costs = std::vec::Vec::new();
    for _ in 0..50 {
        s.env.cost_estimate().budget().reset_unlimited();
        s.skip(below(2) * DAY_SECS);
        // Whoever deleted their entry in the last round comes back.
        for p in &people {
            let gone = registry::Person::Stellar(p.clone());
            if s.reg.destination(&gone).is_none() {
                let to = RegDest::Stellar(String::from_str(&s.env, C_ADDR));
                s.reg.set_destination(p, &to);
                s.skip(DAY_SECS);
            }
        }
        let list: std::vec::Vec<(&Address, i128)> = (0..1 + below(6))
            .map(|_| {
                (
                    &people[below(6) as usize],
                    (1 + below(900)) as i128 * USDC / 10,
                )
            })
            .collect();
        let id = s.t.propose(&s.a1, &s.reference(), &s.pay(&list));
        s.t.approve(&s.a2, &id);
        let approved = s.t.run(&id).unwrap().lines;

        let before = s.usdc.balance(&s.t.address);
        let mut left = list.len() as u32;
        while left > 0 {
            let next = list.len() as u32 - left;
            // Someone still waiting for their money may change or delete their entry.
            let p = list[(next + below(left.into()) as u32) as usize].0;
            match below(5) {
                0 => {
                    let to = RegDest::Cctp(BASE, evm(&s.env, 10 + below(200) as u8));
                    let _ = s.reg.try_set_destination(p, &to);
                }
                1 => {
                    let _ = s.reg.try_remove(p);
                }
                2 => s.skip(DAY_SECS / 2),
                _ => {}
            }
            let now: std::vec::Vec<Option<RegDest>> = people
                .iter()
                .map(|p| s.reg.destination(&registry::Person::Stellar(p.clone())))
                .collect();
            left = s.t.execute(&id, &(1 + below(3) as u32));
            let run = s.t.run(&id).unwrap();
            assert_eq!(run.lines, approved);
            for i in next..list.len() as u32 - left {
                let line = approved.get_unchecked(i);
                let who = people
                    .iter()
                    .position(|p| Person::Stellar(p.clone()) == line.recipient)
                    .unwrap();
                let still_there = match (&now[who], &line.destination) {
                    (Some(RegDest::Stellar(a)), Destination::Stellar(b)) => a == b,
                    (Some(RegDest::Cctp(a, b)), Destination::Cctp(c, d)) => a == c && b == d,
                    _ => false,
                };
                let status = run.line_status.get_unchecked(i);
                assert_eq!(status == LineStatus::Held, !still_there);
                seen[status as usize] += 1;
            }
        }
        let run = s.t.run(&id).unwrap();
        assert_eq!(run.status, RunStatus::Done);
        let cost: i128 = (0..list.len() as u32)
            .filter(|i| run.line_status.get_unchecked(*i) == LineStatus::Paid)
            .map(|i| run.lines.get_unchecked(i))
            .map(|l| l.amount + l.fee)
            .sum();
        assert_eq!(before - s.usdc.balance(&s.t.address), cost);
        assert_eq!(s.usdc.allowance(&s.t.address, &s.tmm), 0);
        // What counts against the daily limit is what was paid in the last day,
        // no matter how long each run took.
        costs.push((run.started_at / HOUR_SECS, cost));
        let oldest = s.env.ledger().timestamp() / HOUR_SECS - 24;
        let recent = costs.iter().filter(|(hour, _)| *hour >= oldest);
        assert_eq!(s.t.spent_last_day(), recent.map(|(_, c)| c).sum::<i128>());
    }
    // Every outcome came up, so the checks above were really exercised.
    assert!(
        seen[LineStatus::Pending as usize] == 0
            && seen[LineStatus::Paid as usize] > 5
            && seen[LineStatus::Held as usize] > 5
            && seen[LineStatus::Failed as usize] > 5,
        "{seen:?}"
    );
}

#[test]
fn forward_hook_is_circles_version_zero_hook() {
    let expected: [u8; 32] = [
        0x63, 0x63, 0x74, 0x70, 0x2d, 0x66, 0x6f, 0x72, 0x77, 0x61, 0x72, 0x64, 0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ];
    assert_eq!(FORWARD_HOOK, expected);
}

#[test]
fn w_address_is_the_contract_plus_an_id() {
    let env = Env::default();
    let w = MuxedAddress::from_str(&env, W_ADDR);
    assert_eq!(w.address(), Address::from_str(&env, C_ADDR));
    assert_eq!(w.id(), Some(7));
}

#[test]
fn a_refused_line_fails_alone_and_the_rest_are_paid() {
    let s = setup();
    let no_trustline = s.person_on_stellar(G_ADDR);
    let muxed_no_trustline = s.person_on_stellar(M_ADDR);
    let bob = s.person_on_base(1);
    let alice = s.person_on_stellar(C_ADDR);
    let run_id = s.t.propose(
        &s.a1,
        &s.reference(),
        &s.pay(&[
            (&no_trustline, 5 * USDC),
            (&bob, 20 * USDC),
            (&muxed_no_trustline, 6 * USDC),
            (&alice, 7 * USDC),
        ]),
    );
    s.t.approve(&s.a2, &run_id);
    let before = s.usdc.balance(&s.t.address);
    assert_eq!(s.t.execute(&run_id, &10), 0);

    let run = s.t.run(&run_id).unwrap();
    assert_eq!(run.status, RunStatus::Done);
    assert_eq!(
        run.line_status,
        vec![
            &s.env,
            LineStatus::Failed,
            LineStatus::Paid,
            LineStatus::Failed,
            LineStatus::Paid
        ]
    );
    assert_eq!(before - s.usdc.balance(&s.t.address), 27 * USDC + FEE);
    // Failed lines are returned to the daily allowance.
    assert_eq!(s.t.spent_last_day(), 27 * USDC + FEE);
}

#[test]
fn a_refused_burn_fails_alone_and_leaves_no_allowance() {
    let s = setup();
    // Arbitrum is enabled in Rollcall but this TMM does not know domain 2 (OP).
    s.change(AdminChange::DomainFee(2, FEE));
    let on_op = Address::generate(&s.env);
    s.reg
        .set_destination(&on_op, &RegDest::Cctp(2, evm(&s.env, 5)));
    let alice = s.person_on_stellar(C_ADDR);
    let run_id = s.t.propose(
        &s.a1,
        &s.reference(),
        &s.pay(&[(&on_op, 10 * USDC), (&alice, USDC)]),
    );
    s.t.approve(&s.a2, &run_id);
    s.t.execute(&run_id, &10);
    let run = s.t.run(&run_id).unwrap();
    assert_eq!(
        run.line_status,
        vec![&s.env, LineStatus::Failed, LineStatus::Paid]
    );
    assert_eq!(s.usdc.allowance(&s.t.address, &s.tmm), 0);
}

/// The delete-and-register trick on an approved run: nothing is sent.
#[test]
fn deleting_and_registering_again_holds_the_line() {
    let s = setup();
    let bob = s.person_on_base(1);
    let id =
        s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&bob, 10 * USDC)]));
    s.t.approve(&s.a2, &id);
    let before = s.usdc.balance(&s.t.address);
    s.reg.remove(&bob);
    s.reg
        .set_destination(&bob, &RegDest::Cctp(BASE, evm(&s.env, 66)));
    s.t.execute(&id, &10);
    assert_eq!(
        s.t.run(&id).unwrap().line_status.get_unchecked(0),
        LineStatus::Held
    );
    assert_eq!(s.usdc.balance(&s.t.address), before);
}
