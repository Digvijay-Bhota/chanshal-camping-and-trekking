import type { PublicPage } from "../src/config/seo"

export type Organization = {
  name: string
  whatsappTelephone: string
  whatsappUrl: string
  instagramUrl: string
}

export function normalizeSiteUrl(raw: string | undefined, fallback?: string): string
export function renderPageHtml(options: {
  template: string
  page: PublicPage
  siteUrl: string
  organization: Organization
}): string
export function renderSitemap(pages: PublicPage[], siteUrl: string): string
export function renderRobots(source: string, siteUrl: string): string
export function renderSite(options: {
  template: string
  robots: string
  pages: PublicPage[]
  organization: Organization
  siteUrl: string
}): { file: string; contents: string }[]
