//! Ethereum accounts: signed texts instead of Stellar transactions.

extern crate std;

use super::*;
use k256::ecdsa::SigningKey;
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{Bytes, IntoVal};
use std::string::ToString;

const COOLDOWN: u64 = 86_400;
const NOW: u64 = 1_798_133_400; // 2026-12-24 17:30:00 UTC
const G_ADDR: &str = "GAPRSOKLYIODD35V7QAMMEBZ4VCOKIT7HCOEBO7AUNLHYLJEKULK3XGU";
const W_ADDR: &str = "WBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQCAAAAAAAAAAAA5IQW";

struct T {
    env: Env,
    r: RegistryClient<'static>,
}

/// An Ethereum wallet: a key and what `personal_sign` does with it.
struct Wallet(SigningKey);

impl Wallet {
    fn new(seed: u8) -> Self {
        Wallet(SigningKey::from_slice(&[seed; 32]).unwrap())
    }

    fn address(&self, env: &Env) -> BytesN<20> {
        let key = self.0.verifying_key().to_encoded_point(false);
        let hash = env
            .crypto()
            .keccak256(&Bytes::from_slice(env, &key.as_bytes()[1..]))
            .to_array();
        BytesN::from_array(env, hash[12..].try_into().unwrap())
    }

    fn person(&self, env: &Env) -> Person {
        Person::Evm(self.address(env))
    }

    fn personal_sign(&self, env: &Env, text: &str) -> BytesN<65> {
        let signed = std::format!("\x19Ethereum Signed Message:\n{}{}", text.len(), text);
        let hash = env
            .crypto()
            .keccak256(&Bytes::from_slice(env, signed.as_bytes()))
            .to_array();
        let (sig, id) = self.0.sign_prehash_recoverable(&hash).unwrap();
        let mut out = [0; 65];
        out[..64].copy_from_slice(&sig.to_bytes());
        out[64] = 27 + id.to_byte();
        BytesN::from_array(env, &out)
    }
}

impl T {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(NOW);
        let id = env.register(Registry, (COOLDOWN,));
        let r = RegistryClient::new(&env, &id);
        T { env, r }
    }

    fn at(&self, t: u64) {
        self.env.ledger().set_timestamp(t);
    }

    fn base(&self, byte: u8) -> Destination {
        let mut b = [0u8; 32];
        b[12] = 0xab;
        b[31] = byte;
        Destination::Cctp(6, BytesN::from_array(&self.env, &b))
    }

    fn text(&self, w: &Wallet, request: &Request, valid_until: u64) -> std::string::String {
        self.r
            .text_to_sign(&w.address(&self.env), request, &valid_until)
            .to_string()
    }

    /// Signs with `w` and submits, for an hour from now.
    fn send(&self, w: &Wallet, request: &Request) -> Result<(), Error> {
        let until = self.env.ledger().timestamp() + 3_600;
        let sig = w.personal_sign(&self.env, &self.text(w, request, until));
        self.submit(w, request, until, &sig)
    }

    fn submit(
        &self,
        w: &Wallet,
        request: &Request,
        until: u64,
        sig: &BytesN<65>,
    ) -> Result<(), Error> {
        match self
            .r
            .try_submit(&w.address(&self.env), request, &until, sig)
        {
            Ok(_) => Ok(()),
            Err(e) => Err(e.unwrap()),
        }
    }
}

/// The text and the signature in `testdata/` were made by viem, a standard
/// Ethereum library, so this checks us against the outside world. The web app
/// builds the same text and is tested against the same file.
#[test]
fn accepts_a_signature_made_by_an_ethereum_library() {
    let env = Env::default();
    env.ledger().set_timestamp(NOW);
    let id = Address::from_str(
        &env,
        "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    );
    env.register_at(&id, Registry, (COOLDOWN,));
    let r = RegistryClient::new(&env, &id);

    let hex = |s: &str| -> std::vec::Vec<u8> {
        (0..s.len() / 2)
            .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).unwrap())
            .collect()
    };
    let owner: [u8; 20] = hex(include_str!("../../../testdata/signed-text.address").trim())
        .try_into()
        .unwrap();
    let sig: [u8; 65] = hex(include_str!("../../../testdata/signed-text.signature").trim())
        .try_into()
        .unwrap();
    let owner = BytesN::from_array(&env, &owner);
    let mut to = [0u8; 32];
    to[12..].copy_from_slice(&owner.to_array());
    let destination = Destination::Cctp(6, BytesN::from_array(&env, &to));
    let request = Request::Set(destination.clone());
    let until = NOW + 3_600;

    assert_eq!(
        r.text_to_sign(&owner, &request, &until).to_string(),
        include_str!("../../../testdata/signed-text.txt")
    );
    r.submit(&owner, &request, &until, &BytesN::from_array(&env, &sig));
    assert_eq!(r.destination(&Person::Evm(owner)), Some(destination));
}

