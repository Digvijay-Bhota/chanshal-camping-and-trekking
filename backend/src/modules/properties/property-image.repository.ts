import type { PoolClient } from "pg"
import { pool } from "../../db"

// Photos of a property. The property's original single photo (properties.image_url) is never
// copied or rewritten: buildImageList() puts it first, ahead of the rows in property_images
// (migration 013), so it keeps working and keeps being edited through the property itself.

export const MAX_IMAGE_REF_LENGTH = 500
export const MAX_ALT_TEXT_LENGTH = 200
export const MAX_IMAGES_PER_PROPERTY = 20

export const IMAGE_MESSAGES = {
  invalidRef:
    "Image must be an https:// URL or a path under /images (for example /images/camps/tent.webp), up to 500 characters",
  invalidAlt: `Alt text must be text of up to ${MAX_ALT_TEXT_LENGTH} characters`,
  tooMany: `A property can have at most ${MAX_IMAGES_PER_PROPERTY} added photos`,
  invalidOrder: "imageIds must list every added photo of the property exactly once",
  nothingToUpdate: "Provide imageUrl and/or altText",
} as const

/** An image as the API shows it. id is null for the property's original single photo. */
export type PropertyImage = {
  id: number | null
  src: string
  alt: string
  sortOrder: number
}

type ImageRow = {
  id: number | string
  property_id: number | string
  image_url: string
  alt_text: string
  sort_order: number | string
}

type StoredImage = { id: number; propertyId: number; src: string; altText: string; sortOrder: number }

function mapRow(row: ImageRow): StoredImage {
  return {
    id: Number(row.id),
    propertyId: Number(row.property_id),
    src: row.image_url,
    altText: row.alt_text,
    sortOrder: Number(row.sort_order),
  }
}

const COLUMNS = "id, property_id, image_url, alt_text, sort_order"

/**
 * An image reference is either an https URL (no credentials in it) or a path under /images.
 * Everything else is refused: javascript:, data:, http:, protocol-relative //host, other paths,
 * "..", whitespace and control characters. Returns the trimmed reference, or null when invalid.
 */
export function validateImageRef(value: unknown): string | null {
  if (typeof value !== "string") return null
  const ref = value.trim()
  if (ref === "" || ref.length > MAX_IMAGE_REF_LENGTH) return null
  // No whitespace, control characters or backslashes anywhere.
  if (/[\s\u0000-\u001f\u007f\\]/.test(ref)) return null

  if (ref.startsWith("/")) {
    if (!/^\/images\/[A-Za-z0-9._~%\-/]+$/.test(ref)) return null
    if (ref.split("/").some(segment => segment === "..")) return null
    return ref
  }

  let url: URL
  try {
    url = new URL(ref)
  } catch {
    return null
  }
  if (url.protocol !== "https:" || url.hostname === "" || url.username !== "" || url.password !== "") {
    return null
  }
  return ref
}

/** Alt text is optional (empty means "use the property name"); returns the trimmed text or null. */
export function validateAltText(value: unknown): string | null {
  if (value === undefined || value === null) return ""
  if (typeof value !== "string") return null
  const alt = value.trim()
  return alt.length <= MAX_ALT_TEXT_LENGTH ? alt : null
}

/** The property's images, in display order: its original photo first, then the added ones. */
export function buildImageList(
  property: { name: string; imageUrl: string | null },
  stored: StoredImage[],
): PropertyImage[] {
  const images: PropertyImage[] = []
  const legacy = property.imageUrl?.trim() ?? ""
  if (legacy !== "") {
    images.push({ id: null, src: legacy, alt: property.name, sortOrder: 0 })
  }
  for (const image of stored) {
    // The same photo added again in Admin is not shown twice.
    if (legacy !== "" && image.src === legacy) continue
    images.push({
      id: image.id,
      src: image.src,
      alt: image.altText !== "" ? image.altText : `${property.name} - photo ${images.length + 1}`,
      sortOrder: images.length,
    })
  }
  return images
}

