/** @type {import('jest').Config} */
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/test"],
  testMatch: ["**/*.test.ts"],
  // Runs before each test file loads any module, so db.ts sees the test DATABASE_URL.
  setupFiles: ["<rootDir>/test/setup-env.ts"],
  transform: {
    "^.+\\.ts$": [
      "ts-jest",
      {
        tsconfig: "<rootDir>/test/tsconfig.json",
        // TS151002: the "hybrid module kind" notice for module NodeNext; type-checking still runs.
        diagnostics: { ignoreCodes: [151002] },
      },
    ],
  },
  testTimeout: 30000,
}
