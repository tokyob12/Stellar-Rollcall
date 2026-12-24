/** Ethereum accounts: checking addresses, finding wallets, signing texts. */
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils";

export function isEvmAddress(text: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(text);
}

/**
 * Capitals in an Ethereum address are a checksum (EIP-55), so a mistyped
 * character shows. All lower or all upper case carries no checksum.
 */
export function hasTypo(address: string): boolean {
  const a = address.slice(2);
  if (a === a.toLowerCase() || a === a.toUpperCase()) return false;
  const hash = bytesToHex(keccak_256(utf8ToBytes(a.toLowerCase())));
  return [...a].some((c, i) => /[a-f]/i.test(c) && (c === c.toUpperCase()) !== parseInt(hash[i]!, 16) >= 8);
}

/** An Ethereum account that signs texts: a wallet or a throwaway test key. */
export interface TextSigner {
  /** In lower case. */
  address: string;
  label: string;
  kind: "wallet" | "test";
  /** `personal_sign`: r, s and v in 65 bytes of hex. */
  signText(text: string): Promise<string>;
}

// ----- throwaway keys -----

export const newEvmSecret = (): string => bytesToHex(secp256k1.utils.randomPrivateKey());

export function testTextSigner(secret: string, label: string): TextSigner {
  const publicKey = secp256k1.getPublicKey(secret, false).slice(1);
  return {
    address: `0x${bytesToHex(keccak_256(publicKey).slice(12))}`,
    label,
    kind: "test",
    async signText(text) {
      const body = utf8ToBytes(text);
      const hash = keccak_256(concatBytes(utf8ToBytes(`\x19Ethereum Signed Message:\n${body.length}`), body));
      const signature = secp256k1.sign(hash, secret);
      return signature.toCompactHex() + bytesToHex(Uint8Array.of(27 + signature.recovery));
    },
  };
}

// ----- wallets in the browser -----

export interface EvmProvider {
  request(a: { method: string; params?: unknown[] }): Promise<unknown>;
}
export interface EvmWallet {
  name: string;
  icon?: string;
  provider: EvmProvider;
}

/** Wallets answer an event (EIP-6963). Older ones only set `window.ethereum`. */
export async function findEvmWallets(waitMs = 150): Promise<EvmWallet[]> {
  const found = new Map<string, EvmWallet>();
  const onAnswer = (e: Event) => {
    const { info, provider } = (e as CustomEvent<{ info: { rdns: string; name: string; icon: string }; provider: EvmProvider }>).detail;
    const icon = info.icon.startsWith("data:image/") ? info.icon : undefined; // never load one from a server
    found.set(info.rdns, { name: info.name, icon, provider });
  };
  window.addEventListener("eip6963:announceProvider", onAnswer);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((ok) => setTimeout(ok, waitMs));
  window.removeEventListener("eip6963:announceProvider", onAnswer);
  const old = (window as unknown as { ethereum?: EvmProvider }).ethereum;
  if (found.size === 0 && old) return [{ name: "your Ethereum wallet", provider: old }];
  const best = (w: EvmWallet) => Number(w.name === "MetaMask"); // the one most people know goes first
  return [...found.values()].sort((a, b) => best(b) - best(a));
}

export async function connectEvmWallet({ name, provider }: EvmWallet): Promise<TextSigner> {
  const [account] = (await provider.request({ method: "eth_requestAccounts" })) as string[];
  if (!account) throw new Error("The wallet did not share an account.");
  return {
    address: account.toLowerCase(),
    label: name,
    kind: "wallet",
    async signText(text) {
      const params = [`0x${bytesToHex(utf8ToBytes(text))}`, account];
      const signature = String(await provider.request({ method: "personal_sign", params })).replace(/^0x/, "");
      if (!/^[0-9a-f]{130}$/i.test(signature)) {
        throw new Error("This is a smart contract wallet. The registry can only check signatures from a regular Ethereum account.");
      }
      return signature;
    },
  };
}
