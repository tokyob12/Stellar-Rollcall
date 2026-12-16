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




export const Errors = {
  1: {message:"InvalidStellarAddress"},
  2: {message:"InvalidDomain"},
  3: {message:"ZeroRecipient"},
  4: {message:"NotRegistered"},
  5: {message:"NoPendingChange"},
  6: {message:"SameDestination"}
}


/**
 * Where a person wants to receive USDC.
 */
export type Destination = {tag: "Stellar", values: readonly [string]} | {tag: "Cctp", values: readonly [u32, Buffer]};


/**
 * A requested change and the time it takes effect.
 */
export interface PendingChange {
  destination: Destination;
  effective_at: u64;
}




export interface Client {
  /**
   * Construct and simulate a remove transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Deletes `owner`'s entry. Payers will no longer find a destination.
   * Registering again afterwards waits for the cooldown, like a change.
   */
  remove: ({owner}: {owner: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a pending transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * A change that has not taken effect yet, if any.
   */
  pending: ({owner}: {owner: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<PendingChange>>>

  /**
   * Construct and simulate a cooldown transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  cooldown: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a extend_ttl transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Anyone can keep an entry alive.
   */
  extend_ttl: ({owner}: {owner: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a destination transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The destination in force right now, if any.
   */
  destination: ({owner}: {owner: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Destination>>>

  /**
   * Construct and simulate a cancel_change transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Cancels a change that is still inside its cooldown.
   */
  cancel_change: ({owner}: {owner: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a set_destination transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Sets or changes `owner`'s destination. Only `owner` can sign this.
   * 
   * The first destination is active at once. Later changes wait for the
   * cooldown. Setting the current destination again cancels a pending change.
   */
  set_destination: ({owner, destination}: {owner: string, destination: Destination}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {cooldown_secs}: {cooldown_secs: u64},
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
    return ContractClient.deploy({cooldown_secs}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAABgAAAAAAAAAVSW52YWxpZFN0ZWxsYXJBZGRyZXNzAAAAAAAAAQAAAAAAAAANSW52YWxpZERvbWFpbgAAAAAAAAIAAAAAAAAADVplcm9SZWNpcGllbnQAAAAAAAADAAAAAAAAAA1Ob3RSZWdpc3RlcmVkAAAAAAAABAAAAAAAAAAPTm9QZW5kaW5nQ2hhbmdlAAAAAAUAAAAAAAAAD1NhbWVEZXN0aW5hdGlvbgAAAAAG",
        "AAAABQAAAAAAAAAAAAAAB1JlbW92ZWQAAAAAAQAAAAdyZW1vdmVkAAAAAAEAAAAAAAAABW93bmVyAAAAAAAAEwAAAAEAAAAC",
        "AAAAAgAAACVXaGVyZSBhIHBlcnNvbiB3YW50cyB0byByZWNlaXZlIFVTREMuAAAAAAAAAAAAAAtEZXN0aW5hdGlvbgAAAAACAAAAAQAAAKZBIFN0ZWxsYXIgc3Rya2V5OiBHIChhY2NvdW50KSwgTSAobXV4ZWQgYWNjb3VudCksIEMgKGNvbnRyYWN0KSBvciBXCihtdXhlZCBjb250cmFjdCwgUHJvdG9jb2wgMzApLiBLZXB0IGFzIHRleHQgYmVjYXVzZSBtdXhlZCBhZGRyZXNzZXMKY2Fubm90IGJlIHN0b3JlZCBhcyBhZGRyZXNzZXMuAAAAAAAHU3RlbGxhcgAAAAABAAAAEAAAAAEAAACJQSBDQ1RQIGRvbWFpbiBhbmQgdGhlIDMyLWJ5dGUgbWludCByZWNpcGllbnQgb24gdGhhdCBjaGFpbi4gRVZNCmFkZHJlc3NlcyBhcmUgbGVmdC1wYWRkZWQgd2l0aCB6ZXJvczsgU29sYW5hIHVzZXMgdGhlIFVTREMgdG9rZW4gYWNjb3VudC4AAAAAAAAEQ2N0cAAAAAIAAAAEAAAD7gAAACA=",
        "AAAAAQAAADBBIHJlcXVlc3RlZCBjaGFuZ2UgYW5kIHRoZSB0aW1lIGl0IHRha2VzIGVmZmVjdC4AAAAAAAAADVBlbmRpbmdDaGFuZ2UAAAAAAAACAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAAAAAAAMZWZmZWN0aXZlX2F0AAAABg==",
        "AAAABQAAAAAAAAAAAAAADkRlc3RpbmF0aW9uU2V0AAAAAAABAAAAD2Rlc3RpbmF0aW9uX3NldAAAAAACAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAD0NoYW5nZUNhbmNlbGxlZAAAAAABAAAAEGNoYW5nZV9jYW5jZWxsZWQAAAABAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAD0NoYW5nZVJlcXVlc3RlZAAAAAABAAAAEGNoYW5nZV9yZXF1ZXN0ZWQAAAADAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAAAAAAAAAAAADGVmZmVjdGl2ZV9hdAAAAAYAAAAAAAAAAg==",
        "AAAAAAAAAIZEZWxldGVzIGBvd25lcmAncyBlbnRyeS4gUGF5ZXJzIHdpbGwgbm8gbG9uZ2VyIGZpbmQgYSBkZXN0aW5hdGlvbi4KUmVnaXN0ZXJpbmcgYWdhaW4gYWZ0ZXJ3YXJkcyB3YWl0cyBmb3IgdGhlIGNvb2xkb3duLCBsaWtlIGEgY2hhbmdlLgAAAAAABnJlbW92ZQAAAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAC9BIGNoYW5nZSB0aGF0IGhhcyBub3QgdGFrZW4gZWZmZWN0IHlldCwgaWYgYW55LgAAAAAHcGVuZGluZwAAAAABAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAD6AAAB9AAAAANUGVuZGluZ0NoYW5nZQAAAA==",
        "AAAAAAAAAAAAAAAIY29vbGRvd24AAAAAAAAAAQAAAAY=",
        "AAAAAAAAAB9BbnlvbmUgY2FuIGtlZXAgYW4gZW50cnkgYWxpdmUuAAAAAApleHRlbmRfdHRsAAAAAAABAAAAAAAAAAVvd25lcgAAAAAAABMAAAAA",
        "AAAAAAAAACtUaGUgZGVzdGluYXRpb24gaW4gZm9yY2UgcmlnaHQgbm93LCBpZiBhbnkuAAAAAAtkZXN0aW5hdGlvbgAAAAABAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAD6AAAB9AAAAALRGVzdGluYXRpb24A",
        "AAAAAAAAAElgY29vbGRvd25fc2Vjc2AgaXMgZml4ZWQgZm9yIHRoZSBsaWZlIG9mIHRoZSByZWdpc3RyeS4gVGhlcmUgaXMgbm8gYWRtaW4uAAAAAAAADV9fY29uc3RydWN0b3IAAAAAAAABAAAAAAAAAA1jb29sZG93bl9zZWNzAAAAAAAABgAAAAA=",
        "AAAAAAAAADNDYW5jZWxzIGEgY2hhbmdlIHRoYXQgaXMgc3RpbGwgaW5zaWRlIGl0cyBjb29sZG93bi4AAAAADWNhbmNlbF9jaGFuZ2UAAAAAAAABAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAANFTZXRzIG9yIGNoYW5nZXMgYG93bmVyYCdzIGRlc3RpbmF0aW9uLiBPbmx5IGBvd25lcmAgY2FuIHNpZ24gdGhpcy4KClRoZSBmaXJzdCBkZXN0aW5hdGlvbiBpcyBhY3RpdmUgYXQgb25jZS4gTGF0ZXIgY2hhbmdlcyB3YWl0IGZvciB0aGUKY29vbGRvd24uIFNldHRpbmcgdGhlIGN1cnJlbnQgZGVzdGluYXRpb24gYWdhaW4gY2FuY2VscyBhIHBlbmRpbmcgY2hhbmdlLgAAAAAAAA9zZXRfZGVzdGluYXRpb24AAAAAAgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    remove: this.txFromJSON<Result<void>>,
        pending: this.txFromJSON<Option<PendingChange>>,
        cooldown: this.txFromJSON<u64>,
        extend_ttl: this.txFromJSON<null>,
        destination: this.txFromJSON<Option<Destination>>,
        cancel_change: this.txFromJSON<Result<void>>,
        set_destination: this.txFromJSON<Result<void>>
  }
}