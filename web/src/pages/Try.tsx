import { Keypair } from "@stellar/stellar-sdk";
import { type ReactNode, useMemo, useState } from "react";
import { evmDestination } from "../lib/destination";
import { type EvmWallet, findEvmWallets, type TextSigner, testTextSigner } from "../lib/evm";
import { formatUsdc, short } from "../lib/format";
import { ADMIN_DELAY_SECS, addressOf, newSandbox, PAY, registerTeam, type Sandbox, setUpCompany, signerOf, TEAM, unless, wishOf } from "../lib/sandbox";
import { useSession } from "../lib/session";
import { requestText } from "../lib/signedText";
import {
  approve,
  cancelChange,
  deployment,
  executeRun,
  explorerContract,
  explorerTx,
  objectToChange,
  propose,
  removeDestination,
  requestChange,
  setDestination,
} from "../lib/stellar";
import { rememberTreasury, rememberTx } from "../lib/store";
import { useRun } from "../lib/useRun";
import { Act, Ext, Where } from "../ui/bits";
import { EvmWallets, useEvmWallets } from "../ui/EvmWallets";
import { RunSheet, Sheet } from "../ui/RunSheet";

const minutes = deployment.registry_cooldown_secs / 60;
const adminMinutes = ADMIN_DELAY_SECS / 60;

