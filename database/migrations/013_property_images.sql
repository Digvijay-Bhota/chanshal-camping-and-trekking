-- ============================================
-- Chanshal Platform - Property Photo Gallery Migration
-- Migration: 013_property_images
-- ============================================
-- A property can show several photos. The single photo it has today (properties.image_url) is
-- NOT moved or rewritten: it stays where it is and the API shows it as the first image, ahead
-- of the rows in this table. Photos added in Admin go here.
--
-- Expand-only and backward compatible: one new table and one index, no change to any existing
-- table, column or constraint, no backfill. Code that does not know about this table keeps
-- working after this is applied.

-- image_url: stored exactly like properties.image_url, as text. An https URL or a path under
-- /images (for example /images/camps/camp-campfire.webp). The API validates it on the way in.
-- alt_text: describes the photo for screen readers; empty means "use the property name".
-- sort_order: ascending; the API keeps it 0..n-1 per property. Ties are broken by id.
CREATE TABLE property_images (
  id SERIAL PRIMARY KEY,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  image_url TEXT NOT NULL
    CONSTRAINT property_images_image_url_check
      CHECK (btrim(image_url) <> '' AND char_length(image_url) <= 500),
  alt_text TEXT NOT NULL DEFAULT ''
    CONSTRAINT property_images_alt_text_check CHECK (char_length(alt_text) <= 200),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_property_images_property_id_sort
  ON property_images(property_id, sort_order, id);
