/** Circle's attestation API: follows a burn on Stellar to its mint elsewhere. */
import { Buffer } from "buffer";
import { type Chain, chainOf, MESSAGE_TRANSMITTER } from "./chains";
import { type Destination, evmAddress } from "./destination";

const IRIS = "https://iris-api-sandbox.circle.com";
const STELLAR_DOMAIN = 27;

export interface IrisMessage {
  message: string;
  attestation: string;
  status: string;
  forwardState?: string | null;
  forwardTxHash?: string | null;
  decodedMessage?: {
    destinationDomain: string;
    decodedMessageBody?: { mintRecipient: string; amount: string } | null;
  } | null;
}

export type Delivery =
  | { stage: "burned" }
  | { stage: "attested"; message: string; attestation: string; forwardFailed: boolean }
  | { stage: "delivered"; txHash: string };

/** All CCTP messages of one Stellar transaction. Empty until Circle sees it. */
export async function fetchMessages(stellarTx: string): Promise<IrisMessage[]> {
  const r = await fetch(`${IRIS}/v2/messages/${STELLAR_DOMAIN}?transactionHash=${stellarTx}`);
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`Circle's attestation service answered ${r.status}`);
  return ((await r.json()) as { messages?: IrisMessage[] }).messages ?? [];
}

/**
 * Matches run lines to Circle's messages by chain, recipient and amount. Two
 * identical lines get two different messages.
 */
export function matchDeliveries(
  lines: readonly { destination: Destination; amount: bigint; fee: bigint }[],
  messages: readonly IrisMessage[],
): (Delivery | undefined)[] {
  const left = [...messages];
  return lines.map((line) => {
    if (line.destination.tag !== "Cctp") return undefined;
    const domain = String(line.destination.values[0]);
    const to = evmAddress(line.destination);
    const burned = String((line.amount + line.fee) / 10n); // CCTP uses 6 decimals
    const i = left.findIndex((m) => {
      const body = m.decodedMessage?.decodedMessageBody;
      return (
        m.decodedMessage?.destinationDomain === domain &&
        body?.mintRecipient.toLowerCase() === to &&
        body?.amount === burned
      );
    });
    if (i === -1) return { stage: "burned" };
    const [m] = left.splice(i, 1);
    if (m!.forwardTxHash) return { stage: "delivered", txHash: m!.forwardTxHash };
    if (m!.status === "complete") {
      return {
        stage: "attested",
        message: m!.message,
        attestation: m!.attestation,
        forwardFailed: /fail/i.test(m!.forwardState ?? ""),
      };
    }
    return { stage: "burned" };
  });
}

async function rpc<T>(chain: Chain, method: string, params: unknown[]): Promise<T> {
  const r = await fetch(chain.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = (await r.json()) as { result?: T; error?: { message: string } };
  if (j.error || j.result === undefined) throw new Error(j.error?.message ?? `${chain.name} did not answer`);
  return j.result;
}

/** USDC held by `address` on its own chain, in 6-decimal units. */
export async function evmUsdcBalance(domain: number, address: string): Promise<bigint> {
  const chain = chainOf(domain);
  if (!chain) throw new Error(`Unknown CCTP domain ${domain}`);
  const data = `0x70a08231${address.slice(2).toLowerCase().padStart(64, "0")}`;
  return BigInt(await rpc<string>(chain, "eth_call", [{ to: chain.usdc, data }, "latest"]));
}

/** ABI-encodes receiveMessage(bytes message, bytes attestation). */
export function encodeReceiveMessage(message: string, attestation: string): string {
  const word = (n: number) => n.toString(16).padStart(64, "0");
  const bytes = (hex: string) => {
    const h = hex.replace(/^0x/, "");
    return word(h.length / 2) + h.padEnd(Math.ceil(h.length / 64) * 64, "0");
  };
  const m = bytes(message);
  return `0x57ecfd28${word(64)}${word(64 + m.length / 2)}${m}${bytes(attestation)}`;
}

interface Eip1193 {
  request(a: { method: string; params?: unknown[] }): Promise<unknown>;
}

/**
 * The fallback when Circle's forwarder does not deliver: any wallet with a
 * little gas can submit the attested message itself. The money can only go to
 * the recipient named in the message.
 */
export async function deliverWithWallet(domain: number, message: string, attestation: string): Promise<string> {
  const eth = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  const chain = chainOf(domain);
  if (!chain) throw new Error(`Unknown CCTP domain ${domain}`);
  if (!eth) throw new Error("No EVM wallet found in this browser. Install one such as MetaMask, then try again.");
  const [from] = (await eth.request({ method: "eth_requestAccounts" })) as string[];
  const chainId = `0x${chain.chainId.toString(16)}`;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch {
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId, chainName: chain.name, rpcUrls: [chain.rpc], blockExplorerUrls: [chain.explorer], nativeCurrency: { name: "Gas token", symbol: "ETH", decimals: 18 } }],
    });
  }
  return (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to: MESSAGE_TRANSMITTER, data: encodeReceiveMessage(message, attestation) }],
  })) as string;
}

export function randomEvmAddress(): string {
  return `0x${Buffer.from(crypto.getRandomValues(new Uint8Array(20))).toString("hex")}`;
}
