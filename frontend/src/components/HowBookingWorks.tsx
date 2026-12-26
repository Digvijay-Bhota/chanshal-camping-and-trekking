import { Link } from "react-router-dom";
import { CalendarCheck, CreditCard, ReceiptText } from "lucide-react";
import { REFUND_POLICY } from "../config/policy";

const STEPS = [
  {
    title: "Choose your stay",
    text: "Pick a camp or stay and your dates.",
    Icon: CalendarCheck,
  },
  {
    title: "Pay online",
    text: "Pay securely to confirm your booking.",
    Icon: CreditCard,
  },
  {
    title: "Get your receipt",
    text: "Find your booking and receipt in My Bookings.",
    Icon: ReceiptText,
  },
];

/** Three big steps over a photo band, with a pointer to the cancellation policy. */
function HowBookingWorks() {
  return (
    <section aria-labelledby="how-booking-heading" className="container py-10">
      <div className="relative overflow-hidden rounded-3xl bg-green-900">
        {/* Decorative photo of the valley; the text above carries the meaning. */}
        <img
          src="/images/camps/camp-peaks-view.webp"
          alt=""
          aria-hidden="true"
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover opacity-40"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-green-950/70 via-green-900/50 to-green-950/80" />

        <div className="relative px-4 py-10 sm:px-8 sm:py-14">
          <h2
            id="how-booking-heading"
            className="text-center text-3xl font-bold text-white drop-shadow sm:text-4xl"
          >
            How booking works
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-center text-white/90">
            Three simple steps from the mountains to your confirmed stay.
          </p>

          <ol className="mt-8 grid gap-5 sm:grid-cols-3">
            {STEPS.map(({ title, text, Icon }, index) => (
              <li
                key={title}
                className="relative overflow-hidden rounded-2xl bg-white p-6 shadow-xl transition hover:-translate-y-1 hover:shadow-2xl dark:bg-gray-800"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-2 -top-4 select-none text-8xl font-extrabold text-green-700/10 dark:text-green-400/10"
                >
                  {index + 1}
                </span>
                <span
                  aria-hidden="true"
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-green-700 text-white shadow-md"
                >
                  <Icon size={28} />
                </span>
                <h3 className="mt-4 text-xl font-semibold">
                  <span className="text-green-700 dark:text-green-400">
                    Step {index + 1}.{" "}
                  </span>
                  {title}
                </h3>
                <p className="mt-1 opacity-80">{text}</p>
              </li>
            ))}
          </ol>

          <p className="mt-8 text-center text-sm text-white">
            Need to cancel?{" "}
            <Link
              to={REFUND_POLICY.path}
              className="font-semibold underline decoration-white/70 underline-offset-2"
            >
              Read our cancellation and refund policy
            </Link>
            .
          </p>
        </div>
      </div>
    </section>
  );
}

export default HowBookingWorks;
