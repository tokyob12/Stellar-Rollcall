/** Stellar Wallets Kit, loaded only when someone connects a wallet. */
import type { Signer } from "./stellar";

const TESTNET = "Test SDF Network ; September 2015";

async function kit() {
  const [{ StellarWalletsKit }, { Networks }, { defaultModules }] = await Promise.all([
    import("@creit.tech/stellar-wallets-kit/sdk"),
    import("@creit.tech/stellar-wallets-kit/types"),
    import("@creit.tech/stellar-wallets-kit/modules/utils"),
  ]);
  StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
  return StellarWalletsKit;
}

export async function connectWallet(): Promise<Signer> {
  const k = await kit();
  const { address } = await k.authModal();
  return {
    address,
    label: "Your wallet",
    kind: "wallet",
    signTransaction: async (xdr) => (await k.signTransaction(xdr, { networkPassphrase: TESTNET, address })).signedTxXdr,
  };
}
