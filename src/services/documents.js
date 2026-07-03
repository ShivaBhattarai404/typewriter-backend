import { query, tx } from "../db.js";
import { writeAuditLog } from "./audit.js";

export async function listDocumentsForUser(userId) {
  const result = await query(
    `select d.id, d.client_id, d.title, d.owner_id, d.created_at, d.updated_at, dm.role
     from documents d
     join document_memberships dm on dm.document_id = d.id
     where dm.user_id = $1
     order by d.updated_at desc`,
    [userId],
  );
  return result.rows;
}

export async function createDocument({ title, clientId, body, ownerId }) {
  return tx(async (client) => {
    await client.query(`select set_config('app.user_id', $1, true)`, [ownerId]);

    const doc = await client.query(
      `insert into documents (title, client_id, owner_id)
       values ($1, $2, $3)
       returning id, client_id, title, owner_id, created_at, updated_at`,
      [title, clientId, ownerId],
    );

    await client.query(
      `insert into document_memberships (document_id, document_client_id, user_id, role)
       values ($1, $2, $3, 'owner')`,
      [doc.rows[0].id, clientId, ownerId],
    );

    await client.query(
      `insert into document_snapshots (document_id, document_client_id, state, snapshot_name, created_by)
       values ($1, $2, $3, $4, $5)`,
      [doc.rows[0].id, clientId, body, "CURRENT", ownerId],
    );

    // await client.query(
    //   `insert into document_versions (document_id, state, created_by)
    //    values ($1, $2, $3)`,
    //   [doc.rows[0].id, Buffer.from([]), ownerId],
    // );

    await writeAuditLog({
      actorUserId: ownerId,
      action: "document.created",
      entityType: "document",
      entityId: doc.rows[0].id,
      meta: { title },
    });

    return doc.rows[0];
  });
}

export async function mergeBase64BodyIntoDocumentSnapshot({
  documentId,
  base64Body,
}) {
  const yDoc = new Y.Doc();
  const unit8ArrayFromBase64Body = Buffer.from(base64Body, "base64");
  await tx(async (client) => {
    const snapshot = await client.query(
      `select state from document_snapshots where document_id = $1 and snapshot_name = 'CURRENT'`,
      [documentId],
    );

    Y.applyUpdate(yDoc, snapshot.rows[0].state);
    Y.applyUpdate(yDoc, unit8ArrayFromBase64Body);
    const update = Y.encodeStateAsUpdate(yDoc);

    await client.query(
      `update document_snapshots set state = $1, updated_at = now() where document_id = $2 and snapshot_name = 'CURRENT'`,
      [update, existingDocument.id],
    );
  });
}

export async function getDocumentById(documentId) {
  const result = await query(
    `select id, title, owner_id, created_at, updated_at
     from documents
     where id = $1`,
    [documentId],
  );
  return result.rows[0] || null;
}
export async function getDocumentByClientId(clientId) {
  const result = await query(
    `select id, title, owner_id, created_at, updated_at
     from documents
     where client_id = $1`,
    [clientId],
  );
  return result.rows[0] || null;
}

export async function getMembership(documentId, userId) {
  const result = await query(
    `select document_id, user_id, role
     from document_memberships
     where document_client_id = $1 and user_id = $2`,
    [documentId, userId],
  );
  return result.rows[0] || null;
}

export async function assertMember(documentId, userId) {
  const membership = await getMembership(documentId, userId);
  if (!membership) {
    const error = new Error("Forbidden");
    error.statusCode = 403;
    throw error;
  }
  return membership;
}

export async function setMembershipRole({
  documentId,
  userId,
  role,
  actorUserId,
}) {
  const result = await query(
    `insert into document_memberships (document_id, user_id, role)
     values ($1, $2, $3)
     on conflict (document_id, user_id)
     do update set role = excluded.role, updated_at = now()
     returning document_id, user_id, role`,
    [documentId, userId, role],
  );

  await writeAuditLog({
    actorUserId,
    action: "document.membership.updated",
    entityType: "document",
    entityId: documentId,
    meta: { userId, role },
  });

  return result.rows[0];
}

export async function listVersions(documentId) {
  const result = await query(
    `select id, document_id, created_by, created_at
     from document_versions
     where document_id = $1
     order by created_at desc`,
    [documentId],
  );
  return result.rows;
}

export async function getVersionState(documentId, versionId) {
  const result = await query(
    `select state, created_by, created_at
     from document_versions
     where document_id = $1 and id = $2`,
    [documentId, versionId],
  );
  return result.rows[0] || null;
}

export async function createVersion({
  documentId,
  stateBuffer,
  createdBy = null,
}) {
  const result = await query(
    `insert into document_versions (document_id, state, created_by)
     values ($1, $2, $3)
     returning id, document_id, created_by, created_at`,
    [documentId, stateBuffer, createdBy],
  );
  return result.rows[0];
}

export async function loadSnapshot(documentId) {
  const result = await query(
    `select state
     from document_snapshots
     where document_client_id = $1`,
    [documentId],
  );
  return result.rows[0]?.state || null;
}

export async function saveSnapshot(documentId, stateBuffer, createdBy = null) {
  await tx(async (client) => {
    // await client.query(
    //   `insert into document_snapshots (document_client_id, state, created_by, updated_at)
    //    values ($1, $2, $3, now())
    //    on conflict (document_client_id)
    //    do update set state = excluded.state, created_by = excluded.created_by, updated_at = now()`,
    //   [documentId, stateBuffer, createdBy],
    // );

    await client.query(
      `insert into document_snapshots (document_client_id, state, snapshot_name, created_by, updated_at) 
        values ($1, $2, $3, $4, now())
        on conflict (document_client_id, snapshot_name) 
        do update set
        state = excluded.state,
        created_by = excluded.created_by,
        updated_at = now();`,
      [documentId, stateBuffer, "CURRENT", createdBy],
    );

    await client.query(
      `update documents
       set updated_at = now()
       where id = $1`,
      [documentId],
    );

    // await client.query(
    //   `insert into document_versions (document_id, state, created_by)
    //    values ($1, $2, $3)`,
    //   [documentId, stateBuffer, createdBy],
    // );
  });
}

export async function restoreVersion({ documentId, versionId, actorUserId }) {
  const version = await getVersionState(documentId, versionId);
  if (!version) {
    const error = new Error("Version not found");
    error.statusCode = 404;
    throw error;
  }

  const stateBuffer = Buffer.from(version.state);

  await saveSnapshot(documentId, stateBuffer, actorUserId);

  await writeAuditLog({
    actorUserId,
    action: "document.version.restored",
    entityType: "document",
    entityId: documentId,
    meta: { versionId },
  });

  return {
    documentId,
    versionId,
    restoredAt: new Date().toISOString(),
  };
}

export async function renameDocument({ documentId, title, actorUserId }) {
  const result = await query(
    `update documents
     set title = $2, updated_at = now()
     where id = $1
     returning id, title, owner_id, created_at, updated_at`,
    [documentId, title],
  );

  await writeAuditLog({
    actorUserId,
    action: "document.renamed",
    entityType: "document",
    entityId: documentId,
    meta: { title },
  });

  return result.rows[0] || null;
}
