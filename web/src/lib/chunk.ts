/**
 * How many lines fit in one `execute` transaction.
 *
 * The binding limit is the network's 16,384 bytes of contract events per
 * transaction, which simulation does not check. Measured on testnet: 7 CCTP
 * lines fit and 8 fail; 24 Stellar lines fit and 30 fail. The weights below sit
 * on the safe side of that.
 */
const EVENT_BYTES = 16_000;
const CCTP_LINE = 2_340;
const STELLAR_LINE = 660;

export function nextChunk(lines: readonly { destination: { tag: "Stellar" | "Cctp" } }[], from: number): number {
  let bytes = 0;
  let n = 0;
  for (const l of lines.slice(from)) {
    bytes += l.destination.tag === "Cctp" ? CCTP_LINE : STELLAR_LINE;
    if (n > 0 && bytes > EVENT_BYTES) break;
    n++;
  }
  return n;
}
