import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}





export interface Run {
  approvals: Array<string>;
  created_at: u64;
  expires_at: u64;
  /**
 * Sum of CCTP fee budgets.
 */
fees: i128;
  line_status: Array<LineStatus>;
  lines: Array<Line>;
  next_line: u32;
  proposer: string;
  reference: string;
  /**
 * When the first line was executed, or 0.
 */
started_at: u64;
  status: RunStatus;
  /**
 * Sum of line amounts.
 */
total: i128;
}


/**
 * One line of a run, with the destination frozen at proposal time.
 */
export interface Line {
  amount: i128;
  destination: Destination;
  /**
 * The CCTP fee budget added on top of `amount`. 0 for Stellar lines.
 */
fee: i128;
  recipient: Person;
}

export const Errors = {
  1: {message:"NotApprover"},
  2: {message:"InvalidThreshold"},
  3: {message:"DuplicateApprover"},
  4: {message:"EmptyRun"},
  5: {message:"TooManyLines"},
  6: {message:"InvalidAmount"},
  7: {message:"NotRegistered"},
  8: {message:"DomainNotEnabled"},
  9: {message:"OverRunLimit"},
  10: {message:"OverDailyLimit"},
  11: {message:"RunNotFound"},
  12: {message:"AlreadyApproved"},
  13: {message:"NotEnoughApprovals"},
  14: {message:"WrongStatus"},
  15: {message:"RunExpired"},
  16: {message:"Paused"},
  17: {message:"InsufficientFunds"},
  18: {message:"ReferenceTooLong"},
  19: {message:"InvalidFee"},
  20: {message:"InvalidLimits"},
  21: {message:"NoPendingChange"},
  22: {message:"ChangeNotReady"},
  23: {message:"AlreadyObjected"},
  24: {message:"InvalidDelay"}
}


export interface Config {
  /**
 * Can change what is in `AdminChange`, after `admin_delay_secs` and unless
 * the approvers object. Cannot pay anyone.
 */
admin: string;
  /**
 * How long an admin change waits in public before it can be applied.
 */
admin_delay_secs: u64;
  approvers: Array<string>;
  /**
 * Largest total cost of the runs started in any 24 hours, 7 decimals.
 */
daily_limit: i128;
  /**
 * Largest cost of one run (amounts plus CCTP fee budgets), 7 decimals.
 */
max_per_run: i128;
  registry: string;
  threshold: u32;
  token_messenger_minter: string;
  usdc: string;
}

/**
 * Same shape as the Registry's `Person`, so values pass between them.
 */
export type Person = {tag: "Stellar", values: readonly [string]} | {tag: "Evm", values: readonly [Buffer]};


/**
 * The input to `propose`: who gets paid and how much, in 7-decimal USDC.
 */
export interface Payment {
  amount: i128;
  recipient: Person;
}




export enum RunStatus {
  Proposed = 0,
  Executing = 1,
  Done = 2,
  Cancelled = 3,
}

export enum LineStatus {
  Pending = 0,
  Paid = 1,
  Held = 2,
  Failed = 3,
}


/**
 * Everything the admin can change.
 */
export type AdminChange = {tag: "Admin", values: readonly [string]} | {tag: "Approvers", values: readonly [Array<string>, u32]} | {tag: "Limits", values: readonly [i128, i128]} | {tag: "DomainFee", values: readonly [u32, i128]} | {tag: "Upgrade", values: readonly [Buffer]};

/**
 * Same shape as the Registry's `Destination`.
 */
export type Destination = {tag: "Stellar", values: readonly [string]} | {tag: "Cctp", values: readonly [u32, Buffer]};






/**
 * An admin change that waits.
 */
export interface PendingChange {
  change: AdminChange;
  effective_at: u64;
  /**
 * Approvers who object. Enough of them drop the change.
 */
objections: Array<string>;
}




