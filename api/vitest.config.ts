import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/venxr_test",
      JWT_SECRET: "test-secret-test-secret-test-secret-123",
      DEV_SHOW_OTP: "true",
      ALLOWED_EMAIL_DOMAINS: "venanalytics.io,venxr.tech,gmail.com,demo.venxr.test",
    },
  },
});
