import { useCallback, useEffect, useState } from "react";
import { describeDestination, type Destination } from "../lib/destination";
import { duration, formatUsdc, parsePayList, type PayRow } from "../lib/format";
import { useSession } from "../lib/session";
import {
  buyTestUsdc,
  explorerContract,
  type Config,
  getDestination,
  getRuns,
  getTreasury,
  pause,
  propose,
  type Run,
  sendUsdc,
  type TreasuryState,
  unpause,
} from "../lib/stellar";
import { movedSince } from "../lib/moved";
import { addressOf, PAY, TEAM } from "../lib/sandbox";
import { myTreasuries, rememberTreasury } from "../lib/store";
import { PendingChange, RequestChange } from "../ui/AdminChange";
import { Act, Ext, Where, Who } from "../ui/bits";
import { NewAddress, Sheet } from "../ui/RunSheet";
import { short } from "../lib/format";
import { deployment } from "../lib/stellar";

/** Approvals of people who have since been removed no longer count. */
export const countedApprovals = (r: Run, c: Config) => r.approvals.filter((a) => c.approvers.includes(a));

export const runState = (r: Run, c: Config): string => {
  const n = (s: number) => r.line_status.filter((x) => x === s).length;
  const outcome = [`${n(1)} paid`, n(2) && `${n(2)} held`, n(3) && `${n(3)} not sent`].filter(Boolean).join(", ");
  if (r.status === 3) return r.next_line > 0 ? `Cancelled after ${outcome}` : "Cancelled";
  if (r.status === 2) return outcome;
  if (r.status === 1) return `Paying, ${r.next_line} of ${r.lines.length} done`;
  if (Number(r.expires_at) < Date.now() / 1000) return "Expired";
  const approvals = countedApprovals(r, c).length;
  return approvals >= c.threshold ? "Ready to pay" : `${approvals} of ${c.threshold} approvals`;
};