#[test]
fn an_ethereum_account_follows_the_same_rules_as_a_stellar_one() {
    let t = T::new();
    let ben = Wallet::new(1);
    let me = ben.person(&t.env);

    // The first destination works at once.
    assert_eq!(t.send(&ben, &Request::Set(t.base(1))), Ok(()));
    assert_eq!(t.r.destination(&me), Some(t.base(1)));

    // A change waits.
    assert_eq!(t.send(&ben, &Request::Set(t.base(2))), Ok(()));
    assert_eq!(t.r.destination(&me), Some(t.base(1)));
    assert_eq!(t.r.pending(&me).unwrap().effective_at, NOW + COOLDOWN);

    // The owner can cancel it.
    assert_eq!(t.send(&ben, &Request::Cancel), Ok(()));
    assert_eq!(t.r.pending(&me), None);
    assert_eq!(t.send(&ben, &Request::Cancel), Err(Error::NoPendingChange));

    // Deleting and registering again waits too.
    assert_eq!(t.send(&ben, &Request::Remove), Ok(()));
    assert_eq!(t.r.destination(&me), None);
    assert_eq!(t.send(&ben, &Request::Set(t.base(66))), Ok(()));
    assert_eq!(t.r.destination(&me), None);
    t.at(NOW + COOLDOWN);
    assert_eq!(t.r.destination(&me), Some(t.base(66)));
}

#[test]
fn a_signed_text_works_once() {
    let t = T::new();
    let ben = Wallet::new(1);
    let request = Request::Set(t.base(1));
    let until = NOW + 3_600;
    let sig = ben.personal_sign(&t.env, &t.text(&ben, &request, until));
    assert_eq!(t.submit(&ben, &request, until, &sig), Ok(()));
    assert_eq!(t.send(&ben, &Request::Remove), Ok(()));
    // The registry now expects number 2, so the old text is somebody else's.
    assert_eq!(
        t.submit(&ben, &request, until, &sig),
        Err(Error::WrongSigner)
    );
}

#[test]
fn a_signed_text_expires_and_cannot_be_dated_far_ahead() {
    let t = T::new();
    let ben = Wallet::new(1);
    let request = Request::Set(t.base(1));
    let sign = |until| ben.personal_sign(&t.env, &t.text(&ben, &request, until));

    let far = NOW + MAX_SIGNATURE_SECS + 1;
    assert_eq!(
        t.submit(&ben, &request, far, &sign(far)),
        Err(Error::SignatureExpired)
    );
    let until = NOW + 600;
    let sig = sign(until);
    t.at(until + 1);
    assert_eq!(
        t.submit(&ben, &request, until, &sig),
        Err(Error::SignatureExpired)
    );
    t.at(until);
    assert_eq!(t.submit(&ben, &request, until, &sig), Ok(()));
}

#[test]
fn nobody_can_sign_for_someone_else_or_alter_a_request() {
    let t = T::new();
    let (ben, thief) = (Wallet::new(1), Wallet::new(2));
    let until = NOW + 3_600;
    let mine = Request::Set(t.base(1));
    let sig = ben.personal_sign(&t.env, &t.text(&ben, &mine, until));

    // The thief signs a text about Ben.
    let theirs = Request::Set(t.base(66));
    let forged = thief.personal_sign(&t.env, &t.text(&ben, &theirs, until));
    assert_eq!(
        t.submit(&ben, &theirs, until, &forged),
        Err(Error::WrongSigner)
    );
    // Ben's signature with another destination, action or time.
    for (request, until) in [
        (theirs, until),
        (Request::Remove, until),
        (mine.clone(), until + 1),
    ] {
        assert_eq!(
            t.submit(&ben, &request, until, &sig),
            Err(Error::WrongSigner)
        );
    }
    // Ben's signature under the thief's name.
    assert_eq!(
        t.submit(&thief, &mine, until, &sig),
        Err(Error::WrongSigner)
    );
    assert_eq!(t.r.destination(&ben.person(&t.env)), None);
    assert_eq!(t.r.destination(&thief.person(&t.env)), None);
}

#[test]
fn a_signature_is_good_for_one_registry_only() {
    let t = T::new();
    let ben = Wallet::new(1);
    let request = Request::Set(t.base(1));
    let until = NOW + 3_600;
    let sig = ben.personal_sign(&t.env, &t.text(&ben, &request, until));

    let other = RegistryClient::new(&t.env, &t.env.register(Registry, (COOLDOWN,)));
    assert_eq!(
        other.try_submit(&ben.address(&t.env), &request, &until, &sig),
        Err(Ok(Error::WrongSigner))
    );
}

#[test]
fn accepts_both_ways_of_writing_the_recovery_id_and_no_other() {
    let t = T::new();
    let ben = Wallet::new(1);
    let request = Request::Set(t.base(1));
    let until = NOW + 3_600;
    let sig = ben
        .personal_sign(&t.env, &t.text(&ben, &request, until))
        .to_array();
    let with = |v: u8| {
        let mut s = sig;
        s[64] = v;
        BytesN::from_array(&t.env, &s)
    };
    for bad in [2, 26, 29, 255] {
        assert_eq!(
            t.submit(&ben, &request, until, &with(bad)),
            Err(Error::BadSignature)
        );
    }
    assert_eq!(t.submit(&ben, &request, until, &with(sig[64] - 27)), Ok(()));
}

