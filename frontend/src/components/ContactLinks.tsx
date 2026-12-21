import { MessageCircle, Phone } from "lucide-react"
import { telUrl, usableContactPhone, whatsappUrlFor } from "../utils/contactPhone"

// Two outlined buttons: green-800 on white is 7.1:1, dark green-300 on gray-800 is 8.6:1 (AA needs 4.5:1).
const LINK_CLASS =
  "inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border-2 border-green-700 px-4 py-2 " +
  "text-sm font-semibold text-green-800 transition hover:bg-green-50 focus-visible:outline-none " +
  "focus-visible:ring-2 focus-visible:ring-green-600 focus-visible:ring-offset-2 " +
  "dark:border-green-400 dark:text-green-300 dark:hover:bg-green-950/40 dark:focus-visible:ring-green-400 " +
  "dark:focus-visible:ring-offset-gray-800"

/** "Call" and "WhatsApp" links for the property's own number. Nothing at all when there is none. */
export default function ContactLinks({ phone }: { phone: string | null | undefined }) {
  const number = usableContactPhone(phone)
  if (!number) return null

  return (
    <div role="group" aria-label="Contact the property" className="mt-2 flex flex-wrap gap-3">
      <a href={telUrl(number)} className={LINK_CLASS}>
        <Phone aria-hidden="true" size={16} />
        Call
      </a>
      <a
        href={whatsappUrlFor(number)}
        target="_blank"
        rel="noopener noreferrer"
        className={LINK_CLASS}
      >
        <MessageCircle aria-hidden="true" size={16} />
        WhatsApp
        <span className="sr-only">(opens in a new tab)</span>
      </a>
    </div>
  )
}
