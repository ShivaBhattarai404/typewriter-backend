import { verifyAccessToken } from "./tokens.js";

function getBearerToken(header) {
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (!scheme || !token) return null;
  if (scheme.toLowerCase() !== "bearer") return null;
  return token.trim();
}

export function authenticateHttpRequest(req, _res, next) {
  const token =
    req.cookies?.access_token ||
    getBearerToken(req.headers.authorization) ||
    req.query?.token ||
    null;
  if (!token) {
    req.user = null;
    return next();
  }
  try {
    const payload = verifyAccessToken(token);
    req.user = {
      id: payload.sub,
      email: payload.email,
      fullName: payload.fullName,
    };
  } catch {
    req.user = null;
  }

  next();
}

export function requireUser(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}