async function findStoredImages(
  propertyIds: number[],
  db: Pick<PoolClient, "query"> = pool,
): Promise<Map<number, StoredImage[]>> {
  const byProperty = new Map<number, StoredImage[]>()
  if (propertyIds.length === 0) return byProperty
  const result = await db.query<ImageRow>(
    `SELECT ${COLUMNS} FROM property_images
     WHERE property_id = ANY($1::int[])
     ORDER BY property_id, sort_order, id`,
    [propertyIds],
  )
  for (const row of result.rows) {
    const image = mapRow(row)
    const list = byProperty.get(image.propertyId) ?? []
    list.push(image)
    byProperty.set(image.propertyId, list)
  }
  return byProperty
}

/** Ordered images (original photo first) for each given property, keyed by property id. */
export async function findImagesByProperties(
  properties: { id: number; name: string; imageUrl: string | null }[],
): Promise<Map<number, PropertyImage[]>> {
  const stored = await findStoredImages(properties.map(p => p.id))
  return new Map(properties.map(p => [p.id, buildImageList(p, stored.get(p.id) ?? [])]))
}

export type ImageMutation =
  | { status: "success"; images: PropertyImage[]; image?: PropertyImage }
  | { status: "property_not_found" }
  | { status: "image_not_found" }
  | { status: "invalid"; error: string }

/**
 * Runs fn inside a transaction that holds a lock on the property row, so two admins changing
 * the same property's photos cannot interleave their sort_order changes.
 */
