/**
 * The text an Ethereum account signs for the registry, word for word as the
 * contract rebuilds it (contracts/registry/src/message.rs). Both are tested
 * against testdata/signed-text.txt.
 */
import type { Request } from "../contracts/registry";
import { evmAddress } from "./destination";

const CHAIN_NAMES: Record<number, string> = {
  0: "Ethereum",
  1: "Avalanche",
  2: "OP Mainnet",
  3: "Arbitrum",
  5: "Solana",
  6: "Base",
  7: "Polygon",
  10: "Unichain",
};

function wish(request: Request): string {
  if (request.tag === "Cancel") return "Cancel my pending payout change.";
  if (request.tag === "Remove") {
    return "Delete my payout destination. Nobody can pay me through Rollcall until I set a new one.";
  }
  const d = request.values[0];
  if (d.tag === "Stellar") return `Pay me at: ${d.values[0]}\nOn: Stellar`;
  const domain = d.values[0];
  return `Pay me at: ${evmAddress(d)}\nOn: ${CHAIN_NAMES[domain] ?? "another chain"} (CCTP domain ${domain})`;
}

export function requestText(registry: string, request: Request, number: number, validUntil: number): string {
  const until = new Date(validUntil * 1000).toISOString().slice(0, 19).replace("T", " ");
  return `Rollcall payout request

${wish(request)}

Signing this is free and moves no money.

Registry: ${registry}
Request number: ${number}
Valid until: ${until} UTC`;
}

/**
 * Checks a text that came from a server before anyone signs it. The request
 * number is the only part the page cannot know, so everything else must match.
 */
export function isTextFor(text: string, registry: string, request: Request, validUntil: number): boolean {
  const number = /^Request number: (\d+)$/m.exec(text)?.[1];
  return number !== undefined && text === requestText(registry, request, Number(number), validUntil);
}
