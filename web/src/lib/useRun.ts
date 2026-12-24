import { useCallback, useEffect, useRef, useState } from "react";
import demoRun from "../../../deployments/demo-run.json";
import { type Delivery, fetchMessages, matchDeliveries } from "./iris";
import { deployment, findPayouts, getRun, type Run } from "./stellar";
import { knownTxs, rememberTx } from "./store";

export interface LiveRun {
  run?: Run;
  missing: boolean;
  txs: string[];
  deliveries: (Delivery | undefined)[];
  error?: string;
  refresh(): void;
}

const POLL_MS = 5000;
const NOTHING = { missing: false, txs: [], deliveries: [] };

/** Reads a run and follows its payouts until everything has landed. */
export function useRun(treasury?: string, runId?: number): LiveRun {
  const [state, setState] = useState<Omit<LiveRun, "refresh">>(NOTHING);
  const [tick, setTick] = useState(0);
  const searched = useRef<string>(undefined);

  useEffect(() => setState(NOTHING), [treasury, runId]);
  useEffect(() => {
    if (!treasury || !runId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const step = async () => {
      let again = true;
      try {
        const run = await getRun(treasury, runId);
        if (!live) return;
        if (!run) {
          setState({ ...NOTHING, missing: true });
          return;
        }
        let txs = knownTxs(treasury, runId);
        if (treasury === deployment.treasury && String(runId) === demoRun.run_id) txs = [demoRun.stellar_tx];
        const key = `${treasury}/${runId}/${run.next_line}`;
        if (run.next_line > 0 && txs.length === 0 && searched.current !== key) {
          txs = await findPayouts(treasury, runId, Number(run.created_at));
          searched.current = key;
          for (const t of txs) rememberTx(treasury, runId, t);
        }
        const messages = (await Promise.all(txs.map(fetchMessages))).flat();
        const paid = run.lines.map((l, i) => ({ l, i })).filter(({ i }) => run.line_status[i] === 1);
        const matched = matchDeliveries(paid.map((p) => p.l), messages);
        const deliveries = run.lines.map((_, i) => matched[paid.findIndex((p) => p.i === i)]);
        if (!live) return;
        setState({ run, missing: false, txs, deliveries });
        again = run.status < 2 || (txs.length > 0 && deliveries.some((d) => d && d.stage !== "delivered"));
      } catch (e) {
        if (live) setState((s) => ({ ...s, error: (e as Error).message }));
      }
      if (live && again) timer = setTimeout(step, POLL_MS);
    };
    void step();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [treasury, runId, tick]);

  return { ...state, refresh: useCallback(() => setTick((t) => t + 1), []) };
}