export interface Client {
  /**
   * Construct and simulate a run transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  run: ({run_id}: {run_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Run>>>

  /**
   * Construct and simulate a pause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Any approver can stop all execution at once. The admin cannot, so that
   * a stolen admin key cannot freeze the money either.
   */
  pause: ({approver}: {approver: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancels a run, or what is left of one that has started. Any approver can.
   */
  cancel: ({approver, run_id}: {approver: string, run_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  config: (options?: MethodOptions) => Promise<AssembledTransaction<Config>>

  /**
   * Construct and simulate a object transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * An approver objects to the pending change. Enough objections drop it, see
   * `objections_needed`. Returns how many there are.
   */
  object: ({approver}: {approver: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u32>>>

  /**
   * Construct and simulate a approve transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Adds `approver`'s approval to a run that has not started.
   */
  approve: ({approver, run_id}: {approver: string, run_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u32>>>

  /**
   * Construct and simulate a execute transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pays up to `max_lines` more lines of an approved run. Anyone can call
   * this: what gets paid, to where, was fixed by the approvers. Returns the
   * number of lines still to go.
   */
  execute: ({run_id, max_lines}: {run_id: u64, max_lines: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u32>>>

  /**
   * Construct and simulate a propose transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Proposes a run. The proposer must be an approver and counts as the
   * first approval. Returns the run id.
   */
  propose: ({proposer, reference, payments}: {proposer: string, reference: string, payments: Array<Payment>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a unpause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Only the admin can resume.
   */
  unpause: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a is_paused transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  is_paused: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a run_count transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  run_count: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a domain_fee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  domain_fee: ({domain}: {domain: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Option<i128>>>

  /**
   * Construct and simulate a apply_change transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Applies the pending change once its delay is over. Anyone can call this.
   */
  apply_change: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a pending_change transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The admin change that waits, if any.
   */
  pending_change: (options?: MethodOptions) => Promise<AssembledTransaction<Option<PendingChange>>>

  /**
   * Construct and simulate a request_change transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The admin announces a change. It can be applied after the delay. A new
   * request replaces the one before it and starts the delay again.
   */
  request_change: ({change}: {change: AdminChange}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a spent_last_day transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What counts against `daily_limit` right now.
   */
  spent_last_day: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a withdraw_change transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The admin takes a pending change back.
   */
  withdraw_change: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {config, domain_fees}: {config: Config, domain_fees: Map<u32, i128>},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({config, domain_fees}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAAAAAAAAAAAAA1J1bgAAAAAMAAAAAAAAAAlhcHByb3ZhbHMAAAAAAAPqAAAAEwAAAAAAAAAKY3JlYXRlZF9hdAAAAAAABgAAAAAAAAAKZXhwaXJlc19hdAAAAAAABgAAABhTdW0gb2YgQ0NUUCBmZWUgYnVkZ2V0cy4AAAAEZmVlcwAAAAsAAAAAAAAAC2xpbmVfc3RhdHVzAAAAA+oAAAfQAAAACkxpbmVTdGF0dXMAAAAAAAAAAAAFbGluZXMAAAAAAAPqAAAH0AAAAARMaW5lAAAAAAAAAAluZXh0X2xpbmUAAAAAAAAEAAAAAAAAAAhwcm9wb3NlcgAAABMAAAAAAAAACXJlZmVyZW5jZQAAAAAAABAAAAAnV2hlbiB0aGUgZmlyc3QgbGluZSB3YXMgZXhlY3V0ZWQsIG9yIDAuAAAAAApzdGFydGVkX2F0AAAAAAAGAAAAAAAAAAZzdGF0dXMAAAAAB9AAAAAJUnVuU3RhdHVzAAAAAAAAFFN1bSBvZiBsaW5lIGFtb3VudHMuAAAABXRvdGFsAAAAAAAACw==",
        "AAAAAQAAAEBPbmUgbGluZSBvZiBhIHJ1biwgd2l0aCB0aGUgZGVzdGluYXRpb24gZnJvemVuIGF0IHByb3Bvc2FsIHRpbWUuAAAAAAAAAARMaW5lAAAABAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAEJUaGUgQ0NUUCBmZWUgYnVkZ2V0IGFkZGVkIG9uIHRvcCBvZiBgYW1vdW50YC4gMCBmb3IgU3RlbGxhciBsaW5lcy4AAAAAAANmZWUAAAAACwAAAAAAAAAJcmVjaXBpZW50AAAAAAAH0AAAAAZQZXJzb24AAA==",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAAGAAAAAAAAAALTm90QXBwcm92ZXIAAAAAAQAAAAAAAAAQSW52YWxpZFRocmVzaG9sZAAAAAIAAAAAAAAAEUR1cGxpY2F0ZUFwcHJvdmVyAAAAAAAAAwAAAAAAAAAIRW1wdHlSdW4AAAAEAAAAAAAAAAxUb29NYW55TGluZXMAAAAFAAAAAAAAAA1JbnZhbGlkQW1vdW50AAAAAAAABgAAAAAAAAANTm90UmVnaXN0ZXJlZAAAAAAAAAcAAAAAAAAAEERvbWFpbk5vdEVuYWJsZWQAAAAIAAAAAAAAAAxPdmVyUnVuTGltaXQAAAAJAAAAAAAAAA5PdmVyRGFpbHlMaW1pdAAAAAAACgAAAAAAAAALUnVuTm90Rm91bmQAAAAACwAAAAAAAAAPQWxyZWFkeUFwcHJvdmVkAAAAAAwAAAAAAAAAEk5vdEVub3VnaEFwcHJvdmFscwAAAAAADQAAAAAAAAALV3JvbmdTdGF0dXMAAAAADgAAAAAAAAAKUnVuRXhwaXJlZAAAAAAADwAAAAAAAAAGUGF1c2VkAAAAAAAQAAAAAAAAABFJbnN1ZmZpY2llbnRGdW5kcwAAAAAAABEAAAAAAAAAEFJlZmVyZW5jZVRvb0xvbmcAAAASAAAAAAAAAApJbnZhbGlkRmVlAAAAAAATAAAAAAAAAA1JbnZhbGlkTGltaXRzAAAAAAAAFAAAAAAAAAAPTm9QZW5kaW5nQ2hhbmdlAAAAABUAAAAAAAAADkNoYW5nZU5vdFJlYWR5AAAAAAAWAAAAAAAAAA9BbHJlYWR5T2JqZWN0ZWQAAAAAFwAAAAAAAAAMSW52YWxpZERlbGF5AAAAGA==",
        "AAAAAQAAAAAAAAAAAAAABkNvbmZpZwAAAAAACQAAAHFDYW4gY2hhbmdlIHdoYXQgaXMgaW4gYEFkbWluQ2hhbmdlYCwgYWZ0ZXIgYGFkbWluX2RlbGF5X3NlY3NgIGFuZCB1bmxlc3MKdGhlIGFwcHJvdmVycyBvYmplY3QuIENhbm5vdCBwYXkgYW55b25lLgAAAAAAAAVhZG1pbgAAAAAAABMAAABCSG93IGxvbmcgYW4gYWRtaW4gY2hhbmdlIHdhaXRzIGluIHB1YmxpYyBiZWZvcmUgaXQgY2FuIGJlIGFwcGxpZWQuAAAAAAAQYWRtaW5fZGVsYXlfc2VjcwAAAAYAAAAAAAAACWFwcHJvdmVycwAAAAAAA+oAAAATAAAAQ0xhcmdlc3QgdG90YWwgY29zdCBvZiB0aGUgcnVucyBzdGFydGVkIGluIGFueSAyNCBob3VycywgNyBkZWNpbWFscy4AAAAAC2RhaWx5X2xpbWl0AAAAAAsAAABETGFyZ2VzdCBjb3N0IG9mIG9uZSBydW4gKGFtb3VudHMgcGx1cyBDQ1RQIGZlZSBidWRnZXRzKSwgNyBkZWNpbWFscy4AAAALbWF4X3Blcl9ydW4AAAAACwAAAAAAAAAIcmVnaXN0cnkAAAATAAAAAAAAAAl0aHJlc2hvbGQAAAAAAAAEAAAAAAAAABZ0b2tlbl9tZXNzZW5nZXJfbWludGVyAAAAAAATAAAAAAAAAAR1c2RjAAAAEw==",
        "AAAAAgAAAENTYW1lIHNoYXBlIGFzIHRoZSBSZWdpc3RyeSdzIGBQZXJzb25gLCBzbyB2YWx1ZXMgcGFzcyBiZXR3ZWVuIHRoZW0uAAAAAAAAAAAGUGVyc29uAAAAAAACAAAAAQAAAAAAAAAHU3RlbGxhcgAAAAABAAAAEwAAAAEAAAAAAAAAA0V2bQAAAAABAAAD7gAAABQ=",
        "AAAAAQAAAEZUaGUgaW5wdXQgdG8gYHByb3Bvc2VgOiB3aG8gZ2V0cyBwYWlkIGFuZCBob3cgbXVjaCwgaW4gNy1kZWNpbWFsIFVTREMuAAAAAAAAAAAAB1BheW1lbnQAAAAAAgAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAlyZWNpcGllbnQAAAAAAAfQAAAABlBlcnNvbgAA",
        "AAAABQAAAAAAAAAAAAAAB1J1bkRvbmUAAAAAAQAAAAhydW5fZG9uZQAAAAQAAAAAAAAABnJ1bl9pZAAAAAAABgAAAAEAAAAAAAAABHBhaWQAAAAEAAAAAAAAAAAAAAAEaGVsZAAAAAQAAAAAAAAAAAAAAAZmYWlsZWQAAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAACExpbmVIZWxkAAAAAQAAAAlsaW5lX2hlbGQAAAAAAAAFAAAAAAAAAAZydW5faWQAAAAAAAYAAAABAAAAAAAAAAlyZWNpcGllbnQAAAAAAAfQAAAABlBlcnNvbgAAAAAAAQAAAAAAAAAFaW5kZXgAAAAAAAAEAAAAAAAAAAAAAAAUYXBwcm92ZWRfZGVzdGluYXRpb24AAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAAAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACExpbmVQYWlkAAAAAQAAAAlsaW5lX3BhaWQAAAAAAAAGAAAAAAAAAAZydW5faWQAAAAAAAYAAAABAAAAAAAAAAlyZWNpcGllbnQAAAAAAAfQAAAABlBlcnNvbgAAAAAAAQAAAAAAAAAFaW5kZXgAAAAAAAAEAAAAAAAAAAAAAAALZGVzdGluYXRpb24AAAAH0AAAAAtEZXN0aW5hdGlvbgAAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAAANmZWUAAAAACwAAAAAAAAAC",
        "AAAAAwAAAAAAAAAAAAAACVJ1blN0YXR1cwAAAAAAAAQAAAAAAAAACFByb3Bvc2VkAAAAAAAAAAAAAAAJRXhlY3V0aW5nAAAAAAAAAQAAAAAAAAAERG9uZQAAAAIAAAAAAAAACUNhbmNlbGxlZAAAAAAAAAM=",
        "AAAAAwAAAAAAAAAAAAAACkxpbmVTdGF0dXMAAAAAAAQAAAAAAAAAB1BlbmRpbmcAAAAAAAAAAAAAAAAEUGFpZAAAAAEAAAA5VGhlIGRlc3RpbmF0aW9uIGNoYW5nZWQgYWZ0ZXIgYXBwcm92YWwuIE5vdGhpbmcgd2FzIHNlbnQuAAAAAAAABEhlbGQAAAACAAAAhFRoZSB0cmFuc2ZlciBvciBidXJuIHdhcyByZWZ1c2VkLCBmb3IgZXhhbXBsZSBhIFN0ZWxsYXIgYWNjb3VudCB3aXRoCm5vIFVTREMgdHJ1c3RsaW5lLiBOb3RoaW5nIHdhcyBzZW50OyB0aGUgb3RoZXIgbGluZXMgc3RpbGwgcnVuLgAAAAZGYWlsZWQAAAAAAAM=",
        "AAAABQAAAAAAAAAAAAAACkxpbmVGYWlsZWQAAAAAAAEAAAALbGluZV9mYWlsZWQAAAAABQAAAAAAAAAGcnVuX2lkAAAAAAAGAAAAAQAAAAAAAAAJcmVjaXBpZW50AAAAAAAH0AAAAAZQZXJzb24AAAAAAAEAAAAAAAAABWluZGV4AAAAAAAABAAAAAAAAAAAAAAAC2Rlc3RpbmF0aW9uAAAAB9AAAAALRGVzdGluYXRpb24AAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=",
        "AAAAAgAAACBFdmVyeXRoaW5nIHRoZSBhZG1pbiBjYW4gY2hhbmdlLgAAAAAAAAALQWRtaW5DaGFuZ2UAAAAABQAAAAEAAAAaSGFuZHMgb3ZlciB0aGUgYWRtaW4gcm9sZS4AAAAAAAVBZG1pbgAAAAAAAAEAAAATAAAAAQAAADBUaGUgYXBwcm92ZXJzLCBhbmQgaG93IG1hbnkgb2YgdGhlbSBhIHJ1biBuZWVkcy4AAAAJQXBwcm92ZXJzAAAAAAAAAgAAA+oAAAATAAAABAAAAAEAAAAgYG1heF9wZXJfcnVuYCBhbmQgYGRhaWx5X2xpbWl0YC4AAAAGTGltaXRzAAAAAAACAAAACwAAAAsAAAABAAAAX0VuYWJsZXMgYSBDQ1RQIGRvbWFpbiB3aXRoIGEgZmVlIGJ1ZGdldCBwZXIgdHJhbnNmZXIgaW4gNy1kZWNpbWFsIFVTREMsCm9yIGRpc2FibGVzIGl0IHdpdGggLTEuAAAAAAlEb21haW5GZWUAAAAAAAACAAAABAAAAAsAAAABAAAAEk5ldyBjb250cmFjdCBjb2RlLgAAAAAAB1VwZ3JhZGUAAAAAAQAAA+4AAAAg",
        "AAAAAgAAACtTYW1lIHNoYXBlIGFzIHRoZSBSZWdpc3RyeSdzIGBEZXN0aW5hdGlvbmAuAAAAAAAAAAALRGVzdGluYXRpb24AAAAAAgAAAAEAAAAAAAAAB1N0ZWxsYXIAAAAAAQAAABAAAAABAAAAAAAAAARDY3RwAAAAAgAAAAQAAAPuAAAAIA==",
        "AAAABQAAAAAAAAAAAAAAC1BhdXNlZEV2ZW50AAAAAAEAAAAGcGF1c2VkAAAAAAACAAAAAAAAAAJieQAAAAAAEwAAAAAAAAAAAAAABnBhdXNlZAAAAAAAAQAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAC1J1bkFwcHJvdmVkAAAAAAEAAAAMcnVuX2FwcHJvdmVkAAAAAwAAAAAAAAAGcnVuX2lkAAAAAAAGAAAAAQAAAAAAAAAIYXBwcm92ZXIAAAATAAAAAAAAAAAAAAAJYXBwcm92YWxzAAAAAAAABAAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAC1J1blByb3Bvc2VkAAAAAAEAAAAMcnVuX3Byb3Bvc2VkAAAABgAAAAAAAAAGcnVuX2lkAAAAAAAGAAAAAQAAAAAAAAAIcHJvcG9zZXIAAAATAAAAAAAAAAAAAAAJcmVmZXJlbmNlAAAAAAAAEAAAAAAAAAAAAAAABWxpbmVzAAAAAAAABAAAAAAAAAAAAAAABXRvdGFsAAAAAAAACwAAAAAAAAAAAAAABGZlZXMAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAADFJ1bkNhbmNlbGxlZAAAAAEAAAANcnVuX2NhbmNlbGxlZAAAAAAAAAIAAAAAAAAABnJ1bl9pZAAAAAAABgAAAAEAAAAAAAAAAmJ5AAAAAAATAAAAAAAAAAI=",
        "AAAAAQAAABtBbiBhZG1pbiBjaGFuZ2UgdGhhdCB3YWl0cy4AAAAAAAAAAA1QZW5kaW5nQ2hhbmdlAAAAAAAAAwAAAAAAAAAGY2hhbmdlAAAAAAfQAAAAC0FkbWluQ2hhbmdlAAAAAAAAAAAMZWZmZWN0aXZlX2F0AAAABgAAADVBcHByb3ZlcnMgd2hvIG9iamVjdC4gRW5vdWdoIG9mIHRoZW0gZHJvcCB0aGUgY2hhbmdlLgAAAAAAAApvYmplY3Rpb25zAAAAAAPqAAAAEw==",
        "AAAABQAAAAAAAAAAAAAAEkFkbWluQ2hhbmdlQXBwbGllZAAAAAAAAQAAABRhZG1pbl9jaGFuZ2VfYXBwbGllZAAAAAEAAAAAAAAABmNoYW5nZQAAAAAH0AAAAAtBZG1pbkNoYW5nZQAAAAAAAAAAAg==",
        "AAAABQAAADRUaGUgYWRtaW4gd2l0aGRyZXcgaXQsIG9yIGVub3VnaCBhcHByb3ZlcnMgb2JqZWN0ZWQuAAAAAAAAABJBZG1pbkNoYW5nZURyb3BwZWQAAAAAAAEAAAAUYWRtaW5fY2hhbmdlX2Ryb3BwZWQAAAACAAAAAAAAAAZjaGFuZ2UAAAAAB9AAAAALQWRtaW5DaGFuZ2UAAAAAAAAAAAAAAAAKb2JqZWN0aW9ucwAAAAAABAAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAFEFkbWluQ2hhbmdlUmVxdWVzdGVkAAAAAQAAABZhZG1pbl9jaGFuZ2VfcmVxdWVzdGVkAAAAAAACAAAAAAAAAAZjaGFuZ2UAAAAAB9AAAAALQWRtaW5DaGFuZ2UAAAAAAAAAAAAAAAAMZWZmZWN0aXZlX2F0AAAABgAAAAAAAAAC",
        "AAAAAAAAAAAAAAADcnVuAAAAAAEAAAAAAAAABnJ1bl9pZAAAAAAABgAAAAEAAAPoAAAH0AAAAANSdW4A",
        "AAAAAAAAAHlBbnkgYXBwcm92ZXIgY2FuIHN0b3AgYWxsIGV4ZWN1dGlvbiBhdCBvbmNlLiBUaGUgYWRtaW4gY2Fubm90LCBzbyB0aGF0CmEgc3RvbGVuIGFkbWluIGtleSBjYW5ub3QgZnJlZXplIHRoZSBtb25leSBlaXRoZXIuAAAAAAAABXBhdXNlAAAAAAAAAQAAAAAAAAAIYXBwcm92ZXIAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAElDYW5jZWxzIGEgcnVuLCBvciB3aGF0IGlzIGxlZnQgb2Ygb25lIHRoYXQgaGFzIHN0YXJ0ZWQuIEFueSBhcHByb3ZlciBjYW4uAAAAAAAABmNhbmNlbAAAAAAAAgAAAAAAAAAIYXBwcm92ZXIAAAATAAAAAAAAAAZydW5faWQAAAAAAAYAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAAAAAAAGY29uZmlnAAAAAAAAAAAAAQAAB9AAAAAGQ29uZmlnAAA=",
        "AAAAAAAAAHpBbiBhcHByb3ZlciBvYmplY3RzIHRvIHRoZSBwZW5kaW5nIGNoYW5nZS4gRW5vdWdoIG9iamVjdGlvbnMgZHJvcCBpdCwgc2VlCmBvYmplY3Rpb25zX25lZWRlZGAuIFJldHVybnMgaG93IG1hbnkgdGhlcmUgYXJlLgAAAAAABm9iamVjdAAAAAAAAQAAAAAAAAAIYXBwcm92ZXIAAAATAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAADlBZGRzIGBhcHByb3ZlcmAncyBhcHByb3ZhbCB0byBhIHJ1biB0aGF0IGhhcyBub3Qgc3RhcnRlZC4AAAAAAAAHYXBwcm92ZQAAAAACAAAAAAAAAAhhcHByb3ZlcgAAABMAAAAAAAAABnJ1bl9pZAAAAAAABgAAAAEAAAPpAAAABAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAKpQYXlzIHVwIHRvIGBtYXhfbGluZXNgIG1vcmUgbGluZXMgb2YgYW4gYXBwcm92ZWQgcnVuLiBBbnlvbmUgY2FuIGNhbGwKdGhpczogd2hhdCBnZXRzIHBhaWQsIHRvIHdoZXJlLCB3YXMgZml4ZWQgYnkgdGhlIGFwcHJvdmVycy4gUmV0dXJucyB0aGUKbnVtYmVyIG9mIGxpbmVzIHN0aWxsIHRvIGdvLgAAAAAAB2V4ZWN1dGUAAAAAAgAAAAAAAAAGcnVuX2lkAAAAAAAGAAAAAAAAAAltYXhfbGluZXMAAAAAAAAEAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAGZQcm9wb3NlcyBhIHJ1bi4gVGhlIHByb3Bvc2VyIG11c3QgYmUgYW4gYXBwcm92ZXIgYW5kIGNvdW50cyBhcyB0aGUKZmlyc3QgYXBwcm92YWwuIFJldHVybnMgdGhlIHJ1biBpZC4AAAAAAAdwcm9wb3NlAAAAAAMAAAAAAAAACHByb3Bvc2VyAAAAEwAAAAAAAAAJcmVmZXJlbmNlAAAAAAAAEAAAAAAAAAAIcGF5bWVudHMAAAPqAAAH0AAAAAdQYXltZW50AAAAAAEAAAPpAAAABgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAABpPbmx5IHRoZSBhZG1pbiBjYW4gcmVzdW1lLgAAAAAAB3VucGF1c2UAAAAAAAAAAAA=",
        "AAAAAAAAAAAAAAAJaXNfcGF1c2VkAAAAAAAAAAAAAAEAAAAB",
        "AAAAAAAAAAAAAAAJcnVuX2NvdW50AAAAAAAAAAAAAAEAAAAG",
        "AAAAAAAAAAAAAAAKZG9tYWluX2ZlZQAAAAAAAQAAAAAAAAAGZG9tYWluAAAAAAAEAAAAAQAAA+gAAAAL",
        "AAAAAAAAAEhBcHBsaWVzIHRoZSBwZW5kaW5nIGNoYW5nZSBvbmNlIGl0cyBkZWxheSBpcyBvdmVyLiBBbnlvbmUgY2FuIGNhbGwgdGhpcy4AAAAMYXBwbHlfY2hhbmdlAAAAAAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAF5gZG9tYWluX2ZlZXNgIGVuYWJsZXMgQ0NUUCBkZXN0aW5hdGlvbnM6IGRvbWFpbiB0byBmZWUgYnVkZ2V0IHBlcgp0cmFuc2ZlciwgaW4gNy1kZWNpbWFsIFVTREMuAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAIAAAAAAAAABmNvbmZpZwAAAAAH0AAAAAZDb25maWcAAAAAAAAAAAALZG9tYWluX2ZlZXMAAAAD7AAAAAQAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAACRUaGUgYWRtaW4gY2hhbmdlIHRoYXQgd2FpdHMsIGlmIGFueS4AAAAOcGVuZGluZ19jaGFuZ2UAAAAAAAAAAAABAAAD6AAAB9AAAAANUGVuZGluZ0NoYW5nZQAAAA==",
        "AAAAAAAAAIVUaGUgYWRtaW4gYW5ub3VuY2VzIGEgY2hhbmdlLiBJdCBjYW4gYmUgYXBwbGllZCBhZnRlciB0aGUgZGVsYXkuIEEgbmV3CnJlcXVlc3QgcmVwbGFjZXMgdGhlIG9uZSBiZWZvcmUgaXQgYW5kIHN0YXJ0cyB0aGUgZGVsYXkgYWdhaW4uAAAAAAAADnJlcXVlc3RfY2hhbmdlAAAAAAABAAAAAAAAAAZjaGFuZ2UAAAAAB9AAAAALQWRtaW5DaGFuZ2UAAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAACxXaGF0IGNvdW50cyBhZ2FpbnN0IGBkYWlseV9saW1pdGAgcmlnaHQgbm93LgAAAA5zcGVudF9sYXN0X2RheQAAAAAAAAAAAAEAAAAL",
        "AAAAAAAAACZUaGUgYWRtaW4gdGFrZXMgYSBwZW5kaW5nIGNoYW5nZSBiYWNrLgAAAAAAD3dpdGhkcmF3X2NoYW5nZQAAAAAAAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==" ]),
      options
    )
  }
  public readonly fromJSON = {
    run: this.txFromJSON<Option<Run>>,
        pause: this.txFromJSON<Result<void>>,
        cancel: this.txFromJSON<Result<void>>,
        config: this.txFromJSON<Config>,
        object: this.txFromJSON<Result<u32>>,
        approve: this.txFromJSON<Result<u32>>,
        execute: this.txFromJSON<Result<u32>>,
        propose: this.txFromJSON<Result<u64>>,
        unpause: this.txFromJSON<null>,
        is_paused: this.txFromJSON<boolean>,
        run_count: this.txFromJSON<u64>,
        domain_fee: this.txFromJSON<Option<i128>>,
        apply_change: this.txFromJSON<Result<void>>,
        pending_change: this.txFromJSON<Option<PendingChange>>,
        request_change: this.txFromJSON<Result<u64>>,
        spent_last_day: this.txFromJSON<i128>,
        withdraw_change: this.txFromJSON<Result<void>>
  }
}