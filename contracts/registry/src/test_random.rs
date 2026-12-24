//! Random histories, checked against the one promise that matters: a new
//! destination is in force only if its owner signed it at least a cooldown
//! ago and never took it back. The very first destination is the exception.

extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use std::vec::Vec;

const COOLDOWN: u64 = 1_000;

/// A small random generator with a fixed seed, so a failure repeats.
struct Rng(u64);
impl Rng {
    fn below(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

/// Everything one person ever signed, in order.
#[derive(Default)]
struct History {
    first: Option<u8>,
    /// (destination, signed at, taken back or replaced at)
    asked: Vec<(u8, u64, Option<u64>)>,
}

impl History {
    fn take_back(&mut self, now: u64) {
        if let Some(last) = self.asked.last_mut() {
            last.2.get_or_insert(now);
        }
    }

    fn may_be_paid_at(&self, d: u8, now: u64) -> bool {
        self.first == Some(d)
            || self.asked.iter().any(|&(to, signed, back)| {
                let ripe = signed + COOLDOWN;
                to == d && ripe <= now && back.is_none_or(|b| b >= ripe)
            })
    }
}

#[test]
fn no_history_lets_a_change_skip_the_cooldown() {
    let mut rng = Rng(0x9e37_79b9_7f4a_7c15);
    let (mut paid, mut waiting) = (0, 0);
    for _ in 0..60 {
        let env = Env::default();
        env.mock_all_auths();
        env.cost_estimate().budget().reset_unlimited();
        let mut now = 1_000_000;
        env.ledger().set_timestamp(now);
        let r = RegistryClient::new(&env, &env.register(Registry, (COOLDOWN,)));
        let to = |d: u8| Destination::Cctp(6, BytesN::from_array(&env, &[d; 32]));
        let people = [Address::generate(&env), Address::generate(&env)];
        let mut histories = [History::default(), History::default()];

        for _ in 0..40 {
            let who = rng.below(2) as usize;
            let (owner, h) = (&people[who], &mut histories[who]);
            match rng.below(6) {
                0..=2 => {
                    let d = 1 + rng.below(4) as u8;
                    if r.try_set_destination(owner, &to(d)).is_ok() {
                        h.take_back(now);
                        if h.first.is_none() {
                            h.first = Some(d);
                        } else {
                            h.asked.push((d, now, None));
                        }
                    }
                }
                3 => {
                    if r.try_cancel_change(owner).is_ok() {
                        h.take_back(now);
                    }
                }
                4 => {
                    if r.try_remove(owner).is_ok() {
                        h.take_back(now);
                    }
                }
                _ => {
                    now += [1, COOLDOWN / 3, COOLDOWN - 1, COOLDOWN][rng.below(4) as usize];
                    env.ledger().set_timestamp(now);
                }
            }
            for (owner, h) in people.iter().zip(&histories) {
                let person = Person::Stellar(owner.clone());
                if let Some(Destination::Cctp(_, d)) = r.destination(&person) {
                    let d = d.to_array()[0];
                    assert!(h.may_be_paid_at(d, now), "{d} at {now}: {:?}", h.asked);
                    paid += 1;
                }
                if let Some(p) = r.pending(&person) {
                    assert!(p.effective_at > now && p.effective_at <= now + COOLDOWN);
                    waiting += 1;
                }
            }
        }
    }
    // The histories really did reach both states, many times.
    assert!(paid > 500 && waiting > 500, "{paid} {waiting}");
}
