/**
 * A test company in the visitor's browser: five throwaway testnet accounts and
 * a treasury of their own. Everything it does is a real testnet transaction.
 * The keys are only good for testnet and stay in this browser's storage.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { evmDestination, stellarDestination } from "./destination";
import { ContractError } from "./errors";
import { randomEvmAddress } from "./iris";
import {
  addUsdcTrustline,
  buyTestUsdc,
  deployTreasury,
  fundWithFriendbot,
  sendUsdc,
  setDestination,
  type Signer,
  testSigner,
} from "./stellar";

export const PEOPLE = {
  nadia: { name: "Nadia", role: "runs finance" },
  omar: { name: "Omar", role: "approves payroll" },
  ana: { name: "Ana", role: "designer, paid on Stellar" },
  ben: { name: "Ben", role: "engineer, paid on Base" },
  chloe: { name: "Chloe", role: "writer, paid on Arbitrum" },
} as const;
export type Person = keyof typeof PEOPLE;

const USDC = 10_000_000n;
export const PAY: { person: Person; amount: bigint }[] = [
  { person: "ana", amount: 42n * USDC },
  { person: "ben", amount: 35n * USDC },
  { person: "chloe", amount: (275n * USDC) / 10n },
];

export interface Sandbox {
  secrets: Record<Person, string>;
  /** Where Ben and Chloe want their money. */
  evm: { ben: string; chloe: string };
  thief: string;
  treasury?: string;
  registered?: boolean;
  runId?: number;
  attack?: "change" | "replace";
  paid?: boolean;
}

const KEY = "rollcall.sandbox.v1";

export function loadSandbox(): Sandbox | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Sandbox) : undefined;
  } catch {
    return undefined;
  }
}
export function saveSandbox(s: Sandbox | undefined): void {
  if (s) localStorage.setItem(KEY, JSON.stringify(s));
  else localStorage.removeItem(KEY);
}

export function newSandbox(): Sandbox {
  const secrets = Object.fromEntries(Object.keys(PEOPLE).map((p) => [p, Keypair.random().secret()])) as Record<Person, string>;
  return { secrets, evm: { ben: randomEvmAddress(), chloe: randomEvmAddress() }, thief: randomEvmAddress() };
}

export function signerOf(s: Sandbox, p: Person): Signer {
  return testSigner(s.secrets[p], PEOPLE[p].name);
}

/** Accounts, test USDC, a 2-of-2 treasury, and money in it. */
export async function setUpCompany(s: Sandbox, say: (what: string) => void): Promise<Sandbox> {
  const [nadia, omar, ana] = [signerOf(s, "nadia"), signerOf(s, "omar"), signerOf(s, "ana")];
  say("Opening five testnet accounts");
  await Promise.all((Object.keys(PEOPLE) as Person[]).map((p) => fundWithFriendbot(signerOf(s, p).address)));
  say("Buying test USDC on Stellar's exchange");
  const [bought] = await Promise.all([buyTestUsdc(nadia, 200), addUsdcTrustline(ana)]);
  say("Deploying the treasury contract");
  const { value: treasury } = await deployTreasury(nadia, {
    approvers: [nadia.address, omar.address],
    threshold: 2,
    maxPerRun: 500n * USDC,
    dailyLimit: 1000n * USDC,
  });
  say("Moving the USDC into the treasury");
  await sendUsdc(nadia, treasury, bought);
  return { ...s, treasury };
}

/** Lets a step be repeated after it stopped halfway. */
export function unless(code: number) {
  return (e: unknown) => {
    if (!(e instanceof ContractError && e.code === code)) throw e;
  };
}
const ALREADY_SET = 6;

/** Ana, Ben and Chloe each sign where they get paid. */
export async function registerTeam(s: Sandbox): Promise<Sandbox> {
  const ana = signerOf(s, "ana");
  await Promise.all([
    setDestination(ana, stellarDestination(ana.address)).catch(unless(ALREADY_SET)),
    setDestination(signerOf(s, "ben"), evmDestination(6, s.evm.ben)).catch(unless(ALREADY_SET)),
    setDestination(signerOf(s, "chloe"), evmDestination(3, s.evm.chloe)).catch(unless(ALREADY_SET)),
  ]);
  return { ...s, registered: true };
}
