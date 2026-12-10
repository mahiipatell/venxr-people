import { defineConfig } from "tsup";

// Bundles the API and the shared package into dist/index.js for production.
export default defineConfig({
  // index: the server. seed-sample: loads data/sample for staging and demos (refuses in production).
  entry: { index: "src/index.ts", "seed-sample": "src/seed/sample.ts" },
  format: ["esm"],
  target: "node20",
  platform: "node",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  noExternal: ["@venxr/shared"],
});
