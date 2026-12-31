// Several photos per property (migration 013). The property's original single photo
// (properties.image_url) is shown first without being copied. Runs against the local test
// Postgres (see test/setup-env.ts).
process.env.VERCEL = "1" // keep server.ts from listening / validating the production env
process.env.JWT_SECRET = "test-jwt-secret"

import type { AddressInfo } from "net"
import type { Server } from "http"
import { pool } from "../src/db"
import { signAuthToken } from "../src/modules/auth/auth.util"
import {
  IMAGE_MESSAGES,
  MAX_IMAGES_PER_PROPERTY,
  buildImageList,
  validateAltText,
  validateImageRef,
} from "../src/modules/properties/property-image.repository"

const runTag = Date.now().toString(36).slice(-6)
const phoneTag = String(Date.now()).slice(-8)
const LEGACY = "/images/camps/camp-campfire.webp"

let server: Server
let baseUrl: string
let adminCookie: string
let guestCookie: string
let phoneCounter = 0
const createdUserIds: number[] = []
const createdPropertyIds: number[] = []

async function createUser(role?: string): Promise<number> {
  const phone = `005${phoneTag}${String(++phoneCounter).padStart(4, "0")}`
  const res = await pool.query(
    role
      ? `INSERT INTO users (name, phone, role) VALUES ($1, $2, $3) RETURNING id`
      : `INSERT INTO users (name, phone) VALUES ($1, $2) RETURNING id`,
    role ? [`Gallery ${phone}`, phone, role] : [`Gallery ${phone}`, phone],
  )
  const id = Number(res.rows[0].id)
  createdUserIds.push(id)
  return id
}

async function insertProperty(imageUrl: string | null = LEGACY, isActive = true): Promise<number> {
  const res = await pool.query(
    `INSERT INTO properties (name, property_type, location, price_per_night, image_url, is_active)
     VALUES ($1, 'camp', 'Test Location', 1000, $2, $3) RETURNING id`,
    [`Gallery Camp ${runTag}`, imageUrl, isActive],
  )
  const id = Number(res.rows[0].id)
  createdPropertyIds.push(id)
  return id
}

async function request(method: string, path: string, cookie: string | null, body?: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

const imagesPath = (propertyId: number) => `/api/admin/properties/${propertyId}/images`

async function addImage(propertyId: number, imageUrl: string, altText?: string) {
  const res = await request("POST", imagesPath(propertyId), adminCookie, { imageUrl, altText })
  expect(res.status).toBe(201)
  return (await res.json()).image as { id: number; src: string; alt: string }
}

beforeAll(async () => {
  adminCookie = `auth_token=${signAuthToken(await createUser("admin"), "admin")}`
  guestCookie = `auth_token=${signAuthToken(await createUser(), "user")}`
  const { default: app } = await import("../src/server")
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, "127.0.0.1", (err?: Error) => (err ? reject(err) : resolve()))
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
  if (createdPropertyIds.length > 0) {
    // property_images rows go with their property (ON DELETE CASCADE).
    await pool.query(`DELETE FROM properties WHERE id = ANY($1::bigint[])`, [createdPropertyIds])
  }
  await pool.query(`DELETE FROM users WHERE id = ANY($1::bigint[])`, [createdUserIds])
  await pool.end()
})

describe("validateImageRef", () => {
  it("accepts https URLs and paths under /images, trimmed", () => {
    expect(validateImageRef("https://cdn.example.com/a/b.jpg?w=800")).toBe("https://cdn.example.com/a/b.jpg?w=800")
    expect(validateImageRef("  /images/camps/tent-1.webp\n")).toBe("/images/camps/tent-1.webp")
    expect(validateImageRef("/images/a\nb.jpg")).toBeNull()
  })

  it("refuses javascript:, data:, http:, other schemes and look-alikes", () => {
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      " javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "http://example.com/a.jpg",
      "ftp://example.com/a.jpg",
      "//evil.example.com/a.jpg",
      "https://user:pass@example.com/a.jpg",
      "https://",
      "vbscript:x",
      "blob:https://example.com/1",
    ]) {
      expect(validateImageRef(bad)).toBeNull()
    }
  })

  it("refuses paths outside /images, traversal, whitespace, control characters and bad types", () => {
    for (const bad of [
      "/etc/passwd",
      "/images",
      "/images/",
      "/imagesx/a.jpg",
      "/images/../secret.jpg",
      "/images/a b.jpg",
      "/images/a\\b.jpg",
      "/images/a.jpg?x=<script>",
      "images/a.jpg",
      "",
      "   ",
    ]) {
      expect(validateImageRef(bad)).toBeNull()
    }
    expect(validateImageRef(null)).toBeNull()
    expect(validateImageRef(42)).toBeNull()
    expect(validateImageRef({})).toBeNull()
  })

  it("enforces the 500 character limit", () => {
    const ok = `/images/${"a".repeat(500 - "/images/".length)}`
    expect(ok).toHaveLength(500)
    expect(validateImageRef(ok)).toBe(ok)
    expect(validateImageRef(`${ok}a`)).toBeNull()
    const longUrl = `https://example.com/${"a".repeat(481)}`
    expect(validateImageRef(longUrl)).toBeNull()
  })
})

