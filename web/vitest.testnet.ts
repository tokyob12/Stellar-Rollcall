import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["test/testnet.e2e.ts"] } });
