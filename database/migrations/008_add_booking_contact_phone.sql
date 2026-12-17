-- Store the phone number entered at booking time on the booking itself, so a number that
-- belongs to another account no longer has to be written to users.phone.

ALTER TABLE bookings
  ADD COLUMN contact_phone VARCHAR(20) NULL;
