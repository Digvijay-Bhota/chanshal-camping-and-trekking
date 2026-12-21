-- ============================================
-- Chanshal Platform - Property Price Options Migration
-- Migration: 011_add_price_options
-- ============================================
-- A property may offer several price options (for example a shared tent priced per person and
-- a whole 4-person tent priced per tent). A property with no active option keeps its single
-- price (price_per_night + price_basis) exactly as before.
--
-- Additive and backward compatible: one new table and nullable columns only, no backfill, no
-- change to an existing column or constraint. Code that does not know about price options keeps
-- working after this is applied (it never writes the new columns, so they stay NULL, and
-- capacity is counted as COALESCE(capacity_units, guests), which is guests for those rows).

-- 1. Price options of a property.
-- price: rupees per person per night (per_person) or per tent/room per night (per_unit).
-- per_unit options say what the unit is (unit_label) and how many guests one unit holds
-- (max_guests_per_unit); per_person options have neither.
CREATE TABLE property_price_options (
  id SERIAL PRIMARY KEY,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  label TEXT NOT NULL
    CONSTRAINT property_price_options_label_check CHECK (btrim(label) <> ''),
  description TEXT NULL,
  basis TEXT NOT NULL
    CONSTRAINT property_price_options_basis_check CHECK (basis IN ('per_person', 'per_unit')),
  unit_label TEXT NULL
    CONSTRAINT property_price_options_unit_label_check CHECK (unit_label IN ('tent', 'room')),
  price NUMERIC(10, 2) NOT NULL
    CONSTRAINT property_price_options_price_check CHECK (price > 0),
  max_guests_per_unit INTEGER NULL
    CONSTRAINT property_price_options_max_guests_check CHECK (max_guests_per_unit >= 1),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT property_price_options_basis_fields_check CHECK (
    (basis = 'per_unit' AND unit_label IS NOT NULL AND max_guests_per_unit IS NOT NULL)
    OR (basis = 'per_person' AND unit_label IS NULL AND max_guests_per_unit IS NULL)
  )
);

CREATE INDEX idx_property_price_options_property_id
  ON property_price_options(property_id);

-- 2. What a booking bought. All NULL for bookings of properties without price options and for
-- every booking made before this migration.
-- price_option_id: no ON DELETE action, so an option that has bookings cannot be deleted.
-- quantity: number of tents/rooms (per_unit options only).
-- capacity_units: capacity the booking holds per night. A tent or room holds its full size
-- (quantity x max_guests_per_unit) even when fewer guests use it. NULL means "guests".
ALTER TABLE bookings
  ADD COLUMN price_option_id INTEGER NULL REFERENCES property_price_options(id),
  ADD COLUMN quantity INTEGER NULL
    CONSTRAINT bookings_quantity_check CHECK (quantity >= 1),
  ADD COLUMN capacity_units INTEGER NULL
    CONSTRAINT bookings_capacity_units_check CHECK (capacity_units >= 1);

CREATE INDEX idx_bookings_price_option_id
  ON bookings(price_option_id);

-- 3. Free-text check-in / check-out timings shown to guests, and the property's own contact
-- number (digits with an optional leading +, 10 to 15 digits; checked by the API).
ALTER TABLE properties
  ADD COLUMN timings TEXT NULL,
  ADD COLUMN contact_phone TEXT NULL;
