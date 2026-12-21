import { Link } from "react-router-dom"
import { REFUND_POLICY } from "../config/policy"

const STEPS = [
  { title: "Choose your stay", text: "Pick a camp or stay and your dates." },
  { title: "Pay online", text: "Pay securely to confirm your booking." },
  { title: "Get your receipt", text: "Find your booking and receipt in My Bookings." },
]

/** Three-step strip under the property list, with a pointer to the cancellation policy. */
function HowBookingWorks() {
  return (
    <section aria-labelledby="how-booking-heading" className="container py-10">
      <h2 id="how-booking-heading" className="mb-6 text-center text-3xl font-bold">
        How booking works
      </h2>

      <ol className="grid gap-4 sm:grid-cols-3">
        {STEPS.map((step, index) => (
          <li key={step.title} className="flex items-start gap-3 rounded-xl bg-gray-100 p-4 dark:bg-gray-800">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-green-700 font-bold text-white"
            >
              {index + 1}
            </span>
            <div>
              <h3 className="font-semibold">{step.title}</h3>
              <p className="text-sm opacity-80">{step.text}</p>
            </div>
          </li>
        ))}
      </ol>

      <p className="mt-6 text-center text-sm">
        Need to cancel?{" "}
        <Link to={REFUND_POLICY.path} className="font-medium text-green-700 underline dark:text-green-400">
          Read our cancellation and refund policy
        </Link>
        .
      </p>
    </section>
  )
}

export default HowBookingWorks
