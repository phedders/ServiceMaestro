import { randomBytes, randomUUID } from "node:crypto";
import { emptyModulePermissions, type MusiciansLoginToken, type PublicUser } from "@sm/shared";
import { db } from "./db.js";
import { hashPassword } from "./password.js";
import { getUserById, mapUser } from "./users.js";

export interface MusiciansTokenRow {
  id: string;
  token: string;
  label: string | null;
  user_id: string;
  base_url: string | null;
  created_by: string | null;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  created_by_username?: string | null;
}

function now(): string {
  return new Date().toISOString();
}

function mapToken(row: MusiciansTokenRow): MusiciansLoginToken {
  return {
    id: row.id,
    label: row.label,
    token: row.token,
    baseUrl: row.base_url,
    path: `/auth/musicians?token=${encodeURIComponent(row.token)}`,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    createdBy: row.created_by_username ?? null,
  };
}

function removeTokenUser(userId: string): void {
  db.prepare("DELETE FROM users WHERE id = ?").run(userId);
}

function purgeExpiredTokens(): void {
  const expired = db
    .prepare(
      "SELECT user_id FROM musicians_login_tokens WHERE expires_at IS NOT NULL AND expires_at <= ?",
    )
    .all(now()) as Array<{ user_id: string }>;
  if (!expired.length) return;
  const remove = db.transaction(() => {
    for (const row of expired) removeTokenUser(row.user_id);
  });
  remove();
}

function createTokenUser(tokenId: string): string {
  const userId = `musicians-token-${tokenId}`;
  const username = `musicians-${tokenId.replace(/-/g, "").slice(0, 10)}`;
  const readPermissions = emptyModulePermissions();
  readPermissions.songs = true;
  readPermissions.setlists = true;
  const writePermissions = emptyModulePermissions();
  const createdAt = now();
  db.prepare(
    `INSERT INTO users
       (id, username, password_hash, role, permissions_json, read_permissions_json,
        mixer_maestro_json, song_approval, must_change_password, created_at)
     VALUES (?, ?, ?, 'musician', ?, ?, NULL, 0, 0, ?)`,
  ).run(
    userId,
    username,
    hashPassword(randomBytes(32).toString("hex")),
    JSON.stringify(writePermissions),
    JSON.stringify(readPermissions),
    createdAt,
  );
  return userId;
}

export function listMusiciansLoginTokens(): MusiciansLoginToken[] {
  purgeExpiredTokens();
  const rows = db
    .prepare(
      `SELECT t.id, t.token, t.label, t.user_id, t.base_url, t.created_by, t.created_at,
              t.expires_at, t.last_used_at, u.username AS created_by_username
       FROM musicians_login_tokens t
       LEFT JOIN users u ON u.id = t.created_by
       ORDER BY t.created_at DESC`,
    )
    .all() as MusiciansTokenRow[];
  return rows.map(mapToken);
}

export function createMusiciansLoginToken(
  input: { label?: string | null; baseUrl?: string | null; expiresInDays?: number | null },
  createdBy: string | null,
): MusiciansLoginToken {
  purgeExpiredTokens();
  const id = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const createdAt = now();
  const expiresAt =
    input.expiresInDays == null
      ? null
      : new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000).toISOString();
  const label = input.label?.trim() || null;
  const baseUrl = input.baseUrl?.trim().replace(/\/+$/, "") || null;
  const create = db.transaction(() => {
    const userId = createTokenUser(id);
    db.prepare(
      `INSERT INTO musicians_login_tokens
         (id, token, label, user_id, base_url, created_by, created_at, expires_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    ).run(id, token, label, userId, baseUrl, createdBy, createdAt, expiresAt);
  });
  create();
  return {
    id,
    label,
    token,
    baseUrl,
    path: `/auth/musicians?token=${encodeURIComponent(token)}`,
    createdAt,
    expiresAt,
    lastUsedAt: null,
    createdBy:
      (
        db.prepare("SELECT username FROM users WHERE id = ?").get(createdBy) as
          | { username: string }
          | undefined
      )?.username ?? null,
  };
}

export function revokeMusiciansLoginToken(id: string): boolean {
  const row = db
    .prepare("SELECT user_id FROM musicians_login_tokens WHERE id = ?")
    .get(id) as { user_id: string } | undefined;
  if (!row) return false;
  const remove = db.transaction(() => {
    db.prepare("DELETE FROM musicians_login_tokens WHERE id = ?").run(id);
    removeTokenUser(row.user_id);
  });
  remove();
  return true;
}

export function authenticateMusiciansLoginToken(
  token: string,
): { user: PublicUser; expiresAt: Date | null; label: string | null } | null {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT id, token, label, user_id, base_url, created_by, created_at, expires_at, last_used_at
       FROM musicians_login_tokens WHERE token = ?`,
    )
    .get(token) as MusiciansTokenRow | undefined;
  if (!row) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    revokeMusiciansLoginToken(row.id);
    return null;
  }
  const userRow = getUserById(row.user_id);
  if (!userRow) {
    db.prepare("DELETE FROM musicians_login_tokens WHERE id = ?").run(row.id);
    return null;
  }
  db.prepare("UPDATE musicians_login_tokens SET last_used_at = ? WHERE id = ?").run(
    now(),
    row.id,
  );
  return {
    user: mapUser(userRow),
    expiresAt: row.expires_at ? new Date(row.expires_at) : null,
    label: row.label,
  };
}
