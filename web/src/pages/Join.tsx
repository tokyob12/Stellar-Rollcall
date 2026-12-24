import { useCallback, useEffect, useState } from "react";
import { CHAINS } from "../lib/chains";
import { type Destination, evmDestination, stellarDestination } from "../lib/destination";
import { duration, short } from "../lib/format";
import { useSession } from "../lib/session";
import {
  addUsdcTrustline,
  cancelChange,
  canReceiveUsdc,
  deployment,
  explorerTx,
  getDestination,
  type Owner,
  type PendingChange,
  removeDestination,
  setDestination,
} from "../lib/stellar";
import { Act, Ext, Where } from "../ui/bits";
import { EvmWallets, useEvmWallets } from "../ui/EvmWallets";

const cooldown = duration(deployment.registry_cooldown_secs);

export function Join() {
  const { signer, evm } = useSession();
  const [picking, setPicking] = useState(false);
  const me = evm ?? signer;
  return (
    <div className="page narrow">
      <h1>Choose where you get paid</h1>
      <p className="lede">
        Your signature is the only thing that can set this. Anyone paying you through Rollcall will use it, whatever they are told
        by email.
      </p>
      {!me || picking ? (
        <Pick done={() => setPicking(false)} />
      ) : (
        <>
          <p className="copy">
            <span>
              Signing as <b>{me.label}</b> <span className="addr">{short(me.address)}</span>
            </span>
            <button type="button" className="quiet" onClick={() => setPicking(true)}>
              Use another account
            </button>
          </p>
          <Mine key={me.address} me={me} />
        </>
      )}
    </div>
  );
}

function Pick({ done }: { done: () => void }) {
  const { signers, choose, connect, connectEvm, leaveEvm, openTestAccount } = useSession();
  const wallets = useEvmWallets();
  return (
    <section>
      <h2>Which account signs for you?</h2>
      <div className="choices">
        <EvmWallets wallets={wallets ?? []} verb="Use" use={async (w) => { await connectEvm(w); done(); }} />
        <Act busy="Waiting for your wallet" run={async () => { await connect(); leaveEvm(); done(); }}>
          Use a Stellar wallet
        </Act>
        {signers.map((s) => (
          <button key={s.address} type="button" className="quiet" onClick={() => { choose(s.address); leaveEvm(); done(); }}>
            Use {s.label}
          </button>
        ))}
        {!signers.some((s) => s.label === "Test account") && (
          <Act quiet busy="Opening a test account" run={async () => { await openTestAccount(); leaveEvm(); done(); }}>
            Use a throwaway test account
          </Act>
        )}
      </div>
      <p>
        {wallets?.length === 0
          ? "MetaMask and other Ethereum wallets work too, but this browser has none installed."
          : "With an Ethereum wallet you sign a short text. It is free, and you need no Stellar account."}
      </p>
    </section>
  );
}

