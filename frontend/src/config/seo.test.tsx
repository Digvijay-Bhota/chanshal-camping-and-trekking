import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import indexHtml from "../../index.html?raw"
import publicRobots from "../../public/robots.txt?raw"
import { renderSite } from "../../scripts/generate-static-pages.mjs"
import { HOME_META, ORGANIZATION, SHARE_IMAGE, TREKS_META, getPublicPages, policyMeta, trekMeta } from "./seo"
import { DEFAULT_SITE_URL } from "./site"
import { INSTAGRAM_URL } from "./social"
import { REFUND_POLICY } from "./policy"
import { TREKS, type Trek } from "./treks"
import Treks from "../pages/Treks"
import TrekDetail from "../pages/TrekDetail"
import RefundPolicy from "../pages/RefundPolicy"

// Trek pages with a "stay near" card ask for the camps list; keep that off the network.
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => [] }) as Response))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.head.querySelector('meta[name="description"]')?.remove()
})

const SITE = "https://example.test"
const REAL_TREK: Trek = { ...TREKS[0], slug: "real-trek", name: "Real Trek", intro: ["A real summary."] }

function build(treks: Trek[] = [REAL_TREK, ...TREKS], siteUrl = SITE) {
  const pages = getPublicPages(treks)
  const files = renderSite({ template: indexHtml, robots: publicRobots, pages, organization: ORGANIZATION, siteUrl, shareImage: SHARE_IMAGE })
  const byFile = new Map(files.map((f) => [f.file, f.contents]))
  const doc = (file: string) => new DOMParser().parseFromString(byFile.get(file) ?? "", "text/html")
  return { pages, files, byFile, doc }
}

const attr = (doc: Document, selector: string, name = "content") => doc.head.querySelector(selector)?.getAttribute(name)
const fileFor = (path: string) => (path === "/" ? "index.html" : `${path.slice(1)}/index.html`)

describe("static pages: share image", () => {
  it("points at a file that ships in public/ and follows the site base URL", () => {
    expect(SHARE_IMAGE.path).toMatch(/^\/images\/.+\.jpg$/)
    const d = build(undefined, "https://shop.example.test/base").doc("index.html")
    expect(attr(d, 'meta[property="og:image"]')).toBe("https://shop.example.test/base/images/og-image.jpg")
  })

  it("falls back to a small card when no share image is given", () => {
    const pages = getPublicPages()
    const files = renderSite({ template: indexHtml, robots: publicRobots, pages, organization: ORGANIZATION, siteUrl: SITE })
    const home = new DOMParser().parseFromString(files.find((f) => f.file === "index.html")!.contents, "text/html")
    expect(attr(home, 'meta[name="twitter:card"]')).toBe("summary")
    expect(home.head.querySelector('meta[property="og:image"], meta[name="twitter:image"]')).toBeNull()
  })
})

