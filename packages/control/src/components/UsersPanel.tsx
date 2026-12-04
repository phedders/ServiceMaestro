import { useEffect, useState } from "react";
import {
  MIXER_MAESTRO_APPS,
  MIXER_MAESTRO_GRANT_LEVELS,
  MODULE_PERMISSIONS,
  defaultPermissionsForRole,
  defaultReadPermissionsForRole,
  type MixerMaestroApp,
  type MixerMaestroGrantLevel,
  type MixerMaestroGrants,
  type ModulePermissions,
  type PublicUser,
  type Role,
  type UserManagementEntry,
} from "@sm/shared";
import { useAdapters } from "../adapters";
import { api, ApiError } from "../api";
import { SaveButton } from "./SaveButton";
import { changeList } from "../form-changes";

interface UserDraft {
  username: string;
  role: Role;
  permissions: ModulePermissions;
  readPermissions: ModulePermissions;
  songApproval: boolean;
  mixerMaestroOverride: MixerMaestroGrants | null;
}

const ROLE_OPTIONS: Role[] = ["admin", "editor", "operator", "musician", "viewer"];

const ROLE_SUMMARIES: Array<{
  role: Role;
  title: string;
  summary: string;
  access: string;
}> = [
  {
    role: "admin",
    title: "Admin",
    summary: "Full control",
    access:
      "Read and write access to every module, plus user management, MQTT, outputs and system settings. Admin access cannot be restricted.",
  },
  {
    role: "editor",
    title: "Editor",
    summary: "Content editor",
    access:
      "Read access to every module. Write access to all content modules except Settings by default. Good for staff who manage songs, set lists and media but not system configuration.",
  },
  {
    role: "operator",
    title: "Operator",
    summary: "Service operator",
    access:
      "Read access to every module. Write access to Set lists, Images and Live control by default. Good for running a service without changing the wider library.",
  },
  {
    role: "musician",
    title: "Musician",
    summary: "Read-only by default",
    access:
      "Read access to every module and no write access by default. Intended for the standalone /musicians view; individual modules can still be enabled above.",
  },
  {
    role: "viewer",
    title: "Viewer",
    summary: "Read-only by default",
    access:
      "Read access to every module and no write access by default. Can browse content and displays but cannot change library data or operate live output.",
  },
];

function draftFromUser(user: UserManagementEntry): UserDraft {
  return {
    username: user.username,
    role: user.role,
    permissions: { ...user.permissions },
    readPermissions: { ...user.readPermissions },
    songApproval: user.songApproval,
    mixerMaestroOverride: user.mixerMaestroOverride
      ? { ...user.mixerMaestroOverride }
      : null,
  };
}

