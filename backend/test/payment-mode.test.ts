// Payment mode on the health route and at startup. Uses made-up key ids only; no real keys.
process.env.VERCEL = "1"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { assertLiveWebhookSecret, getPaymentMode } from "../src/modules/payments/payment-mode"

const FAKE_TEST_KEY = "rzp_test_fakeForUnitTests"
const FAKE_LIVE_KEY = "rzp_live_fakeForUnitTests"
const FAKE_SECRET = "fake-webhook-secret"

const saved = { ...process.env }

afterEach(() => {
  process.env = { ...saved }
  jest.restoreAllMocks()
})

describe("getPaymentMode", () => {
  it.each([
    [FAKE_TEST_KEY, "test"],
    [` ${FAKE_TEST_KEY}\n`, "test"],
    [FAKE_LIVE_KEY, "live"],
    ["rzp_other_abc", "unconfigured"],
    ["RZP_LIVE_abc", "unconfigured"],
    ["abc_rzp_live_", "unconfigured"],
    ["", "unconfigured"],
    [undefined, "unconfigured"],
  ])("reads %j as %s", (keyId, mode) => {
    expect(getPaymentMode({ RAZORPAY_KEY_ID: keyId })).toBe(mode)
  })
})

describe("assertLiveWebhookSecret", () => {
  const live = { NODE_ENV: "production", RAZORPAY_KEY_ID: FAKE_LIVE_KEY }

  it.each([undefined, "", "   "])("refuses live production with webhook secret %j", (secret) => {
    let message = ""
    try {
      assertLiveWebhookSecret({ ...live, RAZORPAY_WEBHOOK_SECRET: secret })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain("RAZORPAY_WEBHOOK_SECRET")
    expect(message).not.toContain(FAKE_LIVE_KEY)
    expect(message).not.toContain("RAZORPAY_KEY")
  })

  it("allows live production with a webhook secret", () => {
    expect(() => assertLiveWebhookSecret({ ...live, RAZORPAY_WEBHOOK_SECRET: FAKE_SECRET })).not.toThrow()
  })

  it("does not apply outside production or outside live mode", () => {
    expect(() => assertLiveWebhookSecret({ ...live, NODE_ENV: "development" })).not.toThrow()
    expect(() => assertLiveWebhookSecret({ ...live, RAZORPAY_KEY_ID: FAKE_TEST_KEY })).not.toThrow()
    expect(() => assertLiveWebhookSecret({ ...live, RAZORPAY_KEY_ID: "" })).not.toThrow()
  })
})

describe("server startup and health route", () => {
  it("refuses to load in live production without a webhook secret", async () => {
    process.env.NODE_ENV = "production"
    process.env.RAZORPAY_KEY_ID = FAKE_LIVE_KEY
    process.env.RAZORPAY_WEBHOOK_SECRET = ""

    await jest.isolateModulesAsync(async () => {
      await expect(import("../src/server")).rejects.toThrow("RAZORPAY_WEBHOOK_SECRET is empty")
    })
  })

  it("logs the mode once and returns it from the health route, never the key", async () => {
    process.env.RAZORPAY_KEY_ID = FAKE_TEST_KEY
    const log = jest.spyOn(console, "log").mockImplementation(() => {})

    await jest.isolateModulesAsync(async () => {
      const { default: app } = await import("../src/server")
      const { pool } = await import("../src/db")
      const server = await new Promise<Server>((resolve, reject) => {
        const s: Server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve(s)))
      })
      try {
        const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/health/db`
        for (let i = 0; i < 2; i++) {
          const res = await fetch(url)
          expect(res.status).toBe(200)
          const text = await res.text()
          expect(JSON.parse(text)).toMatchObject({ status: "ok", paymentMode: "test" })
          expect(text).not.toContain("rzp_")
        }
      } finally {
        await new Promise((resolve) => server.close(resolve))
        await pool.end()
      }
    })

    const modeLogs = log.mock.calls.filter((args) => String(args[0]).includes("Payment mode"))
    expect(modeLogs).toHaveLength(1)
    expect(JSON.stringify(modeLogs)).toContain("test")
    expect(JSON.stringify(log.mock.calls)).not.toContain(FAKE_TEST_KEY)
  })
})
