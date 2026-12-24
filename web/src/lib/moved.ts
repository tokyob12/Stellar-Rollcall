import { type Destination, sameDestination } from "./destination";
import { personId } from "./people";
import type { Run } from "./stellar";

/**
 * The run that last paid `who`, if it paid another address than `to`.
 *
 * A thief who holds someone's key only has to wait out the cooldown. If nobody
 * noticed by then, this is what tells the people who approve the next payroll.
 */
export function movedSince(earlier: { run: Run }[], who: string, to: Destination): Run | undefined {
  for (const { run } of earlier) {
    const paid = run.lines.filter((l, i) => run.line_status[i] === 1 && personId(l.recipient) === who);
    if (paid.length > 0) return paid.some((l) => sameDestination(l.destination, to)) ? undefined : run;
  }
}
