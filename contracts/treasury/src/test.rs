#![cfg(test)]
//! These tests run against Circle's real CCTP contracts: the wasm in
//! `testdata/` was fetched from Stellar testnet with `stellar contract fetch`.

extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Events as _, Ledger};
use soroban_sdk::{bytesn, map, vec, Env, String};

use crate::cctp_testutils::{mt, tmm};

use registry::{Destination as RegDest, Registry, RegistryClient as RegClient};

const USDC: i128 = 10_000_000; // 1 USDC in 7-decimal units
const BASE: u32 = 6;
const ARBITRUM: u32 = 3;
const FEE: i128 = 2 * USDC / 10; // 0.2 USDC fee budget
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
                recipient: (*r).clone(),
                amount: *a,
            });
        }
        v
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
    assert_eq!(s.t.spend_window().spent, 60 * USDC);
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

#[test]
fn enforces_the_daily_limit_over_a_rolling_window() {
    let s = setup();
    let alice = s.person_on_stellar(C_ADDR);
    let mut ids = std::vec::Vec::new();
    for _ in 0..3 {
        let id =
            s.t.propose(&s.a1, &s.reference(), &s.pay(&[(&alice, 9_000 * USDC)]));
        s.t.approve(&s.a2, &id);
        ids.push(id);
    }
    s.t.execute(&ids[0], &10);
    s.t.execute(&ids[1], &10);
    assert_eq!(
        s.t.try_execute(&ids[2], &10),
        Err(Ok(Error::OverDailyLimit))
    );
    s.env
        .ledger()
        .set_timestamp(s.env.ledger().timestamp() + DAY_SECS);
    s.t.execute(&ids[2], &10);
}

#[test]
fn refuses_to_start_without_funds() {
    let s = setup();
    s.t.set_limits(&(100_000 * USDC), &(200_000 * USDC));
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
    assert_eq!(s.t.spend_window().spent, 0);
    s.usdc_admin.mint(&s.t.address, &(10_000 * USDC));
    s.t.execute(&run_id, &10);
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
    s.t.set_approvers(&vec![&s.env, s.a1.clone(), s.a3.clone()], &2);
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
fn validates_config() {
    let s = setup();
    assert_eq!(
        s.t.try_set_approvers(&vec![&s.env, s.a1.clone()], &2),
        Err(Ok(Error::InvalidThreshold))
    );
    assert_eq!(
        s.t.try_set_approvers(&vec![&s.env, s.a1.clone(), s.a1.clone()], &1),
        Err(Ok(Error::DuplicateApprover))
    );
    assert_eq!(s.t.try_set_limits(&0, &1), Err(Ok(Error::InvalidLimits)));
    assert_eq!(
        s.t.try_set_domain_fee(&27, &FEE),
        Err(Ok(Error::InvalidFee))
    );
    assert_eq!(
        s.t.try_set_domain_fee(&BASE, &15),
        Err(Ok(Error::InvalidFee))
    );
    s.t.set_domain_fee(&BASE, &-1);
    assert_eq!(s.t.domain_fee(&BASE), None);
    assert_eq!(s.t.config().admin, s.admin);
}

#[test]
fn admin_actions_need_the_admin_signature() {
    let s = setup();
    s.env.set_auths(&[]);
    assert!(s.t.try_set_limits(&1, &1).is_err());
    assert!(s.t.try_set_domain_fee(&BASE, &0).is_err());
    assert!(s
        .t
        .try_set_approvers(&vec![&s.env, s.a1.clone()], &1)
        .is_err());
    assert!(s.t.try_unpause().is_err());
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
    assert_eq!(s.t.spend_window().spent, 27 * USDC + FEE);
}

#[test]
fn a_refused_burn_fails_alone_and_leaves_no_allowance() {
    let s = setup();
    // Arbitrum is enabled in Rollcall but this TMM does not know domain 2 (OP).
    s.t.set_domain_fee(&2, &FEE);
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
