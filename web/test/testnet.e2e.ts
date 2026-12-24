/** The whole app flow against live testnet, without a browser. `npm run test:testnet`. */
import { expect, it } from "vitest";
import { evmDestination, sameDestination } from "../src/lib/destination";
import { testTextSigner } from "../src/lib/evm";
import { encodeReceiveMessage, evmUsdcBalance, fetchMessages, matchDeliveries } from "../src/lib/iris";
import { addressOf, newSandbox, PAY, registerTeam, setUpCompany, signerOf, wishOf } from "../src/lib/sandbox";
import * as st from "../src/lib/stellar";
import { chainOf, MESSAGE_TRANSMITTER } from "../src/lib/chains";

it("sets up a company, refuses a thief, and pays three chains", async () => {
  const t0 = Date.now();
  const log = (m: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s ${m}`);
  let s = await setUpCompany(newSandbox(), log);
  const id = s.treasury!;
  log(`treasury ${id}`);
  const [nadia, omar] = [signerOf(s, "nadia"), signerOf(s, "omar")];
  await expect(st.propose(id, nadia, "too early", [{ who: s.ben.address, amount: 10n }])).rejects.toThrow(/not said where/);

  // Ben has an Ethereum key and no Stellar account. Nobody can sign for him.
  const ben = testTextSigner(s.ben.secret!, "Ben");
  const impostor = { ...testTextSigner("66".repeat(32), "Thief"), address: ben.address };
  await expect(st.setDestination(impostor, evmDestination(6, s.thief), nadia)).rejects.toThrow(/different account/);
  s = await registerTeam(s, ben);
  expect(sameDestination((await st.getDestination(ben.address)).current, wishOf(s, "ben"))).toBe(true);
  log("registered");

  const pay = PAY.map((p) => ({ who: addressOf(s, p.member), amount: p.amount }));
  const runId = Number((await st.propose(id, nadia, "December", pay)).value);
  await expect(st.executeRun(id, signerOf(s, "ana"), runId, () => {})).rejects.toThrow(/more approvals/);
  await st.approve(id, omar, runId);
  log("approved");

  // A stolen admin key asks for other approvers. It has to wait, and Omar objects.
  await st.requestChange(id, nadia, { tag: "Approvers", values: [[signerOf(s, "chloe").address], 1] });
  expect((await st.getTreasury(id)).change?.change.tag).toBe("Approvers");
  await expect(st.applyChange(id, nadia)).rejects.toThrow(/wait out its delay/);
  await st.objectToChange(id, omar);
  const after = await st.getTreasury(id);
  expect([after.change, after.config.approvers]).toEqual([undefined, [nadia.address, omar.address]]);
  log("admin change stopped");

  // Ben's stolen key asks for a change; Chloe's deletes and registers again.
  await st.setDestination(ben, evmDestination(6, s.thief), nadia);
  await st.removeDestination(signerOf(s, "chloe"));
  await st.setDestination(signerOf(s, "chloe"), evmDestination(3, s.thief));

  const hashes: string[] = [];
  await st.executeRun(id, signerOf(s, "ana"), runId, (h) => hashes.push(h));
  log(`executed ${hashes.join(" ")}`);
  const run = (await st.getRun(id, runId))!;
  expect(run.line_status).toEqual([1, 1, 2]); // paid, paid to the approved address, held
  // Only what was paid counts against the daily limit: 42, and 35 with its fee budget.
  expect((await st.getTreasury(id)).spent).toBe(771_000_000n);
  expect(await st.findPayouts(id, runId, Number(run.created_at))).toEqual(hashes);

  // 32 lines are too many for one transaction, so the run is split.
  const many = Array(32).fill({ who: signerOf(s, "ana").address, amount: 10n });
  const big = Number((await st.propose(id, nadia, "Split", many)).value);
  await st.approve(id, omar, big);
  const parts: string[] = [];
  await st.executeRun(id, signerOf(s, "ana"), big, (h) => parts.push(h));
  expect(parts).toHaveLength(2);
  expect((await st.getRun(id, big))!.status).toBe(2);
  log("split run paid");

  // Ben notices the thief's request and cancels it.
  expect((await st.getDestination(ben.address)).pending).toBeDefined();
  await st.cancelChange(ben, nadia);
  expect((await st.getDestination(ben.address)).pending).toBeUndefined();

  for (let i = 0; ; i++) {
    const msgs = await fetchMessages(hashes[0]!);
    const d = matchDeliveries(run.lines, msgs)[1];
    if (d?.stage === "delivered") {
      log(`delivered ${d.txHash}`);
      // Circle already used this message, so replaying our fallback call must
      // be refused as a used nonce: proof that the encoding is understood.
      const chain = chainOf(6)!;
      const r = await fetch(chain.rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: MESSAGE_TRANSMITTER, data: encodeReceiveMessage(msgs[0]!.message, msgs[0]!.attestation) }, "latest"] }),
      });
      expect(JSON.stringify(await r.json())).toMatch(/Nonce already used/);
      break;
    }
    if (i > 60) throw new Error("not delivered in 5 minutes");
    await new Promise((ok) => setTimeout(ok, 5000));
  }
  await new Promise((ok) => setTimeout(ok, 4000));
  expect(await evmUsdcBalance(6, s.ben.address)).toBe(35_000_000n);
  expect(await evmUsdcBalance(6, s.thief)).toBe(0n);
}, 600_000);
