-- Revoke old logins after a password change.
-- requireAuth rejects any token issued before users.password_changed_at.
-- Additive and nullable (NULL = password never changed since this column existed, so all
-- existing tokens stay valid): safe to apply before the code that uses it ships.

ALTER TABLE users
  ADD COLUMN password_changed_at TIMESTAMPTZ NULL;
