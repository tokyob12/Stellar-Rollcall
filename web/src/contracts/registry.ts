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
  6: {message:"SameDestination"},
  /**
   * The text's time is over, or further away than `MAX_SIGNATURE_SECS`.
   */
  7: {message:"SignatureExpired"},
  8: {message:"BadSignature"},
  /**
   * Someone else signed, or the signed text differs from this request.
   */
  9: {message:"WrongSigner"}
}

/**
 * Whose destination it is: the key that signs for it.
 */
export type Person = {tag: "Stellar", values: readonly [string]} | {tag: "Evm", values: readonly [Buffer]};

/**
 * What an Ethereum account can ask for with a signed text.
 */
export type Request = {tag: "Set", values: readonly [Destination]} | {tag: "Cancel", values: void} | {tag: "Remove", values: void};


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
   * Construct and simulate a submit transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Carries out what `owner` asked for in a signed text. Anyone can submit
   * it: the text, not the submitter, decides what happens.
   * 
   * `signature` is what a wallet returns from `personal_sign` for the text
   * that `text_to_sign` gives for the same arguments.
   */
  submit: ({owner, request, valid_until, signature}: {owner: Buffer, request: Request, valid_until: u64, signature: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a pending transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * A change that has not taken effect yet, if any.
   */
  pending: ({person}: {person: Person}, options?: MethodOptions) => Promise<AssembledTransaction<Option<PendingChange>>>

  /**
   * Construct and simulate a cooldown transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  cooldown: (options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a destination transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The destination in force right now, if any.
   */
  destination: ({person}: {person: Person}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Destination>>>

  /**
   * Construct and simulate a text_to_sign transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The text `owner` has to sign for this request right now.
   */
  text_to_sign: ({owner, request, valid_until}: {owner: Buffer, request: Request, valid_until: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<string>>>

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
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAACQAAAAAAAAAVSW52YWxpZFN0ZWxsYXJBZGRyZXNzAAAAAAAAAQAAAAAAAAANSW52YWxpZERvbWFpbgAAAAAAAAIAAAAAAAAADVplcm9SZWNpcGllbnQAAAAAAAADAAAAAAAAAA1Ob3RSZWdpc3RlcmVkAAAAAAAABAAAAAAAAAAPTm9QZW5kaW5nQ2hhbmdlAAAAAAUAAAAAAAAAD1NhbWVEZXN0aW5hdGlvbgAAAAAGAAAAQ1RoZSB0ZXh0J3MgdGltZSBpcyBvdmVyLCBvciBmdXJ0aGVyIGF3YXkgdGhhbiBgTUFYX1NJR05BVFVSRV9TRUNTYC4AAAAAEFNpZ25hdHVyZUV4cGlyZWQAAAAHAAAAAAAAAAxCYWRTaWduYXR1cmUAAAAIAAAAQlNvbWVvbmUgZWxzZSBzaWduZWQsIG9yIHRoZSBzaWduZWQgdGV4dCBkaWZmZXJzIGZyb20gdGhpcyByZXF1ZXN0LgAAAAAAC1dyb25nU2lnbmVyAAAAAAk=",
        "AAAAAgAAADNXaG9zZSBkZXN0aW5hdGlvbiBpdCBpczogdGhlIGtleSB0aGF0IHNpZ25zIGZvciBpdC4AAAAAAAAAAAZQZXJzb24AAAAAAAIAAAABAAAAHkEgU3RlbGxhciBhY2NvdW50IG9yIGNvbnRyYWN0LgAAAAAAB1N0ZWxsYXIAAAAAAQAAABMAAAABAAAAMUFuIEV0aGVyZXVtIGFjY291bnQsIHRoZSBzYW1lIG9uIGV2ZXJ5IEVWTSBjaGFpbi4AAAAAAAADRXZtAAAAAAEAAAPuAAAAFA==",
        "AAAAAgAAADhXaGF0IGFuIEV0aGVyZXVtIGFjY291bnQgY2FuIGFzayBmb3Igd2l0aCBhIHNpZ25lZCB0ZXh0LgAAAAAAAAAHUmVxdWVzdAAAAAADAAAAAQAAABpTYW1lIGFzIGBzZXRfZGVzdGluYXRpb25gLgAAAAAAA1NldAAAAAABAAAH0AAAAAtEZXN0aW5hdGlvbgAAAAAAAAAAGFNhbWUgYXMgYGNhbmNlbF9jaGFuZ2VgLgAAAAZDYW5jZWwAAAAAAAAAAAARU2FtZSBhcyBgcmVtb3ZlYC4AAAAAAAAGUmVtb3ZlAAA=",
        "AAAABQAAAAAAAAAAAAAAB1JlbW92ZWQAAAAAAQAAAAdyZW1vdmVkAAAAAAEAAAAAAAAABnBlcnNvbgAAAAAH0AAAAAZQZXJzb24AAAAAAAEAAAAC",
        "AAAAAgAAACVXaGVyZSBhIHBlcnNvbiB3YW50cyB0byByZWNlaXZlIFVTREMuAAAAAAAAAAAAAAtEZXN0aW5hdGlvbgAAAAACAAAAAQAAAKZBIFN0ZWxsYXIgc3Rya2V5OiBHIChhY2NvdW50KSwgTSAobXV4ZWQgYWNjb3VudCksIEMgKGNvbnRyYWN0KSBvciBXCihtdXhlZCBjb250cmFjdCwgUHJvdG9jb2wgMzApLiBLZXB0IGFzIHRleHQgYmVjYXVzZSBtdXhlZCBhZGRyZXNzZXMKY2Fubm90IGJlIHN0b3JlZCBhcyBhZGRyZXNzZXMuAAAAAAAHU3RlbGxhcgAAAAABAAAAEAAAAAEAAACJQSBDQ1RQIGRvbWFpbiBhbmQgdGhlIDMyLWJ5dGUgbWludCByZWNpcGllbnQgb24gdGhhdCBjaGFpbi4gRVZNCmFkZHJlc3NlcyBhcmUgbGVmdC1wYWRkZWQgd2l0aCB6ZXJvczsgU29sYW5hIHVzZXMgdGhlIFVTREMgdG9rZW4gYWNjb3VudC4AAAAAAAAEQ2N0cAAAAAIAAAAEAAAD7gAAACA=",
        "AAAAAQAAADBBIHJlcXVlc3RlZCBjaGFuZ2UgYW5kIHRoZSB0aW1lIGl0IHRha2VzIGVmZmVjdC4AAAAAAAAADVBlbmRpbmdDaGFuZ2UAAAAAAAACAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAAAAAAAMZWZmZWN0aXZlX2F0AAAABg==",
        "AAAABQAAAAAAAAAAAAAADkRlc3RpbmF0aW9uU2V0AAAAAAABAAAAD2Rlc3RpbmF0aW9uX3NldAAAAAACAAAAAAAAAAZwZXJzb24AAAAAB9AAAAAGUGVyc29uAAAAAAABAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAD0NoYW5nZUNhbmNlbGxlZAAAAAABAAAAEGNoYW5nZV9jYW5jZWxsZWQAAAABAAAAAAAAAAZwZXJzb24AAAAAB9AAAAAGUGVyc29uAAAAAAABAAAAAg==",
        "AAAABQAAAAAAAAAAAAAAD0NoYW5nZVJlcXVlc3RlZAAAAAABAAAAEGNoYW5nZV9yZXF1ZXN0ZWQAAAADAAAAAAAAAAZwZXJzb24AAAAAB9AAAAAGUGVyc29uAAAAAAABAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAAAAAAAAAAAADGVmZmVjdGl2ZV9hdAAAAAYAAAAAAAAAAg==",
        "AAAAAAAAAIZEZWxldGVzIGBvd25lcmAncyBlbnRyeS4gUGF5ZXJzIHdpbGwgbm8gbG9uZ2VyIGZpbmQgYSBkZXN0aW5hdGlvbi4KUmVnaXN0ZXJpbmcgYWdhaW4gYWZ0ZXJ3YXJkcyB3YWl0cyBmb3IgdGhlIGNvb2xkb3duLCBsaWtlIGEgY2hhbmdlLgAAAAAABnJlbW92ZQAAAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAPdDYXJyaWVzIG91dCB3aGF0IGBvd25lcmAgYXNrZWQgZm9yIGluIGEgc2lnbmVkIHRleHQuIEFueW9uZSBjYW4gc3VibWl0Cml0OiB0aGUgdGV4dCwgbm90IHRoZSBzdWJtaXR0ZXIsIGRlY2lkZXMgd2hhdCBoYXBwZW5zLgoKYHNpZ25hdHVyZWAgaXMgd2hhdCBhIHdhbGxldCByZXR1cm5zIGZyb20gYHBlcnNvbmFsX3NpZ25gIGZvciB0aGUgdGV4dAp0aGF0IGB0ZXh0X3RvX3NpZ25gIGdpdmVzIGZvciB0aGUgc2FtZSBhcmd1bWVudHMuAAAAAAZzdWJtaXQAAAAAAAQAAAAAAAAABW93bmVyAAAAAAAD7gAAABQAAAAAAAAAB3JlcXVlc3QAAAAH0AAAAAdSZXF1ZXN0AAAAAAAAAAALdmFsaWRfdW50aWwAAAAABgAAAAAAAAAJc2lnbmF0dXJlAAAAAAAD7gAAAEEAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAC9BIGNoYW5nZSB0aGF0IGhhcyBub3QgdGFrZW4gZWZmZWN0IHlldCwgaWYgYW55LgAAAAAHcGVuZGluZwAAAAABAAAAAAAAAAZwZXJzb24AAAAAB9AAAAAGUGVyc29uAAAAAAABAAAD6AAAB9AAAAANUGVuZGluZ0NoYW5nZQAAAA==",
        "AAAAAAAAAAAAAAAIY29vbGRvd24AAAAAAAAAAQAAAAY=",
        "AAAAAAAAACtUaGUgZGVzdGluYXRpb24gaW4gZm9yY2UgcmlnaHQgbm93LCBpZiBhbnkuAAAAAAtkZXN0aW5hdGlvbgAAAAABAAAAAAAAAAZwZXJzb24AAAAAB9AAAAAGUGVyc29uAAAAAAABAAAD6AAAB9AAAAALRGVzdGluYXRpb24A",
        "AAAAAAAAADhUaGUgdGV4dCBgb3duZXJgIGhhcyB0byBzaWduIGZvciB0aGlzIHJlcXVlc3QgcmlnaHQgbm93LgAAAAx0ZXh0X3RvX3NpZ24AAAADAAAAAAAAAAVvd25lcgAAAAAAA+4AAAAUAAAAAAAAAAdyZXF1ZXN0AAAAB9AAAAAHUmVxdWVzdAAAAAAAAAAAC3ZhbGlkX3VudGlsAAAAAAYAAAABAAAD6QAAABAAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAElgY29vbGRvd25fc2Vjc2AgaXMgZml4ZWQgZm9yIHRoZSBsaWZlIG9mIHRoZSByZWdpc3RyeS4gVGhlcmUgaXMgbm8gYWRtaW4uAAAAAAAADV9fY29uc3RydWN0b3IAAAAAAAABAAAAAAAAAA1jb29sZG93bl9zZWNzAAAAAAAABgAAAAA=",
        "AAAAAAAAADNDYW5jZWxzIGEgY2hhbmdlIHRoYXQgaXMgc3RpbGwgaW5zaWRlIGl0cyBjb29sZG93bi4AAAAADWNhbmNlbF9jaGFuZ2UAAAAAAAABAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAANFTZXRzIG9yIGNoYW5nZXMgYG93bmVyYCdzIGRlc3RpbmF0aW9uLiBPbmx5IGBvd25lcmAgY2FuIHNpZ24gdGhpcy4KClRoZSBmaXJzdCBkZXN0aW5hdGlvbiBpcyBhY3RpdmUgYXQgb25jZS4gTGF0ZXIgY2hhbmdlcyB3YWl0IGZvciB0aGUKY29vbGRvd24uIFNldHRpbmcgdGhlIGN1cnJlbnQgZGVzdGluYXRpb24gYWdhaW4gY2FuY2VscyBhIHBlbmRpbmcgY2hhbmdlLgAAAAAAAA9zZXRfZGVzdGluYXRpb24AAAAAAgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAtkZXN0aW5hdGlvbgAAAAfQAAAAC0Rlc3RpbmF0aW9uAAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    remove: this.txFromJSON<Result<void>>,
        submit: this.txFromJSON<Result<void>>,
        pending: this.txFromJSON<Option<PendingChange>>,
        cooldown: this.txFromJSON<u64>,
        destination: this.txFromJSON<Option<Destination>>,
        text_to_sign: this.txFromJSON<Result<string>>,
        cancel_change: this.txFromJSON<Result<void>>,
        set_destination: this.txFromJSON<Result<void>>
  }
}