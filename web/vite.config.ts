import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Relative paths and hash routes, so the build works from any folder or host.
  base: "./",
  plugins: [react()],
  define: { global: "globalThis" },
  server: { port: 5199, strictPort: true, fs: { allow: [".."] } },
  build: { target: "es2022", chunkSizeWarningLimit: 2500 },
});
