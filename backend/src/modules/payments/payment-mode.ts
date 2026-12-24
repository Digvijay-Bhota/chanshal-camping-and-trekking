export type PaymentMode = "test" | "live" | "unconfigured"

// Worked out from the public prefix of the Razorpay key id only. The key itself is never
// returned or logged.
export function getPaymentMode(env: NodeJS.ProcessEnv = process.env): PaymentMode {
  const keyId = (env.RAZORPAY_KEY_ID ?? "").trim()
  if (keyId.startsWith("rzp_test_")) return "test"
  if (keyId.startsWith("rzp_live_")) return "live"
  return "unconfigured"
}

// Real money with no webhook secret would mean payment confirmations from Razorpay are all
// rejected, so production refuses to start like that. The message names the variable only.
export function assertLiveWebhookSecret(env: NodeJS.ProcessEnv = process.env): void {
  if (
    env.NODE_ENV === "production" &&
    getPaymentMode(env) === "live" &&
    !env.RAZORPAY_WEBHOOK_SECRET?.trim()
  ) {
    throw new Error(
      "FATAL: RAZORPAY_WEBHOOK_SECRET is empty. It is required in production when payments are live.",
    )
  }
}
