// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only), VITE_* env injection, @ path alias, React/TanStack dedupe, error logger
//     plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// FrotaK Motorista no monorepo: publicado na VPS de Serviço em <cliente>.frotak.com/app-motorista
// (porta 3003). O Caddy manda esse caminho para cá e o resto do endereço para o TMS.
const APP_BASE = "/app-motorista/";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    server: { entry: "server" },
  },
  // baseURL: o Nitro serve /app-motorista/assets e /app-motorista/favicon.png (o Vite só escreve os links).
  nitro: { preset: "node-server", baseURL: APP_BASE },
  vite: { base: APP_BASE },
});
