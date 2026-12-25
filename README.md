# Rollcall

**Pay the whole team at once. Everyone picks their own chain.**

[![The home page of Rollcall: a demo payroll that paid people on Stellar, Base and Arbitrum](docs/home.png)](https://tokyob12.github.io/Stellar-Rollcall/)

A company, DAO or grant program keeps its USDC on Stellar. Each person it pays
signs, once, where they want their money: Stellar, Base, Arbitrum, Ethereum, OP,
Avalanche, Polygon or Unichain. Finance lists names and amounts, approvers sign,
and one run pays everybody.

- **Only the recipient can say where their money goes.** Payers have no address
  to type, so there is none to get wrong or to be tricked into changing.
- **MetaMask is enough to join.** Someone who has never used Stellar signs a short
  text for free. The contract on Stellar checks the signature itself.
- **A stolen key is not enough to steal.** Changes wait out a cooldown in public,
  both for a person's destination and for everything the treasury's admin controls.

People on other chains receive native USDC through Circle CCTP and need no gas there.

## How to run

**In the browser:** https://tokyob12.github.io/Stellar-Rollcall/

**On your machine,** with Node 22.12+:

```bash
./scripts/start.sh      # then open http://localhost:5199
```

Neither needs a wallet, keys or environment variables. Choose **Run a test payroll**.
In about two minutes you open a company with its own treasury contract, register three
people on three chains, approve a payroll, try to steal from it, and watch the money
land. Every step is a real testnet transaction, and the final balances are read from
Base and Arbitrum themselves.

With MetaMask in your browser, choose **Play Ben yourself** in step 2: sign his text, and
his 35 test USDC arrive in your own wallet on Base Sepolia. Signing is free.

## Verified on testnet

One `execute` call paid three lines on three chains and refused a fourth
([Stellar tx](https://stellar.expert/explorer/testnet/tx/3822c6198ac05c9097cd5c76fb999d0ee7cf5c710b1e2cc62c191e49eb072106)):

| Person | Signed with | Destination | Result |
|---|---|---|---|
| Alice, 25 USDC | Stellar account | Stellar | Paid |
| Bob, 10 USDC | Ethereum key, no Stellar account | Base Sepolia | Minted, [Base tx](https://sepolia.basescan.org/tx/0xe3713ef93cc5ae62c8e7deff5f145b25c6ae64e2135027356704f40ed417460a) |
| Carol, 7.5 USDC | Stellar account | Arbitrum Sepolia | Minted, [Arbitrum tx](https://sepolia.arbiscan.io/tx/0x349954b8bb6df760137d3984771607057236173ce1a9457e2915420afe8c2425) |
| Dave, 3 USDC | Stellar account | Stellar account with no USDC trustline | Failed alone; nothing sent |

Another run paid 1 USDC to a new Ethereum account on each of the seven other chains,
and the test read the balances back from those chains
([1](https://stellar.expert/explorer/testnet/tx/ebabcc99fee25a2277af81d7705408962cd285b6dc50b33acd2438486867f64d),
[2](https://stellar.expert/explorer/testnet/tx/79caf96f00c89d3ab6676b2777cc1e5bda8eef175479ccb78c0a8e4fb022c7a2)):
[Base](https://sepolia.basescan.org/tx/0x9c05f55f5b6cd840601d4c70295118b1b1f1d668eed3755554c329b39fe0fb44),
[Arbitrum](https://sepolia.arbiscan.io/tx/0xe223e523aaf10d821f6bf726735a32c302487171804ed2427a629118a9731198),
[Ethereum](https://sepolia.etherscan.io/tx/0xde9f18c63f030a1143cddce1c09fa66754fcd4ad01a8c31f2473e82ba49d2dc5),
[OP](https://sepolia-optimism.etherscan.io/tx/0x393c46f559e0ee4be63e78ad67ef387a9ccc3d44bd3979ee52e91d13cde3ebb0),
[Polygon](https://amoy.polygonscan.com/tx/0x08d1afc5993ca4bb01080433d4134272bb8280fd6f9331ee1e2434710fb62b89),
[Avalanche](https://testnet.snowtrace.io/tx/0x4d9d08c0d526a9dcd2da7f8a61051dcbc74b8cadb3313bc5616393d655a30a92),
[Unichain](https://sepolia.uniscan.xyz/tx/0x10f7e63df295783f8e64b8284021ffeae14b9d4c7a85d60dc407348d8187b0e3).

Contracts: Registry `CA3TKIKJOV3UBFNJPLAQLUVMPKNXBGYBQAHWNRZZ7K6GX5SAIHD335JV`,
Treasury `CAN3FKGT4FPYAFC26QFUJBK2TFQ4PGGF6YYRROML32WK64LDEEQVWCZ4`
(see [`deployments/testnet.json`](deployments/testnet.json)).

## Why

Teams that pay in USDC are spread over chains. Someone in finance keeps a
spreadsheet of wallet addresses, bridges funds to each chain, and pays one network
at a time. The spreadsheet is the weak point: anyone who can get a row changed gets
the salary.

That is an old fraud with a name, payroll diversion. The FBI
[describes it](https://www.ic3.gov/PSA/2019/PSA190910) as spoofed emails that seem to
come from employees and ask payroll to update their account. It belongs to business
email compromise, which cost
[close to $2.8 billion in reported losses in 2024](https://www.nacha.org/news/fbis-ic3-finds-almost-85-billion-lost-business-email-compromise-last-three-years).
A bank can sometimes recall a transfer. A USDC payment is final.

Rollcall is for whoever pays the same people again and again: remote teams, DAOs
paying contributors, grant and hackathon programs paying winners. Payroll in stablecoins
came to an estimated
[$40.9 billion from January to September 2026](https://www.deel.com/blog/stablecoin-market-trends/)
(Allium, quoted by Deel), and in Pantera's 2024 survey USDC made up
[63% of the salaries paid in crypto](https://panteracapital.com/blockchain-compensation-survey-2024/).
People do not agree on one chain either. Rise, a payroll company that pays on Arbitrum,
[also supports](https://www.riseworks.io/blog/q3-2026-stablecoin-trends-report) Ethereum,
Optimism, Base and Polygon for workers who prefer them.

## How it works

Two Soroban contracts:

**Registry** (`contracts/registry`): a public directory with no admin. It holds one
destination per person, and a person is whoever holds the key:

- A Stellar account calls `set_destination`.
- An Ethereum account signs a text with `personal_sign`, and anyone can hand it to
  `submit`. The contract never receives the text. It writes the text itself from the
  request and recovers the signer from it, so a signature is good only for the exact
  words its owner read. This is what Bob signed:

  ```
  Rollcall payout request

  Pay me at: 0x8a8c0e2faf64ce556866dcf52c1835700bb581a0
  On: Base (CCTP domain 6)

  Signing this is free and moves no money.

  Registry: CA3TKIKJOV3UBFNJPLAQLUVMPKNXBGYBQAHWNRZZ7K6GX5SAIHD335JV
  Request number: 0
  Valid until: 2026-12-24 22:11:32 UTC
  ```

Payers can read the registry and never write it. The first destination is active at
once. A change waits for a cooldown (10 minutes on the testnet demo, a day or more in
production), shows up as a public event, and can be cancelled by the owner. Deleting
the entry and registering again waits for the same cooldown.

**Treasury** (`contracts/treasury`): one per organization.

1. `propose(proposer, reference, payments)`: an approver lists people and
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

Money leaves only through an approved run, within a cap per run and a limit that holds
for any 24 hours. Runs expire after 7 days. Any approver can cancel a run, even halfway,
or pause the treasury; only the admin can resume it.

The admin cannot pay anyone, but could change the approvers or the code. So every
admin change is announced first with `request_change` and waits out a delay fixed at
deployment. Until then approvers can `object`, and enough of them drop it: as many as
could approve a run, or as few as could block one. A stolen admin key gets nothing as long
as the approvers notice within the delay.

Full list of attacks, defenses and tests: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## What it costs

Measured on testnet on 24 December 2026, in Stellar network fees:

| Step | XLM |
|---|---|
| Sign up with an Ethereum wallet, paid by whoever submits it | 0.0041 |
| Sign up with a Stellar account | 0.0029 |
| Pay the four people above: propose, approve, execute | 0.0282 in total |

Circle took 0.10 USDC for each payment to another chain, on top of the amount, so
people receive exactly what was approved.

Network prices move. An earlier version of these contracts prepaid 120 days of storage
on every write, and when testnet's storage price jumped on 22 December, proposing a
three-person run was quoted at 1,927 XLM. Nothing is prepaid any more: the network
archives what nobody uses and restores it with the next call that needs it.

**How big a run can be.** Up to 40 people. Stellar allows 16,384 bytes of contract
events per transaction, which is 7 cross-chain lines or about 24 Stellar lines. The app
splits larger runs by itself.

## Tests and tools

```bash
cargo test                            # 63 tests; the treasury runs against Circle's real CCTP wasm
npm --prefix web ci
npm --prefix web test                 # 30 unit tests
npm --prefix web run test:testnet     # the whole flow, thefts included, and a payout to every chain, on live testnet
```

Two of the contract tests play random histories. In 2,400 random steps no destination
came into force before its cooldown, and 50 random payrolls with trouble in the middle
lost no money and sent none anywhere but where the approvers saw. The Ethereum
signature check is tested against a signature made by viem. The guided demo, with the
theft and its cancellation, has also been done by hand with the MetaMask extension.

To deploy your own contracts (Rust with `wasm32v1-none`, Stellar CLI 30.0.1+, jq):

```bash
./scripts/deploy-testnet.sh           # fresh keys, deploy, buy test USDC on the DEX, fund the treasury
./scripts/demo-payout.sh              # a run from the command line, followed until it lands
```

## What is not done yet

- Testnet only, not audited.
- Amounts and addresses are public on the ledger, as in any USDC payment. Names stay in
  the browser.
- The test company's keys are made in the browser and kept in its local storage.
  They are throwaway testnet keys.
- Of the real wallet extensions, only MetaMask has been tested end to end. Other
  Ethereum wallets connect the same way, through EIP-6963. Stellar wallets connect
  through Stellar Wallets Kit and have been tested with a simulated one.
- On testnet the app opens a throwaway Stellar account that submits Ethereum
  signatures and pays their fee. On mainnet the employer or a relayer would do that.
- Smart contract wallets on Ethereum (Safe, for example) cannot sign up, because
  their signatures can only be checked on their own chain. They can receive money.
- `npm ci` reports known vulnerabilities in packages that Stellar Wallets Kit pulls in for
  wallets Rollcall does not offer (Hot Wallet, WalletConnect, Ledger). The affected `elliptic`,
  `zod`, `uuid` and `stream-json` packages are not in the built app.
- If Circle's delivery is late the app offers to submit the mint from your own
  EVM wallet. The call is checked against Circle's contract; it has not been
  needed for a real stuck transfer.
- No Solana destinations in the app.

## License

MIT
