import {
  ALL_MODULE_PERMISSIONS,
  defaultPermissionsForRole,
  defaultReadPermissionsForRole,
  emptyModulePermissions,
  mixerMaestroGrantsForUser,
  mixerMaestroGrantsSchema,
  type MixerMaestroGrants,
  type ModulePermissions,
  type PermissionModule,
  type PublicUser,
  type Role,
  type UserManagementEntry,
} from "@sm/shared";
import { db } from "./db.js";

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  role: Role;
  permissions_json: string | null;
  read_permissions_json: string | null;
  mixer_maestro_json: string | null;
  song_approval: number | null;
  must_change_password: number | null;
  created_at: string;
}

export function parseRole(value: unknown): Role {
  return value === "admin" ||
    value === "editor" ||
    value === "operator" ||
    value === "musician" ||
    value === "viewer"
    ? value
    : "viewer";
}

function normalizePermissionMap(
  value: unknown,
  role: Role,
  fallback: (role: Role) => ModulePermissions,
): ModulePermissions {
  if (role === "admin") return fallback("admin");
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return fallback(role);
  }
  const permissions = emptyModulePermissions();
  const stored = value as Record<string, unknown>;
  for (const module of ALL_MODULE_PERMISSIONS) {
    if (module === "videos" && !("videos" in stored)) {
      // Existing accounts predate the videos module; inherit their image access.
      permissions.videos = Boolean(stored.images);
    } else {
      permissions[module] = Boolean(stored[module]);
    }
  }
  return permissions;
}

export function normalizePermissions(value: unknown, role: Role): ModulePermissions {
  return normalizePermissionMap(value, role, defaultPermissionsForRole);
}

export function normalizeReadPermissions(value: unknown, role: Role): ModulePermissions {
  return normalizePermissionMap(value, role, defaultReadPermissionsForRole);
}

export function parseStoredPermissions(raw: string | null, role: Role): ModulePermissions {
  if (!raw) return defaultPermissionsForRole(role);
  try {
    return normalizePermissions(JSON.parse(raw) as unknown, role);
  } catch {
    return defaultPermissionsForRole(role);
  }
}

export function parseStoredReadPermissions(raw: string | null, role: Role): ModulePermissions {
  if (!raw) return defaultReadPermissionsForRole(role);
  try {
    return normalizeReadPermissions(JSON.parse(raw) as unknown, role);
  } catch {
    return defaultReadPermissionsForRole(role);
  }
}

export function parseStoredMixerMaestro(raw: string | null): MixerMaestroGrants | null {
  if (!raw) return null;
  try {
    const parsed = mixerMaestroGrantsSchema.safeParse(JSON.parse(raw) as unknown);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function serializeMixerMaestro(grants: MixerMaestroGrants | null): string | null {
  return grants ? JSON.stringify(grants) : null;
}

/** Write access only applies to modules the user can read. */
export function applyReadAccess(
  readPermissions: ModulePermissions,
  writePermissions: ModulePermissions,
): ModulePermissions {
  const permissions = { ...writePermissions };
  for (const module of ALL_MODULE_PERMISSIONS) {
    if (!readPermissions[module]) permissions[module] = false;
  }
  return permissions;
}

export function serializePermissions(permissions: ModulePermissions): string {
  return JSON.stringify(permissions);
}

export function mapUser(row: UserRow): PublicUser {
  const role = parseRole(row.role);
  const readPermissions = parseStoredReadPermissions(row.read_permissions_json, role);
  const permissions = applyReadAccess(
    readPermissions,
    parseStoredPermissions(row.permissions_json, role),
  );
  const mixerMaestroOverride =
    role === "admin" ? null : parseStoredMixerMaestro(row.mixer_maestro_json);
  return {
    id: row.id,
    username: row.username,
    role,
    permissions,
    readPermissions,
    songApproval: Boolean(row.song_approval),
    mustChangePassword: Boolean(row.must_change_password),
    mixerMaestro:
      mixerMaestroOverride ?? mixerMaestroGrantsForUser({ role, permissions }),
  };
}

export function getUserById(id: string): UserRow | null {
  return (
    (db
      .prepare(
        "SELECT id, username, password_hash, role, permissions_json, read_permissions_json, mixer_maestro_json, song_approval, must_change_password, created_at FROM users WHERE id = ?",
      )
      .get(id) as UserRow | undefined) ?? null
  );
}

export function getUserByUsername(username: string): UserRow | null {
  return (
    (db
      .prepare(
        "SELECT id, username, password_hash, role, permissions_json, read_permissions_json, mixer_maestro_json, song_approval, must_change_password, created_at FROM users WHERE username = ?",
      )
      .get(username) as UserRow | undefined) ?? null
  );
}

export function listUserManagementEntries(): UserManagementEntry[] {
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.role, u.permissions_json, u.read_permissions_json,
              u.mixer_maestro_json, u.song_approval, u.must_change_password, u.created_at,
              (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkey_count
       FROM users u
       WHERE u.id NOT LIKE 'musicians-token-%'
       ORDER BY u.username COLLATE NOCASE`,
    )
    .all() as Array<UserRow & { passkey_count: number }>;
  return rows.map((row) => {
    const user = mapUser(row);
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      permissions: user.permissions,
      readPermissions: user.readPermissions,
      songApproval: user.songApproval,
      mustChangePassword: user.mustChangePassword,
      mixerMaestro: user.mixerMaestro,
      mixerMaestroOverride:
        user.role === "admin" ? null : parseStoredMixerMaestro(row.mixer_maestro_json),
      passkeyCount: row.passkey_count,
      createdAt: row.created_at,
    };
  });
}

export function hasReadPermission(
  user: Pick<PublicUser, "role" | "readPermissions">,
  module: PermissionModule,
): boolean {
  return (
    user.role === "admin" ||
    user.readPermissions?.[module] === true
  );
}

export function hasPermission(
  user: Pick<PublicUser, "role" | "permissions" | "readPermissions">,
  module: PermissionModule,
): boolean {
  return user.role === "admin" || (
    hasReadPermission(user, module) && user.permissions[module] === true
  );
}

export function hasSongApprovalPermission(
  user: Pick<PublicUser, "role" | "songApproval">,
): boolean {
  return user.role === "admin" || user.songApproval === true;
}

export function adminCount(): number {
  return (db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get() as {
    count: number;
  }).count;
}