export function UsersPanel({
  currentUser,
  notify,
}: {
  currentUser: PublicUser;
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const [users, setUsers] = useState<UserManagementEntry[]>([]);
  const [drafts, setDrafts] = useState<Record<string, UserDraft>>({});
  const [loading, setLoading] = useState(true);
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<Role>("viewer");
  const [newPermissions, setNewPermissions] = useState<ModulePermissions>(
    defaultPermissionsForRole("viewer"),
  );
  const [newReadPermissions, setNewReadPermissions] = useState<ModulePermissions>(
    defaultReadPermissionsForRole("viewer"),
  );
  const [newSongApproval, setNewSongApproval] = useState(false);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");
  const [creating, setCreating] = useState(false);

  async function loadUsers() {
    setLoading(true);
    try {
      const result = await api.users();
      setUsers(result.users);
      setDrafts(
        Object.fromEntries(result.users.map((user) => [user.id, draftFromUser(user)])),
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not load users", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadUsers();
  }, []);

  function patchDraft(id: string, patch: Partial<UserDraft>) {
    setDrafts((current) => ({
      ...current,
      [id]: { ...current[id], ...patch },
    }));
  }

  function changeRole(id: string, role: Role) {
    patchDraft(id, {
      role,
      permissions: defaultPermissionsForRole(role),
      readPermissions: defaultReadPermissionsForRole(role),
    });
  }

  function toggleReadPermission(
    id: string,
    module: keyof ModulePermissions,
    checked: boolean,
  ) {
    setDrafts((current) => ({
      ...current,
      [id]: {
        ...current[id],
        readPermissions: { ...current[id].readPermissions, [module]: checked },
        permissions: checked
          ? current[id].permissions
          : { ...current[id].permissions, [module]: false },
      },
    }));
  }

  function toggleWritePermission(
    id: string,
    module: keyof ModulePermissions,
    checked: boolean,
  ) {
    setDrafts((current) => ({
      ...current,
      [id]: {
        ...current[id],
        permissions: { ...current[id].permissions, [module]: checked },
      },
    }));
  }

  async function createUser() {
    if (!newUsername.trim() || newPassword.length < 8) {
      notify("Enter a username and a password of at least 8 characters", "error");
      return;
    }
    setCreating(true);
    try {
      await api.createUser({
        username: newUsername.trim(),
        password: newPassword,
        role: newRole,
        permissions: newPermissions,
        readPermissions: newReadPermissions,
        songApproval: newSongApproval,
      });
      setNewUsername("");
      setNewPassword("");
      setNewRole("viewer");
      setNewPermissions(defaultPermissionsForRole("viewer"));
      setNewReadPermissions(defaultReadPermissionsForRole("viewer"));
      setNewSongApproval(false);
      await loadUsers();
      notify("User created");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not create user", "error");
    } finally {
      setCreating(false);
    }
  }

  async function saveUser(user: UserManagementEntry) {
    const draft = drafts[user.id];
    if (!draft) return;
    setBusyId(user.id);
    try {
      await api.updateUser(user.id, {
        username: draft.username.trim(),
        role: draft.role,
        permissions: draft.permissions,
        readPermissions: draft.readPermissions,
        songApproval: draft.songApproval,
        mixerMaestro: draft.mixerMaestroOverride,
      });
      await loadUsers();
      notify(`Updated ${draft.username}`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not update user", "error");
    } finally {
      setBusyId("");
    }
  }

  async function resetPassword(user: UserManagementEntry) {
    const password = passwords[user.id] ?? "";
    if (password.length < 8) {
      notify("Password must be at least 8 characters", "error");
      return;
    }
    setBusyId(user.id);
    try {
      await api.resetUserPassword(user.id, password);
      setPasswords((current) => ({ ...current, [user.id]: "" }));
      notify(`Password reset for ${user.username}`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not reset password", "error");
    } finally {
      setBusyId("");
    }
  }

  async function deleteUser(user: UserManagementEntry) {
    if (!confirm(`Delete user “${user.username}”? Their sessions and passkeys will be removed.`)) {
      return;
    }
    setBusyId(user.id);
    try {
      await api.deleteUser(user.id);
      await loadUsers();
      notify("User deleted");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not delete user", "error");
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="panel users-panel">
      <div className="panel-heading">
        <div>
          <h2>Users and access</h2>
          <p className="muted">
            Admin-only. Read access controls which modules and pages a user can see. Write access
            controls what they may change or operate, and is only available for modules they can
            read.
          </p>
        </div>
        <span className="muted">{users.length} users</span>
      </div>

      <div className="user-create-grid">
        <label>
          Username
          <input
            value={newUsername}
            onChange={(event) => setNewUsername(event.target.value)}
            autoComplete="off"
          />
        </label>
        <label>
          Initial password
          <input
            type="password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            autoComplete="new-password"
            placeholder="At least 8 characters"
          />
        </label>
        <label>
          Role
          <select value={newRole} onChange={(event) => {
            const role = event.target.value as Role;
            setNewRole(role);
            setNewPermissions(defaultPermissionsForRole(role));
            setNewReadPermissions(defaultReadPermissionsForRole(role));
          }}>
            {ROLE_OPTIONS.map((role) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
        </label>
        <button
          className="button primary"
          onClick={createUser}
          disabled={creating}
          title="Create a new user account"
        >
          {creating ? "Creating…" : "Add user"}
        </button>
      </div>
      {newRole !== "admin" && (
        <>
          <PermissionChecks
            readPermissions={newReadPermissions}
            writePermissions={newPermissions}
            onToggleRead={(module, checked) => {
              setNewReadPermissions((current) => ({ ...current, [module]: checked }));
              if (!checked) {
                setNewPermissions((current) => ({ ...current, [module]: false }));
              }
            }}
            onToggleWrite={(module, checked) =>
              setNewPermissions((current) => ({ ...current, [module]: checked }))
            }
          />
          <label
            className="checkbox permission-check song-approval-check"
            title="Allow this user to tick the Approved field on songs and record themselves as the approver"
          >
            <input
              type="checkbox"
              checked={newSongApproval}
              onChange={(event) => setNewSongApproval(event.target.checked)}
            />
            Can approve songs
          </label>
        </>
      )}

      {loading ? (
        <p className="muted">Loading users…</p>
      ) : (
        <div className="user-list">
          {users.map((user) => {
            const draft = drafts[user.id] ?? draftFromUser(user);
            const baseline = draftFromUser(user);
            const changes = changeList([
              {
                label: "Username",
                before: baseline.username,
                after: draft.username,
              },
              { label: "Role", before: baseline.role, after: draft.role },
              {
                label: "Mixer Maestro grants",
                before: baseline.mixerMaestroOverride,
                after: draft.mixerMaestroOverride,
              },
              ...MODULE_PERMISSIONS.flatMap((module) => [
                {
                  label: `${module.label} read access`,
                  before: baseline.readPermissions[module.id],
                  after: draft.readPermissions[module.id],
                },
                {
                  label: `${module.label} write access`,
                  before: baseline.permissions[module.id],
                  after: draft.permissions[module.id],
                },
              ]),
              ...(draft.role === "admin"
                ? []
                : [
                    {
                      label: "Can approve songs",
                      before: baseline.songApproval,
                      after: draft.songApproval,
                    },
                  ]),
            ]);
            const busy = busyId === user.id;
            return (
              <article key={user.id} className="user-row">
                <div className="user-row-heading">
                  <label>
                    Username
                    <input
                      value={draft.username}
                      onChange={(event) => patchDraft(user.id, { username: event.target.value })}
                    />
                  </label>
                  <label>
                    Role
                    <select
                      value={draft.role}
                      onChange={(event) => changeRole(user.id, event.target.value as Role)}
                    >
                      {ROLE_OPTIONS.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span className="muted">
                    {user.passkeyCount} passkey{user.passkeyCount === 1 ? "" : "s"}
                  </span>
                  <div className="button-row">
                    <SaveButton
                      label="Save"
                      onClick={() => saveUser(user)}
                      changes={changes}
                      disabled={busy}
                      disabledTitle="Saving…"
                      title="Save this user's role and module permissions"
                      className="button"
                      small
                    />
                    {user.id !== currentUser.id && (
                      <button
                        className="button ghost small danger-text"
                        onClick={() => deleteUser(user)}
                        disabled={busy}
                        title="Delete this user and their passkeys"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>

                {draft.role === "admin" ? (
                  <p className="hint">
                    Administrators always have full read and write access, can approve songs, and
                    always receive full Mixer Maestro grants.
                  </p>
                ) : (
                  <>
                    <PermissionChecks
                      readPermissions={draft.readPermissions}
                      writePermissions={draft.permissions}
                      onToggleRead={(module, checked) =>
                        toggleReadPermission(user.id, module, checked)
                      }
                      onToggleWrite={(module, checked) =>
                        toggleWritePermission(user.id, module, checked)
                      }
                    />
                    <label
                      className="checkbox permission-check song-approval-check"
                      title="Allow this user to tick the Approved field on songs and record themselves as the approver"
                    >
                      <input
                        type="checkbox"
                        checked={draft.songApproval}
                        onChange={(event) =>
                          patchDraft(user.id, { songApproval: event.target.checked })
                        }
                      />
                      Can approve songs
                    </label>
                    <MixerMaestroGrantsEditor
                      value={draft.mixerMaestroOverride}
                      defaults={user.mixerMaestro}
                      onChange={(mixerMaestroOverride) =>
                        patchDraft(user.id, { mixerMaestroOverride })
                      }
                    />
                  </>
                )}

                <div className="user-password-row">
                  <label>
                    Reset password
                    <input
                      type="password"
                      value={passwords[user.id] ?? ""}
                      onChange={(event) =>
                        setPasswords((current) => ({
                          ...current,
                          [user.id]: event.target.value,
                        }))
                      }
                      autoComplete="new-password"
                      placeholder="At least 8 characters"
                    />
                  </label>
                  <button
                    className="button ghost small"
                    onClick={() => resetPassword(user)}
                    disabled={busy}
                    title={`Set a new password for ${user.username}`}
                  >
                    Set password
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <section className="users-role-summary">
        <div>
          <h3>Role summary</h3>
          <p className="hint">
            Roles are presets for the module toggles above. Changing a role resets both read and
            write toggles to that role's defaults; adjust individual modules afterwards and press
            Save. Read access hides modules and their pages from the user. Write access is only
            available for modules the user can read; turning read off also turns write off.
            Administrators always have full read and write access and can approve songs.
            Song approval is a separate permission and is not granted by a role. An affected user
            should refresh their control window after a permission change.
          </p>
        </div>
        <div className="role-summary-grid">
          {ROLE_SUMMARIES.map((entry) => (
            <article key={entry.role} className="role-summary-card">
              <div>
                <strong>{entry.title}</strong>
                <span>{entry.summary}</span>
              </div>
              <p>{entry.access}</p>
            </article>
          ))}
        </div>
      </section>
    </section>
  );
}

const MIXER_APP_LABELS: Record<MixerMaestroApp, string> = {
  main: "Main",
  flows: "Flows",
  mixer: "Mixer",
  proxy: "Proxy",
  surfaces: "Surfaces",
};

function MixerMaestroGrantsEditor({
  value,
  defaults,
  onChange,
}: {
  value: MixerMaestroGrants | null;
  defaults: MixerMaestroGrants;
  onChange: (value: MixerMaestroGrants | null) => void;
}) {
  return (
    <div className="mixer-grants-editor">
      <label
        className="checkbox"
        title="Override the Mixer Maestro grants normally derived from this user's role and permissions"
      >
        <input
          type="checkbox"
          checked={value !== null}
          onChange={(event) => onChange(event.target.checked ? { ...defaults } : null)}
        />
        Override Mixer Maestro grants
      </label>
      {value ? (
        <div className="mixer-grants-grid">
          {MIXER_MAESTRO_APPS.map((app) => (
            <label key={app}>
              {MIXER_APP_LABELS[app]}
              <select
                value={value[app]}
                onChange={(event) =>
                  onChange({
                    ...value,
                    [app]: event.target.value as MixerMaestroGrantLevel,
                  })
                }
              >
                {MIXER_MAESTRO_GRANT_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {level}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      ) : (
        <span className="hint">
          Role defaults:{" "}
          {MIXER_MAESTRO_APPS.map(
            (app) => `${MIXER_APP_LABELS[app]} ${defaults[app]}`,
          ).join(" · ")}
        </span>
      )}
    </div>
  );
}

function PermissionChecks({
  readPermissions,
  writePermissions,
  onToggleRead,
  onToggleWrite,
}: {
  readPermissions: ModulePermissions;
  writePermissions: ModulePermissions;
  onToggleRead: (module: keyof ModulePermissions, checked: boolean) => void;
  onToggleWrite: (module: keyof ModulePermissions, checked: boolean) => void;
}) {
  const { churchSuiteEnabled } = useAdapters();
  const modules = MODULE_PERMISSIONS.filter(
    (module) => module.id !== "churchsuite" || churchSuiteEnabled,
  );
  return (
    <div className="permission-rows">
      <div className="permission-row">
        <span className="permission-row-label">Read access</span>
        <div className="permission-grid">
          {modules.map((module) => (
            <label
              key={module.id}
              className="permission-check"
              title={`Show ${module.label}: ${module.description}`}
            >
              <input
                type="checkbox"
                checked={Boolean(readPermissions[module.id])}
                onChange={(event) => onToggleRead(module.id, event.target.checked)}
              />
              <span>{module.label}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="permission-row">
        <span className="permission-row-label">Write access</span>
        <div className="permission-grid">
          {modules.map((module) => {
            const readOnly = "readOnly" in module && module.readOnly === true;
            if (readOnly) {
              return (
                <span
                  key={module.id}
                  className="permission-check read-only-chip"
                  title={`${module.label} is a read-only module`}
                  aria-disabled="true"
                >
                  <input
                    type="checkbox"
                    className="permission-check-placeholder"
                    disabled
                    aria-hidden="true"
                    tabIndex={-1}
                  />
                  {module.label}
                </span>
              );
            }
            const readable = Boolean(readPermissions[module.id]);
            return (
              <label
                key={module.id}
                className={`permission-check ${readable ? "" : "disabled"}`}
                title={
                  readable
                    ? `Allow changes to ${module.label}: ${module.description}`
                    : `Read access to ${module.label} is required before write access can be enabled`
                }
              >
                <input
                  type="checkbox"
                  checked={readable && Boolean(writePermissions[module.id])}
                  disabled={!readable}
                  onChange={(event) => onToggleWrite(module.id, event.target.checked)}
                />
                <span>{module.label}</span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}