export function TreasuryPage({ id }: { id: string }) {
  const { signer } = useSession();
  const [t, setT] = useState<TreasuryState>();
  const [runs, setRuns] = useState<{ id: number; run: Run }[]>([]);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    try {
      const state = await getTreasury(id);
      setT(state);
      setError(undefined);
      setRuns(await getRuns(id, state.runCount + 1));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  if (error) {
    return (
      <div className="page">
        <h1>This treasury did not load</h1>
        <p className="error">{error}</p>
        <Act busy="Trying" run={load}>
          Try again
        </Act>
      </div>
    );
  }
  if (!t) return <div className="page">Reading the treasury from Stellar</div>;

  const approver = !!signer && t.config.approvers.includes(signer.address);
  const admin = signer?.address === t.config.admin;
  const c = t.config;
  const left = c.daily_limit - t.spent;
  const others = [...new Set([deployment.treasury, ...myTreasuries()])].filter((x) => x !== id);

  return (
    <div className="page">
      <h1>
        <span className="num">{formatUsdc(t.balance)}</span> USDC in the treasury
      </h1>
      <p className="lede">
        <Ext href={explorerContract(id)}>{short(id, 8, 8)}</Ext>
        {id === deployment.treasury && " is the demo treasury. You can look but not approve."}
        {t.paused && <mark className="held">Paused</mark>}
      </p>
      {t.change && <PendingChange id={id} config={t.config} pending={t.change} signer={signer} reload={load} />}

      <dl className="facts across">
        <div>
          <dt>Approvals needed</dt>
          <dd>
            {t.config.threshold} of {t.config.approvers.length}
          </dd>
        </div>
        <div>
          <dt>Limit per run</dt>
          <dd>{formatUsdc(t.config.max_per_run)}</dd>
        </div>
        <div>
          <dt>Left of the daily limit</dt>
          <dd>{formatUsdc(left > 0n ? left : 0n)}</dd>
        </div>
        <div>
          <dt>Admin changes wait</dt>
          <dd>{duration(Number(t.config.admin_delay_secs))}</dd>
        </div>
        <div>
          <dt>Approvers</dt>
          <dd className="people">
            {t.config.approvers.map((a) => (
              <Who key={a} address={a} />
            ))}
          </dd>
        </div>
      </dl>

      <Sheet title="Runs" note={t.runCount > 10 ? "last 10" : undefined}>
        {runs.length === 0 && <li className="row wide">{t.runCount ? "Reading runs" : "No runs yet. Propose the first one below."}</li>}
        {runs.map(({ id: n, run }) => (
          <li className="row" key={n}>
            <a className="who" href={`#/run/${id}/${n}`}>
              {run.reference || `Run ${n}`}
            </a>
            <span className="amount">{formatUsdc(run.total)}</span>
            <span>{run.lines.length} people</span>
            <span className="state">{runState(run, c)}</span>
          </li>
        ))}
      </Sheet>

      {approver && !t.paused ? (
        <NewRun id={id} earlier={runs} onDone={load} />
      ) : (
        !t.paused && (
          <p className="note">
            Only an approver can propose a run. <a href="#/try">Open a test company</a> to try it, or{" "}
            <a href="#/new">create a treasury of your own</a>.
          </p>
        )
      )}

      <section>
        <h2>Money and safety</h2>
        <div className="choices">
          {signer && (
            <Act
              quiet
              busy="Buying and sending"
              run={async () => {
                const bought = await buyTestUsdc(signer, 200);
                await sendUsdc(signer, id, bought);
                await load();
              }}
            >
              Add test USDC for 200 test XLM
            </Act>
          )}
          {approver && !t.paused && (
            <Act danger busy="Pausing" run={async () => { await pause(id, signer!); await load(); }}>
              Pause all payments
            </Act>
          )}
          {admin && t.paused && (
            <Act busy="Resuming" run={async () => { await unpause(id, signer!); await load(); }}>
              Resume payments
            </Act>
          )}
        </div>
        <p>
          Any approver can pause, and only the admin can resume. Money leaves only through an approved run. The admin can change the
          approvers, the limits and the contract code, but each change waits first and the approvers can stop it.
        </p>
      </section>
      {admin && <RequestChange key={String([c.approvers, c.threshold, c.max_per_run, c.daily_limit])} id={id} config={c} signer={signer} reload={load} />}

      <section>
        <h2>Other treasuries</h2>
        <ul className="plain">
          {others.map((o) => (
            <li key={o}>
              <a href={`#/treasury/${o}`}>
                {o === deployment.treasury ? "Demo treasury" : short(o, 8, 8)}
              </a>
            </li>
          ))}
          <li>
            <a href="#/new">Create a treasury</a>
          </li>
        </ul>
      </section>
    </div>
  );
}

function NewRun({ id, earlier, onDone }: { id: string; earlier: { run: Run }[]; onDone: () => Promise<void> }) {
  const { signer, sandbox, learnNames } = useSession();
  const [reference, setReference] = useState("");
  const [text, setText] = useState("");
  const [checked, setChecked] = useState<{ row: PayRow; destination?: Destination; pending: boolean }[]>();
  const { rows, errors } = parsePayList(text);
  const missing = checked?.filter((c) => !c.destination) ?? [];

  const example = () => {
    setText(PAY.map(({ member }, i) => `${TEAM[member].name}, ${addressOf(sandbox!, member)}, ${[12, 8.5, 5][i]}`).join("\n"));
    setChecked(undefined);
  };

  return (
    <section>
      <h2>Propose a run</h2>
      <label className="field">
        What it is for
        <input value={reference} maxLength={64} onChange={(e) => setReference(e.target.value)} placeholder="January payroll" />
      </label>
      <label className="field">
        Who gets paid: name, the account they sign with, amount
        <textarea
          rows={6}
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setChecked(undefined);
          }}
          placeholder={"Ana, GABC…, 1200\nBen, 0x12AB…, 950.50"}
        />
        <small>Paste from a spreadsheet or CSV. Up to 40 people. Destinations come from the registry, so there are none to enter.</small>
      </label>
      <p className="actions">
        <label className="file">
          Choose a CSV file
          <input
            type="file"
            accept=".csv,text/csv,text/plain"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setText(await f.text());
              setChecked(undefined);
            }}
          />
        </label>
        {sandbox?.treasury === id && (
          <button type="button" className="quiet" onClick={example}>
            Fill in the test team
          </button>
        )}
      </p>
      {text && errors.length > 0 && (
        <ul className="error" role="alert">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}

      {checked ? (
        <>
          <Sheet title={reference || "New run"} note={`${checked.length} people`}>
            {checked.map(({ row, destination, pending }, i) => (
              <li className="row" key={`${row.address}-${i}`}>
                <span className="who">{row.name ? <b>{row.name}</b> : <span className="addr">{short(row.address)}</span>}</span>
                <span className="amount">{formatUsdc(row.amount)}</span>
                {destination ? <Where d={destination} /> : <span>Not registered</span>}
                <Signed by={row.address} destination={destination} pending={pending} earlier={earlier} />
              </li>
            ))}
            <li className="row total">
              <b>Total</b>
              <span className="amount">{formatUsdc(checked.reduce((a, c) => a + c.row.amount, 0n))}</span>
              <span />
              <span />
            </li>
          </Sheet>
          <Act
            busy="Signing"
            disabled={missing.length > 0}
            run={async () => {
              learnNames(Object.fromEntries(checked.filter((c) => c.row.name).map((c) => [c.row.address, c.row.name])));
              const { value } = await propose(id, signer!, reference, checked.map((c) => ({ who: c.row.address, amount: c.row.amount })));
              rememberTreasury(id);
              await onDone();
              location.hash = `#/run/${id}/${value}`;
            }}
          >
            Propose this run
          </Act>
        </>
      ) : (
        <Act
          busy="Looking up destinations"
          disabled={rows.length === 0 || errors.length > 0 || !reference.trim()}
          run={async () =>
            setChecked(
              await Promise.all(
                rows.map(async (row) => {
                  const e = await getDestination(row.address);
                  return { row, destination: e.current, pending: !!e.pending };
                }),
              ),
            )
          }
        >
          Look up where they get paid
        </Act>
      )}
    </section>
  );
}

/** What finance should know about a person's destination before proposing. */
function Signed(props: { by: string; destination?: Destination; pending: boolean; earlier: { run: Run }[] }) {
  const { by, destination, pending, earlier } = props;
  if (!destination) return <span className="state held">Ask them to open Get paid first</span>;
  if (pending) return <span className="state held">Has a change waiting. Ask them if it is theirs.</span>;
  const since = movedSince(earlier, by, destination);
  return since ? <NewAddress since={since} /> : <span className="state">Signed by them</span>;
}
