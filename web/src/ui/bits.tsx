import { type ReactNode, useState } from "react";
import { CHAINS, STELLAR_COLOR } from "../lib/chains";
import { describeDestination, type Destination } from "../lib/destination";
import { short } from "../lib/format";
import { useSession } from "../lib/session";

export function Where({ d }: { d: Destination }) {
  const { chain, address, full } = describeDestination(d);
  const color = d.tag === "Stellar" ? STELLAR_COLOR : (CHAINS.find((c) => c.domain === d.values[0])?.color ?? "#777");
  return (
    <span className="where" title={full}>
      <i style={{ background: color }} aria-hidden="true" />
      <b>{chain}</b> <span className="addr">{address}</span>
    </span>
  );
}

export function Who({ address }: { address: string }) {
  const { nameOf } = useSession();
  const name = nameOf(address);
  return (
    <span className="who" title={address}>
      {name ? <b>{name}</b> : <span className="addr">{short(address)}</span>}
    </span>
  );
}

export function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

/** A button that runs one async action and shows its progress and its error. */
export function Act({
  run,
  children,
  busy,
  quiet,
  danger,
  disabled,
}: {
  run: () => Promise<unknown>;
  children: ReactNode;
  busy: string;
  quiet?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <span className="act">
      <button
        type="button"
        className={danger ? "danger" : quiet ? "quiet" : undefined}
        disabled={disabled || working}
        onClick={async () => {
          setWorking(true);
          setError(undefined);
          try {
            await run();
          } catch (e) {
            setError((e as Error).message || "It did not work. Try again.");
          }
          setWorking(false);
        }}
      >
        {working ? busy : children}
      </button>
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
