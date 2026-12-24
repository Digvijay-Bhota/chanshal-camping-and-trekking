import { Link } from "react-router-dom"
import { CONTACT_LOCAL_NUMBER, CONTACT_WHATSAPP_URL } from "../config/policy"
import { CONTACT_META } from "../config/seo"
import { INSTAGRAM_HANDLE, INSTAGRAM_URL } from "../config/social"
import { useDocumentMeta } from "../utils/useDocumentMeta"
import { useDocumentTitle } from "../utils/useDocumentTitle"

const LINK_CLASS = "text-green-700 hover:underline dark:text-green-400"

function Contact() {
  useDocumentTitle(CONTACT_META.title)
  useDocumentMeta({ description: CONTACT_META.description })

  return (
    <div className="pt-24 pb-10">
      <article className="container max-w-3xl space-y-6">
        <header className="space-y-2">
          <h1 className="text-3xl font-bold">Contact</h1>
          <p>Questions about a stay, a trek or a booking? Message us.</p>
        </header>

        <ul className="space-y-2">
          <li>
            <a href={CONTACT_WHATSAPP_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
              WhatsApp {CONTACT_LOCAL_NUMBER}
            </a>
          </li>
          <li>
            <a href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
              Instagram @{INSTAGRAM_HANDLE}
            </a>
          </li>
        </ul>

        <p className="border-t border-gray-200 pt-4 text-sm dark:border-gray-800">
          Cancelling a booking? Read the{" "}
          <Link to="/cancellation-policy" className={LINK_CLASS}>
            Cancellation Policy
          </Link>
          .
        </p>
      </article>
    </div>
  )
}

export default Contact
