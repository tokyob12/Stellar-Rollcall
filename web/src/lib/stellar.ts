/** Everything that talks to Stellar testnet: signers, contracts, USDC. */
import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  nativeToScVal,
  Operation,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Server } from "@stellar/stellar-sdk/rpc";
import { Buffer } from "buffer";
import deployment from "../../../deployments/testnet.json";
import { Client as Registry, type PendingChange, type Request } from "../contracts/registry";
import {
  type AdminChange,
  type Config,
  type PendingChange as PendingAdminChange,
  type Run,
  Client as Treasury,
} from "../contracts/treasury";
import { CHAINS } from "./chains";
import { nextChunk } from "./chunk";
import type { Destination } from "./destination";
import { explain, registryErrors, retryRead, treasuryErrors } from "./errors";
import type { TextSigner } from "./evm";
import { toPerson } from "./people";
import { isTextFor } from "./signedText";

export type { AdminChange, Config, PendingAdminChange, PendingChange, Run };
export { deployment };

const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
/** Fee budget per CCTP transfer: 0.1 USDC. Circle quotes 0.05 to 0.08. */
const CCTP_FEE = 1_000_000n;
/** Highest network fee to offer, in stroops, on top of the resource fee. */
const MAX_FEE = "1000000";

export const rpc = new Server(RPC_URL);
const horizon = new Horizon.Server(HORIZON_URL);

/** A Stellar account that can sign: a connected wallet or a throwaway test key. */
export interface Signer {
  address: string;
  label: string;
  kind: "wallet" | "test";
  signTransaction(xdr: string): Promise<string>;
}

export function testSigner(secret: string, label: string): Signer {
  const kp = Keypair.fromSecret(secret);
  return {
    address: kp.publicKey(),
    label,
    kind: "test",
    async signTransaction(tx) {
      const t = TransactionBuilder.fromXDR(tx, PASSPHRASE);
      t.sign(kp);
      return t.toXDR();
    },
  };
}

function options(contractId: string, signer?: Signer) {
  return {
    contractId,
    rpcUrl: RPC_URL,
    networkPassphrase: PASSPHRASE,
    ...(signer && {
      publicKey: signer.address,
      signTransaction: async (tx: string) => ({ signedTxXdr: await signer.signTransaction(tx), signerAddress: signer.address }),
    }),
  };
}
const registry = (signer?: Signer) => new Registry(options(deployment.registry, signer));
const treasury = (id: string, signer?: Signer) => new Treasury(options(id, signer));

export interface Sent<T> {
  value: T;
  hash: string;
}

interface Assembled {
  result: unknown;
  simulation?: object;
  signAndSend(): Promise<{
    result: unknown;
    sendTransactionResponse?: { hash: string };
    getTransactionResponse?: { status: string };
  }>;
}

/** Unwraps a contract `Result`, or passes a plain value through. */
function unwrap<T>(v: unknown): T {
  const r = v as { isErr?: () => boolean; unwrap?: () => T; unwrapErr?: () => { message: string } };
  if (typeof r?.isErr === "function") {
    if (r.isErr()) throw new Error(r.unwrapErr!().message);
    return r.unwrap!();
  }
  return v as T;
}

async function send<T>(errors: Record<number, string>, build: () => Promise<Assembled>): Promise<Sent<T>> {
  try {
    const tx = await retryRead(build); // building only simulates
    // A refusal shows up in simulation, before anyone signs. The SDK's own
    // error drops the code, so read it from the simulation.
    if (tx.simulation && "error" in tx.simulation) throw new Error(String(tx.simulation.error));
    const sent = await tx.signAndSend();
    const hash = sent.sendTransactionResponse?.hash ?? "";
    if (sent.getTransactionResponse?.status === "FAILED") {
      throw new Error(`The network refused the transaction ${hash}. Nothing changed.`);
    }
    return { value: unwrap<T>(sent.result), hash };
  } catch (e) {
    throw explain(e, errors);
  }
}

// ----- registry -----

/** `who` is a person's Stellar or Ethereum address. */
export async function getDestination(who: string): Promise<{ current?: Destination; pending?: PendingChange }> {
  const r = registry();
  const person = toPerson(who);
  const [d, p] = await retryRead(() => Promise.all([r.destination({ person }), r.pending({ person })]));
  return { current: d.result ?? undefined, pending: p.result ?? undefined };
}

