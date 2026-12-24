import { describe, expect, it } from "vitest";
import type { Destination } from "../src/lib/destination";
import { movedSince } from "../src/lib/moved";
import { toPerson } from "../src/lib/people";
import type { Run } from "../src/lib/stellar";

const [PAID, HELD] = [1, 2];
const ben = "0x2aa84a1378439c1ed0764072744b24a49a70ee33";
const ana = "GAPRSOKLYIODD35V7QAMMEBZ4VCOKIT7HCOEBO7AUNLHYLJEKULK3XGU";
const onBase = (last: number): Destination => ({ tag: "Cctp", values: [6, Buffer.from([...Array(31).fill(0), last])] });

const run = (reference: string, ...lines: [who: string, to: Destination, status: number][]) => ({
  run: {
    reference,
    lines: lines.map(([who, destination]) => ({ recipient: toPerson(who), destination, amount: 1n, fee: 0n })),
    line_status: lines.map(([, , status]) => status),
  } as unknown as Run,
});

describe("pointing out a new address before anyone approves", () => {
  it("names the run that last paid them somewhere else", () => {
    const earlier = [run("November", [ana, onBase(9), PAID]), run("October", [ben, onBase(1), PAID])];
    expect(movedSince(earlier, ben, onBase(2))?.reference).toBe("October");
    expect(movedSince(earlier, ben, onBase(1))).toBeUndefined();
  });

  it("looks at their latest payment only, so an old address does not count for ever", () => {
    const earlier = [run("November", [ben, onBase(2), PAID]), run("October", [ben, onBase(1), PAID])];
    expect(movedSince(earlier, ben, onBase(2))).toBeUndefined();
    expect(movedSince(earlier, ben, onBase(1))?.reference).toBe("November");
  });

  it("ignores lines that were not paid, and says nothing about a first payment", () => {
    expect(movedSince([run("November", [ben, onBase(1), HELD])], ben, onBase(2))).toBeUndefined();
    expect(movedSince([], ben, onBase(2))).toBeUndefined();
  });
});
