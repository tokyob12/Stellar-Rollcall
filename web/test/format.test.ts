import { describe, expect, it } from "vitest";
import { nextChunk } from "../src/lib/chunk";
import { describeDestination, evmDestination, sameDestination, stellarDestination } from "../src/lib/destination";
import { explain, registryErrors, treasuryErrors } from "../src/lib/errors";
import { duration, formatUsdc, parsePayList, parseUsdc } from "../src/lib/format";
import { encodeReceiveMessage, matchDeliveries } from "../src/lib/iris";

const G = "GAPRSOKLYIODD35V7QAMMEBZ4VCOKIT7HCOEBO7AUNLHYLJEKULK3XGU";
const C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const EVM = "0x5c0e8c125dff3d26c09a264e994d1c63608674d7";

describe("amounts", () => {
  it("round-trips without losing a stroop", () => {
    expect(parseUsdc("12.5")).toBe(125_000_000n);
    expect(formatUsdc(125_000_000n)).toBe("12.50");
    expect(formatUsdc(parseUsdc("1234567.1234567"))).toBe("1,234,567.1234567");
  });
  it("rejects what is not an amount", () => {
    for (const bad of ["", "0", "-1", "1e3", "1.12345678", "1,000", "abc"]) expect(() => parseUsdc(bad)).toThrow();
  });
});

it("says how long in two units at most", () => {
  expect([45, 600, 605, 86_400, 95_000].map(duration)).toEqual(["45 s", "10 min", "10 min 5 s", "1 d", "1 d 2 h"]);
});

describe("pay list", () => {
  it("reads names, headers, semicolons and quotes", () => {
    const { rows, errors } = parsePayList(`name,address,amount\nAna, ${G}, 10\n"Ben";${C};2.5\n\n${G}\t1`);
    expect(errors).toEqual([]);
    expect(rows.map((r) => [r.name, r.amount])).toEqual([["Ana", 100_000_000n], ["Ben", 25_000_000n], ["", 10_000_000n]]);
  });
  it("takes people who sign with an Ethereum account", () => {
    const checksummed = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    const { rows, errors } = parsePayList(`Ben, ${checksummed}, 3\n${checksummed.replace("5aA", "5aa")}, 3`);
    expect(rows).toEqual([{ name: "Ben", address: checksummed.toLowerCase(), amount: 30_000_000n }]);
    expect(errors).toHaveLength(1); // a capital was wrong, so a character may be too
  });
  it("names the line that is wrong", () => {
    const { rows, errors } = parsePayList(`${G}, 10\nnobody, 5\n${G}\n${G}, ten`);
    expect(rows).toHaveLength(1);
    expect(errors.map((e) => e.slice(0, 6))).toEqual(["Line 2", "Line 3", "Line 4"]);
  });
});

describe("destinations", () => {
  it("pads an EVM address to 32 bytes and reads it back", () => {
    const d = evmDestination(6, EVM);
    expect(describeDestination(d)).toMatchObject({ chain: "Base Sepolia", full: EVM });
    expect(sameDestination(d, evmDestination(6, EVM.toUpperCase().replace("0X", "0x")))).toBe(true);
    expect(sameDestination(d, evmDestination(3, EVM))).toBe(false);
  });
  it("refuses the zero address and malformed input", () => {
    expect(() => evmDestination(6, `0x${"0".repeat(40)}`)).toThrow(/zero/);
    expect(() => evmDestination(6, "0x12")).toThrow();
    expect(() => evmDestination(6, "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1Beaed")).toThrow(/wrong character/);
    expect(() => stellarDestination(EVM)).toThrow();
  });
});

describe("deliveries", () => {
  const line = { destination: evmDestination(6, EVM), amount: 100_000_000n, fee: 1_000_000n };
  const msg = (over = {}) => ({
    message: "0x01", attestation: "0x02", status: "complete", forwardTxHash: "0xaa",
    decodedMessage: { destinationDomain: "6", decodedMessageBody: { mintRecipient: EVM, amount: "10100000" } }, ...over,
  });
  it("gives two identical lines two different messages", () => {
    const r = matchDeliveries([line, line], [msg(), msg({ forwardTxHash: "0xbb" })]);
    expect(r).toEqual([{ stage: "delivered", txHash: "0xaa" }, { stage: "delivered", txHash: "0xbb" }]);
  });
  it("reports burned, attested and Stellar lines", () => {
    const stellar = { destination: stellarDestination(G), amount: 1n, fee: 0n };
    const [a, b] = matchDeliveries([stellar, line], []);
    expect(a).toBeUndefined();
    expect(b).toEqual({ stage: "burned" });
    expect(matchDeliveries([line], [msg({ forwardTxHash: null, forwardState: "FAILED" })])[0]).toMatchObject({ stage: "attested", forwardFailed: true });
  });
  it("ABI-encodes receiveMessage", () => {
    const d = encodeReceiveMessage("0x0102", `0x${"ab".repeat(33)}`);
    expect(d.slice(0, 10)).toBe("0x57ecfd28");
    const words = d.slice(10).match(/.{64}/g)!;
    expect(words.map((w) => w.replace(/^0+/, ""))).toEqual(["40", "80", "2", `0102${"0".repeat(60)}`.slice(1), "21", "ab".repeat(32), `ab${"0".repeat(62)}`]);
  });
});

describe("errors", () => {
  it("explains contract errors", () => {
    expect(explain(new Error("HostError: Error(Contract, #13)"), treasuryErrors).message).toMatch(/more approvals/);
    expect(explain(new Error("HostError: Error(Contract, #6)"), registryErrors).message).toMatch(/already get paid/);
  });
});

describe("splitting a run", () => {
  const lines = (cctp: number, stellar: number) => [
    ...Array.from({ length: cctp }, () => ({ destination: { tag: "Cctp" as const } })),
    ...Array.from({ length: stellar }, () => ({ destination: { tag: "Stellar" as const } })),
  ];
  it("stays under what testnet accepts", () => {
    expect(nextChunk(lines(20, 0), 0)).toBe(6);
    expect(nextChunk(lines(0, 40), 0)).toBe(23);
    expect(nextChunk(lines(3, 2), 0)).toBe(5);
    expect(nextChunk(lines(3, 2), 4)).toBe(1);
  });
});
