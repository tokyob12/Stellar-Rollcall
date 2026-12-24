/** Who is signing. Shared by every page through the header. */
import { Keypair } from "@stellar/stellar-sdk";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import demoRun from "../../../deployments/demo-run.json";
import { connectEvmWallet, type EvmWallet, type TextSigner } from "./evm";
import { addressOf, loadSandbox, type Member, type Sandbox, saveSandbox, stellarTeam, TEAM } from "./sandbox";
import { fundWithFriendbot, type Signer, testSigner } from "./stellar";
import { names, rememberNames, saveTestKey, testKey } from "./store";
import { connectWallet } from "./wallet";

interface Session {
  signers: Signer[];
  signer?: Signer;
  choose(address: string): void;
  connect(): Promise<Signer>;
  openTestAccount(): Promise<Signer>;
  /** An Ethereum wallet. It can sign for its owner's payouts, not for treasuries. */
  evm?: TextSigner;
  connectEvm(w: EvmWallet): Promise<TextSigner>;
  leaveEvm(): void;
  /** A throwaway Stellar account that carries signed texts and pays the fee. */
  carrier(): Promise<Signer>;
  sandbox?: Sandbox;
  setSandbox(s: Sandbox | undefined): void;
  nameOf(address: string): string | undefined;
  learnNames(add: Record<string, string>): void;
}

const demoNames: Record<string, string> = demoRun.people;
const Ctx = createContext<Session | undefined>(undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<Signer>();
  const [evm, setEvm] = useState<TextSigner>();
  const [test, setTest] = useState<Signer | undefined>(() => {
    const k = testKey();
    return k ? testSigner(k, "Test account") : undefined;
  });
  const [sandbox, setBox] = useState(loadSandbox);
  const [chosen, setChosen] = useState<string>();
  const [book, setBook] = useState(names);

  const signers = useMemo(() => {
    const team = sandbox?.treasury ? stellarTeam(sandbox) : [];
    return [wallet, ...team, test].filter((s): s is Signer => !!s);
  }, [wallet, test, sandbox]);

  const teamNames = useMemo(() => {
    if (!sandbox) return {};
    const team = (Object.keys(TEAM) as Member[]).map((m) => [addressOf(sandbox, m), TEAM[m].name]);
    return { ...Object.fromEntries(team), ...(!sandbox.ben.secret && { [sandbox.ben.address]: "Ben (you)" }) } as Record<string, string>;
  }, [sandbox]);

  const setSandbox = useCallback((s: Sandbox | undefined) => {
    saveSandbox(s);
    setBox(s);
  }, []);
  const learnNames = useCallback((add: Record<string, string>) => {
    rememberNames(add);
    setBook(names());
  }, []);

  const carrier = async () => {
    if (test) return test;
    const kp = Keypair.random();
    await fundWithFriendbot(kp.publicKey());
    saveTestKey(kp.secret());
    const s = testSigner(kp.secret(), "Test account");
    setTest(s);
    return s;
  };

  const value: Session = {
    signers,
    signer: signers.find((s) => s.address === chosen) ?? signers[0],
    choose: setChosen,
    async connect() {
      const s = await connectWallet();
      setWallet(s);
      setChosen(s.address);
      return s;
    },
    async openTestAccount() {
      const s = await carrier();
      setChosen(s.address);
      return s;
    },
    evm,
    async connectEvm(w) {
      const s = await connectEvmWallet(w);
      setEvm(s);
      return s;
    },
    leaveEvm: () => setEvm(undefined),
    carrier,
    sandbox,
    setSandbox,
    nameOf: (a) => teamNames[a] ?? book[a] ?? demoNames[a],
    learnNames,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession needs a SessionProvider");
  return s;
}
