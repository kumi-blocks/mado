import path from "path";
import {defineConfig} from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const backend = process.env.MADO_BACKEND || "http://localhost:8160";

export default defineConfig(({mode}) => ({
  publicDir: mode === "mock" ? "src/mocks/public" : "public",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 7002,
    proxy:
      mode === "mock"
        ? undefined
        : {
            "/bff": {target: backend},
            "/api": {target: backend},
          },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
}));
