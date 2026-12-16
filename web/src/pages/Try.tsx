import { type ReactNode, useState } from "react";
import { evmDestination, stellarDestination } from "../lib/destination";
import { formatUsdc } from "../lib/format";
import { newSandbox, PAY, PEOPLE, registerTeam, type Sandbox, setUpCompany, signerOf, unless } from "../lib/sandbox";
import { useSession } from "../lib/session";
import { approve, deployment, executeRun, explorerContract, explorerTx, propose, removeDestination, setDestination } from "../lib/stellar";
import { rememberTreasury, rememberTx } from "../lib/store";
import { useRun } from "../lib/useRun";
import { Act, Ext, Where } from "../ui/bits";
import { RunSheet, Sheet } from "../ui/RunSheet";

const minutes = deployment.registry_cooldown_secs / 60;

/** The guided test payroll. Each step sends real testnet transactions. */
export function Try() {
  const { sandbox: s, setSandbox } = useSession();
  const [progress, setProgress] = useState<string>();
  const live = useRun(s?.treasury, s?.runId);
  const step = !s?.treasury ? 1 : !s.registered ? 2 : !s.runId ? 3 : !s.paid ? 4 : 5;
  const save = (next: Sandbox) => setSandbox(next);

  const steps: { title: string; body: ReactNode; done?: ReactNode }[] = [
    {
      title: "Open a test company",
      body: (
        <>
          <p>
            You get five throwaway accounts and a treasury contract of your own, with a few hundred test USDC in it. No wallet
            needed. It takes about half a minute.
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
          <p>Ana wants her money on Stellar, Ben on Base and Chloe on Arbitrum. Each signs with their own key.</p>
          <Act busy="Three people are signing" run={async () => save(await registerTeam(s!))}>
            Sign all three
          </Act>
        </>
      ),
      done: <p>Three destinations are in the public registry.</p>,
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
              const payments = PAY.map((p) => ({ recipient: signerOf(s!, p.person).address, amount: p.amount }));
              const { value } = await propose(id, signerOf(s!, "nadia"), "December payroll", payments);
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
          <p>You have Ben’s key. The payroll is approved but not yet paid. Try to get his {formatUsdc(PAY[1]!.amount)} USDC.</p>
          {!s?.attack ? (
            <div className="choices">
              <Act
                danger
                busy="Signing as Ben"
                run={async () => {
                  await setDestination(signerOf(s!, "ben"), evmDestination(6, s!.thief));
                  save({ ...s!, attack: "change" });
                }}
              >
                Point Ben’s pay at my wallet
              </Act>
              <Act
                danger
                busy="Signing as Ben, twice"
                run={async () => {
                  const ben = signerOf(s!, "ben");
                  await removeDestination(ben).catch(unless(4)); // 4: already deleted
                  await setDestination(ben, evmDestination(6, s!.thief));
                  save({ ...s!, attack: "replace" });
                }}
              >
                Delete his entry and register mine
              </Act>
            </div>
          ) : (
            <p className="note">
              {s.attack === "change"
                ? `The registry took the request and made it wait ${minutes} minutes, in public. Ben can cancel it. Now pay everyone and see where his money goes.`
                : `Ben’s entry is gone and yours has to wait ${minutes} minutes. Now pay everyone and see what the treasury does with his line.`}
            </p>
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
          <p className="actions">
            <a href={`#/treasury/${s?.treasury}`}>Open your treasury</a>
            <Act quiet busy="Clearing" run={async () => setSandbox(undefined)}>
              Start over with a new company
            </Act>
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
      {PAY.map(({ person, amount }) => (
        <li className="row" key={person}>
          <span className="who">
            <b>{PEOPLE[person].name}</b>
          </span>
          <span className="amount">{formatUsdc(amount)}</span>
          {s?.registered ? (
            <Where
              d={
                person === "ana"
                  ? stellarDestination(signerOf(s, "ana").address)
                  : evmDestination(person === "ben" ? 6 : 3, person === "ben" ? s.evm.ben : s.evm.chloe)
              }
            />
          ) : (
            <span className="state">{PEOPLE[person].role}</span>
          )}
          <span className="state">{s?.registered ? "Signed by them" : "No destination yet"}</span>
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
