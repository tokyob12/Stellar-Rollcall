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
  recipient: string;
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
  20: {message:"InvalidLimits"}
}


export interface Config {
  /**
 * Changes settings and approvers. Cannot move funds. Use a multisig.
 */
admin: string;
  approvers: Array<string>;
  /**
 * Largest total cost of runs started in any 24-hour window, 7 decimals.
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
 * The input to `propose`: who gets paid and how much, in 7-decimal USDC.
 */
export interface Payment {
  amount: i128;
  recipient: string;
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
 * Same shape as the Registry's `Destination`, so values pass between them.
 */
export type Destination = {tag: "Stellar", values: readonly [string]} | {tag: "Cctp", values: readonly [u32, Buffer]};


export interface SpendWindow {
  spent: i128;
  start: u64;
}







export interface Client {
  /**
   * Construct and simulate a run transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  run: ({run_id}: {run_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Run>>>

  /**
   * Construct and simulate a pause transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Any approver can stop all execution at once.
   */
  pause: ({approver}: {approver: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a cancel transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancels a run that has not started. Any approver can cancel.
   */
  cancel: ({approver, run_id}: {approver: string, run_id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  config: (options?: MethodOptions) => Promise<AssembledTransaction<Config>>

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
   * Construct and simulate a upgrade transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  upgrade: ({wasm_hash}: {wasm_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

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
   * Construct and simulate a set_limits transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_limits: ({max_per_run, daily_limit}: {max_per_run: i128, daily_limit: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a spend_window transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Spending in the current 24-hour window.
   */
  spend_window: (options?: MethodOptions) => Promise<AssembledTransaction<SpendWindow>>

  /**
   * Construct and simulate a set_approvers transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  set_approvers: ({approvers, threshold}: {approvers: Array<string>, threshold: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_domain_fee transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Enables a CCTP destination domain with a per-transfer fee budget in
   * 7-decimal USDC, or disables it with `fee` = -1.
   */
  set_domain_fee: ({domain, fee}: {domain: u32, fee: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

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
      new ContractSpec([ "AAAAAQAAAAAAAAAAAAAAA1J1bgAAAAALAAAAAAAAAAlhcHByb3ZhbHMAAAAAAAPqAAAAEwAAAAAAAAAKY3JlYXRlZF9hdAAAAAAABgAAAAAAAAAKZXhwaXJlc19hdAAAAAAABgAAABhTdW0gb2YgQ0NUUCBmZWUgYnVkZ2V0cy4AAAAEZmVlcwAAAAsAAAAAAAAAC2xpbmVfc3RhdHVzAAAAA+oAAAfQAAAACkxpbmVTdGF0dXMAAAAAAAAAAAAFbGluZXMAAAAAAAPqAAAH0AAAAARMaW5lAAAAAAAAAAluZXh0X2xpbmUAAAAAAAAEAAAAAAAAAAhwcm9wb3NlcgAAABMAAAAAAAAACXJlZmVyZW5jZQAAAAAAABAAAAAAAAAABnN0YXR1cwAAAAAH0AAAAAlSdW5TdGF0dXMAAAAAAAAUU3VtIG9mIGxpbmUgYW1vdW50cy4AAAAFdG90YWwAAAAAAAAL",
        "AAAAAQAAAEBPbmUgbGluZSBvZiBhIHJ1biwgd2l0aCB0aGUgZGVzdGluYXRpb24gZnJvemVuIGF0IHByb3Bvc2FsIHRpbWUuAAAAAAAAAARMaW5lAAAABAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAEJUaGUgQ0NUUCBmZWUgYnVkZ2V0IGFkZGVkIG9uIHRvcCBvZiBgYW1vdW50YC4gMCBmb3IgU3RlbGxhciBsaW5lcy4AAAAAAANmZWUAAAAACwAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEw==",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAAFAAAAAAAAAALTm90QXBwcm92ZXIAAAAAAQAAAAAAAAAQSW52YWxpZFRocmVzaG9sZAAAAAIAAAAAAAAAEUR1cGxpY2F0ZUFwcHJvdmVyAAAAAAAAAwAAAAAAAAAIRW1wdHlSdW4AAAAEAAAAAAAAAAxUb29NYW55TGluZXMAAAAFAAAAAAAAAA1JbnZhbGlkQW1vdW50AAAAAAAABgAAAAAAAAANTm90UmVnaXN0ZXJlZAAAAAAAAAcAAAAAAAAAEERvbWFpbk5vdEVuYWJsZWQAAAAIAAAAAAAAAAxPdmVyUnVuTGltaXQAAAAJAAAAAAAAAA5PdmVyRGFpbHlMaW1pdAAAAAAACgAAAAAAAAALUnVuTm90Rm91bmQAAAAACwAAAAAAAAAPQWxyZWFkeUFwcHJvdmVkAAAAAAwAAAAAAAAAEk5vdEVub3VnaEFwcHJvdmFscwAAAAAADQAAAAAAAAALV3JvbmdTdGF0dXMAAAAADgAAAAAAAAAKUnVuRXhwaXJlZAAAAAAADwAAAAAAAAAGUGF1c2VkAAAAAAAQAAAAAAAAABFJbnN1ZmZpY2llbnRGdW5kcwAAAAAAABEAAAAAAAAAEFJlZmVyZW5jZVRvb0xvbmcAAAASAAAAAAAAAApJbnZhbGlkRmVlAAAAAAATAAAAAAAAAA1JbnZhbGlkTGltaXRzAAAAAAAAFA==",
        "AAAAAQAAAAAAAAAAAAAABkNvbmZpZwAAAAAACAAAAEJDaGFuZ2VzIHNldHRpbmdzIGFuZCBhcHByb3ZlcnMuIENhbm5vdCBtb3ZlIGZ1bmRzLiBVc2UgYSBtdWx0aXNpZy4AAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAACWFwcHJvdmVycwAAAAAAA+oAAAATAAAARUxhcmdlc3QgdG90YWwgY29zdCBvZiBydW5zIHN0YXJ0ZWQgaW4gYW55IDI0LWhvdXIgd2luZG93LCA3IGRlY2ltYWxzLgAAAAAAAAtkYWlseV9saW1pdAAAAAALAAAARExhcmdlc3QgY29zdCBvZiBvbmUgcnVuIChhbW91bnRzIHBsdXMgQ0NUUCBmZWUgYnVkZ2V0cyksIDcgZGVjaW1hbHMuAAAAC21heF9wZXJfcnVuAAAAAAsAAAAAAAAACHJlZ2lzdHJ5AAAAEwAAAAAAAAAJdGhyZXNob2xkAAAAAAAABAAAAAAAAAAWdG9rZW5fbWVzc2VuZ2VyX21pbnRlcgAAAAAAEwAAAAAAAAAEdXNkYwAAABM=",
        "AAAAAQAAAEZUaGUgaW5wdXQgdG8gYHByb3Bvc2VgOiB3aG8gZ2V0cyBwYWlkIGFuZCBob3cgbXVjaCwgaW4gNy1kZWNpbWFsIFVTREMuAAAAAAAAAAAAB1BheW1lbnQAAAAAAgAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAlyZWNpcGllbnQAAAAAAAAT",
        "AAAABQAAAAAAAAAAAAAAB1J1bkRvbmUAAAAAAQAAAAhydW5fZG9uZQAAAAQAAAAAAAAABnJ1bl9pZAAAAAAABgAAAAEAAAAAAAAABHBhaWQAAAAEAAAAAAAAAAAAAAAEaGVsZAAAAAQAAAAAAAAAAAAAAAZmYWlsZWQAAAAAAAQAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAACExpbmVIZWxkAAAAAQAAAAlsaW5lX2hlbGQAAAAAAAAFAAAAAAAAAAZydW5faWQAAAAAAAYAAAABAAAAAAAAAAlyZWNpcGllbnQAAAAAAAATAAAAAQAAAAAAAAAFaW5kZXgAAAAAAAAEAAAAAAAAAAAAAAAUYXBwcm92ZWRfZGVzdGluYXRpb24AAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAAAAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACExpbmVQYWlkAAAAAQAAAAlsaW5lX3BhaWQAAAAAAAAGAAAAAAAAAAZydW5faWQAAAAAAAYAAAABAAAAAAAAAAlyZWNpcGllbnQAAAAAAAATAAAAAQAAAAAAAAAFaW5kZXgAAAAAAAAEAAAAAAAAAAAAAAALZGVzdGluYXRpb24AAAAH0AAAAAtEZXN0aW5hdGlvbgAAAAAAAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAAAAAANmZWUAAAAACwAAAAAAAAAC",
        "AAAAAwAAAAAAAAAAAAAACVJ1blN0YXR1cwAAAAAAAAQAAAAAAAAACFByb3Bvc2VkAAAAAAAAAAAAAAAJRXhlY3V0aW5nAAAAAAAAAQAAAAAAAAAERG9uZQAAAAIAAAAAAAAACUNhbmNlbGxlZAAAAAAAAAM=",
        "AAAAAwAAAAAAAAAAAAAACkxpbmVTdGF0dXMAAAAAAAQAAAAAAAAAB1BlbmRpbmcAAAAAAAAAAAAAAAAEUGFpZAAAAAEAAAA5VGhlIGRlc3RpbmF0aW9uIGNoYW5nZWQgYWZ0ZXIgYXBwcm92YWwuIE5vdGhpbmcgd2FzIHNlbnQuAAAAAAAABEhlbGQAAAACAAAAhFRoZSB0cmFuc2ZlciBvciBidXJuIHdhcyByZWZ1c2VkLCBmb3IgZXhhbXBsZSBhIFN0ZWxsYXIgYWNjb3VudCB3aXRoCm5vIFVTREMgdHJ1c3RsaW5lLiBOb3RoaW5nIHdhcyBzZW50OyB0aGUgb3RoZXIgbGluZXMgc3RpbGwgcnVuLgAAAAZGYWlsZWQAAAAAAAM=",
        "AAAABQAAAAAAAAAAAAAACkxpbmVGYWlsZWQAAAAAAAEAAAALbGluZV9mYWlsZWQAAAAABQAAAAAAAAAGcnVuX2lkAAAAAAAGAAAAAQAAAAAAAAAJcmVjaXBpZW50AAAAAAAAEwAAAAEAAAAAAAAABWluZGV4AAAAAAAABAAAAAAAAAAAAAAAC2Rlc3RpbmF0aW9uAAAAB9AAAAALRGVzdGluYXRpb24AAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAI=",
        "AAAAAgAAAEhTYW1lIHNoYXBlIGFzIHRoZSBSZWdpc3RyeSdzIGBEZXN0aW5hdGlvbmAsIHNvIHZhbHVlcyBwYXNzIGJldHdlZW4gdGhlbS4AAAAAAAAAC0Rlc3RpbmF0aW9uAAAAAAIAAAABAAAAAAAAAAdTdGVsbGFyAAAAAAEAAAAQAAAAAQAAAAAAAAAEQ2N0cAAAAAIAAAAEAAAD7gAAACA=",
        "AAAAAQAAAAAAAAAAAAAAC1NwZW5kV2luZG93AAAAAAIAAAAAAAAABXNwZW50AAAAAAAACwAAAAAAAAAFc3RhcnQAAAAAAAAG",
        "AAAABQAAAAAAAAAAAAAAC1BhdXNlZEV2ZW50AAAAAAEAAAAGcGF1c2VkAAAAAAACAAAAAAAAAAJieQAAAAAAEwAAAAAAAAAAAAAABnBhdXNlZAAAAAAAAQAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAC1J1bkFwcHJvdmVkAAAAAAEAAAAMcnVuX2FwcHJvdmVkAAAAAwAAAAAAAAAGcnVuX2lkAAAAAAAGAAAAAQAAAAAAAAAIYXBwcm92ZXIAAAATAAAAAAAAAAAAAAAJYXBwcm92YWxzAAAAAAAABAAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAC1J1blByb3Bvc2VkAAAAAAEAAAAMcnVuX3Byb3Bvc2VkAAAABgAAAAAAAAAGcnVuX2lkAAAAAAAGAAAAAQAAAAAAAAAIcHJvcG9zZXIAAAATAAAAAAAAAAAAAAAJcmVmZXJlbmNlAAAAAAAAEAAAAAAAAAAAAAAABWxpbmVzAAAAAAAABAAAAAAAAAAAAAAABXRvdGFsAAAAAAAACwAAAAAAAAAAAAAABGZlZXMAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAADERvbWFpbkZlZVNldAAAAAEAAAAOZG9tYWluX2ZlZV9zZXQAAAAAAAIAAAAAAAAABmRvbWFpbgAAAAAABAAAAAEAAAAAAAAAA2ZlZQAAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAADFJ1bkNhbmNlbGxlZAAAAAEAAAANcnVuX2NhbmNlbGxlZAAAAAAAAAIAAAAAAAAABnJ1bl9pZAAAAAAABgAAAAEAAAAAAAAAAmJ5AAAAAAATAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAADUNvbmZpZ0NoYW5nZWQAAAAAAAABAAAADmNvbmZpZ19jaGFuZ2VkAAAAAAABAAAAAAAAAAZjb25maWcAAAAAB9AAAAAGQ29uZmlnAAAAAAAAAAAAAg==",
        "AAAAAAAAAAAAAAADcnVuAAAAAAEAAAAAAAAABnJ1bl9pZAAAAAAABgAAAAEAAAPoAAAH0AAAAANSdW4A",
        "AAAAAAAAACxBbnkgYXBwcm92ZXIgY2FuIHN0b3AgYWxsIGV4ZWN1dGlvbiBhdCBvbmNlLgAAAAVwYXVzZQAAAAAAAAEAAAAAAAAACGFwcHJvdmVyAAAAEwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAADxDYW5jZWxzIGEgcnVuIHRoYXQgaGFzIG5vdCBzdGFydGVkLiBBbnkgYXBwcm92ZXIgY2FuIGNhbmNlbC4AAAAGY2FuY2VsAAAAAAACAAAAAAAAAAhhcHByb3ZlcgAAABMAAAAAAAAABnJ1bl9pZAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAGY29uZmlnAAAAAAAAAAAAAQAAB9AAAAAGQ29uZmlnAAA=",
        "AAAAAAAAADlBZGRzIGBhcHByb3ZlcmAncyBhcHByb3ZhbCB0byBhIHJ1biB0aGF0IGhhcyBub3Qgc3RhcnRlZC4AAAAAAAAHYXBwcm92ZQAAAAACAAAAAAAAAAhhcHByb3ZlcgAAABMAAAAAAAAABnJ1bl9pZAAAAAAABgAAAAEAAAPpAAAABAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAKpQYXlzIHVwIHRvIGBtYXhfbGluZXNgIG1vcmUgbGluZXMgb2YgYW4gYXBwcm92ZWQgcnVuLiBBbnlvbmUgY2FuIGNhbGwKdGhpczogd2hhdCBnZXRzIHBhaWQsIHRvIHdoZXJlLCB3YXMgZml4ZWQgYnkgdGhlIGFwcHJvdmVycy4gUmV0dXJucyB0aGUKbnVtYmVyIG9mIGxpbmVzIHN0aWxsIHRvIGdvLgAAAAAAB2V4ZWN1dGUAAAAAAgAAAAAAAAAGcnVuX2lkAAAAAAAGAAAAAAAAAAltYXhfbGluZXMAAAAAAAAEAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAGZQcm9wb3NlcyBhIHJ1bi4gVGhlIHByb3Bvc2VyIG11c3QgYmUgYW4gYXBwcm92ZXIgYW5kIGNvdW50cyBhcyB0aGUKZmlyc3QgYXBwcm92YWwuIFJldHVybnMgdGhlIHJ1biBpZC4AAAAAAAdwcm9wb3NlAAAAAAMAAAAAAAAACHByb3Bvc2VyAAAAEwAAAAAAAAAJcmVmZXJlbmNlAAAAAAAAEAAAAAAAAAAIcGF5bWVudHMAAAPqAAAH0AAAAAdQYXltZW50AAAAAAEAAAPpAAAABgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAABpPbmx5IHRoZSBhZG1pbiBjYW4gcmVzdW1lLgAAAAAAB3VucGF1c2UAAAAAAAAAAAA=",
        "AAAAAAAAAAAAAAAHdXBncmFkZQAAAAABAAAAAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAA=",
        "AAAAAAAAAAAAAAAJaXNfcGF1c2VkAAAAAAAAAAAAAAEAAAAB",
        "AAAAAAAAAAAAAAAJcnVuX2NvdW50AAAAAAAAAAAAAAEAAAAG",
        "AAAAAAAAAAAAAAAKZG9tYWluX2ZlZQAAAAAAAQAAAAAAAAAGZG9tYWluAAAAAAAEAAAAAQAAA+gAAAAL",
        "AAAAAAAAAAAAAAAKc2V0X2xpbWl0cwAAAAAAAgAAAAAAAAALbWF4X3Blcl9ydW4AAAAACwAAAAAAAAALZGFpbHlfbGltaXQAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAACdTcGVuZGluZyBpbiB0aGUgY3VycmVudCAyNC1ob3VyIHdpbmRvdy4AAAAADHNwZW5kX3dpbmRvdwAAAAAAAAABAAAH0AAAAAtTcGVuZFdpbmRvdwA=",
        "AAAAAAAAAHRgZG9tYWluX2ZlZXNgIGVuYWJsZXMgQ0NUUCBkZXN0aW5hdGlvbnM6IGRvbWFpbiB0byBmZWUgYnVkZ2V0IHBlcgp0cmFuc2ZlciwgaW4gNy1kZWNpbWFsIFVTREMuIFNlZSBgc2V0X2RvbWFpbl9mZWVgLgAAAA1fX2NvbnN0cnVjdG9yAAAAAAAAAgAAAAAAAAAGY29uZmlnAAAAAAfQAAAABkNvbmZpZwAAAAAAAAAAAAtkb21haW5fZmVlcwAAAAPsAAAABAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAAAAAAANc2V0X2FwcHJvdmVycwAAAAAAAAIAAAAAAAAACWFwcHJvdmVycwAAAAAAA+oAAAATAAAAAAAAAAl0aHJlc2hvbGQAAAAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAHNFbmFibGVzIGEgQ0NUUCBkZXN0aW5hdGlvbiBkb21haW4gd2l0aCBhIHBlci10cmFuc2ZlciBmZWUgYnVkZ2V0IGluCjctZGVjaW1hbCBVU0RDLCBvciBkaXNhYmxlcyBpdCB3aXRoIGBmZWVgID0gLTEuAAAAAA5zZXRfZG9tYWluX2ZlZQAAAAAAAgAAAAAAAAAGZG9tYWluAAAAAAAEAAAAAAAAAANmZWUAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    run: this.txFromJSON<Option<Run>>,
        pause: this.txFromJSON<Result<void>>,
        cancel: this.txFromJSON<Result<void>>,
        config: this.txFromJSON<Config>,
        approve: this.txFromJSON<Result<u32>>,
        execute: this.txFromJSON<Result<u32>>,
        propose: this.txFromJSON<Result<u64>>,
        unpause: this.txFromJSON<null>,
        upgrade: this.txFromJSON<null>,
        is_paused: this.txFromJSON<boolean>,
        run_count: this.txFromJSON<u64>,
        domain_fee: this.txFromJSON<Option<i128>>,
        set_limits: this.txFromJSON<Result<void>>,
        spend_window: this.txFromJSON<SpendWindow>,
        set_approvers: this.txFromJSON<Result<void>>,
        set_domain_fee: this.txFromJSON<Result<void>>
  }
}