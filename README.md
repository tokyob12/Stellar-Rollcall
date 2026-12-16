# Rollcall

**Pay the whole team at once. Everyone picks their own chain.**

A company, DAO or grant program keeps its USDC on Stellar. Each person it pays
signs, once, where they want their money: Stellar, Base, Arbitrum, Ethereum, OP,
Avalanche, Polygon or Unichain. Finance lists names and amounts, approvers sign,
and one run pays everybody. People on other chains receive native USDC through
Circle CCTP and need no gas there.

Nobody but the recipient can say where the money goes, and a stolen key cannot
quietly redirect a salary.

## How to run

```bash
./scripts/start.sh
```

Needs Node 22.12+. No wallet, keys or environment variables. Open
http://localhost:5199 and choose **Run a test payroll**. In about a minute and a
half you open a company with its own treasury contract, register three people on
three chains, approve a payroll, try to steal one person's pay, and watch the
rest land. Every step is a real testnet transaction, and the final balances are
read from Base and Arbitrum themselves.

## Verified on testnet

One `execute` call paid three lines on three chains and refused a fourth
([Stellar tx](https://stellar.expert/explorer/testnet/tx/8ebf7619e4c6dac1c10a9aea47d8978bad6372576aba8d1c67535e00dbca309e)):

| Line | Destination | Result |
|---|---|---|
| 25 USDC | Stellar account | Paid |
| 10 USDC | Base Sepolia | Minted, [Base tx](https://sepolia.basescan.org/tx/0xa3df6c88f16dd97a706045f792dadcbf524d3c40429800f89f4c30ccc0f29b4a) |
| 7.5 USDC | Arbitrum Sepolia | Minted, [Arbitrum tx](https://sepolia.arbiscan.io/tx/0x8dc4002aae65dd07209794a403029d8db7b6eb2e084e96ac84106f517f53e4e0) |
| 3 USDC | Stellar account with no USDC trustline | Failed alone; nothing sent |

A second run paid 1 USDC to a new address on each of the seven other chains, and the
test read the balances back from those chains
([1](https://stellar.expert/explorer/testnet/tx/92a587bde323150aa6d4c8104e6bcc6777d0ffb9726efd103c2a99507affd4ab),
[2](https://stellar.expert/explorer/testnet/tx/407e94b6116a48c61eae003fd95211ee1dd6977336d3fd1a752168240feb6802)):
[Base](https://sepolia.basescan.org/tx/0x4bb588414aa039832509e3f963d984da92baf28c28bed77440b945386f910aab),
[Arbitrum](https://sepolia.arbiscan.io/tx/0x3c88e9fee51865feaf8ff107af006bcec3ad2a371691c0f513a3b527fe465618),
[Ethereum](https://sepolia.etherscan.io/tx/0xd39cde2b7edf833ada5c5d4304c59113399388752d5a326526c049e69432e024),
[OP](https://sepolia-optimism.etherscan.io/tx/0xc877caf8b03678e443b13386daed0fe056d3ed620cec7d81f8e602648e99b0cf),
[Polygon](https://amoy.polygonscan.com/tx/0xe2a230bbb6d32a5562087941e2ea258404d08f767755ec1f63324572e0ac8662),
[Avalanche](https://testnet.snowtrace.io/tx/0x09d417b3b49d9af646fbc232d3a78c9d4ba9431728e77bb5614977773e1439cb),
[Unichain](https://sepolia.uniscan.xyz/tx/0xbfe3f6f07c66ac2902db6c5b514c57fda69bf06284037b6cf0251df6a51fa0ce).

Contracts: Registry `CADU4FUXCKCMYXF45UHZ3RHUAQR7MTU6ZFV2ZGFLO5L4N5JRKZFJ5QHO`,
Treasury `CBZRWRBXS5HVN5CA5BBEF4H3QLQKXD4DDCI43I6676WZKES67DZZ6DH3`
(see [`deployments/testnet.json`](deployments/testnet.json)).

## How it works

Two Soroban contracts:

**Registry** (`contracts/registry`): a public directory with no admin. A person
calls `set_destination` with their own key. Payers can read it and never write
it. The first destination is active at once. A change waits for a cooldown
(10 minutes on the testnet demo, a day or more in production), shows up as a
public event, and can be cancelled by the owner. Deleting the entry and registering
again waits for the same cooldown.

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

Limits: per-run cap, 24-hour limit, runs expire after 7 days, any approver can
pause, only the admin can resume. Money leaves only through an approved run, but
the admin can change approvers, limits and code, so it should be a multisig.

Full list of attacks, defenses and tests: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

**How big a run can be.** Up to 40 people. Stellar allows 16,384 bytes of
contract events per transaction; on testnet that came to 7 cross-chain lines or
24 Stellar lines in one transaction. The app splits larger runs by itself.

## Tests and tools

```bash
cargo test                            # 37 tests; the treasury runs against Circle's real CCTP wasm
npm --prefix web ci
npm --prefix web test                 # 14 unit tests
npm --prefix web run test:testnet     # the whole flow, theft included, and a payout to every chain, on live testnet
```

To deploy your own contracts (Rust with `wasm32v1-none`, Stellar CLI 30.0.1+, jq):

```bash
./scripts/deploy-testnet.sh           # fresh keys, deploy, buy test USDC on the DEX, fund the treasury
./scripts/demo-payout.sh              # a run from the command line, followed until it lands
```

## What is not done yet

- Testnet only, not audited.
- The test company's keys are made in the browser and kept in its local storage.
  They are throwaway testnet keys. Wallets connect through Stellar Wallets Kit;
  that path opens the wallet picker but has not been tested end to end with a
  real wallet extension.
- `npm ci` reports known vulnerabilities in packages that Stellar Wallets Kit pulls in for
  wallets Rollcall does not offer (Hot Wallet, WalletConnect, Ledger). The affected `elliptic`,
  `zod`, `uuid` and `stream-json` packages are not in the built app.
- If Circle's delivery is late the app offers to submit the mint from your own
  EVM wallet. The call is checked against Circle's contract; it has not been
  needed for a real stuck transfer.
- No Solana destinations. No fuzz tests. No delay on admin changes.

## License

MIT
