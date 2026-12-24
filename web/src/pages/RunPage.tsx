import { useEffect, useState } from "react";
import { duration } from "../lib/format";
import { useSession } from "../lib/session";
import { approve, cancelRun, type Config, executeRun, explorerTx, getRuns, getTreasury, type Run } from "../lib/stellar";
import { rememberTx } from "../lib/store";
import { useRun } from "../lib/useRun";
import { Act, Ext, Who } from "../ui/bits";
import { RunSheet } from "../ui/RunSheet";
import { countedApprovals, runState } from "./TreasuryPage";

export function RunPage({ treasury, runId }: { treasury: string; runId: number }) {
  const { signer } = useSession();
  const live = useRun(treasury, runId);
  const [config, setConfig] = useState<Config>();
  const [earlier, setEarlier] = useState<{ run: Run }[]>();
  useEffect(() => {
    getTreasury(treasury).then((t) => setConfig(t.config), () => {});
    getRuns(treasury, runId).then(setEarlier, () => {});
  }, [treasury, runId]);

  const { run } = live;
  if (live.missing) {
    return (
      <div className="page">
        <h1>There is no run {runId} here</h1>
        <p>
          <a href={`#/treasury/${treasury}`}>See this treasury’s runs</a>
        </p>
      </div>
    );
  }
  if (!run || !config) {
    return <div className="page">{live.error ? <p className="error">{live.error}</p> : "Reading the run from Stellar"}</div>;
  }

  const counted = countedApprovals(run, config);
  const ready = counted.length >= config.threshold;
  const expired = run.status === 0 && Number(run.expires_at) < Date.now() / 1000;
  const canApprove = run.status === 0 && !expired && !!signer && config.approvers.includes(signer.address) && !run.approvals.includes(signer.address);
  const canCancel = run.status < 2 && !!signer && config.approvers.includes(signer.address);
  const canPay = !!signer && ((run.status === 0 && ready && !expired) || run.status === 1);

  return (
    <div className="page">
      <p>
        <a href={`#/treasury/${treasury}`}>All runs of this treasury</a>
      </p>
      <h1>{run.reference || `Run ${runId}`}</h1>
      <p className="lede">
        {runState(run, config)}
        {run.status === 0 && !expired && `. Expires in ${duration(Number(run.expires_at) - Date.now() / 1000)}.`}
      </p>
      <RunSheet run={run} deliveries={live.deliveries} title={`Run ${runId}`} earlier={earlier} />
      <div className="choices">
        {canApprove && (
          <Act busy="Signing" run={async () => { await approve(treasury, signer!, runId); live.refresh(); }}>
            Approve as {signer!.label}
          </Act>
        )}
        {canPay && (
          <Act
            busy="Paying"
            run={async () => {
              await executeRun(treasury, signer!, runId, (h) => rememberTx(treasury, runId, h));
              live.refresh();
            }}
          >
            {run.status === 1 ? "Pay the rest" : "Pay everyone"}
          </Act>
        )}
        {canCancel && (
          <Act quiet busy="Cancelling" run={async () => { await cancelRun(treasury, signer!, runId); live.refresh(); }}>
            {run.status === 1 ? "Cancel the rest" : "Cancel the run"}
          </Act>
        )}
      </div>
      {run.status === 0 && !ready && !canApprove && !expired && (
        <p className="note">Waiting for another approver to sign. Switch accounts in the header if you hold their key.</p>
      )}
      <dl className="facts">
        <div>
          <dt>Approved by</dt>
          <dd className="people">
            {counted.map((a) => (
              <Who key={a} address={a} />
            ))}
          </dd>
        </div>
        {live.txs.length > 0 && (
          <div>
            <dt>{live.txs.length === 1 ? "Stellar transaction" : "Stellar transactions"}</dt>
            <dd>
              {live.txs.map((h) => (
                <p key={h}>
                  <Ext href={explorerTx(h)}>{h}</Ext>
                </p>
              ))}
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}
