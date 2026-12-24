import { useEffect, useState } from "react";
import { type EvmWallet, findEvmWallets } from "../lib/evm";
import { Act } from "./bits";

/** The Ethereum wallets in this browser. Undefined while still looking. */
export function useEvmWallets(): EvmWallet[] | undefined {
  const [wallets, setWallets] = useState<EvmWallet[]>();
  useEffect(() => {
    let live = true;
    void findEvmWallets().then((w) => live && setWallets(w));
    return () => {
      live = false;
    };
  }, []);
  return wallets;
}

/** One button per wallet, such as "Sign with MetaMask". */
export function EvmWallets({ wallets, verb, quiet, use }: { wallets: EvmWallet[]; verb: string; quiet?: boolean; use: (w: EvmWallet) => Promise<unknown> }) {
  return wallets.map((w) => (
    <Act key={w.name} quiet={quiet} busy={`Waiting for ${w.name}`} run={() => use(w)}>
      {w.icon && <img className="wallet" src={w.icon} alt="" />}
      {verb} {w.name}
    </Act>
  ));
}
