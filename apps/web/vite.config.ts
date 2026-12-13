import { defineConfig, type UserConfig } from "vite";
import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import inject from "@rollup/plugin-inject";
import { createRequire } from "node:module";
import { fileURLToPath, URL } from "node:url";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// https://vite.dev/config/
export default defineConfig(({ command, isPreview }) => {
  // Keep the five required browser shims explicit. The previous all-stdlib
  // resolver installed an unused crypto implementation with no patched release.
  const require = createRequire(import.meta.url);
  const globals = r("./browser-globals.mjs");
  const aliases = [
    ["buffer", "buffer/"], ["process", "process/browser.js"],
    ["util", "util/"], ["stream", "stream-browserify"], ["events", "events/"],
  ].map(([name, dependency]) => ({
    find: new RegExp(`^(?:node:)?${name}/?$`), replacement: require.resolve(dependency),
  }));
  const banner = `import { Buffer as __chatBuffer, process as __chatProcess, global as __chatGlobal } from ${JSON.stringify(globals)};
    globalThis.Buffer = globalThis.Buffer || __chatBuffer;
    globalThis.process = globalThis.process || __chatProcess;
    globalThis.global = globalThis.global || __chatGlobal;`;
  // A server header applies before the document executes and survives reloads.
  // Production builds and ordinary previews retain their existing configuration.
  const nativePreview = command === "serve" && isPreview === true && process.env.CHIRPY_TEST_NATIVE_CSP === "1";
  const policy = nativePreview ? JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8")).app.security.csp : undefined;
  if (nativePreview && (typeof policy !== "string" || !policy.trim())) throw new Error("Native preview requires the canonical CSP.");
  return {
  plugins: [react()],
  esbuild: { banner: command === "serve" ? banner : undefined },
  define: { "import.meta.env.VITE_NATIVE_PLATFORM": JSON.stringify(process.env.TAURI_ENV_PLATFORM || "") },
  resolve: {
    alias: [
      ...aliases,
      { find: "@app/core", replacement: r("../../packages/core/src/index.ts") },
      { find: "@app/transport", replacement: r("../../packages/transport/src/index.ts") },
    ],
  },
  server: {
    port: 1420,        // Tauri's expected dev port
    strictPort: false,
    host: true,
    fs: { allow: [r("../..")] },  // serve from the monorepo root (workspace packages)
  },
  // XMTP browser SDK runs WASM bindings in a Web Worker with an OPFS SQLite store.
  // Keep it out of dep prebundling and target esnext for the SDK glue's top-level
  // await. The SDK is dynamically imported by the transport, so mock mode stays
  // on the small default bundle.
  optimizeDeps: {
    exclude: ["@xmtp/browser-sdk", "@xmtp/wasm-bindings", globals],
    esbuildOptions: {
      target: "esnext", inject: [globals],
      define: { Buffer: "Buffer", process: "process", global: "global" },
      banner: command === "serve" ? { js: banner } : undefined,
      // Vite excludes this shared ESM provider from prebundling, but esbuild
      // must still bundle it when injecting globals into a workspace dependency.
      plugins: [{ name: "chat-browser-globals", setup(build) {
        build.onResolve({ filter: /browser-globals\.mjs$/ }, args =>
          args.path === globals ? { path: globals, external: false } : undefined);
      } }],
    },
  } satisfies NonNullable<UserConfig["optimizeDeps"]>,
  preview: { headers: nativePreview ? { "Content-Security-Policy": policy } : undefined },
  worker: { format: "es" },
  build: {
    target: "esnext", outDir: "dist",
    rollupOptions: { plugins: [inject({
      Buffer: [globals, "Buffer"], process: [globals, "process"], global: [globals, "global"],
    })] },
  },
  };
});
