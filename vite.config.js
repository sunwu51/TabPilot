import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { buildSandboxAssets } from "./scripts/sandbox-assets.mjs";

export default defineConfig({
  plugins: [
    react(),
    { name: "sandbox-assets", apply: "build", async closeBundle() { await buildSandboxAssets("dist"); } },
  ],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./test/setup.js"],
  },
  build: {
    modulePreload: false,
    rollupOptions: {
      input: {
        service_worker: "src/service_worker.js",
        content: "src/content.js",
        sidepanel: "sidepanel.html",
        playground: "playground.html",
        playgroundHost: "playground-host.html",
        webide: "webide.html",
        webideHost: "webide-host.html",
        stash: "stash.html",
        files: "files.html",
        postdog: "postdog.html",
        imageViewer: "image-viewer.html",
        hooks: "hooks.html",
        sandboxHost: "sandbox-host.html",
        webshell: "webshell.html",
        sandboxPreview: "sandbox-preview.html",
        oauthComplete: "oauth-complete.html",
        microphone: "microphone.html",
      },
      output: {
        entryFileNames: "[name].js",
        assetFileNames: "[name].[ext]",
        chunkFileNames: "[name].js",
      },
    },
    outDir: "dist"
  }
});
