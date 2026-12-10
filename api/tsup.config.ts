import { defineConfig } from "tsup";

// Bundles the API and the shared package into dist/index.js for production.
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node20",
  platform: "node",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  noExternal: ["@venxr/shared"],
});
