/** Ethereum accounts: the text they sign, and what a wallet does with it. */
import { readFileSync } from "node:fs";
import { Buffer } from "buffer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { evmDestination, stellarDestination } from "../src/lib/destination";
import { connectEvmWallet, type EvmProvider, findEvmWallets, hasTypo, newEvmSecret, testTextSigner } from "../src/lib/evm";
import { personId, toPerson } from "../src/lib/people";
import { isTextFor, requestText } from "../src/lib/signedText";

const testdata = (name: string) => readFileSync(new URL(`../../testdata/${name}`, import.meta.url), "utf8");
const REGISTRY = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const UNTIL = 1_798_137_000; // 2026-12-24 18:30:00 UTC
const owner = `0x${testdata("signed-text.address").trim()}`;
const set = { tag: "Set", values: [evmDestination(6, owner)] } as const;

describe("the text to sign", () => {
  it("is word for word the one the contract is tested with", () => {
    expect(requestText(REGISTRY, set, 0, UNTIL)).toBe(testdata("signed-text.txt"));
  });
  it("is refused when a server changes anything but the request number", () => {
    const text = requestText(REGISTRY, set, 7, UNTIL);
    expect(isTextFor(text, REGISTRY, set, UNTIL)).toBe(true);
    const elsewhere = { tag: "Set", values: [evmDestination(6, `0x${"66".repeat(20)}`)] } as const;
    expect(isTextFor(requestText(REGISTRY, elsewhere, 7, UNTIL), REGISTRY, set, UNTIL)).toBe(false);
    expect(isTextFor(`${text}\nRequest number: 8`, REGISTRY, set, UNTIL)).toBe(false);
    expect(isTextFor(text, REGISTRY, { tag: "Remove", values: undefined }, UNTIL)).toBe(false);
    expect(isTextFor(text, REGISTRY, set, UNTIL + 1)).toBe(false);
    expect(isTextFor("", REGISTRY, set, UNTIL)).toBe(false);
  });
  it("names Stellar and unknown chains", () => {
    const stellar = { tag: "Set", values: [stellarDestination(REGISTRY)] } as const;
    expect(requestText(REGISTRY, stellar, 0, UNTIL)).toContain(`Pay me at: ${REGISTRY}\nOn: Stellar\n`);
    const other = { tag: "Set", values: [evmDestination(99, owner)] } as const;
    expect(requestText(REGISTRY, other, 0, UNTIL)).toContain("On: another chain (CCTP domain 99)\n");
  });
});

describe("Ethereum accounts", () => {
  it("test keys have the address and signature that Ethereum gives them", async () => {
    // The first account of Hardhat and Anvil, whose key is public.
    const s = testTextSigner("ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", "");
    expect(s.address).toBe("0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266");
    expect(await s.signText("hello")).toMatch(/^[0-9a-f]{128}(1b|1c)$/);
    expect(newEvmSecret()).not.toBe(newEvmSecret());
  });
  it("notices a mistyped address", () => {
    for (const good of ["0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359"]) {
      expect(hasTypo(good)).toBe(false);
      expect(hasTypo(good.toLowerCase())).toBe(false);
      expect(hasTypo(good.replace("9", "8"))).toBe(true);
    }
  });
  it("are people in the registry, like Stellar accounts", () => {
    for (const id of [owner, REGISTRY]) expect(personId(toPerson(id))).toBe(id);
    expect(toPerson(owner)).toEqual({ tag: "Evm", values: [Buffer.from(owner.slice(2), "hex")] });
  });
});

describe("wallets in the browser", () => {
  afterEach(() => vi.unstubAllGlobals());
  const account = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
  const provider = (signature: string) => {
    const request = vi.fn(async ({ method }: { method: string }) => (method === "eth_requestAccounts" ? [account] : signature));
    return { request } satisfies EvmProvider;
  };
  const announce = (page: EventTarget, name: string, icon: string) =>
    page.addEventListener("eip6963:requestProvider", () => {
      page.dispatchEvent(Object.assign(new Event("eip6963:announceProvider"), { detail: { info: { rdns: name, name, icon }, provider: provider("") } }));
    });

  it("finds every wallet that announces itself, and loads no remote icon", async () => {
    const page = new EventTarget();
    vi.stubGlobal("window", page);
    announce(page, "One", "data:image/png;base64,AA");
    announce(page, "Two", "https://tracker.example/icon.png");
    announce(page, "MetaMask", "data:image/png;base64,BB");
    const found = await findEvmWallets(1);
    expect(found.map((w) => [w.name, w.icon])).toEqual([["MetaMask", "data:image/png;base64,BB"], ["One", "data:image/png;base64,AA"], ["Two", undefined]]);
  });
  it("falls back to window.ethereum, and finds nothing in a browser without wallets", async () => {
    vi.stubGlobal("window", new EventTarget());
    expect(await findEvmWallets(1)).toEqual([]);
    const old = provider("");
    vi.stubGlobal("window", Object.assign(new EventTarget(), { ethereum: old }));
    expect((await findEvmWallets(1)).map((w) => w.provider)).toEqual([old]);
  });
  it("sends the text as hex to personal_sign", async () => {
    const p = provider(`0x${"ab".repeat(65)}`);
    const me = await connectEvmWallet({ name: "One", provider: p });
    expect(me.address).toBe(account.toLowerCase());
    expect(await me.signText("Rollcall’s")).toBe("ab".repeat(65));
    expect(p.request).toHaveBeenLastCalledWith({ method: "personal_sign", params: ["0x526f6c6c63616c6ce2809973", account] });
  });
  it("explains why a smart contract wallet cannot sign", async () => {
    const me = await connectEvmWallet({ name: "One", provider: provider(`0x${"ab".repeat(200)}`) });
    await expect(me.signText("x")).rejects.toThrow(/smart contract wallet/);
  });
});
