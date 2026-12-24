// Page titles, descriptions and the list of public pages. Edit here only.
//
// The pages (via useDocumentTitle / useDocumentMeta) and the build step
// (scripts/generate-static-pages.mjs) both read from this file, so what a browser tab shows and
// what a link preview shows come from the same text.

import { CONTACT_WHATSAPP_NUMBER, CONTACT_WHATSAPP_URL, PRIVACY, REFUND_POLICY, TERMS, type PolicyPageContent } from "./policy"
import { SITE_NAME } from "./site"
import { INSTAGRAM_URL } from "./social"
import { TREKS, type Trek } from "./treks"

export type PageMeta = {
  title: string
  description: string
}

const MAX_DESCRIPTION_LENGTH = 160

// Search results and link previews cut long descriptions anyway; cut at a word boundary.
function clip(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim()
  if (clean.length <= MAX_DESCRIPTION_LENGTH) return clean
  const cut = clean.slice(0, MAX_DESCRIPTION_LENGTH - 1)
  const lastSpace = cut.lastIndexOf(" ")
  return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).replace(/[\s.,;:]+$/, "")}…`
}

/* ================= PAGE META ================= */

// index.html carries the same two strings as its fallback; a test checks they match.
export const HOME_META: PageMeta = {
  title: SITE_NAME,
  description: "Book camps, treks & unforgettable mountain experiences in Chanshal Valley.",
}

export const TREKS_META: PageMeta = {
  title: `Treks | ${SITE_NAME}`,
  description: clip(`Trek information from ${SITE_NAME}. To ask about a trek, enquire on WhatsApp.`),
}

export const TREK_NOT_FOUND_META: PageMeta = {
  title: `Trek not found | ${SITE_NAME}`,
  description: "We couldn't find that trek. It may have moved or the link may be wrong.",
}

export function trekMeta(trek: Pick<Trek, "name" | "summary">): PageMeta {
  return {
    title: `${trek.name} | Treks | ${SITE_NAME}`,
    description: clip(trek.summary),
  }
}

export function policyMeta(content: Pick<PolicyPageContent, "documentTitle" | "intro">): PageMeta {
  return {
    title: content.documentTitle,
    description: clip(content.intro),
  }
}

export const CONTACT_META: PageMeta = {
  title: `Contact | ${SITE_NAME}`,
  description: `Contact ${SITE_NAME} on WhatsApp or Instagram.`,
}

/* ================= SHARE IMAGE ================= */

// One 1200x630 photo used for link previews on every page. `path` is a file in frontend/public;
// the build step turns it into an absolute URL from the site base URL (see site.ts).
export const SHARE_IMAGE = {
  path: "/images/og-image.jpg",
  width: 1200,
  height: 630,
  alt: "Snow-capped mountain peaks above a forested valley",
}

/* ================= ORGANIZATION FACTS ================= */

// Only facts that already exist in the other config files.
export const ORGANIZATION = {
  name: SITE_NAME,
  whatsappTelephone: `+${CONTACT_WHATSAPP_NUMBER}`,
  whatsappUrl: CONTACT_WHATSAPP_URL,
  instagramUrl: INSTAGRAM_URL,
}

/* ================= PUBLIC PAGES ================= */

export type BreadcrumbItem = { name: string; path: string }

export type PublicPage = PageMeta & {
  path: string
  // Pages that must stay out of search results and the sitemap.
  noindex: boolean
  // Only set for trek detail pages.
  breadcrumbs?: BreadcrumbItem[]
}

export const POLICY_PAGES: PolicyPageContent[] = [REFUND_POLICY, TERMS, PRIVACY]

export function getPublicPages(
  treks: Trek[] = TREKS,
  policies: PolicyPageContent[] = POLICY_PAGES,
): PublicPage[] {
  return [
    { path: "/", ...HOME_META, noindex: false },
    { path: "/treks", ...TREKS_META, noindex: false },
    ...treks.map((trek): PublicPage => ({
      path: `/treks/${trek.slug}`,
      ...trekMeta(trek),
      // Sample treks hold placeholder text and must not be indexed.
      noindex: trek.isSample,
      breadcrumbs: [
        { name: "Home", path: "/" },
        { name: "Treks", path: "/treks" },
        { name: trek.name, path: `/treks/${trek.slug}` },
      ],
    })),
    ...policies.map((policy): PublicPage => ({ path: policy.path, ...policyMeta(policy), noindex: false })),
    { path: "/contact", ...CONTACT_META, noindex: false },
  ]
}
