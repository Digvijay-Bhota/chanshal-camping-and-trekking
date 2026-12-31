-- ============================================
-- Chanshal Platform - Trek Batches Migration
-- Migration: 012_trek_batches
-- ============================================
-- Online trek booking: the owner opens dated batches of a trek, a guest books seats in one.
-- A trek booking is an ordinary row in bookings (so payments, webhooks, expiry, refunds, My
-- Bookings and receipts work unchanged) that points at a batch instead of a property.
--
-- Expand-only: one new table, one new nullable column, and bookings.property_id may now be NULL.
-- No table, column or row is dropped or rewritten. Code that does not know about trek batches
-- keeps working after this is applied: it always writes property_id and never writes
-- trek_batch_id. Apply it BEFORE deploying the code that uses it (that code selects
-- bookings.trek_batch_id for every booking, stays included).

-- 1. Dated batches of a trek.
-- trek_slug: the trek's slug in the website config (frontend/src/config/treks.ts); the API
-- accepts only treks that take online booking (backend/src/modules/treks/trek-catalog.ts).
-- price_per_person: whole rupees for the whole trek, not per night.
CREATE TABLE trek_batches (
  id BIGSERIAL PRIMARY KEY,
  trek_slug VARCHAR(100) NOT NULL
    CONSTRAINT trek_batches_trek_slug_check CHECK (btrim(trek_slug) <> ''),
  start_date DATE NOT NULL,
  price_per_person INTEGER NOT NULL
    CONSTRAINT trek_batches_price_check CHECK (price_per_person > 0),
  max_seats INTEGER NOT NULL
    CONSTRAINT trek_batches_max_seats_check CHECK (max_seats >= 1),
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CONSTRAINT trek_batches_status_check CHECK (status IN ('open', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_trek_batches_slug_start_date
  ON trek_batches(trek_slug, start_date);

-- 2. A booking is for a property (a stay) or for a trek batch, never both and never neither.
-- For a trek booking: check_in is the batch's start date, check_out is the day after (only to
-- satisfy valid_booking_dates; it is never shown), and guests is the number of people.
-- No ON DELETE action: a batch that has bookings cannot be deleted.
-- One statement, so it applies completely or not at all. Every existing row passes the check.
ALTER TABLE bookings
  ADD COLUMN trek_batch_id BIGINT NULL REFERENCES trek_batches(id),
  ALTER COLUMN property_id DROP NOT NULL,
  ADD CONSTRAINT bookings_property_or_trek_check
    CHECK ((property_id IS NOT NULL) <> (trek_batch_id IS NOT NULL));

CREATE INDEX idx_bookings_trek_batch_id
  ON bookings(trek_batch_id);
