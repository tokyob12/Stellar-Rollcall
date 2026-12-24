use super::*;
use soroban_sdk::testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke};
use soroban_sdk::{IntoVal, String};

const COOLDOWN: u64 = 86_400;
const G_ADDR: &str = "GAPRSOKLYIODD35V7QAMMEBZ4VCOKIT7HCOEBO7AUNLHYLJEKULK3XGU";
const G_ADDR_2: &str = "GDI6HXLH2RCQDGETNP6AZXGSEY3LRNN6BLJAFWMEQRGZSR6UBLND7Q72";
const M_ADDR: &str = "MAPRSOKLYIODD35V7QAMMEBZ4VCOKIT7HCOEBO7AUNLHYLJEKULK2AAAAAAAAAAAFJRG2";

fn setup() -> (Env, RegistryClient<'static>) {
    let env = Env::default();
    env.ledger().set_timestamp(1_000_000);
    let id = env.register(Registry, (COOLDOWN,));
    let client = RegistryClient::new(&env, &id);
    (env, client)
}

/// The registry's name for a Stellar account.
fn acc(a: &Address) -> Person {
    Person::Stellar(a.clone())
}

fn stellar(env: &Env, s: &str) -> Destination {
    Destination::Stellar(String::from_str(env, s))
}

fn base(env: &Env, byte: u8) -> Destination {
    let mut b = [0u8; 32];
    b[31] = byte;
    b[12] = 0xab;
    Destination::Cctp(6, BytesN::from_array(env, &b))
}

#[test]
fn first_destination_takes_effect_immediately() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    assert_eq!(r.destination(&acc(&owner)), None);

    r.set_destination(&owner, &base(&env, 1));
    assert_eq!(r.destination(&acc(&owner)), Some(base(&env, 1)));
    assert_eq!(r.pending(&acc(&owner)), None);
}

#[test]
fn change_waits_for_cooldown() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    r.set_destination(&owner, &base(&env, 1));

    r.set_destination(&owner, &stellar(&env, G_ADDR));
    // Still the old destination during the cooldown.
    assert_eq!(r.destination(&acc(&owner)), Some(base(&env, 1)));
    assert_eq!(
        r.pending(&acc(&owner)).unwrap().effective_at,
        1_000_000 + COOLDOWN
    );

    env.ledger().set_timestamp(1_000_000 + COOLDOWN - 1);
    assert_eq!(r.destination(&acc(&owner)), Some(base(&env, 1)));

    env.ledger().set_timestamp(1_000_000 + COOLDOWN);
    assert_eq!(r.destination(&acc(&owner)), Some(stellar(&env, G_ADDR)));
    assert_eq!(r.pending(&acc(&owner)), None);
}

#[test]
fn owner_can_cancel_a_pending_change() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    r.set_destination(&owner, &base(&env, 1));
    r.set_destination(&owner, &base(&env, 2));
    r.cancel_change(&owner);

    env.ledger().set_timestamp(1_000_000 + 10 * COOLDOWN);
    assert_eq!(r.destination(&acc(&owner)), Some(base(&env, 1)));
}

#[test]
fn setting_the_current_destination_again_cancels_the_change() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    r.set_destination(&owner, &base(&env, 1));
    r.set_destination(&owner, &base(&env, 2));
    r.set_destination(&owner, &base(&env, 1));
    assert_eq!(r.pending(&acc(&owner)), None);
}

#[test]
fn a_second_change_restarts_the_cooldown() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    r.set_destination(&owner, &base(&env, 1));
    r.set_destination(&owner, &base(&env, 2));
    env.ledger().set_timestamp(1_000_000 + COOLDOWN / 2);
    r.set_destination(&owner, &base(&env, 3));
    env.ledger().set_timestamp(1_000_000 + COOLDOWN);
    assert_eq!(r.destination(&acc(&owner)), Some(base(&env, 1)));
    env.ledger()
        .set_timestamp(1_000_000 + COOLDOWN / 2 + COOLDOWN);
    assert_eq!(r.destination(&acc(&owner)), Some(base(&env, 3)));
}

#[test]
fn a_matured_change_is_settled_before_the_next_one() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    r.set_destination(&owner, &base(&env, 1));
    r.set_destination(&owner, &base(&env, 2));
    env.ledger().set_timestamp(1_000_000 + COOLDOWN);
    // base(2) is now current; asking for base(3) starts a new cooldown from base(2).
    r.set_destination(&owner, &base(&env, 3));
    assert_eq!(r.destination(&acc(&owner)), Some(base(&env, 2)));
    assert_eq!(r.pending(&acc(&owner)).unwrap().destination, base(&env, 3));
}

#[test]
fn accepts_g_and_m_addresses() {
    let (env, r) = setup();
    env.mock_all_auths();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    r.set_destination(&a, &stellar(&env, G_ADDR_2));
    r.set_destination(&b, &stellar(&env, M_ADDR));
    assert_eq!(r.destination(&acc(&b)), Some(stellar(&env, M_ADDR)));
}

#[test]
fn accepts_c_and_w_addresses() {
    let (env, r) = setup();
    env.mock_all_auths();
    let contract = r.address.to_string();
    let a = Address::generate(&env);
    r.set_destination(&a, &Destination::Stellar(contract.clone()));
    assert_eq!(
        r.destination(&acc(&a)),
        Some(Destination::Stellar(contract))
    );
}