/** Whoever a registry entry belongs to: a Stellar or an Ethereum account. */
export type Owner = Signer | TextSigner;

/**
 * An Ethereum account signs a text, and any Stellar account can carry it to
 * the registry. The carrier pays the network fee and has no other power.
 */
async function askInWriting(owner: TextSigner, request: Request, carrier: Signer): Promise<Sent<void>> {
  const args = {
    owner: Buffer.from(owner.address.slice(2), "hex"),
    request,
    valid_until: BigInt(Math.floor(Date.now() / 1000) + 3600),
  };
  try {
    const text = unwrap<string>((await retryRead(() => registry().text_to_sign(args))).result);
    if (!isTextFor(text, deployment.registry, request, Number(args.valid_until))) {
      throw new Error("The server returned a text that does not match your request, so there is nothing to sign.");
    }
    const signature = Buffer.from(await owner.signText(text), "hex");
    return await send<void>(registryErrors, () => registry(carrier).submit({ ...args, signature }, { fee: MAX_FEE }));
  } catch (e) {
    throw explain(e, registryErrors);
  }
}

function ask(owner: Owner, request: Request, carrier?: Signer): Promise<Sent<void>> {
  if ("signText" in owner) {
    if (!carrier) throw new Error("An Ethereum account needs a Stellar account to carry its signature.");
    return askInWriting(owner, request, carrier);
  }
  const r = registry(owner);
  const me = { owner: owner.address };
  const fee = { fee: MAX_FEE };
  return send<void>(registryErrors, () => {
    if (request.tag === "Set") return r.set_destination({ ...me, destination: request.values[0] }, fee);
    return request.tag === "Cancel" ? r.cancel_change(me, fee) : r.remove(me, fee);
  });
}

export const setDestination = (owner: Owner, destination: Destination, carrier?: Signer) =>
  ask(owner, { tag: "Set", values: [destination] }, carrier);
export const cancelChange = (owner: Owner, carrier?: Signer) => ask(owner, { tag: "Cancel", values: undefined }, carrier);
export const removeDestination = (owner: Owner, carrier?: Signer) => ask(owner, { tag: "Remove", values: undefined }, carrier);

// ----- treasury -----

export interface TreasuryState {
  config: Config;
  balance: bigint;
  /** What counts against the daily limit right now. */
  spent: bigint;
  paused: boolean;
  runCount: number;
  /** The admin change that waits, if any. */
  change?: PendingAdminChange;
}

export async function getTreasury(id: string): Promise<TreasuryState> {
  const t = treasury(id);
  const [config, spent, paused, count, change, balance] = await retryRead(() =>
    Promise.all([t.config(), t.spent_last_day(), t.is_paused(), t.run_count(), t.pending_change(), usdcBalance(id)]),
  );
  return {
    config: config.result,
    spent: spent.result,
    paused: paused.result,
    runCount: Number(count.result),
    change: change.result ?? undefined,
    balance,
  };
}

export async function getRun(id: string, runId: number): Promise<Run | undefined> {
  return (await retryRead(() => treasury(id).run({ run_id: BigInt(runId) }))).result ?? undefined;
}

/** The treasury's last `count` runs before run `before`, newest first. */
export async function getRuns(id: string, before: number, count = 10): Promise<{ id: number; run: Run }[]> {
  const ids = Array.from({ length: Math.min(count, before - 1) }, (_, i) => before - 1 - i);
  const found = await Promise.all(ids.map(async (n) => ({ id: n, run: await getRun(id, n) })));
  return found.filter((r): r is { id: number; run: Run } => !!r.run);
}

/** Each `who` is a person's Stellar or Ethereum address. */
export const propose = (id: string, s: Signer, reference: string, pay: { who: string; amount: bigint }[]) =>
  send<bigint>(treasuryErrors, () =>
    treasury(id, s).propose(
      { proposer: s.address, reference, payments: pay.map((p) => ({ recipient: toPerson(p.who), amount: p.amount })) },
      { fee: MAX_FEE },
    ),
  );
export const approve = (id: string, s: Signer, runId: number) =>
  send<number>(treasuryErrors, () => treasury(id, s).approve({ approver: s.address, run_id: BigInt(runId) }, { fee: MAX_FEE }));
