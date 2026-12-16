import { useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { parseUsdc } from "../lib/format";
import { useSession } from "../lib/session";
import { deployTreasury } from "../lib/stellar";
import { rememberTreasury } from "../lib/store";
import { Act } from "../ui/bits";

export function NewTreasury() {
  const { signer, connect, openTestAccount } = useSession();
  const [approvers, setApprovers] = useState<string>();
  const [threshold, setThreshold] = useState("1");
  const [perRun, setPerRun] = useState("1000");
  const [daily, setDaily] = useState("5000");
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
  return (
    <div className="page narrow">
      <h1>Create a treasury</h1>
      <p className="lede">
        {signer.label} becomes its admin. The admin sets limits and approvers and can install new contract code, so use a multisig
        account for real money.
      </p>
      <form onSubmit={(e) => e.preventDefault()}>
        <label className="field">
          Approvers, one Stellar account per line
          <textarea rows={4} spellCheck={false} value={text} onChange={(e) => setApprovers(e.target.value)} />
        </label>
        <label className="field small">
          Approvals needed for each run
          <input inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
        </label>
        <label className="field small">
          Limit per run, in USDC
          <input inputMode="decimal" value={perRun} onChange={(e) => setPerRun(e.target.value)} />
        </label>
        <label className="field small">
          Limit per 24 hours, in USDC
          <input inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} />
        </label>
        <Act
          busy="Deploying the contract"
          run={async () => {
            const list = text.split(/[\s,]+/).filter(Boolean);
            const bad = list.find((a) => !StrKey.isValidEd25519PublicKey(a) && !StrKey.isValidContract(a));
            if (bad) throw new Error(`"${bad}" is not a Stellar account.`);
            const n = Number(threshold);
            if (!Number.isInteger(n) || n < 1 || n > list.length) throw new Error(`Approvals needed must be between 1 and ${list.length}.`);
            const [maxPerRun, dailyLimit] = [parseUsdc(perRun), parseUsdc(daily)];
            if (maxPerRun > dailyLimit) throw new Error("The limit per run cannot be above the limit per 24 hours: such a run could never be paid.");
            const { value } = await deployTreasury(signer, { approvers: list, threshold: n, maxPerRun, dailyLimit });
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
