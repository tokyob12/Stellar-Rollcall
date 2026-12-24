//! The text an Ethereum account signs, and who signed it.
//!
//! Wallets show this text as it is, so it says in plain English what will
//! happen. The registry never receives the text. It rebuilds it from the
//! request, so a signature is good only for the exact request its owner read.

use soroban_sdk::{Bytes, BytesN, Env, String};

use crate::{Destination, Error, Request};

/// Room for the longest text, a muxed Stellar destination, with space to spare.
const MAX_LEN: usize = 512;

/// The text of a request, exactly as the wallet shows it.
pub fn text(env: &Env, request: &Request, number: u32, valid_until: u64) -> Bytes {
    let mut t = Text::new();
    t.str("Rollcall payout request\n\n");
    match request {
        Request::Set(destination) => {
            t.str("Pay me at: ");
            match destination {
                Destination::Stellar(strkey) => t.string(strkey).str("\nOn: Stellar"),
                Destination::Cctp(domain, recipient) => {
                    // An EVM address is 20 bytes behind 12 zeros.
                    let r = recipient.to_array();
                    t.hex(if r[..12] == [0; 12] { &r[12..] } else { &r })
                        .str("\nOn: ")
                        .str(chain_name(*domain))
                        .str(" (CCTP domain ")
                        .number(u64::from(*domain), 1)
                        .str(")")
                }
            }
        }
        Request::Cancel => t.str("Cancel my pending payout change."),
        Request::Remove => t.str(
            "Delete my payout destination. Nobody can pay me through Rollcall until I set a new one.",
        ),
    };
    t.str("\n\nSigning this is free and moves no money.\n\nRegistry: ")
        .string(&env.current_contract_address().to_string())
        .str("\nRequest number: ")
        .number(u64::from(number), 1)
        .str("\nValid until: ")
        .time(valid_until);
    t.bytes(env)
}

/// The Ethereum account that signed `text` with `personal_sign` (EIP-191).
pub fn signer(env: &Env, text: &Bytes, signature: &BytesN<65>) -> Result<BytesN<20>, Error> {
    let mut signed = Text::new()
        .str("\x19Ethereum Signed Message:\n")
        .number(u64::from(text.len()), 1)
        .bytes(env);
    signed.append(text);
    let hash = env.crypto().keccak256(&signed);

    // r and s, then the recovery id: 27 or 28 from most wallets, 0 or 1 from some.
    let signature = signature.to_array();
    let recovery_id = match signature[64] {
        0 | 27 => 0,
        1 | 28 => 1,
        _ => return Err(Error::BadSignature),
    };
    let mut rs = [0; 64];
    rs.copy_from_slice(&signature[..64]);
    let key = env
        .crypto()
        .secp256k1_recover(&hash, &BytesN::from_array(env, &rs), recovery_id)
        .to_array();

    // An address is the end of the public key's hash, without the key's 0x04 prefix.
    let hash = env
        .crypto()
        .keccak256(&Bytes::from_slice(env, &key[1..]))
        .to_array();
    let mut address = [0; 20];
    address.copy_from_slice(&hash[12..]);
    Ok(BytesN::from_array(env, &address))
}

fn chain_name(domain: u32) -> &'static str {
    match domain {
        0 => "Ethereum",
        1 => "Avalanche",
        2 => "OP Mainnet",
        3 => "Arbitrum",
        5 => "Solana",
        6 => "Base",
        7 => "Polygon",
        10 => "Unichain",
        _ => "another chain",
    }
}

/// Text built in the contract's own memory, so that it costs few host calls.
struct Text {
    buf: [u8; MAX_LEN],
    len: usize,
}

impl Text {
    fn new() -> Self {
        Text {
            buf: [0; MAX_LEN],
            len: 0,
        }
    }

    fn raw(&mut self, bytes: &[u8]) -> &mut Self {
        let end = self.len + bytes.len();
        self.buf[self.len..end].copy_from_slice(bytes);
        self.len = end;
        self
    }

    fn str(&mut self, s: &str) -> &mut Self {
        self.raw(s.as_bytes())
    }

    fn string(&mut self, s: &String) -> &mut Self {
        let end = self.len + s.len() as usize;
        s.copy_into_slice(&mut self.buf[self.len..end]);
        self.len = end;
        self
    }

    fn hex(&mut self, bytes: &[u8]) -> &mut Self {
        const DIGITS: &[u8; 16] = b"0123456789abcdef";
        self.str("0x");
        for b in bytes {
            self.raw(&[DIGITS[usize::from(b >> 4)], DIGITS[usize::from(b & 15)]]);
        }
        self
    }

    /// `n` in decimal, with zeros in front up to `width` digits.
    fn number(&mut self, mut n: u64, width: usize) -> &mut Self {
        let mut digits = [b'0'; 20];
        let mut at = digits.len();
        while n > 0 {
            at -= 1;
            digits[at] = b'0' + (n % 10) as u8;
            n /= 10;
        }
        self.raw(&digits[at.min(digits.len() - width)..])
    }

    /// Unix seconds as "2026-12-24 18:05:00 UTC".
    fn time(&mut self, t: u64) -> &mut Self {
        // Days since 1970 to a date, by Howard Hinnant's civil_from_days.
        let days = t / 86_400 + 719_468;
        let day_of_era = days % 146_097;
        let year_of_era =
            (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
        let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
        let m = (5 * day_of_year + 2) / 153; // 0 is March
        let day = day_of_year - (153 * m + 2) / 5 + 1;
        let month = if m < 10 { m + 3 } else { m - 9 };
        let year = year_of_era + days / 146_097 * 400 + u64::from(month <= 2);
        self.number(year, 4)
            .str("-")
            .number(month, 2)
            .str("-")
            .number(day, 2)
            .str(" ")
            .number(t / 3_600 % 24, 2)
            .str(":")
            .number(t / 60 % 60, 2)
            .str(":")
            .number(t % 60, 2)
            .str(" UTC")
    }

    fn bytes(&self, env: &Env) -> Bytes {
        Bytes::from_slice(env, &self.buf[..self.len])
    }
}