export const cancelRun = (id: string, s: Signer, runId: number) =>
  send<void>(treasuryErrors, () => treasury(id, s).cancel({ approver: s.address, run_id: BigInt(runId) }, { fee: MAX_FEE }));
export const pause = (id: string, s: Signer) =>
  send<void>(treasuryErrors, () => treasury(id, s).pause({ approver: s.address }, { fee: MAX_FEE }));
export const unpause = (id: string, s: Signer) =>
  send<void>(treasuryErrors, () => treasury(id, s).unpause({ fee: MAX_FEE }));

export const requestChange = (id: string, s: Signer, change: AdminChange) =>
  send<bigint>(treasuryErrors, () => treasury(id, s).request_change({ change }, { fee: MAX_FEE }));
export const objectToChange = (id: string, s: Signer) =>
  send<number>(treasuryErrors, () => treasury(id, s).object({ approver: s.address }, { fee: MAX_FEE }));
export const withdrawChange = (id: string, s: Signer) =>
  send<void>(treasuryErrors, () => treasury(id, s).withdraw_change({ fee: MAX_FEE }));
export const applyChange = (id: string, s: Signer) =>
  send<void>(treasuryErrors, () => treasury(id, s).apply_change({ fee: MAX_FEE }));
/** How many objections drop a change. Same rule as `objections_needed` in the contract. */
export const objectionsNeeded = (c: Config) => Math.min(c.threshold, c.approvers.length - c.threshold + 1);

/** Pays the whole run, in as many transactions as its size needs. */
export async function executeRun(id: string, s: Signer, runId: number, onSent: (hash: string, left: number) => void): Promise<void> {
  const run = await getRun(id, runId);
  if (!run) throw new Error(treasuryErrors[11]);
  for (let next = run.next_line; ; ) {
    const max_lines = Math.max(1, nextChunk(run.lines, next));
    const { value: left, hash } = await send<number>(treasuryErrors, () =>
      treasury(id, s).execute({ run_id: BigInt(runId), max_lines }, { fee: MAX_FEE }),
    );
    onSent(hash, left);
    if (left === 0) return;
    next = run.lines.length - left;
  }
}

/**
 * The Stellar transactions that paid a run, read from contract events. The RPC
 * keeps about seven days of events, so older runs return nothing here.
 */
export async function findPayouts(id: string, runId: number, createdAt: number): Promise<string[]> {
  const health = await rpc.getHealth();
  const latest = health.latestLedger;
  const age = Math.max(0, Date.now() / 1000 - createdAt);
  let cursor: string | undefined;
  const start = Math.max(health.oldestLedger + 10, latest - Math.ceil(age / 4.5) - 200);
  const filters = [
    {
      type: "contract" as const,
      contractIds: [id],
      topics: [[xdr.ScVal.scvSymbol("line_paid").toXDR("base64"), nativeToScVal(BigInt(runId), { type: "u64" }).toXDR("base64"), "*"]],
    },
  ];
  const hashes = new Set<string>();
  for (let page = 0; page < 20; page++) {
    const r = cursor
      ? await rpc.getEvents({ filters, cursor, limit: 100 })
      : await rpc.getEvents({ filters, startLedger: Math.min(start, latest), limit: 100 });
    for (const e of r.events) hashes.add(e.txHash);
    if (!r.cursor || r.cursor === cursor) break;
    cursor = r.cursor;
    // The cursor's high 32 bits are the ledger it has scanned up to.
    if (Number(BigInt(cursor.split("-")[0]!) >> 32n) >= r.latestLedger - 1) break;
  }
  return [...hashes];
}

/** Deploys a new treasury from the wasm that is already on testnet. */
export async function deployTreasury(
  s: Signer,
  c: { approvers: string[]; threshold: number; maxPerRun: bigint; dailyLimit: bigint; adminDelaySecs: number },
): Promise<Sent<string>> {
  const { value, hash } = await send<Treasury>(treasuryErrors, () =>
    Treasury.deploy(
      {
        config: {
          admin: s.address,
          usdc: deployment.usdc,
          token_messenger_minter: deployment.token_messenger_minter,
          registry: deployment.registry,
          approvers: c.approvers,
          threshold: c.threshold,
          max_per_run: c.maxPerRun,
          daily_limit: c.dailyLimit,
          admin_delay_secs: BigInt(c.adminDelaySecs),
        },
        domain_fees: new Map([...CHAINS].sort((a, b) => a.domain - b.domain).map((ch) => [ch.domain, CCTP_FEE])),
      },
      { ...options("", s), wasmHash: Buffer.from(deployment.treasury_wasm_hash, "hex"), fee: MAX_FEE },
    ) as unknown as Promise<Assembled>,
  );
  return { value: value.options.contractId, hash };
}

