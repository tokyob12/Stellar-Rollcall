// A throwaway Ethereum account for the demo scripts. It signs the way MetaMask
// does (personal_sign, EIP-191). Testnet only: the key comes from ETH_KEY.
//
//   node scripts/eth-sign.mjs new                     prints a new private key
//   ETH_KEY=... node scripts/eth-sign.mjs address     prints its address
//   ETH_KEY=... node scripts/eth-sign.mjs sign < text prints the signature in hex
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../web/package.json", import.meta.url));
const { secp256k1 } = require("@noble/curves/secp256k1");
const { keccak_256 } = require("@noble/hashes/sha3");
const hex = (bytes) => Buffer.from(bytes).toString("hex");

const [command] = process.argv.slice(2);
if (command === "new") {
  console.log(hex(secp256k1.utils.randomPrivateKey()));
} else {
  const key = process.env.ETH_KEY;
  if (!key) throw new Error("Set ETH_KEY.");
  if (command === "address") {
    const publicKey = secp256k1.getPublicKey(key, false).slice(1);
    console.log("0x" + hex(keccak_256(publicKey).slice(12)));
  } else if (command === "sign") {
    const text = readFileSync(0);
    const prefix = `\x19Ethereum Signed Message:\n${text.length}`;
    const hash = keccak_256(Buffer.concat([Buffer.from(prefix), text]));
    const signature = secp256k1.sign(hash, key);
    console.log(signature.toCompactHex() + hex([27 + signature.recovery]));
  } else {
    throw new Error("Use new, address or sign.");
  }
}
