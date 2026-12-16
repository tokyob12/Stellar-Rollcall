/** The testnet chains Rollcall can pay to, keyed by Circle's CCTP domain. */
export interface Chain {
  domain: number;
  name: string;
  color: string;
  chainId: number;
  usdc: string;
  rpc: string;
  explorer: string;
}

const list: Chain[] = [
  { domain: 6, name: "Base Sepolia", color: "#0052ff", chainId: 84532, usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", rpc: "https://sepolia.base.org", explorer: "https://sepolia.basescan.org" },
  { domain: 3, name: "Arbitrum Sepolia", color: "#1b8fe0", chainId: 421614, usdc: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d", rpc: "https://sepolia-rollup.arbitrum.io/rpc", explorer: "https://sepolia.arbiscan.io" },
  { domain: 0, name: "Ethereum Sepolia", color: "#627eea", chainId: 11155111, usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", rpc: "https://ethereum-sepolia-rpc.publicnode.com", explorer: "https://sepolia.etherscan.io" },
  { domain: 2, name: "OP Sepolia", color: "#ff0420", chainId: 11155420, usdc: "0x5fd84259d66Cd46123540766Be93DFE6D43130D7", rpc: "https://sepolia.optimism.io", explorer: "https://sepolia-optimism.etherscan.io" },
  { domain: 7, name: "Polygon Amoy", color: "#8247e5", chainId: 80002, usdc: "0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582", rpc: "https://polygon-amoy-bor-rpc.publicnode.com", explorer: "https://amoy.polygonscan.com" },
  { domain: 1, name: "Avalanche Fuji", color: "#e84142", chainId: 43113, usdc: "0x5425890298aed601595a70AB815c96711a31Bc65", rpc: "https://avalanche-fuji-c-chain-rpc.publicnode.com", explorer: "https://testnet.snowtrace.io" },
  { domain: 10, name: "Unichain Sepolia", color: "#f50db4", chainId: 1301, usdc: "0x31d0220469e10c4E71834a79b1f276d740d3768F", rpc: "https://sepolia.unichain.org", explorer: "https://sepolia.uniscan.xyz" },
];

export const CHAINS: readonly Chain[] = list;
export const STELLAR_COLOR = "#000000";

/** Circle's MessageTransmitterV2, the same address on every EVM testnet. */
export const MESSAGE_TRANSMITTER = "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275";

export function chainOf(domain: number): Chain | undefined {
  return list.find((c) => c.domain === domain);
}