describe("static pages: per-route tags", () => {
  const { pages, doc, byFile } = build()

  it("writes one file per public route", () => {
    expect([...byFile.keys()].filter((f) => f.endsWith("index.html")).sort()).toEqual(
      pages.map((p) => fileFor(p.path)).sort(),
    )
    expect(pages.map((p) => p.path)).toEqual(
      expect.arrayContaining(["/", "/treks", "/treks/real-trek", "/cancellation-policy", "/terms", "/privacy", "/contact"]),
    )
    for (const trek of TREKS) expect(pages.map((p) => p.path)).toContain(`/treks/${trek.slug}`)
  })

  it.each(pages.map((p) => [p.path, p] as const))("%s has its own title, description, canonical and share tags", (path, page) => {
    const d = doc(fileFor(path))
    const url = path === "/" ? `${SITE}/` : `${SITE}${path}`

    expect(d.title).toBe(page.title)
    expect(attr(d, 'meta[name="description"]')).toBe(page.description)
    expect(attr(d, 'link[rel="canonical"]', "href")).toBe(url)
    expect(attr(d, 'meta[property="og:title"]')).toBe(page.title)
    expect(attr(d, 'meta[property="og:description"]')).toBe(page.description)
    expect(attr(d, 'meta[property="og:url"]')).toBe(url)
    expect(attr(d, 'meta[property="og:type"]')).toBe("website")
    expect(attr(d, 'meta[name="twitter:card"]')).toBe("summary_large_image")
    expect(attr(d, 'meta[name="twitter:title"]')).toBe(page.title)
    expect(attr(d, 'meta[name="twitter:description"]')).toBe(page.description)

    // No duplicates left over from the template.
    for (const selector of ["title", 'meta[name="description"]', 'link[rel="canonical"]', 'meta[property="og:title"]', 'meta[property="og:url"]']) {
      expect(d.head.querySelectorAll(selector)).toHaveLength(1)
    }
    // One absolute share image, built from the site base URL.
    expect(attr(d, 'meta[property="og:image"]')).toBe(`${SITE}${SHARE_IMAGE.path}`)
    expect(attr(d, 'meta[name="twitter:image"]')).toBe(`${SITE}${SHARE_IMAGE.path}`)
    expect(attr(d, 'meta[property="og:image:width"]')).toBe("1200")
    expect(attr(d, 'meta[property="og:image:height"]')).toBe("630")
    expect(attr(d, 'meta[property="og:image:alt"]')).toBe(SHARE_IMAGE.alt)
    for (const selector of ['meta[property="og:image"]', 'meta[name="twitter:image"]', 'meta[name="twitter:card"]']) {
      expect(d.head.querySelectorAll(selector)).toHaveLength(1)
    }
    // The built app is still there.
    expect(d.getElementById("root")).not.toBeNull()
    expect(d.querySelector('script[type="module"]')).not.toBeNull()
  })

  it("uses the titles the pages use", () => {
    expect(doc("treks/index.html").title).toBe(TREKS_META.title)
    expect(doc("treks/real-trek/index.html").title).toBe(trekMeta(REAL_TREK).title)
    expect(doc("cancellation-policy/index.html").title).toBe(policyMeta(REFUND_POLICY).title)
    expect(doc("index.html").title).toBe(HOME_META.title)
  })

  it("escapes special characters in titles", () => {
    expect(byFile.get("index.html")).toContain("<title>Chanshal Camping &amp; Trekking</title>")
  })
})

describe("static pages: trek pages are indexed", () => {
  const { doc, byFile } = build(TREKS)

  it("marks no trek or other page noindex", () => {
    const files = [...byFile.keys()].filter((f) => f.endsWith("index.html"))
    expect(files).toEqual(expect.arrayContaining(TREKS.map((t) => `treks/${t.slug}/index.html`)))
    for (const file of files) expect(doc(file).head.querySelector('meta[name="robots"]')).toBeNull()
  })

  it("describes each trek with its own first intro paragraph", () => {
    const descriptions = TREKS.map((t) => attr(doc(`treks/${t.slug}/index.html`), 'meta[name="description"]')!)
    expect(new Set(descriptions).size).toBe(TREKS.length)
    TREKS.forEach((trek, i) => expect(trek.intro[0].startsWith(descriptions[i].replace(/…$/, ""))).toBe(true))
  })

  it("lists every trek and public page in the sitemap, and no private pages", () => {
    const sitemap = byFile.get("sitemap.xml") ?? ""
    const locs = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])
    expect(locs).toEqual([
      `${SITE}/`,
      `${SITE}/treks`,
      ...TREKS.map((t) => `${SITE}/treks/${t.slug}`),
      `${SITE}/cancellation-policy`,
      `${SITE}/terms`,
      `${SITE}/privacy`,
      `${SITE}/contact`,
    ])
    expect(sitemap).not.toMatch(/admin|login|booking|account/)
    expect(sitemap).toContain("http://www.sitemaps.org/schemas/sitemap/0.9")
  })
})

describe("robots.txt", () => {
  it("public/robots.txt allows all, blocks private pages and has the Sitemap line", () => {
    expect(publicRobots).toMatch(/^User-agent: \*$/m)
    expect(publicRobots).toMatch(/^Allow: \/$/m)
    for (const path of ["/admin", "/my-bookings", "/booking", "/login", "/change-password", "/account"]) {
      expect(publicRobots).toContain(`Disallow: ${path}\n`)
    }
    expect(publicRobots).toContain(`Sitemap: ${DEFAULT_SITE_URL}/sitemap.xml`)
  })

  it("the build rewrites the Sitemap line to the configured base URL", () => {
    const robots = build(TREKS, "https://example.test/").byFile.get("robots.txt") ?? ""
    expect(robots).toContain("Sitemap: https://example.test/sitemap.xml")
    expect(robots.match(/^Sitemap:/gm)).toHaveLength(1)
    expect(robots).toContain("Disallow: /admin")
  })
})

