/** One run that pays every supported chain, on live testnet. `npm run test:testnet`. */
import { Keypair } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { CHAINS } from "../src/lib/chains";
import { evmDestination } from "../src/lib/destination";
import { type Delivery, evmUsdcBalance, fetchMessages, matchDeliveries, randomEvmAddress } from "../src/lib/iris";
import * as st from "../src/lib/stellar";

const USDC = 10_000_000n;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

it("delivers USDC on every supported chain", async () => {
  const admin = st.testSigner(Keypair.random().secret(), "admin");
  const people = CHAINS.map((chain) => ({ chain, signer: st.testSigner(Keypair.random().secret(), chain.name), evm: randomEvmAddress() }));
  for (const s of [admin, ...people.map((p) => p.signer)]) await st.fundWithFriendbot(s.address);
  const bought = await st.buyTestUsdc(admin, 200);
  const { value: id } = await st.deployTreasury(admin, { approvers: [admin.address], threshold: 1, maxPerRun: 100n * USDC, dailyLimit: 100n * USDC });
  await st.sendUsdc(admin, id, bought);
  await Promise.all(people.map((p) => st.setDestination(p.signer, evmDestination(p.chain.domain, p.evm))));

  const payments = people.map((p) => ({ recipient: p.signer.address, amount: USDC }));
  const runId = Number((await st.propose(id, admin, "Every chain", payments)).value);
  // Proposing counts as the proposer's approval, so this run is ready to pay.
  const hashes: string[] = [];
  await st.executeRun(id, admin, runId, (h) => hashes.push(h));
  console.log(`treasury ${id}\npaid in ${hashes.join(" ")}`);
  const run = (await st.getRun(id, runId))!;

  const t0 = Date.now();
  let deliveries: (Delivery | undefined)[] = [];
  const seen = new Set<string>();
  while (Date.now() - t0 < 15 * 60_000) {
    const messages = (await Promise.all(hashes.map(fetchMessages))).flat();
    deliveries = matchDeliveries(run.lines, messages);
    deliveries.forEach((d, i) => {
      const name = CHAINS[i]!.name;
      if (d?.stage !== "delivered" || seen.has(name)) return;
      seen.add(name);
      console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s ${name} ${d.txHash}`);
    });
    if (seen.size === CHAINS.length) break;
    await sleep(5000);
  }
  console.log(deliveries.map((d, i) => `${CHAINS[i]!.name}: ${d?.stage}`).join("\n"));
  expect(deliveries.map((d) => d?.stage)).toEqual(CHAINS.map(() => "delivered"));
  await sleep(10_000);
  for (const p of people) expect(await evmUsdcBalance(p.chain.domain, p.evm), p.chain.name).toBeGreaterThanOrEqual(1_000_000n);
}, 1_200_000);
