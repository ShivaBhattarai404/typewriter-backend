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

export async function restoreSnapshotInDB(clientId, snapshotId) {
  const result = await query(
    `
    UPDATE documents AS d
    SET state = ds.binary_content
    FROM document_snapshots ds
    WHERE ds.id = $2
      AND ds.document_id = d.id
      AND d.client_id = $1
    RETURNING
        d.id,
        d.title,
        d.state,
        d.client_id,
        d.owner_id,
        d.deleted,
        d.created_at,
        d.updated_at,
        ds.content AS text_content
    `,
    [clientId, snapshotId],
  );
  return result.rows[0] || null;
}

// `
//   UPDATE documents
//   SET state =
//     (
//       SELECT binary_content FROM document_snapshots ds
//       JOIN documents d ON ds.document_id = d.id
//       WHERE ds.id = $2
//       AND d.client_id = $1
//     ) snap,
//   WHERE client_id = $1
//   RETURNING id, snap.content, title, state, client_id, owner_id, deleted, created_at, updated_at
//   `,
