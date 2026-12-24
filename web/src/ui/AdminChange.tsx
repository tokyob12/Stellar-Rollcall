import { type FormEvent, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { chainOf } from "../lib/chains";
import { duration, formatUsdc, parseUsdc, short } from "../lib/format";
import { useSession } from "../lib/session";
import {
  type AdminChange,
  applyChange,
  type Config,
  objectionsNeeded,
  objectToChange,
  type PendingAdminChange,
  requestChange,
  type Signer,
  withdrawChange,
} from "../lib/stellar";
import { Act, Who } from "./bits";

function What({ change }: { change: AdminChange }) {
  const { nameOf } = useSession();
  const who = (a: string) => nameOf(a) ?? short(a);
  switch (change.tag) {
    case "Admin":
      return <>Make {who(change.values[0])} the admin</>;
    case "Approvers":
      return (
        <>
          Change the approvers to {change.values[0].map(who).join(", ")}, with {change.values[1]} needed for each run
        </>
      );
    case "Limits":
      return (
        <>
          Change the limits to {formatUsdc(change.values[0])} USDC per run and {formatUsdc(change.values[1])} per 24 hours
        </>
      );
    case "DomainFee": {
      const chain = chainOf(change.values[0])?.name ?? `CCTP domain ${change.values[0]}`;
      return change.values[1] < 0n ? <>Stop paying to {chain}</> : <>Pay to {chain}, with up to {formatUsdc(change.values[1])} USDC in Circle’s fees</>;
    }
    case "Upgrade":
      return <>Install new contract code. New code can do anything, including take the money</>;
  }
}

/** The admin change that waits, and what each person can do about it. */
export function PendingChange({ id, config, pending, signer, reload }: { id: string; config: Config; pending: PendingAdminChange; signer?: Signer; reload: () => Promise<void> }) {
  const wait = Number(pending.effective_at) - Date.now() / 1000;
  const needed = objectionsNeeded(config);
  const act = (run: (s: Signer) => Promise<unknown>) => async () => {
    await run(signer!);
    await reload();
  };
  const canObject = !!signer && config.approvers.includes(signer.address) && !pending.objections.includes(signer.address);
  return (
    <section className="note" aria-label="Admin change">
      <h2>The admin asked for a change</h2>
      <p>
        <What change={pending.change} />. {wait > 0 ? `It can take effect in ${duration(wait)}.` : "Its waiting time is over."}
      </p>
      <p>
        {needed === 1 ? "Any one approver can stop it." : `It takes ${needed} approvers to stop it.`}
        {pending.objections.length > 0 && (
          <>
            {" "}
            Already against it: {pending.objections.map((a) => <Who key={a} address={a} />)}
          </>
        )}
      </p>
      <div className="choices">
        {canObject && (
          <Act danger busy="Signing" run={act((s) => objectToChange(id, s))}>
            Object as {signer.label}
          </Act>
        )}
        {signer?.address === config.admin && (
          <Act quiet busy="Signing" run={act((s) => withdrawChange(id, s))}>
            Take it back
          </Act>
        )}
        {signer && wait <= 0 && (
          <Act quiet busy="Signing" run={act((s) => applyChange(id, s))}>
            Put it into effect
          </Act>
        )}
      </div>
    </section>
  );
}

/** What the admin can ask for here: other approvers or other limits. */
export function RequestChange({ id, config, signer, reload }: { id: string; config: Config; signer: Signer; reload: () => Promise<void> }) {
  const plain = (v: bigint) => formatUsdc(v).replaceAll(",", "");
  const [approvers, setApprovers] = useState(config.approvers.join("\n"));
  const [threshold, setThreshold] = useState(String(config.threshold));
  const [perRun, setPerRun] = useState(plain(config.max_per_run));
  const [daily, setDaily] = useState(plain(config.daily_limit));
  const ask = (change: () => AdminChange) => async () => {
    await requestChange(id, signer, change());
    await reload();
  };
  return (
    <form onSubmit={(e: FormEvent) => e.preventDefault()}>
      <h2>Change the settings</h2>
      <p>
        You are the admin. What you ask for waits {duration(Number(config.admin_delay_secs))} where everyone can see it, and the
        approvers can stop it. A new request replaces the one before.
      </p>
      <label className="field">
        Approvers, one Stellar account per line
        <textarea rows={3} spellCheck={false} value={approvers} onChange={(e) => setApprovers(e.target.value)} />
      </label>
      <label className="field small">
        Approvals needed for each run
        <input inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
      </label>
      <Act quiet busy="Signing" run={ask(() => ({ tag: "Approvers", values: readApprovers(approvers, threshold) }))}>
        Request these approvers
      </Act>
      <label className="field small">
        Limit per run, in USDC
        <input inputMode="decimal" value={perRun} onChange={(e) => setPerRun(e.target.value)} />
      </label>
      <label className="field small">
        Limit per 24 hours, in USDC
        <input inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} />
      </label>
      <Act quiet busy="Signing" run={ask(() => ({ tag: "Limits", values: readLimits(perRun, daily) }))}>
        Request these limits
      </Act>
    </form>
  );
}

export function readApprovers(text: string, threshold: string): [string[], number] {
  const list = text.split(/[\s,]+/).filter(Boolean);
  const bad = list.find((a) => !StrKey.isValidEd25519PublicKey(a) && !StrKey.isValidContract(a));
  if (bad) throw new Error(`"${bad}" is not a Stellar account.`);
  const n = Number(threshold);
  if (!Number.isInteger(n) || n < 1 || n > list.length) throw new Error(`Approvals needed must be between 1 and ${list.length}.`);
  return [list, n];
}

export function readLimits(perRun: string, daily: string): [bigint, bigint] {
  const [run, day] = [parseUsdc(perRun), parseUsdc(daily)];
  if (run > day) throw new Error("The limit per run cannot be above the limit per 24 hours: such a run could never be paid.");
  return [run, day];
}
