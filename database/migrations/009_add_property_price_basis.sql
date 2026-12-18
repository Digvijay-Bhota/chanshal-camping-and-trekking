-- ============================================
-- Chanshal Platform - Property Price Basis Migration
-- Migration: 009_add_property_price_basis
-- ============================================
-- A property is priced either per person or per room (whole unit), per night.
-- Existing properties keep today's behaviour (price x guests x nights).

ALTER TABLE properties
ADD COLUMN price_basis VARCHAR(10) NOT NULL DEFAULT 'per_person'
CONSTRAINT properties_price_basis_check CHECK (price_basis IN ('per_person', 'per_room'));
