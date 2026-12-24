import { type ReactNode, useEffect, useState } from "react";
import { chainOf } from "../lib/chains";
import { evmAddress } from "../lib/destination";
import { formatUsdc } from "../lib/format";
import { type Delivery, deliverWithWallet, evmUsdcBalance } from "../lib/iris";
import { movedSince } from "../lib/moved";
import { personId } from "../lib/people";
import type { Run } from "../lib/stellar";
import { Act, Ext, Where, Who } from "./bits";

interface SheetProps {
  run: Run;
  deliveries: (Delivery | undefined)[];
  title?: string;
  /** The runs before this one, to point out people whose address is new. */
  earlier?: { run: Run }[];
}

/** The paper run sheet: one row per person, with where the money is now. */
export function RunSheet({ run, deliveries, title, earlier = [] }: SheetProps) {
  return (
    <Sheet title={title ?? run.reference} note={`${run.lines.length} ${run.lines.length === 1 ? "person" : "people"}`}>
      {run.lines.map((l, i) => (
        <li className="row" key={i}>
          <Who address={personId(l.recipient)} />
          <span className="amount">{formatUsdc(l.amount)}</span>
          <Where d={l.destination} />
          <LineState
            status={run.status === 3 && run.line_status[i] === 0 ? -1 : run.line_status[i]!}
            line={l}
            delivery={deliveries[i]}
            moved={movedSince(earlier, personId(l.recipient), l.destination)}
          />
        </li>
      ))}
      <li className="row total">
        <b>Total</b>
        <span className="amount">{formatUsdc(run.total)}</span>
        <span className="fees">{run.fees > 0n ? `plus up to ${formatUsdc(run.fees)} in Circle’s fees` : "no bridge fees"}</span>
        <span />
      </li>
    </Sheet>
  );
}

export function Sheet({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="sheet" aria-label={title}>
      <header>
        <h2>{title}</h2>
        {note && <span>{note}</span>}
      </header>
      <ul>{children}</ul>
    </section>
  );
}

/** Shown before money goes to an address that this person was not paid at before. */
export function NewAddress({ since }: { since: Run }) {
  return (
    <span className="state held">
      <mark>New address</mark> since “{since.reference}”. Ask them if it is theirs.
    </span>
  );
}

function LineState(props: { status: number; line: Run["lines"][number]; delivery?: Delivery; moved?: Run }) {
  const { status, line, delivery, moved } = props;
  if (status === -1) return <span className="state">Cancelled</span>;
  if (status === 0) return moved ? <NewAddress since={moved} /> : <span className="state">Not paid yet</span>;
  if (status === 2) {
    return (
      <span className="state held">
        <mark>Held</mark> The destination changed after approval. Nothing was sent.
      </span>
    );
  }
  if (status === 3) {
    return (
      <span className="state failed">
        <mark>Not sent</mark> This account can’t receive USDC yet.
      </span>
    );
  }
  if (line.destination.tag === "Stellar") {
    return (
      <span className="state paid">
        <mark>Paid</mark>
      </span>
    );
  }
  const domain = line.destination.values[0];
  const chain = chainOf(domain);
  if (delivery?.stage === "delivered") {
    return (
      <span className="state paid">
        <mark>Paid</mark> <Ext href={`${chain?.explorer}/tx/${delivery.txHash}`}>See it on {chain?.name}</Ext>
        <HoldsNow domain={domain} address={evmAddress(line.destination)!} />
      </span>
    );
  }
  if (delivery?.stage === "attested") return <Attested domain={domain} delivery={delivery} />;
  return <span className="state moving">Left Stellar, waiting for Circle to confirm</span>;
}

/** The recipient's balance, read from their own chain rather than from us. */
function HoldsNow({ domain, address }: { domain: number; address: string }) {
  const [balance, setBalance] = useState<bigint>();
  useEffect(() => {
    let live = true;
    evmUsdcBalance(domain, address).then(
      (b) => live && setBalance(b),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [domain, address]);
  return balance === undefined ? null : <small>That wallet now holds {formatUsdc(balance * 10n)} USDC</small>;
}

/** Normally lasts seconds. If Circle's forwarder is stuck, anyone can finish it. */
function Attested({ domain, delivery }: { domain: number; delivery: Extract<Delivery, { stage: "attested" }> }) {
  const [late, setLate] = useState(false);
  const [sent, setSent] = useState<string>();
  useEffect(() => {
    const t = setTimeout(() => setLate(true), 120_000);
    return () => clearTimeout(t);
  }, []);
  const chain = chainOf(domain);
  if (!late && !delivery.forwardFailed) return <span className="state moving">Confirmed by Circle, arriving on {chain?.name}</span>;
  return (
    <span className="state held">
      <mark>Delayed</mark> Circle’s delivery service has not finished. Any wallet with gas on {chain?.name} can deliver it; the
      money can only go to this recipient.{" "}
      {sent ? (
        <Ext href={`${chain?.explorer}/tx/${sent}`}>Delivery sent</Ext>
      ) : (
        <Act quiet busy="Waiting for your wallet" run={async () => setSent(await deliverWithWallet(domain, delivery.message, delivery.attestation))}>
          Deliver it now
        </Act>
      )}
    </span>
  );
}
