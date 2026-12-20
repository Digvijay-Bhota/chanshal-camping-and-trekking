import type { PublicPage } from "../src/config/seo"

export type Organization = {
  name: string
  whatsappTelephone: string
  whatsappUrl: string
  instagramUrl: string
}

export function normalizeSiteUrl(raw: string | undefined, fallback?: string): string
export type ShareImage = { path: string; width: number; height: number; alt: string }

export function renderPageHtml(options: {
  template: string
  page: PublicPage
  siteUrl: string
  organization: Organization
  shareImage?: ShareImage
}): string
export function renderSitemap(pages: PublicPage[], siteUrl: string): string
export function renderRobots(source: string, siteUrl: string): string
export function renderSite(options: {
  template: string
  robots: string
  pages: PublicPage[]
  organization: Organization
  siteUrl: string
  shareImage?: ShareImage
}): { file: string; contents: string }[]