async function withLockedProperty(
  propertyId: number,
  fn: (
    client: PoolClient,
    property: { name: string; imageUrl: string | null },
  ) => Promise<ImageMutation>,
): Promise<ImageMutation> {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const prop = await client.query<{ name: string; image_url: string | null }>(
      "SELECT name, image_url FROM properties WHERE id = $1 FOR UPDATE",
      [propertyId],
    )
    if (prop.rows.length === 0) {
      await client.query("ROLLBACK")
      return { status: "property_not_found" }
    }
    const outcome = await fn(client, { name: prop.rows[0].name, imageUrl: prop.rows[0].image_url })
    await client.query(outcome.status === "success" ? "COMMIT" : "ROLLBACK")
    return outcome
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

async function listFor(
  client: PoolClient,
  propertyId: number,
  property: { name: string; imageUrl: string | null },
): Promise<PropertyImage[]> {
  const stored = await findStoredImages([propertyId], client)
  return buildImageList(property, stored.get(propertyId) ?? [])
}

/** Admin view of a property's images; null when the property does not exist. */
export async function findImagesForAdmin(propertyId: number): Promise<PropertyImage[] | null> {
  const prop = await pool.query<{ id: number; name: string; image_url: string | null }>(
    "SELECT id, name, image_url FROM properties WHERE id = $1",
    [propertyId],
  )
  if (prop.rows.length === 0) return null
  const property = { id: propertyId, name: prop.rows[0].name, imageUrl: prop.rows[0].image_url }
  return (await findImagesByProperties([property])).get(propertyId) ?? []
}

export async function addPropertyImage(
  propertyId: number,
  body: { imageUrl?: unknown; altText?: unknown },
): Promise<ImageMutation> {
  const src = validateImageRef(body.imageUrl)
  if (!src) return { status: "invalid", error: IMAGE_MESSAGES.invalidRef }
  const alt = validateAltText(body.altText)
  if (alt === null) return { status: "invalid", error: IMAGE_MESSAGES.invalidAlt }

  return withLockedProperty(propertyId, async (client, property) => {
    const counts = await client.query<{ count: string; next: string }>(
      `SELECT COUNT(*) AS count, COALESCE(MAX(sort_order), -1) + 1 AS next
       FROM property_images WHERE property_id = $1`,
      [propertyId],
    )
    if (Number(counts.rows[0].count) >= MAX_IMAGES_PER_PROPERTY) {
      return { status: "invalid", error: IMAGE_MESSAGES.tooMany }
    }
    const inserted = await client.query<ImageRow>(
      `INSERT INTO property_images (property_id, image_url, alt_text, sort_order)
       VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
      [propertyId, src, alt, Number(counts.rows[0].next)],
    )
    const images = await listFor(client, propertyId, property)
    const image = images.find(i => i.id === Number(inserted.rows[0].id))
    return { status: "success", images, image }
  })
}

export async function updatePropertyImage(
  propertyId: number,
  imageId: number,
  body: { imageUrl?: unknown; altText?: unknown },
): Promise<ImageMutation> {
  const sets: string[] = []
  const values: (string | number)[] = []
  if (body.imageUrl !== undefined) {
    const src = validateImageRef(body.imageUrl)
    if (!src) return { status: "invalid", error: IMAGE_MESSAGES.invalidRef }
    values.push(src)
    sets.push(`image_url = $${values.length}`)
  }
  if (body.altText !== undefined) {
    const alt = validateAltText(body.altText)
    if (alt === null) return { status: "invalid", error: IMAGE_MESSAGES.invalidAlt }
    values.push(alt)
    sets.push(`alt_text = $${values.length}`)
  }
  if (sets.length === 0) return { status: "invalid", error: IMAGE_MESSAGES.nothingToUpdate }

  return withLockedProperty(propertyId, async (client, property) => {
    values.push(imageId, propertyId)
    const updated = await client.query<ImageRow>(
      `UPDATE property_images SET ${sets.join(", ")}
       WHERE id = $${values.length - 1} AND property_id = $${values.length}
       RETURNING ${COLUMNS}`,
      values,
    )
    if (updated.rows.length === 0) return { status: "image_not_found" }
    const images = await listFor(client, propertyId, property)
    return { status: "success", images, image: images.find(i => i.id === imageId) }
  })
}

/**
 * Sets the order of the added photos. imageIds must be exactly the property's added photo ids
 * (the original photo always stays first and has no id). Sort orders are rewritten as 0..n-1.
 */
export async function reorderPropertyImages(
  propertyId: number,
  imageIds: unknown,
): Promise<ImageMutation> {
  if (
    !Array.isArray(imageIds) ||
    !imageIds.every(id => Number.isInteger(id) && id > 0) ||
    new Set(imageIds).size !== imageIds.length
  ) {
    return { status: "invalid", error: IMAGE_MESSAGES.invalidOrder }
  }
  const wanted = imageIds as number[]

  return withLockedProperty(propertyId, async (client, property) => {
    const current = await client.query<{ id: number }>(
      "SELECT id FROM property_images WHERE property_id = $1",
      [propertyId],
    )
    const currentIds = new Set(current.rows.map(r => Number(r.id)))
    if (currentIds.size !== wanted.length || !wanted.every(id => currentIds.has(id))) {
      return { status: "invalid", error: IMAGE_MESSAGES.invalidOrder }
    }
    await client.query(
      `UPDATE property_images AS pi SET sort_order = o.position - 1
       FROM unnest($2::int[]) WITH ORDINALITY AS o(id, position)
       WHERE pi.id = o.id AND pi.property_id = $1`,
      [propertyId, wanted],
    )
    return { status: "success", images: await listFor(client, propertyId, property) }
  })
}

export async function deletePropertyImage(
  propertyId: number,
  imageId: number,
): Promise<ImageMutation> {
  return withLockedProperty(propertyId, async (client, property) => {
    const removed = await client.query("DELETE FROM property_images WHERE id = $1 AND property_id = $2", [
      imageId,
      propertyId,
    ])
    if (removed.rowCount === 0) return { status: "image_not_found" }
    // Close the gap so sort_order stays 0..n-1.
    await client.query(
      `UPDATE property_images AS pi SET sort_order = r.position - 1
       FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY sort_order, id) AS position
             FROM property_images WHERE property_id = $1) AS r
       WHERE pi.id = r.id`,
      [propertyId],
    )
    return { status: "success", images: await listFor(client, propertyId, property) }
  })
}
