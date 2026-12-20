import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The API server (server/) runs on :8787; Vite proxies /api so the browser
// talks to one origin in development.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // The passkey wallet chunk (Stellar SDK + smart-account-kit, ~820 kB) is
    // loaded on demand only when a passkey feature is used.
    chunkSizeWarningLimit: 850,
  },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8787" },
  },
});