// ----- accounts and USDC -----

export async function usdcBalance(holder: string): Promise<bigint> {
  const r = await rpc.getSACBalance(holder, USDC, PASSPHRASE).catch(() => undefined);
  if (r?.balanceEntry) return BigInt(r.balanceEntry.amount);
  if (holder.startsWith("C")) return 0n;
  const line = (await horizon.loadAccount(holder).catch(() => undefined))?.balances.find(
    (b) => "asset_code" in b && b.asset_code === USDC.code && b.asset_issuer === USDC.issuer,
  );
  return line ? BigInt(line.balance.replace(".", "")) : 0n;
}

/** Whether a Stellar account exists and can receive USDC. */
export async function canReceiveUsdc(account: string): Promise<"yes" | "no-trustline" | "no-account"> {
  if (!account.startsWith("G")) return "yes"; // contracts hold USDC without a trustline
  const a = await horizon.loadAccount(account).catch(() => undefined);
  if (!a) return "no-account";
  return a.balances.some((b) => "asset_code" in b && b.asset_code === USDC.code && b.asset_issuer === USDC.issuer)
    ? "yes"
    : "no-trustline";
}

export async function fundWithFriendbot(address: string): Promise<void> {
  for (let i = 0; ; i++) {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${address}`).catch(() => undefined);
    if (r?.ok) return;
    if (await horizon.loadAccount(address).catch(() => undefined)) return;
    if (i === 3) throw new Error("Stellar's test faucet did not answer. Wait a minute and try again.");
    await new Promise((ok) => setTimeout(ok, 1500 * (i + 1)));
  }
}

async function classic(s: Signer, ops: xdr.Operation[]): Promise<string> {
  const account = await retryRead(() => horizon.loadAccount(s.address));
  const b = new TransactionBuilder(account, { fee: String(Number(BASE_FEE) * 100), networkPassphrase: PASSPHRASE });
  for (const op of ops) b.addOperation(op);
  const signed = await s.signTransaction(b.setTimeout(120).build().toXDR());
  try {
    return (await horizon.submitTransaction(TransactionBuilder.fromXDR(signed, PASSPHRASE))).hash;
  } catch (e) {
    const codes = (e as { response?: { data?: { extras?: { result_codes?: unknown } } } }).response?.data?.extras?.result_codes;
    throw new Error(codes ? `Stellar refused the transaction: ${JSON.stringify(codes)}` : (e as Error).message);
  }
}

export const addUsdcTrustline = (s: Signer) => classic(s, [Operation.changeTrust({ asset: USDC })]);

/** Swaps test XLM for test USDC on the testnet DEX. Returns the USDC balance. */
export async function buyTestUsdc(s: Signer, xlm: number): Promise<bigint> {
  await classic(s, [
    Operation.changeTrust({ asset: USDC }),
    Operation.pathPaymentStrictSend({
      sendAsset: Asset.native(),
      sendAmount: xlm.toFixed(7),
      destination: s.address,
      destAsset: USDC,
      destMin: "0.0000001",
      path: [],
    }),
  ]);
  const a = await retryRead(() => horizon.loadAccount(s.address));
  const line = a.balances.find((b) => "asset_code" in b && b.asset_code === "USDC" && b.asset_issuer === USDC.issuer);
  return line ? BigInt(line.balance.replace(".", "")) : 0n;
}

/** Sends USDC to an account or contract through the USDC token contract. */
export async function sendUsdc(s: Signer, to: string, amount: bigint): Promise<string> {
  const { Client } = await import("@stellar/stellar-sdk/contract");
  const token = await retryRead(() => Client.from(options(deployment.usdc, s)));
  const build = (token as unknown as { transfer(a: object, o: object): Promise<Assembled> }).transfer;
  return (await send<void>({}, () => build({ from: s.address, to, amount }, { fee: MAX_FEE }))).hash;
}

export const explorerTx = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const explorerContract = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
