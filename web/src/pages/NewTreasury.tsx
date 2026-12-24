import { useState } from "react";
import { useSession } from "../lib/session";
import { deployTreasury } from "../lib/stellar";
import { rememberTreasury } from "../lib/store";
import { readApprovers, readLimits } from "../ui/AdminChange";
import { Act } from "../ui/bits";

export function NewTreasury() {
  const { signer, connect, openTestAccount } = useSession();
  const [approvers, setApprovers] = useState<string>();
  const [threshold, setThreshold] = useState("1");
  const [perRun, setPerRun] = useState("1000");
  const [daily, setDaily] = useState("5000");
  const [delay, setDelay] = useState("24");
  if (!signer) {
    return (
      <div className="page narrow">
        <h1>Create a treasury</h1>
        <p className="lede">You need an account to sign with. It becomes the treasury’s admin.</p>
        <div className="choices">
          <Act busy="Waiting for your wallet" run={connect}>
            Connect a Stellar wallet
          </Act>
          <Act quiet busy="Opening a test account" run={openTestAccount}>
            Use a throwaway test account
          </Act>
        </div>
      </div>
    );
  }
  const text = approvers ?? signer.address;
  const count = text.split(/[\s,]+/).filter(Boolean).length;
  return (
    <div className="page narrow">
      <h1>Create a treasury</h1>
      <p className="lede">
        {signer.label} becomes its admin. The admin can change the limits, the approvers and the contract code, but never at once:
        each change waits in public first, and the approvers can stop it.
      </p>
      <form onSubmit={(e) => e.preventDefault()}>
        <label className="field">
          Approvers, one Stellar account per line
          <textarea rows={4} spellCheck={false} value={text} onChange={(e) => setApprovers(e.target.value)} />
        </label>
        <label className="field small">
          Approvals needed for each run
          <input inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          {count > 1 && Number(threshold) === count && (
            <small>
              {count === 2
                ? "If both have to approve, either one can lock the money by refusing. A third approver avoids that."
                : `If all ${count} have to approve, any one of them can lock the money by refusing. Asking for one fewer avoids that.`}
            </small>
          )}
        </label>
        <label className="field small">
          Limit per run, in USDC
          <input inputMode="decimal" value={perRun} onChange={(e) => setPerRun(e.target.value)} />
        </label>
        <label className="field small">
          Limit per 24 hours, in USDC
          <input inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} />
        </label>
        <label className="field small">
          Hours an admin change has to wait
          <input inputMode="decimal" value={delay} onChange={(e) => setDelay(e.target.value)} />
          <small>This cannot be changed later. A day gives approvers time to notice a stolen admin key.</small>
        </label>
        <Act
          busy="Deploying the contract"
          run={async () => {
            const [list, n] = readApprovers(text, threshold);
            const [maxPerRun, dailyLimit] = readLimits(perRun, daily);
            const hours = Number(delay);
            if (!(hours > 0 && hours <= 720)) throw new Error("An admin change has to wait more than 0 and at most 720 hours.");
            const adminDelaySecs = Math.round(hours * 3600);
            const { value } = await deployTreasury(signer, { approvers: list, threshold: n, maxPerRun, dailyLimit, adminDelaySecs });
            rememberTreasury(value);
            location.hash = `#/treasury/${value}`;
          }}
        >
          Create the treasury
        </Act>
      </form>
    </div>
  );
}
