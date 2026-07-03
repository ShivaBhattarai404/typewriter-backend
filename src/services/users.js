import { query } from '../db.js'
import { hashPassword, verifyPassword } from '../auth/passwords.js'
import { signAccessToken } from '../auth/tokens.js'
import { writeAuditLog } from './audit.js'

export async function createUser({ email, password, fullName }) {
  const passwordHash = await hashPassword(password)
  const result = await query(
    `insert into users (email, password_hash, full_name)
     values ($1, $2, $3)
     returning id, email, full_name, created_at`,
    [email.toLowerCase(), passwordHash, fullName]
  )
  const user = result.rows[0]
  await writeAuditLog({
    actorUserId: user.id,
    action: 'user.created',
    entityType: 'user',
    entityId: user.id,
    meta: { email: user.email },
  })
  return user
}

export async function findUserByEmail(email) {
  const result = await query(
    `select id, email, password_hash, full_name, is_active
     from users
     where email = $1`,
    [email.toLowerCase()]
  )
  return result.rows[0] || null
}

export async function findUserById(id) {
  const result = await query(
    `select id, email, full_name, is_active, created_at, updated_at
     from users
     where id = $1`,
    [id]
  )
  return result.rows[0] || null
}

export async function authenticateUser({ email, password }) {
  const user = await findUserByEmail(email)
  if (!user || !user.is_active) return null
  const ok = await verifyPassword(password, user.password_hash)
  if (!ok) return null
  return {
    id: user.id,
    email: user.email,
    full_name: user.full_name,
  }
}

export function issueAccessToken(user) {
  return signAccessToken(user)
}
