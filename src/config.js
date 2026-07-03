function int(value, fallback) {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  host: process.env.HOST || "0.0.0.0",
  port: int(process.env.PORT, 1234),
  databaseUrl: process.env.DATABASE_URL || "",
  redisUrl: process.env.REDIS_URL || "",
  jwtSecret: process.env.JWT_SECRET || "",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  smtpHost: process.env.SMTP_HOST || "",
  smtpPort: int(process.env.SMTP_PORT, 587),
  smtpUser: process.env.SMTP_USER || "",
  smtpPass: process.env.SMTP_PASS || "",
  mailFrom: process.env.MAIL_FROM || "no-reply@typewriter.local",
  docIdleMs: int(process.env.DOC_IDLE_MS, 300000),
  snapshotSaveDebounceMs: int(process.env.SNAPSHOT_SAVE_DEBOUNCE_MS, 1000),
  wsMaxPayloadBytes: int(process.env.WS_MAX_PAYLOAD_BYTES, 1024 * 1024),
};
