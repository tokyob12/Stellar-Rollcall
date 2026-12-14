//! Minimal interfaces to Circle's CCTP contracts on Stellar, for tests only.
//! The wasm files in `testdata/` were fetched from testnet with
//! `stellar contract fetch`; the hashes pin those exact builds.

pub mod mt {
    pub const WASM: &[u8] = soroban_sdk::contractfile!(
        file = "../../testdata/message_transmitter.wasm",
        sha256 = "8927f7389410044b35b1d3d0d7d42ea4ed0677dea18cb1bd89be4a980566c614"
    );

    #[soroban_sdk::contracttype]
    #[derive(Debug, Clone, Eq, PartialEq)]
    pub struct MessageTransmitterV2ContractInitParams {
        pub admin: soroban_sdk::Address,
        pub attester_manager: soroban_sdk::Address,
        pub attesters: soroban_sdk::Vec<soroban_sdk::BytesN<20>>,
        pub local_domain: u32,
        pub max_message_body_size: u32,
        pub owner: soroban_sdk::Address,
        pub pauser: soroban_sdk::Address,
        pub rescuer: soroban_sdk::Address,
        pub signature_threshold: u32,
        pub version: u32,
    }
}

pub mod tmm {
    pub const WASM: &[u8] = soroban_sdk::contractfile!(
        file = "../../testdata/token_messenger_minter.wasm",
        sha256 = "a04c09f4bf064cfafb7e4e931752de15a216af1d59373bdd9d53908e7d29a9fe"
    );

    #[soroban_sdk::contracttype]
    #[derive(Debug, Clone, Eq, PartialEq)]
    pub struct TokenMessengerMinterV2ContractInitParams {
        pub admin: soroban_sdk::Address,
        pub denylister: soroban_sdk::Address,
        pub fee_recipient: soroban_sdk::Address,
        pub message_body_version: u32,
        pub message_transmitter: soroban_sdk::Address,
        pub min_fee_controller: soroban_sdk::Address,
        pub owner: soroban_sdk::Address,
        pub pauser: soroban_sdk::Address,
        pub remote_domains: soroban_sdk::Vec<u32>,
        pub remote_token_messengers: soroban_sdk::Vec<soroban_sdk::BytesN<32>>,
        pub rescuer: soroban_sdk::Address,
        pub token_controller: soroban_sdk::Address,
    }

    #[allow(dead_code)]
    #[soroban_sdk::contractclient(name = "Client")]
    pub trait TmmAdmin {
        fn set_token_decimal_config(
            env: soroban_sdk::Env,
            local_token: soroban_sdk::Address,
            local_decimals: u32,
            canonical_decimals: u32,
        );
        fn set_max_burn_amount_per_message(
            env: soroban_sdk::Env,
            local_token: soroban_sdk::Address,
            burn_limit_per_message: i128,
        );
    }
}
