import { expect, it } from "vitest";
import { explain, retryRead, treasuryErrors } from "../src/lib/errors";

it("repeats a read after a dropped connection", async () => {
  let calls = 0;
  const value = await retryRead(async () => {
    if (++calls < 3) throw new TypeError("fetch failed");
    return 7;
  }, 1);
  expect([value, calls]).toEqual([7, 3]);
});

it("does not repeat a refusal, and gives up after four dropped connections", async () => {
  let calls = 0;
  await expect(retryRead(async () => (calls++, Promise.reject(new Error("Error(Contract, #9)"))), 1)).rejects.toThrow("#9");
  expect(calls).toBe(1);
  calls = 0;
  await expect(retryRead(async () => (calls++, Promise.reject(new TypeError("Failed to fetch"))), 1)).rejects.toThrow("fetch");
  expect(calls).toBe(4);
});

it("explains a refusal once and keeps its code", () => {
  const once = explain(new Error("HostError: Error(Contract, #9)"), treasuryErrors);
  expect(explain(once, treasuryErrors)).toBe(once);
  expect(once).toMatchObject({ code: 9 });
});

it("explains a contract refusal and a dropped connection", () => {
  expect(explain(new Error("HostError: Error(Contract, #9)"), treasuryErrors).message).toBe(treasuryErrors[9]);
  expect(explain(new TypeError("fetch failed"), treasuryErrors).message).toMatch(/connection to Stellar dropped/);
});
