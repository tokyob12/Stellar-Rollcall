import { StrKey } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import type { Destination } from "../contracts/registry";
import { chainOf } from "./chains";
import { hasTypo, isEvmAddress } from "./evm";
import { short } from "./format";

export type { Destination };

export function evmDestination(domain: number, address: string): Destination {
  const a = address.trim();
  if (!isEvmAddress(a)) throw new Error("That is not a wallet address. It should be 0x followed by 40 characters.");
  if (hasTypo(a)) throw new Error("That address has a wrong character in it. Copy it from your wallet again.");
  if (/^0x0{40}$/.test(a)) throw new Error("That is the zero address. Money sent there is lost.");
  return { tag: "Cctp", values: [domain, Buffer.from(a.slice(2).toLowerCase().padStart(64, "0"), "hex")] };
}

export function stellarDestination(address: string): Destination {
  const a = address.trim();
  const valid =
    StrKey.isValidEd25519PublicKey(a) ||
    StrKey.isValidContract(a) ||
    StrKey.isValidMed25519PublicKey(a) ||
    /^W[A-Z2-7]{68}$/.test(a); // muxed contract address; the contract checks the checksum
  if (!valid) throw new Error("That is not a Stellar address. It should start with G, C, M or W.");
  return { tag: "Stellar", values: [a] };
}

export function evmAddress(d: Destination): string | undefined {
  return d.tag === "Cctp" ? `0x${Buffer.from(d.values[1]).toString("hex").slice(24)}` : undefined;
}

export function sameDestination(a?: Destination, b?: Destination): boolean {
  if (!a || !b || a.tag !== b.tag) return false;
  if (a.tag === "Stellar") return a.values[0] === b.values[0];
  return b.tag === "Cctp" && a.values[0] === b.values[0] && evmAddress(a) === evmAddress(b);
}

export function describeDestination(d: Destination): { chain: string; address: string; full: string } {
  if (d.tag === "Stellar") return { chain: "Stellar", address: short(d.values[0]), full: d.values[0] };
  const full = evmAddress(d)!;
  return { chain: chainOf(d.values[0])?.name ?? `CCTP domain ${d.values[0]}`, address: short(full, 6, 4), full };
}