#[test]
#[should_panic]
fn rejects_a_malformed_strkey() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    // Right length, bad checksum.
    r.set_destination(
        &owner,
        &stellar(
            &env,
            "GAPRSOKLYIODD35V7QAMMEBZ4VCOKIT7HCOEBO7AUNLHYLJEKULK3XGA",
        ),
    );
}

#[test]
fn rejects_a_wrong_length_strkey() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    let res = r.try_set_destination(&owner, &stellar(&env, "GABC"));
    assert_eq!(res, Err(Ok(Error::InvalidStellarAddress)));
}

#[test]
fn rejects_stellar_as_a_cctp_domain_and_zero_recipient() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    let res = r.try_set_destination(
        &owner,
        &Destination::Cctp(27, BytesN::from_array(&env, &[1u8; 32])),
    );
    assert_eq!(res, Err(Ok(Error::InvalidDomain)));
    let res = r.try_set_destination(
        &owner,
        &Destination::Cctp(6, BytesN::from_array(&env, &[0u8; 32])),
    );
    assert_eq!(res, Err(Ok(Error::ZeroRecipient)));
}

#[test]
fn rejects_setting_the_same_destination_twice() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    r.set_destination(&owner, &base(&env, 1));
    let res = r.try_set_destination(&owner, &base(&env, 1));
    assert_eq!(res, Err(Ok(Error::SameDestination)));
}

#[test]
fn only_the_owner_can_set_a_destination() {
    let (env, r) = setup();
    let owner = Address::generate(&env);
    let attacker = Address::generate(&env);
    let dest = base(&env, 9);
    // The attacker signs, but the call names the owner.
    let res = r
        .mock_auths(&[MockAuth {
            address: &attacker,
            invoke: &MockAuthInvoke {
                contract: &r.address,
                fn_name: "set_destination",
                args: (&owner, dest.clone()).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .try_set_destination(&owner, &dest);
    assert!(res.is_err());
    assert_eq!(r.destination(&acc(&owner)), None);

    // With the owner's own signature it works.
    r.mock_auths(&[MockAuth {
        address: &owner,
        invoke: &MockAuthInvoke {
            contract: &r.address,
            fn_name: "set_destination",
            args: (&owner, dest.clone()).into_val(&env),
            sub_invokes: &[],
        },
    }])
    .set_destination(&owner, &dest);
    assert_eq!(r.destination(&acc(&owner)), Some(dest));
}

#[test]
fn remove_and_errors_for_unknown_owner() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    assert_eq!(r.try_cancel_change(&owner), Err(Ok(Error::NoPendingChange)));
    assert_eq!(r.try_remove(&owner), Err(Ok(Error::NotRegistered)));
    r.set_destination(&owner, &base(&env, 1));
    assert_eq!(r.try_cancel_change(&owner), Err(Ok(Error::NoPendingChange)));
    r.remove(&owner);
    assert_eq!(r.destination(&acc(&owner)), None);
}

#[test]
fn cooldown_is_readable() {
    let (_env, r) = setup();
    assert_eq!(r.cooldown(), COOLDOWN);
}

/// A thief with the owner's key must not skip the cooldown by deleting the
/// entry and registering a "first" destination.
#[test]
fn delete_then_register_still_waits_for_the_cooldown() {
    let (env, r) = setup();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    r.set_destination(&owner, &base(&env, 1));
    r.remove(&owner);
    r.set_destination(&owner, &base(&env, 66));
    assert_eq!(r.destination(&acc(&owner)), None);
    assert_eq!(
        r.pending(&acc(&owner)).unwrap().effective_at,
        1_000_000 + COOLDOWN
    );

    // Trying again only restarts the wait.
    env.ledger().set_timestamp(1_000_000 + COOLDOWN - 1);
    r.set_destination(&owner, &base(&env, 66));
    env.ledger().set_timestamp(1_000_000 + COOLDOWN);
    assert_eq!(r.destination(&acc(&owner)), None);

    // The owner can cancel it, and cancelling does not reset the history.
    r.cancel_change(&owner);
    r.set_destination(&owner, &base(&env, 2));
    assert_eq!(r.destination(&acc(&owner)), None);
    env.ledger().set_timestamp(1_000_000 + 2 * COOLDOWN);
    assert_eq!(r.destination(&acc(&owner)), Some(base(&env, 2)));

    // Once settled, changes behave as usual, and a second delete waits again.
    r.set_destination(&owner, &base(&env, 3));
    assert_eq!(r.destination(&acc(&owner)), Some(base(&env, 2)));
    r.remove(&owner);
    r.set_destination(&owner, &base(&env, 3));
    assert_eq!(r.destination(&acc(&owner)), None);
}

/// Entries nobody touches are archived. If the network let a call treat them as
/// missing, a thief could wait for that and register as if for the first time.
#[test]
fn an_archived_entry_still_counts() {
    let (env, r) = setup();
    env.mock_all_auths();
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    r.set_destination(&alice, &stellar(&env, G_ADDR));
    r.set_destination(&bob, &stellar(&env, G_ADDR));
    r.remove(&bob);

    // Past the lifetime of everything written so far.
    let ledger = env.ledger().sequence();
    env.ledger().set_sequence_number(ledger + 4_000_000);

    assert_eq!(r.destination(&acc(&alice)), Some(stellar(&env, G_ADDR)));
    r.set_destination(&alice, &base(&env, 66));
    r.set_destination(&bob, &base(&env, 66));
    assert_eq!(r.destination(&acc(&alice)), Some(stellar(&env, G_ADDR)));
    assert_eq!(r.destination(&acc(&bob)), None);
    assert!(r.pending(&acc(&bob)).is_some());
}
