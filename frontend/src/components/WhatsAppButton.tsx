import { MessageCircle } from "lucide-react"
import { useLocation } from "react-router-dom"
import { whatsappGeneralUrl } from "../config/events"

// Pages where the button would get in the way (payment, admin tools, account forms).
const HIDDEN_ON = /^\/(booking|admin|account)(\/|$)/

export function isWhatsAppButtonHidden(pathname: string): boolean {
  return HIDDEN_ON.test(pathname)
}

/** Floating "chat with us" button, bottom-right on every public page. */
function WhatsAppButton() {
  const { pathname } = useLocation()
  if (isWhatsAppButtonHidden(pathname)) return null

  return (
    <a
      href={whatsappGeneralUrl()}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat on WhatsApp"
      // Keep clear of the iOS home indicator and rounded corners.
      style={{
        bottom: "calc(1rem + env(safe-area-inset-bottom, 0px))",
        right: "calc(1rem + env(safe-area-inset-right, 0px))",
      }}
      className="print:hidden fixed z-40 flex h-14 w-14 items-center justify-center rounded-full
                 bg-green-700 text-white shadow-lg transition hover:bg-green-800 hover:shadow-xl"
    >
      <MessageCircle aria-hidden="true" className="h-7 w-7" />
    </a>
  )
}

export default WhatsAppButton
