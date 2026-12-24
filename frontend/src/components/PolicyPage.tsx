import { Link } from "react-router-dom"
import {
  CONTACT_WHATSAPP_URL,
  LAST_UPDATED,
  type PolicyPageContent,
} from "../config/policy"
import { policyMeta } from "../config/seo"
import { useDocumentMeta } from "../utils/useDocumentMeta"
import { useDocumentTitle } from "../utils/useDocumentTitle"

const OTHER_PAGES = [
  { to: "/cancellation-policy", label: "Cancellation Policy" },
  { to: "/terms", label: "Terms" },
  { to: "/privacy", label: "Privacy" },
  { to: "/contact", label: "Contact" },
]

// Shared layout for /cancellation-policy, /terms and /privacy. Content comes from config/policy.ts.
function PolicyPage({ content }: { content: PolicyPageContent }) {
  const meta = policyMeta(content)
  useDocumentTitle(meta.title)
  useDocumentMeta({ description: meta.description })

  return (
    <div className="pt-24 pb-10">
      <article className="container max-w-3xl space-y-8">
        <header className="space-y-2">
          <h1 className="text-3xl font-bold">{content.title}</h1>
          <p className="text-sm opacity-70">Last updated: {LAST_UPDATED}</p>
          <p>{content.intro}</p>
        </header>

        {content.sections.map((section) => (
          <section key={section.heading}>
            <h2 className="mb-2 text-xl font-semibold">{section.heading}</h2>
            {section.paragraphs?.map((p) => (
              <p key={p} className="mb-2">
                {p}
              </p>
            ))}
            {section.bullets ? (
              <ul className="list-inside list-disc space-y-1">
                {section.bullets.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}

        <a
          href={CONTACT_WHATSAPP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="block rounded-lg bg-green-700 px-4 py-3 text-center font-semibold text-white transition hover:bg-green-800 sm:inline-block"
        >
          Contact us on WhatsApp
        </a>

        <nav
          aria-label="Policies"
          className="flex flex-wrap gap-x-6 gap-y-2 border-t border-gray-200 pt-4 text-sm dark:border-gray-800"
        >
          {OTHER_PAGES.filter((p) => p.to !== content.path).map((p) => (
            <Link key={p.to} to={p.to} className="text-green-700 hover:underline dark:text-green-400">
              {p.label}
            </Link>
          ))}
        </nav>
      </article>
    </div>
  )
}

export default PolicyPage