/** The guided test payroll. Each step sends real testnet transactions. */
export function Try() {
  const { sandbox: s, setSandbox: save, evm, connectEvm } = useSession();
  const [progress, setProgress] = useState<string>();
  const wallets = useEvmWallets();
  const live = useRun(s?.treasury, s?.runId);
  // A page that was closed while paying has not saved that it paid. The run knows.
  const paid = s?.paid || live.run?.status === 2;
  const step = !s?.treasury ? 1 : !s.registered ? 2 : !s.runId ? 3 : !paid ? 4 : 5;
  const [wallet, ...otherWallets] = wallets ?? [];
  const bensPay = formatUsdc(PAY.find((p) => p.member === "ben")!.amount);
  const bensText = useMemo(
    () => s && requestText(deployment.registry, { tag: "Set", values: [wishOf(s, "ben")] }, 0, Math.floor(Date.now() / 1000) + 3600),
    [s],
  );

  /** Ben's test key, or the visitor's own wallet if they play him. */
  const asBen = async (): Promise<TextSigner> => {
    const { address, secret, wallet } = s!.ben;
    if (secret) return testTextSigner(secret, "Ben");
    if (evm?.address === address) return evm;
    const w = (await findEvmWallets()).find((x) => x.name === wallet);
    if (!w) throw new Error(`Ben signed with ${wallet}, which this browser no longer has.`);
    const me = await connectEvm(w);
    if (me.address !== address) throw new Error(`Ben signed with ${short(address)}. Switch to that account in ${wallet}.`);
    return me;
  };
  const playBen = async (w: EvmWallet) => {
    const me = await connectEvm(w);
    save(await registerTeam({ ...s!, ben: { address: me.address, wallet: w.name } }, me));
  };

  const steps: { title: string; body: ReactNode; done?: ReactNode }[] = [
    {
      title: "Open a test company",
      body: (
        <>
          <p>
            You get four throwaway Stellar accounts, an Ethereum account and a treasury contract of your own, with a few hundred
            test USDC in it. No wallet needed. It takes about half a minute.
          </p>
          <Act
            busy={progress ?? "Starting"}
            run={async () => {
              const next = await setUpCompany(newSandbox(), setProgress);
              rememberTreasury(next.treasury!);
              save(next);
            }}
          >
            Open the company
          </Act>
        </>
      ),
      done: s?.treasury && (
        <p>
          <Ext href={explorerContract(s.treasury)}>Your treasury contract</Ext>. Nadia and Omar both have to approve before it
          pays anyone.
        </p>
      ),
    },
    {
      title: "The team says where to pay them",
      body: (
        <>
          <p>
            Ana and Chloe sign with Stellar accounts. Ben has never used Stellar. He signs this text with his Ethereum wallet, and
            it costs him nothing.
          </p>
          <pre className="letter">{bensText}</pre>
          <p>
            {wallet
              ? `Play Ben yourself: sign it with your own wallet, and his ${bensPay} test USDC arrive there on Base Sepolia. It is free.`
              : `With MetaMask in this browser you could play Ben yourself and get his ${bensPay} test USDC.`}
          </p>
          {wallets && (
            <div className="choices">
              {wallet && <EvmWallets wallets={[wallet]} verb="Play Ben yourself with" use={playBen} />}
              <EvmWallets wallets={otherWallets} quiet verb="Play Ben yourself with" use={playBen} />
              <Act quiet={!!wallet} busy="Three people are signing" run={async () => save(await registerTeam(s!, await asBen()))}>
                Sign all three with test keys
              </Act>
            </div>
          )}
        </>
      ),
      done: <p>Three destinations are in the public registry. Ben’s took one signed text and no Stellar account.</p>,
    },
    {
      title: "Finance prepares the payroll",
      body: (
        <>
          <p>Nadia lists names and amounts. Omar checks the destinations the contract looked up, then approves.</p>
          <Act
            busy="Nadia proposes, Omar approves"
            run={async () => {
              const id = s!.treasury!;
              const pay = PAY.map((p) => ({ who: addressOf(s!, p.member), amount: p.amount }));
              const { value } = await propose(id, signerOf(s!, "nadia"), "December payroll", pay);
              await approve(id, signerOf(s!, "omar"), Number(value));
              save({ ...s!, runId: Number(value) });
            }}
          >
            Propose and approve
          </Act>
        </>
      ),
      done: <p>Approved by two people. The destinations are now fixed for this run.</p>,
    },
    {
      title: "Steal a salary, or just pay",
      body: (
        <>
          <p>
            The payroll is approved but not yet paid, and you are the thief. You have Ben’s key, and Nadia’s, which is the
            treasury’s admin key. Try to get Ben’s {bensPay} USDC.
          </p>
          {!s?.attack ? (
            <div className="choices">
              <Act
                danger
                busy="Signing as Ben"
                run={async () => {
                  await setDestination(await asBen(), evmDestination(6, s!.thief), signerOf(s!, "nadia"));
                  save({ ...s!, attack: "change" });
                }}
              >
                Point Ben’s pay at my wallet
              </Act>
              <Act
                danger
                busy="Signing as Ben, twice"
                run={async () => {
                  const [ben, carrier] = [await asBen(), signerOf(s!, "nadia")];
                  await removeDestination(ben, carrier).catch(unless(4)); // 4: already deleted
                  await setDestination(ben, evmDestination(6, s!.thief), carrier);
                  save({ ...s!, attack: "replace" });
                }}
              >
                Delete his entry and register mine
              </Act>
              <Act
                danger
                busy="Signing as the admin"
                run={async () => {
                  const thief = Keypair.random().publicKey();
                  await requestChange(s!.treasury!, signerOf(s!, "nadia"), { tag: "Approvers", values: [[thief], 1] });
                  save({ ...s!, attack: "admin" });
                }}
              >
                Make myself the only approver
              </Act>
            </div>
          ) : (
            <div className="note">
              {s.attack === "change" && (
                <p>
                  The registry took the request and made it wait {minutes} minutes, in public. Ben can cancel it. Now pay everyone
                  and see where his money goes.
                </p>
              )}
              {s.attack === "replace" && (
                <p>
                  Ben’s entry is gone and yours has to wait {minutes} minutes. Now pay everyone and see what the treasury does with
                  his line.
                </p>
              )}
              {s.attack === "admin" && !s.objected && (
                <>
                  <p>The treasury announced your change and makes it wait {adminMinutes} minutes. Until then an approver can stop it.</p>
                  <Act
                    busy="Signing as Omar"
                    run={async () => {
                      await objectToChange(s.treasury!, signerOf(s, "omar"));
                      save({ ...s, objected: true });
                    }}
                  >
                    Object as Omar
                  </Act>
                </>
              )}
              {s.attack === "admin" && s.objected && <p>Omar objected, and your change is gone. The payroll is still approved, so pay everyone.</p>}
            </div>
          )}
          <Act
            busy="Paying"
            run={async () => {
              await executeRun(s!.treasury!, signerOf(s!, "ana"), s!.runId!, (hash) => rememberTx(s!.treasury!, s!.runId!, hash));
              save({ ...s!, paid: true });
              live.refresh();
            }}
          >
            Pay everyone
          </Act>
        </>
      ),
      done: (
        <p>
          {s?.attack === "change" && "The theft failed: Ben’s pay went to the address the approvers saw. "}
          {s?.attack === "replace" && "The theft failed: Ben’s line was held and his money never left the treasury. "}
          {s?.attack === "admin" && s.objected && "The takeover failed: Omar stopped it. "}
          {s?.attack === "admin" && !s.objected && "The takeover is still waiting. Omar can object on the treasury’s page. "}
          {live.txs[0] && <Ext href={explorerTx(live.txs[0])}>The payout transaction</Ext>}
        </p>
      ),
    },
    {
      title: "Watch it land",
      body: (
        <>
          <p>
            Circle confirms each burn and mints the USDC on the other chain, usually in under a minute. The balances on the sheet
            come from Base and Arbitrum themselves.
          </p>
          {(s?.attack === "change" || s?.attack === "replace") && !s.cancelled && (
            <div className="note">
              <p>
                The thief’s change is still waiting. Ben sees it in the registry and cancels it
                {s.ben.secret ? "." : ". You played him with your own wallet, so do that before it takes effect."}
              </p>
              <Act
                busy="Signing as Ben"
                run={async () => {
                  await cancelChange(await asBen(), signerOf(s, "nadia"));
                  save({ ...s, cancelled: true });
                }}
              >
                Cancel it as Ben
              </Act>
            </div>
          )}
          {s?.cancelled && <p className="ok">Cancelled. The thief has nothing left to wait for.</p>}
          {s?.ben.secret && wallet && <p>Ben signed with a test key this time. Start over, and you can play him with {wallet.name}.</p>}
          <p>
            <a href={`#/treasury/${s?.treasury}`}>Open your treasury</a>
          </p>
        </>
      ),
    },
  ];

  return (
    <div className="page split">
      <div>
        <h1>Run a test payroll</h1>
        <p className="lede">Five steps, all real transactions on testnet. Along the way you can try to steal someone’s pay.</p>
        <ol className="guide">
          {steps.map((st, i) => (
            <li key={st.title} className={i + 1 === step ? "now" : i + 1 < step ? "done" : undefined} aria-current={i + 1 === step ? "step" : undefined}>
              <h2>{st.title}</h2>
              {i + 1 === step && st.body}
              {i + 1 < step && st.done}
            </li>
          ))}
        </ol>
        {step > 1 && (
          <button type="button" className="link" onClick={() => save(undefined)}>
            Start over with a new company
          </button>
        )}
      </div>
      <div className="aside">
        {live.run ? <RunSheet run={live.run} deliveries={live.deliveries} /> : <Draft s={s} />}
        {live.error && !live.run && <p className="error">{live.error}</p>}
      </div>
    </div>
  );
}

/** The sheet before there is a run: the same people, waiting to answer. */
function Draft({ s }: { s?: Sandbox }) {
  return (
    <Sheet title="December payroll" note="3 people">
      {PAY.map(({ member, amount }) => (
        <li className="row" key={member}>
          <span className="who">
            <b>{TEAM[member].name}</b>
          </span>
          <span className="amount">{formatUsdc(amount)}</span>
          {s?.registered ? <Where d={wishOf(s, member)} /> : <span className="state">{TEAM[member].role}</span>}
          <span className="state">
            {!s?.registered ? "No destination yet" : member === "ben" ? "Signed with an Ethereum wallet" : "Signed with a Stellar account"}
          </span>
        </li>
      ))}
      <li className="row total">
        <b>Total</b>
        <span className="amount">{formatUsdc(PAY.reduce((a, p) => a + p.amount, 0n))}</span>
        <span />
        <span />
      </li>
    </Sheet>
  );
}
