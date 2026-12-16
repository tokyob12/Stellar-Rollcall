/** Small things this browser remembers: names, run transactions, treasuries. */
function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const write = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v));

const NAMES = "rollcall.names.v1";
export const names = (): Record<string, string> => read(NAMES, {});
export function rememberNames(add: Record<string, string>): void {
  write(NAMES, { ...names(), ...add });
}

const txKey = (treasury: string, run: number) => `rollcall.tx.${treasury}.${run}`;
export const knownTxs = (treasury: string, run: number): string[] => read(txKey(treasury, run), []);
export function rememberTx(treasury: string, run: number, hash: string): void {
  write(txKey(treasury, run), [...new Set([...knownTxs(treasury, run), hash])]);
}

const TREASURIES = "rollcall.treasuries.v1";
export const myTreasuries = (): string[] => read(TREASURIES, []);
export function rememberTreasury(id: string): void {
  write(TREASURIES, [...new Set([id, ...myTreasuries()])]);
}

const TEST_KEY = "rollcall.testkey.v1";
export const testKey = (): string | undefined => read<string | undefined>(TEST_KEY, undefined);
export const saveTestKey = (secret: string) => write(TEST_KEY, secret);