describe("validateAltText", () => {
  it("trims, allows empty/absent, refuses non-strings and over 200 characters", () => {
    expect(validateAltText("  Tents in snow ")).toBe("Tents in snow")
    expect(validateAltText(undefined)).toBe("")
    expect(validateAltText(null)).toBe("")
    expect(validateAltText(7)).toBeNull()
    expect(validateAltText("a".repeat(200))).toBe("a".repeat(200))
    expect(validateAltText("a".repeat(201))).toBeNull()
  })
})

describe("buildImageList", () => {
  it("puts the original photo first with the property name as alt and no id", () => {
    const list = buildImageList({ name: "Camp", imageUrl: LEGACY }, [
      { id: 5, propertyId: 1, src: "/images/camps/b.webp", altText: "", sortOrder: 0 },
      { id: 6, propertyId: 1, src: "/images/camps/c.webp", altText: "Dining tent", sortOrder: 1 },
    ])
    expect(list).toEqual([
      { id: null, src: LEGACY, alt: "Camp", sortOrder: 0 },
      { id: 5, src: "/images/camps/b.webp", alt: "Camp - photo 2", sortOrder: 1 },
      { id: 6, src: "/images/camps/c.webp", alt: "Dining tent", sortOrder: 2 },
    ])
  })

  it("is empty without any photo, and skips an added row equal to the original photo", () => {
    expect(buildImageList({ name: "Camp", imageUrl: null }, [])).toEqual([])
    expect(buildImageList({ name: "Camp", imageUrl: "  " }, [])).toEqual([])
    const list = buildImageList({ name: "Camp", imageUrl: LEGACY }, [
      { id: 1, propertyId: 1, src: LEGACY, altText: "", sortOrder: 0 },
    ])
    expect(list).toHaveLength(1)
  })
})

describe("public API", () => {
  it("shows the original photo as the only image, with no data rewrite, and keeps `image`", async () => {
    const id = await insertProperty()
    const one = await (await request("GET", `/api/camps/${id}`, null)).json()
    expect(one.image).toBe(LEGACY)
    expect(one.images).toEqual([{ id: null, src: LEGACY, alt: `Gallery Camp ${runTag}`, sortOrder: 0 }])

    const list = (await (await request("GET", "/api/camps", null)).json()) as { id: number; images: unknown[] }[]
    expect(list.find(c => c.id === id)?.images).toHaveLength(1)

    const rows = await pool.query(`SELECT image_url FROM properties WHERE id = $1`, [id])
    expect(rows.rows[0].image_url).toBe(LEGACY)
    const stored = await pool.query(`SELECT 1 FROM property_images WHERE property_id = $1`, [id])
    expect(stored.rowCount).toBe(0)
  })

  it("a property with no photo has empty images; a property with only added photos lists them", async () => {
    const id = await insertProperty(null)
    expect((await (await request("GET", `/api/camps/${id}`, null)).json()).images).toEqual([])
    await addImage(id, "https://cdn.example.com/one.jpg", "First")
    const body = await (await request("GET", `/api/camps/${id}`, null)).json()
    // With no original photo, `image` (used by the Home card) is the first added photo.
    expect(body.image).toBe("https://cdn.example.com/one.jpg")
    expect(body.images).toMatchObject([{ src: "https://cdn.example.com/one.jpg", alt: "First", sortOrder: 0 }])
  })

  it("returns added photos in order after the original; inactive properties stay hidden", async () => {
    const id = await insertProperty()
    await addImage(id, "/images/camps/a.webp", "A")
    await addImage(id, "/images/camps/b.webp", "B")
    const body = await (await request("GET", `/api/camps/${id}`, null)).json()
    expect(body.images.map((i: { src: string }) => i.src)).toEqual([LEGACY, "/images/camps/a.webp", "/images/camps/b.webp"])

    const hidden = await insertProperty(LEGACY, false)
    expect((await request("GET", `/api/camps/${hidden}`, null)).status).toBe(404)
    const all = (await (await request("GET", "/api/camps", null)).json()) as { id: number }[]
    expect(all.some(c => c.id === hidden)).toBe(false)
  })
})