#[test]
fn garbage_signatures_change_nothing() {
    let t = T::new();
    let ben = Wallet::new(1);
    let request = Request::Set(t.base(1));
    for fill in [0u8, 1, 255] {
        let mut s = [fill; 65];
        s[64] = 27;
        let res = t.r.try_submit(
            &ben.address(&t.env),
            &request,
            &(NOW + 60),
            &BytesN::from_array(&t.env, &s),
        );
        assert!(res.is_err());
    }
    assert_eq!(t.r.destination(&ben.person(&t.env)), None);
}

/// The same 20 bytes cannot be reached through the Stellar functions, and a
/// Stellar account's entry cannot be reached with a signed text.
#[test]
fn stellar_and_ethereum_people_are_separate() {
    let t = T::new();
    t.env.mock_all_auths();
    let ben = Wallet::new(1);
    let ana = Address::generate(&t.env);
    t.r.set_destination(&ana, &t.base(1));
    assert_eq!(t.send(&ben, &Request::Set(t.base(2))), Ok(()));
    assert_eq!(t.r.destination(&Person::Stellar(ana)), Some(t.base(1)));
    assert_eq!(t.r.destination(&ben.person(&t.env)), Some(t.base(2)));
}

#[test]
fn the_text_says_what_will_happen() {
    let t = T::new();
    let ben = Wallet::new(1);
    let tail = std::format!(
        "\n\nSigning this is free and moves no money.\n\nRegistry: {}\nRequest number: 0\nValid until: 2026-12-24 18:30:00 UTC",
        t.r.address.to_string()
    );
    let expect = |request: &Request, what: &str| {
        assert_eq!(
            t.text(&ben, request, NOW + 3_600),
            std::format!("Rollcall payout request\n\n{what}{tail}")
        );
    };
    expect(
        &Request::Set(t.base(1)),
        "Pay me at: 0xab00000000000000000000000000000000000001\nOn: Base (CCTP domain 6)",
    );
    expect(
        &Request::Set(Destination::Stellar(String::from_str(&t.env, G_ADDR))),
        &std::format!("Pay me at: {G_ADDR}\nOn: Stellar"),
    );
    expect(
        &Request::Set(Destination::Cctp(
            4_294_967_295,
            BytesN::from_array(&t.env, &[0xcd; 32]),
        )),
        &std::format!(
            "Pay me at: 0x{}\nOn: another chain (CCTP domain 4294967295)",
            "cd".repeat(32)
        ),
    );
    expect(&Request::Cancel, "Cancel my pending payout change.");
    expect(
        &Request::Remove,
        "Delete my payout destination. Nobody can pay me through Rollcall until I set a new one.",
    );
}

#[test]
fn the_longest_text_fits_and_bad_requests_get_no_text() {
    let t = T::new();
    let owner = Wallet::new(1).address(&t.env);
    let longest = Request::Set(Destination::Stellar(String::from_str(&t.env, W_ADDR)));
    assert!(t.r.text_to_sign(&owner, &longest, &u64::MAX).len() < 400);

    let zero = Request::Set(Destination::Cctp(6, BytesN::from_array(&t.env, &[0; 32])));
    assert_eq!(
        t.r.try_text_to_sign(&owner, &zero, &NOW),
        Err(Ok(Error::ZeroRecipient))
    );
}

/// Dates are worked out in the contract; compare them with known ones.
#[test]
fn dates_are_right() {
    let t = T::new();
    let ben = Wallet::new(1);
    for (unix, date) in [
        (0, "1970-01-01 00:00:00"),
        (951_782_399, "2000-02-28 23:59:59"),
        (951_782_400, "2000-02-29 00:00:00"),
        (1_709_210_096, "2024-02-29 12:34:56"),
        (1_798_761_599, "2026-12-31 23:59:59"),
        (1_798_761_600, "2027-01-01 00:00:00"),
        (4_107_542_400, "2100-03-01 00:00:00"),
    ] {
        let text = t.text(&ben, &Request::Cancel, unix);
        assert!(
            text.ends_with(&std::format!("Valid until: {date} UTC")),
            "{text}"
        );
    }
}

/// `Person` and `Request` cross from other contracts and from clients, so their
/// encoding is part of the interface.
#[test]
fn a_person_is_a_tagged_value() {
    let env = Env::default();
    let p = Person::Evm(BytesN::from_array(&env, &[7; 20]));
    let raw: (soroban_sdk::Symbol, BytesN<20>) = {
        let v: Val = p.into_val(&env);
        soroban_sdk::FromVal::from_val(&env, &v)
    };
    assert_eq!(raw.0, soroban_sdk::Symbol::new(&env, "Evm"));
}
