# Rollcall

**Pay anyone, on any chain, from one Stellar treasury.**

A company, DAO or grant program keeps its USDC on Stellar. Each person it pays
signs, once, where they want their money: a Stellar address or an address on
Base, Arbitrum, Ethereum, OP, Avalanche, Polygon or Unichain. A payout run is
approved by several people and executed in one Stellar transaction. Stellar
recipients get a USDC transfer. Everyone else gets native USDC minted on their
chain through Circle CCTP, with Circle's Forwarding Service submitting the mint,
so nobody needs gas on the destination chain.

> Status: work in progress for Stellar Hacks: Full Orbit. The contracts, tests
> and a testnet end-to-end payout are done. The web app is next. Testnet only.

## Verified on testnet

One `execute` call paid four lines across three chains
([Stellar tx](https://stellar.expert/explorer/testnet/tx/3fcf3cbea968be893ca53449df531ff0bb83144f80d374b7eeb67b21a4dfa0e8)):

| Line | Destination | Result |
|---|---|---|
| 25 USDC | Stellar account | Paid |
| 10 USDC | Base Sepolia `0x6f49…4b10` | Minted, [Base tx](https://sepolia.basescan.org/tx/0x1ea5ceb7eec33ecedaa6e3bbbbb2e22c42676ad25e84929cee8ce53e16076121) |
| 7.5 USDC | Arbitrum Sepolia `0xb529…56cb` | Minted, [Arbitrum tx](https://sepolia.arbiscan.io/tx/0xc4c3d920f9c93ad1482c7508dd21142a14c9b244476075644acb437ca9f69c17) |
| 3 USDC | Stellar account with no USDC trustline | Failed alone; nothing sent, the other lines still paid |

Contracts: Registry `CDV2VBGT2MZBPDC6ML7G7RJHLSU52JWKKWP6TOMP7MMMSAWNC4JGCARA`,
Treasury `CBSTCLQ6WWS5T3NJJEC6AVJ6UDBONUOW6AP46QH6QNQNSHUI5N3OVWVD`
(see [`deployments/testnet.json`](deployments/testnet.json)).

## How it works

Two Soroban contracts:

**Registry** (`contracts/registry`): a public directory with no admin. A person
calls `set_destination` with their own key. Payers can read it and never write
it. The first destination is active at once. A change waits for a cooldown
(10 minutes on the testnet demo, a day or more in production), shows up as a
public event, and can be cancelled by the owner. A stolen key or a "please pay
my new wallet" email cannot quietly redirect money.

**Treasury** (`contracts/treasury`): one per organization.

1. `propose(proposer, reference, payments)`: an approver lists recipients and
   amounts. The treasury looks up each destination in the Registry and freezes
   it into the run, so approvers sign off on exactly where money goes.
2. `approve(approver, run_id)`: until the threshold is met. Removing an approver
   removes their approval from runs that have not started.
3. `execute(run_id, max_lines)`: anyone can call it once approved. Large runs
   can be split across transactions.
   - A Stellar line (G, M, C or W address) is a USDC transfer.
   - Any other chain is a CCTP `deposit_for_burn_with_hook` with Circle's
     forwarding hook. The treasury burns `amount + fee budget`; Circle keeps the
     fee and mints `amount` on the destination chain.
   - If a recipient's destination changed after approval, the line is **Held**.
   - If a transfer or burn is refused, the line is **Failed** and the rest of
     the run still pays.

Limits: per-run cap, rolling 24-hour limit, runs expire after 7 days, any
approver can pause, only the admin can resume. The admin cannot move funds;
every outflow is an approved run.

## Run it

Needs Rust with the `wasm32v1-none` target, Stellar CLI 30.0.1+, Node 22+, `jq`.

```bash
cargo test                       # 35 tests; treasury tests run against Circle's real CCTP wasm
./scripts/deploy-testnet.sh      # fresh keys, deploy, buy test USDC on the DEX, fund the treasury
./scripts/demo-payout.sh         # register 4 recipients, propose, approve, execute, follow the mints
```

`demo-payout.sh` writes `deployments/demo-run.json` with the Stellar transaction
and each destination-chain transaction from Circle's attestation API.

## What is not done yet

- Web app (recipient sign-up, run builder, live run tracker)
- Solana destinations (needs the recipient's USDC token account)
- Manual mint fallback when Circle's forwarder cannot deliver
- Fuzz tests and a written threat model

## License

MIT