describe("JSON-LD", () => {
  const { doc, byFile } = build()
  const blocks = (file: string) =>
    [...doc(file).querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent ?? ""))

  it("home has an Organization from the config", () => {
    const [org, ...rest] = blocks("index.html")
    expect(rest).toHaveLength(0)
    expect(org).toMatchObject({
      "@type": "Organization",
      name: "Chanshal Camping & Trekking",
      url: `${SITE}/`,
      sameAs: [INSTAGRAM_URL],
      contactPoint: { telephone: "+917626998813", url: "https://wa.me/917626998813" },
    })
    expect(INSTAGRAM_URL).toBe("https://instagram.com/wild_parvat_")
  })

  it("trek pages have a BreadcrumbList and no Organization", () => {
    const [crumbs, ...rest] = blocks("treks/real-trek/index.html")
    expect(rest).toHaveLength(0)
    expect(crumbs["@type"]).toBe("BreadcrumbList")
    expect(crumbs.itemListElement.map((i: { name: string; item: string; position: number }) => [i.position, i.name, i.item])).toEqual([
      [1, "Home", `${SITE}/`],
      [2, "Treks", `${SITE}/treks`],
      [3, "Real Trek", `${SITE}/treks/real-trek`],
    ])
    expect(blocks("treks/index.html")).toHaveLength(0)
    expect(blocks("terms/index.html")).toHaveLength(0)
  })

  it("makes no rating or price claims", () => {
    for (const [file, html] of byFile) {
      if (!file.endsWith("index.html")) continue
      const ld = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => m[1]).join("")
      expect(ld).not.toMatch(/rating|review|offers|price/i)
    }
  })

  it("cannot be broken out of by a name containing </script>", () => {
    const evil: Trek = { ...REAL_TREK, slug: "evil", name: "</script><b>x" }
    const html = build([evil]).byFile.get("treks/evil/index.html") ?? ""
    expect(html).not.toContain("</script><b>")
  })
})

describe("drift guards", () => {
  it("index.html fallback tags match the home config", () => {
    const d = new DOMParser().parseFromString(indexHtml, "text/html")
    expect(d.title).toBe(HOME_META.title)
    expect(attr(d, 'meta[name="description"]')).toBe(HOME_META.description)
  })

  it("descriptions are non-empty and at most 160 characters", () => {
    for (const page of getPublicPages([REAL_TREK, ...TREKS])) {
      expect(page.description.length).toBeGreaterThan(0)
      expect(page.description.length).toBeLessThanOrEqual(160)
    }
    expect(trekMeta({ name: "Long", intro: ["word ".repeat(60)] }).description.length).toBeLessThanOrEqual(160)
  })

  it("rejects a bad site URL", () => {
    expect(() => build(TREKS, "not a url")).toThrow(/VITE_SITE_URL/)
    expect(() => build(TREKS, "ftp://example.test")).toThrow(/http/)
  })
})

describe("client-side meta description", () => {
  function renderAt(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/treks" element={<Treks />} />
          <Route path="/treks/:slug" element={<TrekDetail />} />
          <Route path="/cancellation-policy" element={<RefundPolicy />} />
        </Routes>
      </MemoryRouter>,
    )
  }
  const description = () => document.head.querySelector('meta[name="description"]')?.getAttribute("content")

  it("pages set the same description the static build uses, and restore it on leave", () => {
    const tag = document.createElement("meta")
    tag.setAttribute("name", "description")
    tag.setAttribute("content", "original")
    document.head.appendChild(tag)

    const treks = renderAt("/treks")
    expect(description()).toBe(TREKS_META.description)
    treks.unmount()
    expect(description()).toBe("original")

    const detail = renderAt(`/treks/${TREKS[0].slug}`)
    expect(description()).toBe(trekMeta(TREKS[0]).description)
    detail.unmount()

    const policy = renderAt("/cancellation-policy")
    expect(description()).toBe(policyMeta(REFUND_POLICY).description)
    policy.unmount()
    expect(description()).toBe("original")
  })

  it("creates the tag when missing and removes it on leave", () => {
    const view = renderAt("/treks")
    expect(description()).toBe(TREKS_META.description)
    view.unmount()
    expect(document.head.querySelector('meta[name="description"]')).toBeNull()
  })
})
