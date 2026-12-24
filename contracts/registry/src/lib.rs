//! Rollcall Registry: a public directory of payout destinations.
//!
//! Every person signs, with their own key, where they want to be paid: a
//! Stellar address (G, M, C or W) or an address on another chain reachable
//! with Circle CCTP. Payers read the directory; they can never write to it.
//!
//! Two kinds of key can sign:
//!
//! - A Stellar account or contract signs a Stellar transaction.
//! - An Ethereum account (MetaMask and most other wallets) signs a short text.
//!   It costs nothing and needs no Stellar account. Anyone can hand the signed
//!   text to `submit`, which checks who signed it. See `message.rs`.
//!
//! The first destination takes effect at once. A change waits for a cooldown
//! so a stolen key or a social-engineering "please update my wallet" request
//! cannot quietly redirect a payment. The owner can cancel a pending change
//! during the cooldown, and every change is a public event.
//!
//! Nothing here extends storage lifetimes. An entry that nobody touched for a
//! while is archived, not lost: the network refuses to run a call that skips an
//! archived entry, and restores it as part of the next call that uses it. So a
//! caller pays only for the time the entry is used, whatever rent costs.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    IntoVal, MuxedAddress, String, TryFromVal, Val,
};

mod message;

/// Stellar's own CCTP domain. A CCTP destination must be another chain.
pub const STELLAR_DOMAIN: u32 = 27;
/// A signed text is good for at most this long.
pub const MAX_SIGNATURE_SECS: u64 = 86_400;

/// Whose destination it is: the key that signs for it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Person {
    /// A Stellar account or contract.
    Stellar(Address),
    /// An Ethereum account, the same on every EVM chain.
    Evm(BytesN<20>),
}

/// Where a person wants to receive USDC.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Destination {
    /// A Stellar strkey: G (account), M (muxed account), C (contract) or W
    /// (muxed contract, Protocol 30). Kept as text because muxed addresses
    /// cannot be stored as addresses.
    Stellar(String),
    /// A CCTP domain and the 32-byte mint recipient on that chain. EVM
    /// addresses are left-padded with zeros; Solana uses the USDC token account.
    Cctp(u32, BytesN<32>),
}

/// What an Ethereum account can ask for with a signed text.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Request {
    /// Same as `set_destination`.
    Set(Destination),
    /// Same as `cancel_change`.
    Cancel,
    /// Same as `remove`.
    Remove,
}

/// A requested change and the time it takes effect.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingChange {
    pub destination: Destination,
    pub effective_at: u64,
}

#[contracttype]
enum DataKey {
    Cooldown,
    Current(Person),
    Pending(Person),
    /// Set when an entry is deleted, so that coming back waits for the
    /// cooldown. Without it, delete-then-register would skip the wait.
    Removed(Person),
    /// How many signed texts this Ethereum account has used. The next text
    /// must carry this number, so no text works twice.
    Used(BytesN<20>),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidStellarAddress = 1,
    InvalidDomain = 2,
    ZeroRecipient = 3,
    NotRegistered = 4,
    NoPendingChange = 5,
    SameDestination = 6,
    /// The text's time is over, or further away than `MAX_SIGNATURE_SECS`.
    SignatureExpired = 7,
    BadSignature = 8,
    /// Someone else signed, or the signed text differs from this request.
    WrongSigner = 9,
}

#[contractevent(topics = ["destination_set"])]
pub struct DestinationSet {
    #[topic]
    pub person: Person,
    pub destination: Destination,
}

#[contractevent(topics = ["change_requested"])]
pub struct ChangeRequested {
    #[topic]
    pub person: Person,
    pub destination: Destination,
    pub effective_at: u64,
}

#[contractevent(topics = ["change_cancelled"])]
pub struct ChangeCancelled {
    #[topic]
    pub person: Person,
}

#[contractevent(topics = ["removed"])]
pub struct Removed {
    #[topic]
    pub person: Person,
}

