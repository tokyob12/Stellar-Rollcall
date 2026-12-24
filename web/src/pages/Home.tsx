import demoRun from "../../../deployments/demo-run.json";
import { deployment, explorerContract, explorerTx } from "../lib/stellar";
import { useRun } from "../lib/useRun";
import { Ext } from "../ui/bits";
import { RunSheet, Sheet } from "../ui/RunSheet";

export function Home() {
  const live = useRun(deployment.treasury, Number(demoRun.run_id));
  return (
    <>
      <section className="hero">
        <div className="pitch">
          <h1>Pay the whole team at once. Everyone picks their own chain.</h1>
          <p>
            Keep one USDC treasury on Stellar. Each person signs where they want to be paid, on Stellar or seven other chains, and
            MetaMask is enough to sign. One approved run pays them all, and nobody else can change where the money goes.
          </p>
          <p className="actions">
            <a className="button" href="#/try">
              Run a test payroll
            </a>
            <a href="#/join">Set where you get paid</a>
          </p>
        </div>
        {live.run ? (
          <RunSheet run={live.run} deliveries={live.deliveries} />
        ) : (
          <Sheet title="Demo payroll">
            <li className="row wide">{live.error ? `Stellar testnet did not answer: ${live.error}` : "Reading the last run from Stellar testnet"}</li>
          </Sheet>
        )}
        <p className="caption">
          A real run on testnet, read from the chains as you opened this page. All of it left Stellar in{" "}
          <Ext href={explorerTx(demoRun.stellar_tx)}>one transaction</Ext>.
        </p>
      </section>

      <section className="band">
        <h2>How a payday goes</h2>
        <ol className="steps">
          <li>
            <h3>The team answers</h3>
            <p>
              Each person signs their own destination once, with a Stellar account or an Ethereum wallet. With Ethereum it is a
              free text to sign. Payers can read the answer and never write it.
            </p>
          </li>
          <li>
            <h3>Finance lists names and amounts</h3>
            <p>There is no address column to get wrong. The contract looks up every destination and freezes it into the run.</p>
          </li>
          <li>
            <h3>Approvers sign, then it pays</h3>
            <p>
              Stellar lines are transfers. Other chains get native USDC through Circle’s CCTP, and nobody needs gas on the
              other side.
            </p>
          </li>
        </ol>
      </section>

      <section className="band">
        <h2>What happens when someone tries to steal a salary</h2>
        <table>
          <thead>
            <tr>
              <th scope="col">They try</th>
              <th scope="col">The contracts answer</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Email finance: “please use my new wallet”</td>
              <td>Finance has nowhere to type a wallet. Only the person’s own signature sets it.</td>
            </tr>
            <tr>
              <td>Steal the person’s key and change the destination</td>
              <td>The change waits out a cooldown in public. Until then payroll uses the old one, and the owner can cancel.</td>
            </tr>
            <tr>
              <td>Delete the entry and register a new one</td>
              <td>Same cooldown. A run that was already approved holds that line and sends nothing.</td>
            </tr>
            <tr>
              <td>Change it between approval and payment</td>
              <td>The line no longer matches what approvers signed, so it is held. Everyone else is still paid.</td>
            </tr>
            <tr>
              <td>Steal the treasury’s admin key and swap the approvers or the code</td>
              <td>Every admin change waits in public first. If the approvers object, it is dropped.</td>
            </tr>
          </tbody>
        </table>
        <p>
          <a href="#/try">Be the thief in the test payroll</a>
        </p>
      </section>

      <section className="band">
        <h2>Contracts on testnet</h2>
        <dl className="facts">
          <div>
            <dt>Registry</dt>
            <dd>
              <Ext href={explorerContract(deployment.registry)}>{deployment.registry}</Ext>
            </dd>
          </div>
          <div>
            <dt>Demo treasury</dt>
            <dd>
              <Ext href={explorerContract(deployment.treasury)}>{deployment.treasury}</Ext>
            </dd>
          </div>
        </dl>
      </section>
    </>
  );
}
