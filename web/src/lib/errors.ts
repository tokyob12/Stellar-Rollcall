/** Contract error codes in words people can act on. */
export const registryErrors: Record<number, string> = {
  1: "That is not a valid Stellar address.",
  2: "Choose Stellar itself instead of sending through CCTP to Stellar.",
  3: "That is the zero address. Money sent there is lost.",
  4: "This account has no destination yet.",
  5: "There is no pending change to cancel.",
  6: "You already get paid there.",
  7: "That signature is out of date. Check your computer’s clock and sign again.",
  8: "That is not a signature the registry can check.",
  9: "Your wallet signed with a different account, or the request was already used. Check which account is active in your wallet and sign again.",
};

export const treasuryErrors: Record<number, string> = {
  1: "Only an approver of this treasury can do that. Switch to an approver's account.",
  2: "The number of approvals must be between 1 and the number of approvers.",
  3: "The same approver is listed twice.",
  4: "The run has nobody in it.",
  5: "A run holds at most 40 people. Split the list into two runs.",
  6: "An amount is not valid. Payments to other chains allow at most 6 decimals.",
  7: "Someone on the list has not said where they get paid yet.",
  8: "This treasury does not pay to one of the chosen chains.",
  9: "The run is above this treasury's limit per run.",
  10: "The run is above what this treasury may still spend in this 24-hour window.",
  11: "There is no run with that number.",
  12: "This account has already approved the run.",
  13: "The run needs more approvals first.",
  14: "The run is already finished, cancelled or under way.",
  15: "The run expired. Propose it again.",
  16: "This treasury is paused. Only its admin can resume it.",
  17: "The treasury does not hold enough USDC for this run.",
  18: "The reference is too long. Use at most 64 characters.",
  19: "That fee budget is not valid.",
  20: "Limits must be more than zero.",
  21: "No admin change is waiting.",
  22: "The change has to wait out its delay first.",
  23: "This account has already objected.",
  24: "Admin changes can wait at most 30 days.",
};

export class ContractError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

/** The request never got an answer: a dropped connection, not a refusal. */
export function isNetworkError(e: unknown): boolean {
  return /fetch failed|failed to fetch|load failed|networkerror|network error|timeout|timed out|ECONN|socket/i.test((e as { message?: string })?.message ?? "");
}

/** Repeats a read after a dropped connection. Never use it for sending. */
export async function retryRead<T>(read: () => Promise<T>, waitMs = 1000): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await read();
    } catch (e) {
      if (i === 4 || !isNetworkError(e)) throw e;
      await new Promise((ok) => setTimeout(ok, waitMs * i));
    }
  }
}

export function explain(e: unknown, errors: Record<number, string>): Error {
  if (e instanceof ContractError) return e; // already explained
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : ((e as { message?: string })?.message ?? JSON.stringify(e));
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(text)?.[1] ?? NaN);
  if (errors[code]) return new ContractError(errors[code], code);
  if (/reject|denied|declin/i.test(text)) return new Error("You declined it in your wallet. Nothing was sent.");
  if (/Account not found/i.test(text)) return new Error("This account does not exist on Stellar testnet yet. Fund it first.");
  if (isNetworkError(e)) return new Error("The connection to Stellar dropped. Reload to see whether this step went through, then try again.");
  return new Error(text.split("\n")[0]!.slice(0, 300));
}
