import { query } from "../db.js";

export async function getMembership(documentClientId, userId) {
  const result = await query(
    `select dm.role
       from document_memberships dm
       join documents d on d.id = dm.document_id
       where d.client_id = $1 and dm.user_id = $2`,
    [documentClientId, userId],
  );
  return result.rows[0] || null;
}

export async function loadSnapshot(documentId) {
  const result = await query(
    `select state
     from documents
     where client_id = $1`,
    [documentId],
  );
  return result.rows[0]?.state || null;
}

export async function saveSnapshot(documentId, stateBuffer) {
  await query(
    `update documents
       set state = $1, updated_at = now()
       where client_id = $2`,
    [stateBuffer, documentId],
  );
}
