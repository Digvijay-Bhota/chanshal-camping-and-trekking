// Runs after `vite build`. For every public route it writes dist/<route>/index.html: a copy of
// dist/index.html with that page's own <title>, description, canonical and share tags, so crawlers
// and link previews see the right text without running JavaScript. It also writes dist/sitemap.xml
// and points dist/robots.txt at the sitemap.
//
// Titles, descriptions and the share image come from src/config/seo.ts (the same file the pages use).
// Base URL: VITE_SITE_URL, else DEFAULT_SITE_URL from src/config/site.ts.
// Vercel serves real files before the rewrite in vercel.json, so no routing change is needed.

import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

/* ================= HELPERS ================= */

const escapeHtml = (text) =>
  String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const escapeXml = escapeHtml

// JSON is safe inside <script type="application/ld+json"> once "<" cannot close the tag.
const jsonForScript = (data) => JSON.stringify(data).replace(/</g, "\\u003c")

export function normalizeSiteUrl(raw, fallback) {
  const value = (raw && raw.trim()) || fallback
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`VITE_SITE_URL is not a valid URL: ${value}`)
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`VITE_SITE_URL must start with http:// or https://: ${value}`)
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`
}

const absoluteUrl = (siteUrl, pagePath) => (pagePath === "/" ? `${siteUrl}/` : `${siteUrl}${pagePath}`)

// Tags this script owns. They are removed from the template and written again per page.
const OWNED_TAGS = [
  /<title>[\s\S]*?<\/title>\s*/gi,
  /<meta\b[^>]*?\bname="description"[^>]*>\s*/gi,
  /<meta\b[^>]*?\bname="robots"[^>]*>\s*/gi,
  /<meta\b[^>]*?\bproperty="og:(?:title|description|type|url)"[^>]*>\s*/gi,
  /<meta\b[^>]*?\bproperty="og:image(?::[a-z_]+)?"[^>]*>\s*/gi,
  /<meta\b[^>]*?\bname="twitter:(?:card|title|description|image|image:alt)"[^>]*>\s*/gi,
  /<link\b[^>]*?\brel="canonical"[^>]*>\s*/gi,
]

function pageJsonLd(page, siteUrl, organization) {
  const blocks = []
  if (page.path === "/") {
    blocks.push({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: organization.name,
      url: absoluteUrl(siteUrl, "/"),
      contactPoint: {
        "@type": "ContactPoint",
        contactType: "customer service",
        telephone: organization.whatsappTelephone,
        url: organization.whatsappUrl,
      },
      sameAs: [organization.instagramUrl],
    })
  }
  if (page.breadcrumbs?.length) {
    blocks.push({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: page.breadcrumbs.map((item, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: item.name,
        item: absoluteUrl(siteUrl, item.path),
      })),
    })
  }
  return blocks
}

/* ================= RENDERING (pure) ================= */

export function renderPageHtml({ template, page, siteUrl, organization, shareImage }) {
  if (!/<title>[\s\S]*?<\/title>/i.test(template) || !/<\/head>/i.test(template)) {
    throw new Error("dist/index.html has no <title> or </head>; cannot inject page tags")
  }

  let html = template
  for (const pattern of OWNED_TAGS) html = html.replace(pattern, "")

  const url = absoluteUrl(siteUrl, page.path)
  const title = escapeHtml(page.title)
  const description = escapeHtml(page.description)

  // Link previews need an absolute URL. Without a share image the pages fall back to a small card.
  const imageUrl = shareImage ? `${siteUrl}${shareImage.path}` : null

  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}" />`,
    ...(page.noindex ? ['<meta name="robots" content="noindex" />'] : []),
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${escapeHtml(url)}" />`,
    `<meta property="og:type" content="website" />`,
    ...(imageUrl
      ? [
          `<meta property="og:image" content="${escapeHtml(imageUrl)}" />`,
          `<meta property="og:image:width" content="${shareImage.width}" />`,
          `<meta property="og:image:height" content="${shareImage.height}" />`,
          `<meta property="og:image:alt" content="${escapeHtml(shareImage.alt)}" />`,
        ]
      : []),
    `<meta name="twitter:card" content="${imageUrl ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    ...(imageUrl
      ? [
          `<meta name="twitter:image" content="${escapeHtml(imageUrl)}" />`,
          `<meta name="twitter:image:alt" content="${escapeHtml(shareImage.alt)}" />`,
        ]
      : []),
    ...pageJsonLd(page, siteUrl, organization).map(
      (block) => `<script type="application/ld+json">${jsonForScript(block)}</script>`,
    ),
  ]

  return html.replace(/\s*<\/head>/i, `\n    ${tags.join("\n    ")}\n  </head>`)
}

export function renderSitemap(pages, siteUrl) {
  const urls = pages
    .filter((page) => !page.noindex)
    .map((page) => `  <url>\n    <loc>${escapeXml(absoluteUrl(siteUrl, page.path))}</loc>\n  </url>`)
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`
}

export function renderRobots(source, siteUrl) {
  const rules = source
    .split(/\r?\n/)
    .filter((line) => !/^\s*sitemap\s*:/i.test(line))
    .join("\n")
    .trimEnd()
  return `${rules}\n\nSitemap: ${siteUrl}/sitemap.xml\n`
}

// Returns every file to write, relative to dist/. The "/" page replaces dist/index.html itself.
export function renderSite({ template, robots, pages, organization, siteUrl, shareImage }) {
  const base = normalizeSiteUrl(siteUrl)
  const files = pages.map((page) => ({
    file: page.path === "/" ? "index.html" : `${page.path.replace(/^\//, "")}/index.html`,
    contents: renderPageHtml({ template, page, siteUrl: base, organization, shareImage }),
  }))
  files.push({ file: "sitemap.xml", contents: renderSitemap(pages, base) })
  files.push({ file: "robots.txt", contents: renderRobots(robots, base) })
  return files
}

/* ================= BUILD STEP ================= */

async function loadSeoModule(root) {
  // Load the TypeScript config through Vite so there is one source of truth and no copy to drift.
  const { createServer } = await import("vite")
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    const [seo, site] = await Promise.all([
      server.ssrLoadModule("/src/config/seo.ts"),
      server.ssrLoadModule("/src/config/site.ts"),
    ])
    return {
      pages: seo.getPublicPages(),
      organization: seo.ORGANIZATION,
      shareImage: seo.SHARE_IMAGE,
      defaultSiteUrl: site.DEFAULT_SITE_URL,
    }
  } finally {
    await server.close()
  }
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
  const distDir = path.join(root, "dist")
  const { loadEnv } = await import("vite")

  const template = await readFile(path.join(distDir, "index.html"), "utf8")
  const robots = await readFile(path.join(distDir, "robots.txt"), "utf8")
  const { pages, organization, shareImage, defaultSiteUrl } = await loadSeoModule(root)
  const siteUrl = normalizeSiteUrl(loadEnv("production", root, "VITE_").VITE_SITE_URL, defaultSiteUrl)

  const files = renderSite({ template, robots, pages, organization, siteUrl, shareImage })
  for (const { file, contents } of files) {
    const target = path.join(distDir, file)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, contents)
  }

  const indexed = pages.filter((page) => !page.noindex).length
  console.log(
    `generate-static-pages: ${pages.length} pages (${indexed} indexed, ${pages.length - indexed} noindex) for ${siteUrl}`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
