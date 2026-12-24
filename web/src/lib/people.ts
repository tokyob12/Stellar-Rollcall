/** A person in the registry, written as the one address that signs for them. */
import { Buffer } from "buffer";
import type { Person } from "../contracts/registry";

export type { Person };

/** Their Stellar address, or their Ethereum address in lower case. */
export function personId(p: Person): string {
  return p.tag === "Stellar" ? p.values[0] : `0x${Buffer.from(p.values[0]).toString("hex")}`;
}

export function toPerson(id: string): Person {
  return id.startsWith("0x") ? { tag: "Evm", values: [Buffer.from(id.slice(2), "hex")] } : { tag: "Stellar", values: [id] };
}
