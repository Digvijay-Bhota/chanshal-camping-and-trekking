import { pool } from "../../db"

export type User = {
  id: number
  name: string
  phone?: string | null
  email?: string | null
  passwordHash?: string | null
  role: string
  createdAt?: Date
  updatedAt?: Date
}

export type CreateUserInput = {
  name: string
  phone?: string | null
  email?: string | null
  passwordHash: string
}

export type UserRow = {
  id: number | string
  name: string
  phone?: string | null
  email?: string | null
  password_hash?: string | null
  role: string
  created_at?: Date | string | null
  updated_at?: Date | string | null
}

function mapRowToUser(row: UserRow): User {
  return {
    id: Number(row.id),
    name: row.name,
    phone: row.phone ?? null,
    email: row.email ?? null,
    passwordHash: row.password_hash ?? null,
    role: row.role,
    createdAt: row.created_at ? new Date(row.created_at) : undefined,
    updatedAt: row.updated_at ? new Date(row.updated_at) : undefined,
  }
}

export async function findUserById(id: number): Promise<User | null> {
  if (!id || typeof id !== "number" || Number.isNaN(id)) {
    return null
  }

  const result = await pool.query<UserRow>(
    `
      SELECT
        id,
        name,
        phone,
        email,
        password_hash,
        role,
        created_at,
        updated_at
      FROM users
      WHERE id = $1
    `,
    [id],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapRowToUser(result.rows[0])
}

export async function findUserByEmail(email: string): Promise<User | null> {
  const result = await pool.query<UserRow>(
    `
      SELECT
        id,
        name,
        phone,
        email,
        password_hash,
        role,
        created_at,
        updated_at
      FROM users
      WHERE email = $1
    `,
    [email],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapRowToUser(result.rows[0])
}

export async function findUserByPhone(phone: string): Promise<User | null> {
  const result = await pool.query<UserRow>(
    `
      SELECT
        id,
        name,
        phone,
        email,
        password_hash,
        role,
        created_at,
        updated_at
      FROM users
      WHERE phone = $1
    `,
    [phone],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapRowToUser(result.rows[0])
}

export async function createUser(input: CreateUserInput): Promise<User> {
  const name = input.name
  const phone = input.phone ?? null
  const email = input.email ?? null
  const passwordHash = input.passwordHash

  const result = await pool.query<UserRow>(
    `
      INSERT INTO users (
        name,
        phone,
        email,
        password_hash
      )
      VALUES ($1, $2, $3, $4)
      RETURNING
        id,
        name,
        phone,
        email,
        password_hash,
        role,
        created_at,
        updated_at
    `,
    [name, phone, email, passwordHash],
  )

  return mapRowToUser(result.rows[0])
}

export async function updateUserPhone(
  id: number,
  phone: string,
): Promise<User | null> {
  const result = await pool.query<UserRow>(
    `
      UPDATE users
      SET phone = $2,
          updated_at = NOW()
      WHERE id = $1
      RETURNING
        id,
        name,
        phone,
        email,
        password_hash,
        role,
        created_at,
        updated_at
    `,
    [id, phone],
  )

  if (result.rows.length === 0) {
    return null
  }

  return mapRowToUser(result.rows[0])
}

// Stamps password_changed_at (which revokes every token issued before it) in the same
// statement as the new hash. Returns the stamp in whole epoch seconds, or null when no row
// was updated. Never returns the hash.
export async function updateUserPasswordHash(
  id: number,
  passwordHash: string,
): Promise<number | null> {
  const result = await pool.query<{ changed_at_sec: string }>(
    `
      UPDATE users
      SET password_hash = $2,
          password_changed_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
      RETURNING FLOOR(EXTRACT(EPOCH FROM password_changed_at))::bigint AS changed_at_sec
    `,
    [id, passwordHash],
  )

  if (result.rows.length === 0) {
    return null
  }

  return Number(result.rows[0].changed_at_sec)
}

export type PasswordChangeState = {
  // Whole epoch seconds, or null when the password was never changed.
  passwordChangedAtSec: number | null
}

// One cheap primary-key lookup used by requireAuth on every authenticated request.
// Returns null when the user no longer exists.
export async function findPasswordChangeState(
  id: number,
): Promise<PasswordChangeState | null> {
  const result = await pool.query<{ changed_at_sec: string | null }>(
    `
      SELECT FLOOR(EXTRACT(EPOCH FROM password_changed_at))::bigint AS changed_at_sec
      FROM users
      WHERE id = $1
    `,
    [id],
  )

  if (result.rows.length === 0) {
    return null
  }

  const value = result.rows[0].changed_at_sec
  return { passwordChangedAtSec: value === null ? null : Number(value) }
}