describe("admin image endpoints", () => {
  it("require an admin", async () => {
    const id = await insertProperty()
    const calls: [string, string, unknown?][] = [
      ["GET", imagesPath(id)],
      ["POST", imagesPath(id), { imageUrl: "/images/camps/a.webp" }],
      ["PUT", `${imagesPath(id)}/order`, { imageIds: [] }],
      ["PATCH", `${imagesPath(id)}/1`, { altText: "x" }],
      ["DELETE", `${imagesPath(id)}/1`],
    ]
    for (const [method, path, body] of calls) {
      expect((await request(method, path, null, body)).status).toBe(401)
      expect((await request(method, path, guestCookie, body)).status).toBe(403)
    }
    const stored = await pool.query(`SELECT 1 FROM property_images WHERE property_id = $1`, [id])
    expect(stored.rowCount).toBe(0)
  })

  it("adds images at the end, with alt text optional and trimmed", async () => {
    const id = await insertProperty()
    const first = await request("POST", imagesPath(id), adminCookie, { imageUrl: " https://cdn.example.com/x.jpg ", altText: " Sunset " })
    expect(first.status).toBe(201)
    const body = await first.json()
    expect(body.image).toMatchObject({ src: "https://cdn.example.com/x.jpg", alt: "Sunset", sortOrder: 1 })
    expect(body.images).toHaveLength(2)
    const second = await addImage(id, "/images/camps/y.webp")
    expect(second.alt).toBe(`Gallery Camp ${runTag} - photo 3`)

    const listed = await (await request("GET", imagesPath(id), adminCookie)).json()
    expect(listed.map((i: { id: number | null }) => i.id)).toEqual([null, body.image.id, second.id])

    const adminProps = (await (await request("GET", "/api/admin/properties", adminCookie)).json()) as {
      id: number
      imageUrl: string
      images: unknown[]
    }[]
    const mine = adminProps.find(p => p.id === id)
    expect(mine?.imageUrl).toBe(LEGACY)
    expect(mine?.images).toHaveLength(3)
  })

  it("rejects unsafe or malformed images with a fixed 400 and stores nothing", async () => {
    const id = await insertProperty()
    for (const imageUrl of ["javascript:alert(1)", "data:text/html;base64,AAA", "http://a.com/x.jpg", "/etc/passwd", "", 5, null, `/images/${"a".repeat(600)}`]) {
      const res = await request("POST", imagesPath(id), adminCookie, { imageUrl })
      expect(res.status).toBe(400)
      expect((await res.json()).message).toBe(IMAGE_MESSAGES.invalidRef)
    }
    const noBody = await request("POST", imagesPath(id), adminCookie)
    expect(noBody.status).toBe(400)
    const longAlt = await request("POST", imagesPath(id), adminCookie, { imageUrl: "/images/a.webp", altText: "a".repeat(201) })
    expect(longAlt.status).toBe(400)
    expect((await longAlt.json()).message).toBe(IMAGE_MESSAGES.invalidAlt)
    const stored = await pool.query(`SELECT 1 FROM property_images WHERE property_id = $1`, [id])
    expect(stored.rowCount).toBe(0)
  })

  it("answers 404 for an unknown property and 400 for a bad id", async () => {
    expect((await request("POST", imagesPath(2147483000), adminCookie, { imageUrl: "/images/a.webp" })).status).toBe(404)
    expect((await request("GET", imagesPath(2147483000), adminCookie)).status).toBe(404)
    expect((await request("GET", "/api/admin/properties/abc/images", adminCookie)).status).toBe(400)
    const id = await insertProperty()
    expect((await request("PATCH", `${imagesPath(id)}/abc`, adminCookie, { altText: "x" })).status).toBe(400)
  })

  it("limits the number of added photos", async () => {
    const id = await insertProperty()
    for (let n = 0; n < MAX_IMAGES_PER_PROPERTY; n++) {
      await pool.query(
        `INSERT INTO property_images (property_id, image_url, sort_order) VALUES ($1, $2, $3)`,
        [id, `/images/camps/p${n}.webp`, n],
      )
    }
    const res = await request("POST", imagesPath(id), adminCookie, { imageUrl: "/images/camps/extra.webp" })
    expect(res.status).toBe(400)
    expect((await res.json()).message).toBe(IMAGE_MESSAGES.tooMany)
  })

  it("updates alt text and URL, refusing bad values and empty updates", async () => {
    const id = await insertProperty()
    const img = await addImage(id, "/images/camps/a.webp", "Old")
    const ok = await request("PATCH", `${imagesPath(id)}/${img.id}`, adminCookie, { altText: "New alt" })
    expect(ok.status).toBe(200)
    expect((await ok.json()).image).toMatchObject({ id: img.id, alt: "New alt", src: "/images/camps/a.webp" })
    const url = await request("PATCH", `${imagesPath(id)}/${img.id}`, adminCookie, { imageUrl: "https://cdn.example.com/n.jpg" })
    expect((await url.json()).image.src).toBe("https://cdn.example.com/n.jpg")
    expect((await request("PATCH", `${imagesPath(id)}/${img.id}`, adminCookie, { imageUrl: "javascript:1" })).status).toBe(400)
    expect((await request("PATCH", `${imagesPath(id)}/${img.id}`, adminCookie, {})).status).toBe(400)
    expect((await request("PATCH", `${imagesPath(id)}/999999999`, adminCookie, { altText: "x" })).status).toBe(404)
  })

  it("reorders the added photos; the original stays first", async () => {
    const id = await insertProperty()
    const a = await addImage(id, "/images/camps/a.webp", "A")
    const b = await addImage(id, "/images/camps/b.webp", "B")
    const c = await addImage(id, "/images/camps/c.webp", "C")
    const res = await request("PUT", `${imagesPath(id)}/order`, adminCookie, { imageIds: [c.id, a.id, b.id] })
    expect(res.status).toBe(200)
    const { images } = await res.json()
    expect(images.map((i: { alt: string }) => i.alt)).toEqual([`Gallery Camp ${runTag}`, "C", "A", "B"])
    const pub = await (await request("GET", `/api/camps/${id}`, null)).json()
    expect(pub.images.map((i: { id: number | null }) => i.id)).toEqual([null, c.id, a.id, b.id])
  })

  it("refuses an order that is incomplete, repeats an id, or names another property's photo", async () => {
    const id = await insertProperty()
    const other = await insertProperty()
    const a = await addImage(id, "/images/camps/a.webp")
    const b = await addImage(id, "/images/camps/b.webp")
    const foreign = await addImage(other, "/images/camps/z.webp")
    for (const imageIds of [[a.id], [a.id, a.id], [a.id, b.id, foreign.id], [a.id, foreign.id], "x", [a.id, "b"], undefined]) {
      const res = await request("PUT", `${imagesPath(id)}/order`, adminCookie, { imageIds })
      expect(res.status).toBe(400)
      expect((await res.json()).message).toBe(IMAGE_MESSAGES.invalidOrder)
    }
    const after = await (await request("GET", imagesPath(id), adminCookie)).json()
    expect(after.map((i: { id: number | null }) => i.id)).toEqual([null, a.id, b.id])
  })

  it("deletes one added photo, closes the gap and cannot delete another property's photo", async () => {
    const id = await insertProperty()
    const other = await insertProperty()
    const a = await addImage(id, "/images/camps/a.webp", "A")
    const b = await addImage(id, "/images/camps/b.webp", "B")
    const c = await addImage(id, "/images/camps/c.webp", "C")
    const foreign = await addImage(other, "/images/camps/z.webp")

    expect((await request("DELETE", `${imagesPath(id)}/${foreign.id}`, adminCookie)).status).toBe(404)
    const del = await request("DELETE", `${imagesPath(id)}/${b.id}`, adminCookie)
    expect(del.status).toBe(200)
    expect((await del.json()).images.map((i: { id: number | null }) => i.id)).toEqual([null, a.id, c.id])
    const orders = await pool.query(`SELECT sort_order FROM property_images WHERE property_id = $1 ORDER BY sort_order`, [id])
    expect(orders.rows.map(r => r.sort_order)).toEqual([0, 1])
    expect((await request("DELETE", `${imagesPath(id)}/${b.id}`, adminCookie)).status).toBe(404)

    // The original photo has no id and is not touched.
    const prop = await pool.query(`SELECT image_url FROM properties WHERE id = $1`, [id])
    expect(prop.rows[0].image_url).toBe(LEGACY)
  })

  it("keeps the order intact when photos are added at the same time", async () => {
    const id = await insertProperty()
    await Promise.all(
      Array.from({ length: 6 }, (_, n) => request("POST", imagesPath(id), adminCookie, { imageUrl: `/images/camps/c${n}.webp` })),
    )
    const rows = await pool.query(`SELECT sort_order FROM property_images WHERE property_id = $1 ORDER BY sort_order`, [id])
    expect(rows.rows.map(r => r.sort_order)).toEqual([0, 1, 2, 3, 4, 5])
  })

  it("deletes the added photos with their property (cascade)", async () => {
    const id = await insertProperty()
    await addImage(id, "/images/camps/a.webp")
    await pool.query(`DELETE FROM properties WHERE id = $1`, [id])
    createdPropertyIds.splice(createdPropertyIds.indexOf(id), 1)
    const stored = await pool.query(`SELECT 1 FROM property_images WHERE property_id = $1`, [id])
    expect(stored.rowCount).toBe(0)
  })
})
