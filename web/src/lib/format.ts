import { StrKey } from "@stellar/stellar-sdk";
import { hasTypo, isEvmAddress } from "./evm";

const UNIT = 10_000_000n; // Stellar USDC has 7 decimals

/** "12.5" to 125000000n. Throws a readable error on anything else. */
export function parseUsdc(text: string): bigint {
  const m = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(text.trim());
  if (!m) throw new Error(`"${text.trim()}" is not an amount. Use digits, like 1200 or 12.50.`);
  const v = BigInt(m[1]!) * UNIT + BigInt((m[2] ?? "").padEnd(7, "0"));
  if (v === 0n) throw new Error("The amount must be more than zero.");
  return v;
}

/** 125000000n to "12.50". Keeps at least two decimals and drops no value. */
export function formatUsdc(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const frac = (a % UNIT).toString().padStart(7, "0").replace(/0{1,5}$/, "");
  return `${neg ? "-" : ""}${(a / UNIT).toLocaleString("en-US")}.${frac}`;
}

export function short(address: string, head = 5, tail = 5): string {
  return address.length <= head + tail + 1 ? address : `${address.slice(0, head)}…${address.slice(-tail)}`;
}

export interface PayRow {
  name: string;
  /** Who they are in the registry, not where the money goes. */
  address: string;
  amount: bigint;
}
export interface PayList {
  rows: PayRow[];
  errors: string[];
}

/**
 * Reads a pay list: one person per line, "address, amount" or
 * "name, address, amount". Commas, semicolons and tabs all work as separators.
 * An address is the one the person signs with, on Stellar or Ethereum.
 */
export function parsePayList(text: string): PayList {
  const rows: PayRow[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const cells = line.split(/[,;\t]/).map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
    const at = cells.findIndex((c) => StrKey.isValidEd25519PublicKey(c) || StrKey.isValidContract(c) || (isEvmAddress(c) && !hasTypo(c)));
    if (at === -1) {
      if (i === 0 && /amount/i.test(line)) return; // header row
      errors.push(`Line ${i + 1}: no valid address (it starts with G, C or 0x).`);
      return;
    }
    const amount = cells[at + 1];
    if (!amount) {
      errors.push(`Line ${i + 1}: the amount is missing after the address.`);
      return;
    }
    const found = cells[at]!;
    const address = isEvmAddress(found) ? found.toLowerCase() : found;
    try {
      rows.push({ name: at > 0 ? cells[at - 1]! : "", address, amount: parseUsdc(amount) });
    } catch (e) {
      errors.push(`Line ${i + 1}: ${(e as Error).message}`);
    }
  });
  return { rows, errors };
}

/** The two largest units, like "1 h 20 min", without a zero at the end. */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const two = (a: number, unitA: string, b: number, unitB: string) => (b ? `${a} ${unitA} ${b} ${unitB}` : `${a} ${unitA}`);
  if (s < 60) return `${s} s`;
  if (s < 3600) return two(Math.floor(s / 60), "min", s % 60, "s");
  if (s < 86_400) return two(Math.floor(s / 3600), "h", Math.floor((s % 3600) / 60), "min");
  return two(Math.floor(s / 86_400), "d", Math.floor((s % 86_400) / 3600), "h");
}
