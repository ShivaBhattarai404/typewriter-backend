import { verifyAccessToken } from "../auth/tokens.js";
import { getMembership } from "../services/documents.js";

function tokenFromRequest(request) {
  const url = new URL(
    request.url,
    `http://${request.headers.host || "localhost"}`,
  );
  const fromQuery = url.searchParams.get("token");
  if (fromQuery) return fromQuery;

  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }

  return null;
}

export async function authorizeWebSocketConnection(request) {
  const token = tokenFromRequest(request);
  if (!token) {
    return { ok: false, statusCode: 401, body: "Missing token" };
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (error) {
    return { ok: false, statusCode: 401, body: "Invalid token" };
  }

  const url = new URL(
    request.url,
    `http://${request.headers.host || "localhost"}`,
  );

  // const docId = url.searchParams.get("documentId");
  const pathnames = url.pathname.split("/");
  if (pathnames.length < 2) {
    return { ok: false, statusCode: 400, body: "Missing docId" };
  }
  const docId = pathnames[1];

  if (!docId) {
    return { ok: false, statusCode: 400, body: "Missing docId" };
  }

  const membership = await getMembership(docId, payload.sub);

  if (!membership) {
    return { ok: false, statusCode: 403, body: "Forbidden" };
  }

  return {
    ok: true,
    user: {
      id: payload.sub,
      email: payload.email,
      fullName: payload.fullName,
    },
    docId,
    role: membership.role,
  };
}
