import { useEffect, useState } from "react";
import { short } from "./lib/format";
import { useSession } from "./lib/session";
import { deployment } from "./lib/stellar";
import { Home } from "./pages/Home";
import { Join } from "./pages/Join";
import { NewTreasury } from "./pages/NewTreasury";
import { RunPage } from "./pages/RunPage";
import { TreasuryPage } from "./pages/TreasuryPage";
import { Try } from "./pages/Try";

function usePath(): string[] {
  const read = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [path, setPath] = useState(read);
  useEffect(() => {
    const on = () => {
      setPath(read());
      scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return path;
}

export function App() {
  const path = usePath();
  const [page, a, b] = path;
  const home = !page;
  return (
    <>
      <header className={home ? "top on-blue" : "top"}>
        <a className="brand" href="#/">
          Rollcall
        </a>
        <nav>
          <a href="#/try" aria-current={page === "try" ? "page" : undefined}>
            Try it
          </a>
          <a href="#/join" aria-current={page === "join" ? "page" : undefined}>
            Get paid
          </a>
          <a href={`#/treasury/${deployment.treasury}`} aria-current={page === "treasury" || page === "new" ? "page" : undefined}>
            Treasury
          </a>
        </nav>
        {page !== "join" && <SignerPicker />}
      </header>
      <main key={path.join("/")}>
        {home && <Home />}
        {page === "try" && <Try />}
        {page === "join" && <Join />}
        {page === "new" && <NewTreasury />}
        {page === "treasury" && <TreasuryPage id={a ?? deployment.treasury} />}
        {page === "run" && a && b && <RunPage treasury={a} runId={Number(b)} />}
        {page && !["try", "join", "new", "treasury"].includes(page) && !(page === "run" && b) && (
          <div className="page">
            <h1>There is nothing at this address</h1>
            <p>
              <a href="#/">Go to the start page</a>
            </p>
          </div>
        )}
      </main>
      <footer>
        <p>Testnet only. Not audited. The money here is test money.</p>
      </footer>
    </>
  );
}

function SignerPicker() {
  const { signers, signer, choose, connect } = useSession();
  const [error, setError] = useState<string>();
  const onConnect = async () => {
    setError(undefined);
    try {
      await connect();
    } catch (e) {
      const m = (e as { message?: string }).message ?? "";
      if (!/clos|cancel/i.test(m)) setError(m || "The wallet did not connect.");
    }
  };
  return (
    <div className="signer">
      {signer && (
        <label>
          Signing as{" "}
          <select value={signer.address} onChange={(e) => choose(e.target.value)}>
            {signers.map((s) => (
              <option key={s.address} value={s.address}>
                {s.label} ({short(s.address, 3, 3)})
              </option>
            ))}
          </select>
        </label>
      )}
      {!signers.some((s) => s.kind === "wallet") && (
        <button type="button" className="quiet" onClick={onConnect}>
          Connect Stellar wallet
        </button>
      )}
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