#[contract]
pub struct Registry;

#[contractimpl]
impl Registry {
    /// `cooldown_secs` is fixed for the life of the registry. There is no admin.
    pub fn __constructor(env: Env, cooldown_secs: u64) {
        env.storage()
            .instance()
            .set(&DataKey::Cooldown, &cooldown_secs);
    }

    // ----- Stellar accounts and contracts -----

    /// Sets or changes `owner`'s destination. Only `owner` can sign this.
    ///
    /// The first destination is active at once. Later changes wait for the
    /// cooldown. Setting the current destination again cancels a pending change.
    pub fn set_destination(
        env: Env,
        owner: Address,
        destination: Destination,
    ) -> Result<(), Error> {
        owner.require_auth();
        set(&env, Person::Stellar(owner), destination)
    }

    /// Cancels a change that is still inside its cooldown.
    pub fn cancel_change(env: Env, owner: Address) -> Result<(), Error> {
        owner.require_auth();
        cancel(&env, Person::Stellar(owner))
    }

    /// Deletes `owner`'s entry. Payers will no longer find a destination.
    /// Registering again afterwards waits for the cooldown, like a change.
    pub fn remove(env: Env, owner: Address) -> Result<(), Error> {
        owner.require_auth();
        remove(&env, Person::Stellar(owner))
    }

    // ----- Ethereum accounts -----

    /// Carries out what `owner` asked for in a signed text. Anyone can submit
    /// it: the text, not the submitter, decides what happens.
    ///
    /// `signature` is what a wallet returns from `personal_sign` for the text
    /// that `text_to_sign` gives for the same arguments.
    pub fn submit(
        env: Env,
        owner: BytesN<20>,
        request: Request,
        valid_until: u64,
        signature: BytesN<65>,
    ) -> Result<(), Error> {
        let now = env.ledger().timestamp();
        if valid_until < now || valid_until - now > MAX_SIGNATURE_SECS {
            return Err(Error::SignatureExpired);
        }
        let used = used(&env, &owner);
        let text = checked_text(&env, &request, used, valid_until)?;
        if message::signer(&env, &text, &signature)? != owner {
            return Err(Error::WrongSigner);
        }
        put(&env, &DataKey::Used(owner.clone()), &(used + 1));
        let person = Person::Evm(owner);
        match request {
            Request::Set(destination) => set(&env, person, destination),
            Request::Cancel => cancel(&env, person),
            Request::Remove => remove(&env, person),
        }
    }

    /// The text `owner` has to sign for this request right now.
    pub fn text_to_sign(
        env: Env,
        owner: BytesN<20>,
        request: Request,
        valid_until: u64,
    ) -> Result<String, Error> {
        checked_text(&env, &request, used(&env, &owner), valid_until).map(String::from)
    }

    // ----- for payers and everyone else -----

    /// The destination in force right now, if any.
    pub fn destination(env: Env, person: Person) -> Option<Destination> {
        match pending(&env, &person) {
            Some(p) if env.ledger().timestamp() >= p.effective_at => Some(p.destination),
            _ => get(&env, &DataKey::Current(person)),
        }
    }

    /// A change that has not taken effect yet, if any.
    pub fn pending(env: Env, person: Person) -> Option<PendingChange> {
        pending(&env, &person).filter(|p| env.ledger().timestamp() < p.effective_at)
    }

    pub fn cooldown(env: Env) -> u64 {
        cooldown(&env)
    }
}

