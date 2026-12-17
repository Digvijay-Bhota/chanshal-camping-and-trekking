// Safety guard for the integration tests. Jest runs this (via `setupFiles`) before any
// test file imports src/db.ts, so the app's pool can only ever see the test database.
//
// - Reads TEST_DATABASE_URL and copies it into DATABASE_URL.
// - Aborts unless the host is exactly "localhost".
// - Never loads backend/.env (db.ts calls `import "dotenv/config"`).
//
// db.ts always enables SSL unless the URL says otherwise, so local URLs need
// ?sslmode=disable, e.g. postgres://postgres:postgres@localhost:5432/chanshal_test?sslmode=disable

const testUrl = process.env.TEST_DATABASE_URL

if (!testUrl) {
  throw new Error(
    "TEST_DATABASE_URL is not set. Point it at a local test database, e.g. " +
      "postgres://postgres:postgres@localhost:5432/chanshal_test?sslmode=disable",
  )
}

let parsed: URL
try {
  parsed = new URL(testUrl)
} catch {
  throw new Error("TEST_DATABASE_URL is not a valid URL")
}

if (parsed.hostname !== "localhost") {
  throw new Error(
    `Refusing to run: TEST_DATABASE_URL host is "${parsed.hostname}", expected "localhost"`,
  )
}

if (parsed.searchParams.get("sslmode") !== "disable") {
  throw new Error(
    "TEST_DATABASE_URL must end with ?sslmode=disable (src/db.ts forces SSL otherwise)",
  )
}

process.env.DATABASE_URL = testUrl

// Keep dotenv from reading backend/.env (it never overrides DATABASE_URL, but it would
// still inject every other variable from that file).
process.env.DOTENV_CONFIG_PATH = "/nonexistent/backend-tests-ignore.env"
process.env.DOTENV_CONFIG_QUIET = "true"
