/**
 * A test company in the visitor's browser: throwaway testnet accounts and a
 * treasury of their own. Everything it does is a real testnet transaction.
 * The keys are only good for testnet and stay in this browser's storage.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { evmDestination, sameDestination, stellarDestination } from "./destination";
import { ContractError } from "./errors";
import { newEvmSecret, type TextSigner, testTextSigner } from "./evm";
import { randomEvmAddress } from "./iris";
import {
  addUsdcTrustline,
  buyTestUsdc,
  deployTreasury,
  fundWithFriendbot,
  getDestination,
  sendUsdc,
  setDestination,
  type Signer,
  testSigner,
} from "./stellar";

export const TEAM = {
  nadia: { name: "Nadia", role: "runs finance" },
  omar: { name: "Omar", role: "approves payroll" },
  ana: { name: "Ana", role: "designer, paid on Stellar" },
  ben: { name: "Ben", role: "engineer, paid on Base" },
  chloe: { name: "Chloe", role: "writer, paid on Arbitrum" },
} as const;
export type Member = keyof typeof TEAM;
/** Everyone but Ben, who only has an Ethereum account. */
export type StellarMember = Exclude<Member, "ben">;
const STELLAR_TEAM = ["nadia", "omar", "ana", "chloe"] as const satisfies StellarMember[];

const USDC = 10_000_000n;
export const PAY: { member: Member; amount: bigint }[] = [
  { member: "ana", amount: 42n * USDC },
  { member: "ben", amount: 35n * USDC },
  { member: "chloe", amount: (275n * USDC) / 10n },
];
export const ADMIN_DELAY_SECS = 600;

export interface Sandbox {
  secrets: Record<StellarMember, string>;
  /** Ben's Ethereum account. Without a secret, the visitor plays him with this wallet. */
  ben: { address: string; secret?: string; wallet?: string };
  /** Chloe's address on Arbitrum. */
  chloe: string;
  thief: string;
  treasury?: string;
  registered?: boolean;
  runId?: number;
  attack?: "change" | "replace" | "admin";
  objected?: boolean;
  paid?: boolean;
  cancelled?: boolean;
}

const KEY = "rollcall.sandbox.v3";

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
  const secrets = Object.fromEntries(STELLAR_TEAM.map((m) => [m, Keypair.random().secret()])) as Record<StellarMember, string>;
  const secret = newEvmSecret();
  return { secrets, ben: { address: testTextSigner(secret, "Ben").address, secret }, chloe: randomEvmAddress(), thief: randomEvmAddress() };
}

export function signerOf(s: Sandbox, m: StellarMember): Signer {
  return testSigner(s.secrets[m], TEAM[m].name);
}
export const stellarTeam = (s: Sandbox): Signer[] => STELLAR_TEAM.map((m) => signerOf(s, m));

/** The address a member signs with, which is who they are in the registry. */
export function addressOf(s: Sandbox, m: Member): string {
  return m === "ben" ? s.ben.address : signerOf(s, m).address;
}

/** Where each of the three wants the money. Ben: at the address he signs with. */
export function wishOf(s: Sandbox, m: Member) {
  if (m === "ben") return evmDestination(6, s.ben.address);
  return m === "chloe" ? evmDestination(3, s.chloe) : stellarDestination(addressOf(s, m));
}

/** Accounts, test USDC, a 2-of-2 treasury, and money in it. */
export async function setUpCompany(s: Sandbox, say: (what: string) => void): Promise<Sandbox> {
  const [nadia, omar, ana] = [signerOf(s, "nadia"), signerOf(s, "omar"), signerOf(s, "ana")];
  say("Opening four testnet accounts");
  await Promise.all(stellarTeam(s).map((p) => fundWithFriendbot(p.address)));
  say("Buying test USDC on Stellar's exchange");
  const [bought] = await Promise.all([buyTestUsdc(nadia, 200), addUsdcTrustline(ana)]);
  say("Deploying the treasury contract");
  const { value: treasury } = await deployTreasury(nadia, {
    approvers: [nadia.address, omar.address],
    threshold: 2,
    maxPerRun: 500n * USDC,
    dailyLimit: 1000n * USDC,
    adminDelaySecs: ADMIN_DELAY_SECS,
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

/**
 * Ana, Ben and Chloe each sign where they get paid. Ben signs first, because
 * his wallet may ask a real person. Nadia's account carries his signature.
 */
export async function registerTeam(s: Sandbox, ben: TextSigner): Promise<Sandbox> {
  const wish = wishOf(s, "ben");
  const before = await getDestination(ben.address);
  // His wallet may be in the registry already, from an earlier test.
  if (before.pending || !sameDestination(before.current, wish)) {
    await setDestination(ben, wish, signerOf(s, "nadia"));
    if (!sameDestination((await getDestination(ben.address)).current, wish)) {
      throw new Error("This wallet had another destination from an earlier test, and changing it takes ten minutes. Try again then, or sign all three with test keys.");
    }
  }
  await Promise.all(
    (["ana", "chloe"] as const).map((m) => setDestination(signerOf(s, m), wishOf(s, m)).catch(unless(ALREADY_SET))),
  );
  return { ...s, registered: true };
}
