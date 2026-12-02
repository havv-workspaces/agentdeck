import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

// Output has fixed names so the extension host can reference them without a manifest.
export default defineConfig({
  root: resolve(__dirname),
  plugins: [react()],
  base: "./",
  build: {
    outDir: resolve(__dirname, "../dist/webview"),
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      input: resolve(__dirname, "src/main.tsx"),
      output: {
        entryFileNames: "main.js",
        assetFileNames: "main[extname]",
        inlineDynamicImports: true,
      },
    },
  },
});
