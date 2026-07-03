import express from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireUser } from "../auth/currentUser.js";
import {
  listDocumentsForUser,
  createDocument,
  getDocumentById,
  assertMember,
  setMembershipRole,
  listVersions,
  restoreVersion,
  getDocumentByClientId,
  mergeBase64BodyIntoDocumentSnapshot,
} from "../services/documents.js";
import { canAtLeast } from "../auth/roles.js";
import {
  parseBody,
  documentCreateSchema,
  membershipUpdateSchema,
} from "../utils/validation.js";
import * as Y from "yjs";
import { tx } from "../db.js";

let roomManager = null;

const documentsRouter = express.Router();

const getLiveRoom = (documentId) => {
  // Implementation for getting live room
  const roomName = `doc:${existingDocument.clientId}`;
  const room = roomManager.getRoom({
    roomName,
    docId: existingDocument.clientId,
  });

  if (room.sockets.size > 0) {
    // there is a room which is currently running
    return room;
  }
  room.destroy();
  return null;
};

documentsRouter.use(requireUser);

documentsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const documents = await listDocumentsForUser(req.user.id);
    res.json({ documents });
  }),
);

documentsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const {
      title,
      clientId,
      body = "",
    } = parseBody(documentCreateSchema, req.body);

    console.log("Creating document with title:", title, "clientId:", clientId);
    const unit8ArrayFromBase64Body = Buffer.from(body, "base64");

    // check if this clientId exists
    const existingDocument = await getDocumentByClientId(clientId);

    if (existingDocument) {
      // document exists, so we need to update the document snapshot with the new body
      // check any live room is using this document
      const room = getLiveRoom(existingDocument.id);
      if (room) {
        // there is a room which is currently running
      } else {
        // there are no active rooms
        await mergeBase64BodyIntoDocumentSnapshot({
          documentId: existingDocument.id,
          base64Body: body,
        });
      }
    } else {
      // if document does not exist, create one
      const document = await createDocument({
        title,
        clientId,
        body: unit8ArrayFromBase64Body,
        ownerId: req.user.id,
      });

      return res.status(201).json({ document });
    }
  }),
);

documentsRouter.get(
  "/:documentId",
  asyncHandler(async (req, res) => {
    const membership = await assertMember(req.params.documentId, req.user.id);
    const document = await getDocumentById(req.params.documentId);
    if (!document) {
      return res.status(404).json({ error: "Document not found" });
    }
    res.json({ document, membership });
  }),
);

documentsRouter.get(
  "/:documentId/versions",
  asyncHandler(async (req, res) => {
    await assertMember(req.params.documentId, req.user.id);
    const versions = await listVersions(req.params.documentId);
    res.json({ versions });
  }),
);

documentsRouter.patch(
  "/:documentId/members/:userId",
  asyncHandler(async (req, res) => {
    const myMembership = await assertMember(req.params.documentId, req.user.id);
    if (!canAtLeast(myMembership.role, "owner")) {
      return res.status(403).json({ error: "Only owners can change roles" });
    }

    const { role } = parseBody(membershipUpdateSchema, req.body);
    const membership = await setMembershipRole({
      documentId: req.params.documentId,
      userId: req.params.userId,
      role,
      actorUserId: req.user.id,
    });
    res.json({ membership });
  }),
);

documentsRouter.post(
  "/:documentId/versions/:versionId/restore",
  asyncHandler(async (req, res) => {
    const membership = await assertMember(req.params.documentId, req.user.id);

    if (!canAtLeast(membership.role, "editor")) {
      return res
        .status(403)
        .json({ error: "Only editors and owners can restore versions" });
    }

    const result = await restoreVersion({
      documentId: req.params.documentId,
      versionId: req.params.versionId,
      actorUserId: req.user.id,
    });

    res.json({ result });
  }),
);

export const getDocumentsRouter = (roomMgr) => {
  roomManager = roomMgr;
  return documentsRouter;
};