fn set(env: &Env, person: Person, destination: Destination) -> Result<(), Error> {
    validate(&destination)?;
    settle(env, &person);

    let current: Option<Destination> = get(env, &DataKey::Current(person.clone()));
    match current {
        None if !has(env, &DataKey::Removed(person.clone())) => {
            put(env, &DataKey::Current(person.clone()), &destination);
            DestinationSet {
                person,
                destination,
            }
            .publish(env);
        }
        Some(current) if current == destination => {
            let pending = DataKey::Pending(person.clone());
            if !has(env, &pending) {
                return Err(Error::SameDestination);
            }
            delete(env, &pending);
            ChangeCancelled { person }.publish(env);
        }
        _ => {
            let effective_at = env.ledger().timestamp() + cooldown(env);
            let change = PendingChange {
                destination: destination.clone(),
                effective_at,
            };
            put(env, &DataKey::Pending(person.clone()), &change);
            ChangeRequested {
                person,
                destination,
                effective_at,
            }
            .publish(env);
        }
    }
    Ok(())
}

fn cancel(env: &Env, person: Person) -> Result<(), Error> {
    settle(env, &person);
    let key = DataKey::Pending(person.clone());
    if !has(env, &key) {
        return Err(Error::NoPendingChange);
    }
    delete(env, &key);
    ChangeCancelled { person }.publish(env);
    Ok(())
}

fn remove(env: &Env, person: Person) -> Result<(), Error> {
    settle(env, &person);
    let current = DataKey::Current(person.clone());
    if !has(env, &current) {
        return Err(Error::NotRegistered);
    }
    delete(env, &current);
    delete(env, &DataKey::Pending(person.clone()));
    put(env, &DataKey::Removed(person.clone()), &true);
    Removed { person }.publish(env);
    Ok(())
}

/// Makes a pending change current once its cooldown has passed.
fn settle(env: &Env, person: &Person) {
    if let Some(p) = pending(env, person) {
        if env.ledger().timestamp() >= p.effective_at {
            put(env, &DataKey::Current(person.clone()), &p.destination);
            delete(env, &DataKey::Pending(person.clone()));
            delete(env, &DataKey::Removed(person.clone()));
            DestinationSet {
                person: person.clone(),
                destination: p.destination,
            }
            .publish(env);
        }
    }
}

fn checked_text(
    env: &Env,
    request: &Request,
    number: u32,
    valid_until: u64,
) -> Result<soroban_sdk::Bytes, Error> {
    if let Request::Set(destination) = request {
        validate(destination)?;
    }
    Ok(message::text(env, request, number, valid_until))
}

fn validate(destination: &Destination) -> Result<(), Error> {
    match destination {
        Destination::Stellar(strkey) => {
            // A strkey is 56 (G, C) or 69 (M, W) characters.
            let len = strkey.len();
            if len != 56 && len != 69 {
                return Err(Error::InvalidStellarAddress);
            }
            // The host rejects anything that is not a valid G, M, C or W strkey.
            let _ = MuxedAddress::from_string(strkey);
        }
        Destination::Cctp(domain, recipient) => {
            if *domain == STELLAR_DOMAIN {
                return Err(Error::InvalidDomain);
            }
            if recipient.to_array() == [0u8; 32] {
                return Err(Error::ZeroRecipient);
            }
        }
    }
    Ok(())
}

fn cooldown(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::Cooldown)
        .unwrap_or(0)
}

fn pending(env: &Env, person: &Person) -> Option<PendingChange> {
    get(env, &DataKey::Pending(person.clone()))
}

fn used(env: &Env, owner: &BytesN<20>) -> u32 {
    get(env, &DataKey::Used(owner.clone())).unwrap_or(0)
}

fn get<V: TryFromVal<Env, Val>>(env: &Env, key: &DataKey) -> Option<V> {
    env.storage().persistent().get(key)
}

fn has(env: &Env, key: &DataKey) -> bool {
    env.storage().persistent().has(key)
}

fn put<V: IntoVal<Env, Val>>(env: &Env, key: &DataKey, value: &V) {
    env.storage().persistent().set(key, value);
}

fn delete(env: &Env, key: &DataKey) {
    env.storage().persistent().remove(key);
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_random;
#[cfg(test)]
mod test_signed;