function Mine({ me }: { me: Owner }) {
  const { learnNames, carrier } = useSession();
  const inWriting = "signText" in me;
  const home = inWriting ? "6" : "stellar"; // where their own address works
  const [entry, setEntry] = useState<{ current?: Destination; pending?: PendingChange }>();
  const [loadError, setLoadError] = useState<string>();
  const [chain, setChain] = useState(home);
  const [address, setAddress] = useState("");
  const [sent, setSent] = useState<{ hash: string; waits: boolean }>();
  const [trust, setTrust] = useState<"yes" | "no-trustline" | "no-account">();

  const load = useCallback(async () => {
    try {
      setEntry(await getDestination(me.address));
      setLoadError(undefined);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [me.address]);
  useEffect(() => void load(), [load]);

  // Their own account can receive on the chains it exists on.
  const own = inWriting === (chain !== "stellar");
  const target = address.trim() || (own ? me.address : "");
  useEffect(() => {
    setTrust(undefined);
    if (chain !== "stellar" || !/^[GCMW][A-Z2-7]{55,68}$/.test(target)) return;
    let live = true;
    canReceiveUsdc(target).then((t) => live && setTrust(t), () => {});
    return () => {
      live = false;
    };
  }, [chain, target]);

  if (loadError) return <p className="error">Could not read the registry: {loadError}</p>;
  if (!entry) return <p>Reading the registry</p>;
  const name = CHAINS.find((c) => String(c.domain) === chain)?.name ?? "Stellar";
  const helper = () => (inWriting ? carrier() : undefined);

  return (
    <>
      <section className="now-paid">
        <h2>Now</h2>
        {entry.current ? (
          <p>
            You get paid on <Where d={entry.current} />
          </p>
        ) : (
          <p>You have no destination, so nobody can pay you through Rollcall yet.</p>
        )}
        {entry.pending && (
          <div className="note">
            <p>
              A change to <Where d={entry.pending.destination} /> takes effect in{" "}
              {duration(Number(entry.pending.effective_at) - Date.now() / 1000)}. If you did not ask for it, cancel it and move
              this account to a new key.
            </p>
            <Act danger busy="Cancelling" run={async () => { await cancelChange(me, await helper()); await load(); }}>
              Cancel the change
            </Act>
          </div>
        )}
      </section>

      <form onSubmit={(e) => e.preventDefault()}>
        <h2>{entry.current ? "Change it" : "Set it"}</h2>
        <fieldset>
          <legend>Chain</legend>
          <div className="chains">
            {[{ id: "stellar", name: "Stellar", color: "#000" }, ...CHAINS.map((c) => ({ id: String(c.domain), name: c.name, color: c.color }))].map((c) => (
              <label key={c.id}>
                <input type="radio" name="chain" value={c.id} checked={chain === c.id} onChange={() => { setChain(c.id); setAddress(""); setSent(undefined); }} />
                <span>
                  <i style={{ background: c.color }} aria-hidden="true" />
                  {c.name}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="field">
          Your address on {name}
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={own ? me.address : chain === "stellar" ? "G" : "0x"}
            spellCheck={false}
            autoComplete="off"
          />
          <small>
            {own && "Leave it empty to be paid to the account you are signing with. "}
            {chain !== "stellar" && "Use a wallet you control yourself. Many exchanges do not credit money that arrives through a bridge."}
          </small>
        </label>
        {trust === "no-trustline" && (
          <div className="note">
            <p>That Stellar account does not accept USDC yet, so payments to it would fail.</p>
            {!inWriting && target === me.address && (
              <Act quiet busy="Adding USDC" run={async () => { await addUsdcTrustline(me); setTrust("yes"); }}>
                Accept USDC on this account
              </Act>
            )}
          </div>
        )}
        {trust === "no-account" && <p className="note">That Stellar account does not exist on testnet yet, so payments to it would fail.</p>}
        <p>
          {entry.current
            ? `Changes wait ${cooldown} before they take effect, so a stolen key can’t redirect your next payday.`
            : `The first one works at once. Later changes wait ${cooldown}, so a stolen key can’t redirect your payday.`}
        </p>
        {inWriting && (
          <p>
            {me.label} will show you the request in plain words. A throwaway Stellar account in this browser then sends it and pays
            the network fee.
          </p>
        )}
        <Act
          busy={me.kind === "wallet" ? `Waiting for ${me.label}` : "Signing"}
          run={async () => {
            const d = chain === "stellar" ? stellarDestination(target) : evmDestination(Number(chain), target);
            const { hash } = await setDestination(me, d, await helper());
            const after = await getDestination(me.address);
            setSent({ hash, waits: !!after.pending });
            setEntry(after);
            if (me.kind === "wallet") learnNames({ [me.address]: "You" });
          }}
        >
          {entry.current ? "Request the change" : "Sign my destination"}
        </Act>
        {sent && (
          <p className="ok" role="status">
            {sent.waits ? `Requested. It takes effect in ${cooldown}. ` : "Signed. You get paid there from now on. "}
            <Ext href={explorerTx(sent.hash)}>See the transaction</Ext>
          </p>
        )}
      </form>

      <section>
        <h2>Give this to whoever pays you</h2>
        <p>It tells them who you are, not where to send money. Nobody can redirect your pay with it.</p>
        <p className="copy">
          <code>{me.address}</code>
          <Act quiet busy="Copied" run={async () => { await navigator.clipboard.writeText(me.address); await new Promise((r) => setTimeout(r, 900)); }}>
            Copy
          </Act>
        </p>
        {entry.current && (
          <p>
            <Act quiet busy="Deleting" run={async () => { await removeDestination(me, await helper()); setSent(undefined); await load(); }}>
              Delete my entry
            </Act>
          </p>
        )}
      </section>
    </>
  );
}
