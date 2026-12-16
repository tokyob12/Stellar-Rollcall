/** The whole app flow against live testnet, without a browser. `npm run test:testnet`. */
import { expect, it } from "vitest";
import { evmDestination } from "../src/lib/destination";
import { encodeReceiveMessage, evmUsdcBalance, fetchMessages, matchDeliveries } from "../src/lib/iris";
import { newSandbox, PAY, registerTeam, setUpCompany, signerOf } from "../src/lib/sandbox";
import * as st from "../src/lib/stellar";
import { chainOf, MESSAGE_TRANSMITTER } from "../src/lib/chains";

it("sets up a company, refuses a thief, and pays three chains", async () => {
  const t0 = Date.now();
  const log = (m: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s ${m}`);
  let s = await setUpCompany(newSandbox(), log);
  const id = s.treasury!;
  log(`treasury ${id}`);
  await expect(st.propose(id, signerOf(s, "nadia"), "too early", [{ recipient: signerOf(s, "ben").address, amount: 10n }])).rejects.toThrow(/not said where/);
  s = await registerTeam(s);
  log("registered");

  const payments = PAY.map((p) => ({ recipient: signerOf(s, p.person).address, amount: p.amount }));
  const runId = Number((await st.propose(id, signerOf(s, "nadia"), "December", payments)).value);
  await expect(st.executeRun(id, signerOf(s, "ana"), runId, () => {})).rejects.toThrow(/more approvals/);
  await st.approve(id, signerOf(s, "omar"), runId);
  log("approved");

  // Ben's stolen key asks for a change; Chloe's deletes and registers again.
  await st.setDestination(signerOf(s, "ben"), evmDestination(6, s.thief));
  await st.removeDestination(signerOf(s, "chloe"));
  await st.setDestination(signerOf(s, "chloe"), evmDestination(3, s.thief));

  const hashes: string[] = [];
  await st.executeRun(id, signerOf(s, "ana"), runId, (h) => hashes.push(h));
  log(`executed ${hashes.join(" ")}`);
  const run = (await st.getRun(id, runId))!;
  expect(run.line_status).toEqual([1, 1, 2]); // paid, paid to the approved address, held
  expect(await st.findPayouts(id, runId, Number(run.created_at))).toEqual(hashes);

  // 32 lines are too many for one transaction, so the run is split.
  const many = Array(32).fill({ recipient: signerOf(s, "ana").address, amount: 10n });
  const big = Number((await st.propose(id, signerOf(s, "nadia"), "Split", many)).value);
  await st.approve(id, signerOf(s, "omar"), big);
  const parts: string[] = [];
  await st.executeRun(id, signerOf(s, "ana"), big, (h) => parts.push(h));
  expect(parts).toHaveLength(2);
  expect((await st.getRun(id, big))!.status).toBe(2);
  log("split run paid");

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
  expect(await evmUsdcBalance(6, s.evm.ben)).toBe(35_000_000n);
  expect(await evmUsdcBalance(6, s.thief)).toBe(0n);
}, 600_000);
