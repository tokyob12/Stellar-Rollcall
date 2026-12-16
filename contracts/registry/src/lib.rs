//! Rollcall Registry: a public directory of payout destinations.
//!
//! Every person signs, with their own Stellar key, where they want to be paid:
//! a Stellar address (G, M, C or W) or an address on another chain reachable
//! with Circle CCTP. Payers read the directory; they can never write to it.
//!
//! The first destination takes effect at once. A change waits for a cooldown
//! so a stolen key or a social-engineering "please update my wallet" request
//! cannot quietly redirect a payment. The owner can cancel a pending change
//! during the cooldown, and every change is a public event.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    MuxedAddress, String,
};

/// Stellar's own CCTP domain. A CCTP destination must be another chain.
pub const STELLAR_DOMAIN: u32 = 27;

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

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
    Current(Address),
    Pending(Address),
    /// Set when an entry is deleted, so that coming back waits for the
    /// cooldown. Without it, delete-then-register would skip the wait.
    Removed(Address),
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
}

#[contractevent(topics = ["destination_set"])]
pub struct DestinationSet {
    #[topic]
    pub owner: Address,
    pub destination: Destination,
}

#[contractevent(topics = ["change_requested"])]
pub struct ChangeRequested {
    #[topic]
    pub owner: Address,
    pub destination: Destination,
    pub effective_at: u64,
}

#[contractevent(topics = ["change_cancelled"])]
pub struct ChangeCancelled {
    #[topic]
    pub owner: Address,
}

#[contractevent(topics = ["removed"])]
pub struct Removed {
    #[topic]
    pub owner: Address,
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
        validate(&destination)?;
        settle(&env, &owner);

        let current: Option<Destination> = get(&env, &DataKey::Current(owner.clone()));
        let has_pending = env
            .storage()
            .persistent()
            .has(&DataKey::Pending(owner.clone()));
        let was_removed = env
            .storage()
            .persistent()
            .has(&DataKey::Removed(owner.clone()));
        match current {
            None if !was_removed => {
                put(&env, &DataKey::Current(owner.clone()), &destination);
                DestinationSet { owner, destination }.publish(&env);
            }
            Some(current) if current == destination => {
                if !has_pending {
                    return Err(Error::SameDestination);
                }
                env.storage()
                    .persistent()
                    .remove(&DataKey::Pending(owner.clone()));
                ChangeCancelled { owner }.publish(&env);
            }
            _ => {
                let effective_at = env.ledger().timestamp() + cooldown(&env);
                let change = PendingChange {
                    destination: destination.clone(),
                    effective_at,
                };
                put(&env, &DataKey::Pending(owner.clone()), &change);
                ChangeRequested {
                    owner,
                    destination,
                    effective_at,
                }
                .publish(&env);
            }
        }
        Ok(())
    }

    /// Cancels a change that is still inside its cooldown.
    pub fn cancel_change(env: Env, owner: Address) -> Result<(), Error> {
        owner.require_auth();
        settle(&env, &owner);
        let key = DataKey::Pending(owner.clone());
        if !env.storage().persistent().has(&key) {
            return Err(Error::NoPendingChange);
        }
        env.storage().persistent().remove(&key);
        ChangeCancelled { owner }.publish(&env);
        Ok(())
    }

    /// Deletes `owner`'s entry. Payers will no longer find a destination.
    /// Registering again afterwards waits for the cooldown, like a change.
    pub fn remove(env: Env, owner: Address) -> Result<(), Error> {
        owner.require_auth();
        settle(&env, &owner);
        let current = DataKey::Current(owner.clone());
        if !env.storage().persistent().has(&current) {
            return Err(Error::NotRegistered);
        }
        env.storage().persistent().remove(&current);
        env.storage()
            .persistent()
            .remove(&DataKey::Pending(owner.clone()));
        put(&env, &DataKey::Removed(owner.clone()), &true);
        Removed { owner }.publish(&env);
        Ok(())
    }

    /// The destination in force right now, if any.
    pub fn destination(env: Env, owner: Address) -> Option<Destination> {
        match pending(&env, &owner) {
            Some(p) if env.ledger().timestamp() >= p.effective_at => Some(p.destination),
            _ => get(&env, &DataKey::Current(owner)),
        }
    }

    /// A change that has not taken effect yet, if any.
    pub fn pending(env: Env, owner: Address) -> Option<PendingChange> {
        pending(&env, &owner).filter(|p| env.ledger().timestamp() < p.effective_at)
    }

    pub fn cooldown(env: Env) -> u64 {
        cooldown(&env)
    }

    /// Anyone can keep an entry alive.
    pub fn extend_ttl(env: Env, owner: Address) {
        for key in [
            DataKey::Current(owner.clone()),
            DataKey::Pending(owner.clone()),
            DataKey::Removed(owner),
        ] {
            if env.storage().persistent().has(&key) {
                env.storage()
                    .persistent()
                    .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
            }
        }
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }
}

fn cooldown(env: &Env) -> u64 {
    env.storage()
        .instance()
        .get(&DataKey::Cooldown)
        .unwrap_or(0)
}

fn pending(env: &Env, owner: &Address) -> Option<PendingChange> {
    get(env, &DataKey::Pending(owner.clone()))
}

fn get<V: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey) -> Option<V> {
    env.storage().persistent().get(key)
}

fn put<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey, value: &V) {
    env.storage().persistent().set(key, value);
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

/// Makes a pending change current once its cooldown has passed.
fn settle(env: &Env, owner: &Address) {
    if let Some(p) = pending(env, owner) {
        if env.ledger().timestamp() >= p.effective_at {
            put(env, &DataKey::Current(owner.clone()), &p.destination);
            env.storage()
                .persistent()
                .remove(&DataKey::Pending(owner.clone()));
            env.storage()
                .persistent()
                .remove(&DataKey::Removed(owner.clone()));
            DestinationSet {
                owner: owner.clone(),
                destination: p.destination,
            }
            .publish(env);
        }
    }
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

mod test;
