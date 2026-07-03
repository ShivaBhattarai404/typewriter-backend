import { query } from '../db.js'

export async function writeAuditLog({ actorUserId = null, action, entityType, entityId = null, meta = {} }) {
  await query(
    `insert into audit_logs (actor_user_id, action, entity_type, entity_id, meta)
     values ($1, $2, $3, $4, $5)`,
    [actorUserId, action, entityType, entityId, meta]
  )
}
