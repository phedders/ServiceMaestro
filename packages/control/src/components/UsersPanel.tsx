import { useEffect, useState } from "react";
import {
  MIXER_MAESTRO_APPS,
  MIXER_MAESTRO_GRANT_LEVELS,
  MODULE_PERMISSIONS,
  defaultPermissionsForRole,
  defaultReadPermissionsForRole,
  mixerMaestroGrantsForUser,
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
import { generateWordSeed } from "../word-seed";

interface UserDraft {
  username: string;
  role: Role;
  permissions: ModulePermissions;
  readPermissions: ModulePermissions;
  songApproval: boolean;
  mustChangePassword: boolean;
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
    mustChangePassword: user.mustChangePassword,
    mixerMaestroOverride: user.mixerMaestroOverride
      ? { ...user.mixerMaestroOverride }
      : null,
  };
}

function blankUserDraft(role: Role = "viewer"): UserDraft {
  return {
    username: "",
    role,
    permissions: defaultPermissionsForRole(role),
    readPermissions: defaultReadPermissionsForRole(role),
    songApproval: false,
    mustChangePassword: true,
    mixerMaestroOverride: null,
  };
}

function initialsFor(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed.slice(0, 2).toUpperCase() : "?";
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newUser, setNewUser] = useState<UserDraft>(() => blankUserDraft());
  const [newPassword, setNewPassword] = useState("");
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [userSearch, setUserSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [creatingBusy, setCreatingBusy] = useState(false);

  async function loadUsers(preferredId?: string | null) {
    setLoading(true);
    try {
      const result = await api.users();
      setUsers(result.users);
      setDrafts(
        Object.fromEntries(result.users.map((user) => [user.id, draftFromUser(user)])),
      );
      const nextSelected =
        (preferredId && result.users.some((user) => user.id === preferredId)
          ? preferredId
          : null) ??
        (selectedId && result.users.some((user) => user.id === selectedId)
          ? selectedId
          : null) ??
        result.users.find((user) => user.id === currentUser.id)?.id ??
        result.users[0]?.id ??
        null;
      setSelectedId(nextSelected);
      if (!nextSelected) setCreating(false);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not load users", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadUsers();
  }, []);

  const selectedUser = users.find((user) => user.id === selectedId) ?? null;
  const currentDraft = creating
    ? newUser
    : selectedId
      ? drafts[selectedId] ?? null
      : null;
  const busy = creating ? creatingBusy : selectedUser ? busyId === selectedUser.id : false;
  const filteredUsers = users.filter((user) => {
    const query = userSearch.trim().toLowerCase();
    if (!query) return true;
    return `${user.username} ${user.role}`.toLowerCase().includes(query);
  });

  function updateDraft(updater: (draft: UserDraft) => UserDraft) {
    if (creating) {
      setNewUser(updater);
      return;
    }
    if (!selectedId) return;
    setDrafts((current) => {
      const draft = current[selectedId];
      if (!draft) return current;
      return { ...current, [selectedId]: updater(draft) };
    });
  }

  function patchDraft(patch: Partial<UserDraft>) {
    updateDraft((draft) => ({ ...draft, ...patch }));
  }

  function changeRole(role: Role) {
    updateDraft((draft) => ({
      ...draft,
      role,
      permissions: defaultPermissionsForRole(role),
      readPermissions: defaultReadPermissionsForRole(role),
    }));
  }

  function toggleReadPermission(module: keyof ModulePermissions, checked: boolean) {
    updateDraft((draft) => ({
      ...draft,
      readPermissions: { ...draft.readPermissions, [module]: checked },
      permissions: checked
        ? draft.permissions
        : { ...draft.permissions, [module]: false },
    }));
  }

  function toggleWritePermission(module: keyof ModulePermissions, checked: boolean) {
    updateDraft((draft) => ({
      ...draft,
      permissions: { ...draft.permissions, [module]: checked },
    }));
  }

  function selectUser(id: string) {
    setCreating(false);
    setSelectedId(id);
    setNewPassword("");
  }

  function startNewUser() {
    setCreating(true);
    setSelectedId(null);
    setNewUser(blankUserDraft());
    setNewPassword(generateWordSeed());
    setUserSearch("");
  }

  function cancelNewUser() {
    setCreating(false);
    setNewPassword("");
    setSelectedId((current) => {
      if (current && users.some((user) => user.id === current)) return current;
      return users.find((user) => user.id === currentUser.id)?.id ?? users[0]?.id ?? null;
    });
  }

  async function createUser() {
    if (!newUser.username.trim() || newPassword.length < 8) {
      notify("Enter a username and a password of at least 8 characters", "error");
      return;
    }
    setCreatingBusy(true);
    try {
      const result = await api.createUser({
        username: newUser.username.trim(),
        password: newPassword,
        role: newUser.role,
        permissions: newUser.permissions,
        readPermissions: newUser.readPermissions,
        songApproval: newUser.songApproval,
        mustChangePassword: newUser.mustChangePassword,
        mixerMaestro: newUser.mixerMaestroOverride,
      });
      setCreating(false);
      setNewPassword("");
      setNewUser(blankUserDraft());
      await loadUsers(result.user.id);
      notify("User created");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not create user", "error");
    } finally {
      setCreatingBusy(false);
    }
  }

  async function saveUser() {
    if (!selectedUser || !currentDraft) return;
    setBusyId(selectedUser.id);
    try {
      await api.updateUser(selectedUser.id, {
        username: currentDraft.username.trim(),
        role: currentDraft.role,
        permissions: currentDraft.permissions,
        readPermissions: currentDraft.readPermissions,
        songApproval: currentDraft.songApproval,
        mustChangePassword: currentDraft.mustChangePassword,
        mixerMaestro: currentDraft.mixerMaestroOverride,
      });
      await loadUsers(selectedUser.id);
      notify(`Updated ${currentDraft.username}`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not update user", "error");
    } finally {
      setBusyId("");
    }
  }

  async function resetPassword() {
    if (!selectedUser) return;
    const password = passwords[selectedUser.id] ?? "";
    if (password.length < 8) {
      notify("Password must be at least 8 characters", "error");
      return;
    }
    setBusyId(selectedUser.id);
    try {
      await api.resetUserPassword(selectedUser.id, password);
      setPasswords((current) => ({ ...current, [selectedUser.id]: "" }));
      notify(`Password reset for ${selectedUser.username}`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not reset password", "error");
    } finally {
      setBusyId("");
    }
  }

  async function deleteUser() {
    if (!selectedUser) return;
    if (
      !confirm(
        `Delete user “${selectedUser.username}”? Their sessions and passkeys will be removed.`,
      )
    ) {
      return;
    }
    setBusyId(selectedUser.id);
    try {
      await api.deleteUser(selectedUser.id);
      setSelectedId(null);
      await loadUsers();
      notify("User deleted");
    } catch (error) {
      notify(error instanceof ApiError ? error.message : "Could not delete user", "error");
    } finally {
      setBusyId("");
    }
  }

  const baselineDraft = selectedUser ? draftFromUser(selectedUser) : null;
  const changes =
    selectedUser && currentDraft
      ? changeList([
          { label: "Username", before: baselineDraft!.username, after: currentDraft.username },
          { label: "Role", before: baselineDraft!.role, after: currentDraft.role },
          {
            label: "Mixer Maestro grants",
            before: baselineDraft!.mixerMaestroOverride,
            after: currentDraft.mixerMaestroOverride,
          },
          ...MODULE_PERMISSIONS.flatMap((module) => [
            {
              label: `${module.label} read access`,
              before: baselineDraft!.readPermissions[module.id],
              after: currentDraft.readPermissions[module.id],
            },
            {
              label: `${module.label} write access`,
              before: baselineDraft!.permissions[module.id],
              after: currentDraft.permissions[module.id],
            },
          ]),
          ...(currentDraft.role === "admin"
            ? []
            : [
                {
                  label: "Can approve songs",
                  before: baselineDraft!.songApproval,
                  after: currentDraft.songApproval,
                },
              ]),
          {
            label: "Require password change",
            before: baselineDraft!.mustChangePassword,
            after: currentDraft.mustChangePassword,
          },
        ])
      : [];

  return (
    <section className="panel users-panel">
      <div className="panel-heading">
        <div>
          <h2>Users and access</h2>
          <p className="muted">
            Admin-only. Select a local user to edit their role and permissions, or create a new
            user from a blank template.
          </p>
        </div>
        <button
          type="button"
          className="button primary"
          onClick={startNewUser}
          disabled={creating}
          title="Create a new local user"
        >
          + New user
        </button>
      </div>

      <div className="users-workspace">
        <aside className="user-picker" aria-label="User selector">
          <div className="user-picker-heading">
            <strong>Local users</strong>
            <span className="muted">{users.length}</span>
          </div>
          <input
            className="user-picker-search"
            value={userSearch}
            onChange={(event) => setUserSearch(event.target.value)}
            placeholder="Search users…"
            aria-label="Search users"
          />
          <div className="user-picker-list">
            {filteredUsers.map((user) => {
              const active = !creating && user.id === selectedId;
              return (
                <button
                  type="button"
                  key={user.id}
                  className={`user-picker-item ${active ? "active" : ""}`}
                  onClick={() => selectUser(user.id)}
                  title={`Edit ${user.username}`}
                >
                  <span className="user-picker-avatar" aria-hidden="true">
                    {initialsFor(user.username)}
                  </span>
                  <span className="user-picker-text">
                    <strong>{user.username}</strong>
                    <span>
                      {user.role}
                      {user.passkeyCount
                        ? ` · ${user.passkeyCount} passkey${user.passkeyCount === 1 ? "" : "s"}`
                        : ""}
                    </span>
                  </span>
                  {user.id === currentUser.id && <span className="user-picker-you">You</span>}
                </button>
              );
            })}
            {!filteredUsers.length && (
              <p className="muted user-picker-empty">No matching local users.</p>
            )}
          </div>
        </aside>

        <div className="user-settings">
          {loading ? (
            <p className="muted">Loading users…</p>
          ) : !currentDraft ? (
            <div className="user-settings-empty">
              <h3>Select a user</h3>
              <p className="muted">
                Choose a local user to edit their role, module permissions and Mixer Maestro grants.
              </p>
            </div>
          ) : (
            <>
              <div className="user-editor-heading">
                <div>
                  <h3>{creating ? "New user" : currentDraft.username || "User"}</h3>
                  <p className="muted">
                    {creating
                      ? "Blank local user template. Set a username, initial password and role."
                      : `${selectedUser?.role ?? currentDraft.role} · ${
                          selectedUser?.passkeyCount ?? 0
                        } passkey${(selectedUser?.passkeyCount ?? 0) === 1 ? "" : "s"}`}
                  </p>
                </div>
                <div className="button-row">
                  {creating ? (
                    <>
                      <button
                        type="button"
                        className="button ghost"
                        onClick={cancelNewUser}
                        disabled={busy}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="button primary"
                        onClick={() => void createUser()}
                        disabled={busy}
                      >
                        {busy ? "Creating…" : "Create user"}
                      </button>
                    </>
                  ) : (
                    <SaveButton
                      label="Save"
                      onClick={() => void saveUser()}
                      changes={changes}
                      disabled={busy}
                      disabledTitle="Saving…"
                      title="Save this user's role and module permissions"
                      className="button"
                      small
                    />
                  )}
                  {selectedUser && selectedUser.id !== currentUser.id && !creating && (
                    <button
                      type="button"
                      className="button ghost small danger-text"
                      onClick={() => void deleteUser()}
                      disabled={busy}
                      title="Delete this user and their passkeys"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>

              <div className="user-row-heading">
                <label>
                  Username
                  <input
                    value={currentDraft.username}
                    onChange={(event) => patchDraft({ username: event.target.value })}
                    autoComplete="off"
                  />
                </label>
                <label>
                  Role
                  <select
                    value={currentDraft.role}
                    onChange={(event) => changeRole(event.target.value as Role)}
                  >
                    {ROLE_OPTIONS.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {currentDraft.role === "admin" ? (
                <p className="hint">
                  Administrators always have full read and write access, can approve songs, and
                  always receive full Mixer Maestro grants.
                </p>
              ) : (
                <>
                  <PermissionChecks
                    readPermissions={currentDraft.readPermissions}
                    writePermissions={currentDraft.permissions}
                    onToggleRead={(module, checked) => toggleReadPermission(module, checked)}
                    onToggleWrite={(module, checked) => toggleWritePermission(module, checked)}
                  />
                  <label
                    className="checkbox permission-check song-approval-check"
                    title="Allow this user to tick the Approved field on songs and record themselves as the approver"
                  >
                    <input
                      type="checkbox"
                      checked={currentDraft.songApproval}
                      onChange={(event) => patchDraft({ songApproval: event.target.checked })}
                    />
                    Can approve songs
                  </label>
                  <MixerMaestroGrantsEditor
                    value={currentDraft.mixerMaestroOverride}
                    defaults={
                      selectedUser?.mixerMaestro ??
                      mixerMaestroGrantsForUser({
                        role: currentDraft.role,
                        permissions: defaultPermissionsForRole(currentDraft.role),
                      })
                    }
                    onChange={(mixerMaestroOverride) => patchDraft({ mixerMaestroOverride })}
                  />
                </>
              )}

              {creating ? (
                <div className="user-password-row user-seed-row">
                  <label>
                    Initial seed password
                    <input
                      type="text"
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                      className="user-seed-input"
                    />
                  </label>
                  <div className="button-row">
                    <button
                      type="button"
                      className="button ghost small"
                      onClick={() => setNewPassword(generateWordSeed())}
                      title="Generate a new four-word seed"
                    >
                      Regenerate
                    </button>
                    <button
                      type="button"
                      className="button ghost small"
                      onClick={() => {
                        navigator.clipboard?.writeText(newPassword);
                        notify("Seed password copied");
                      }}
                      disabled={!newPassword}
                      title="Copy the seed password"
                    >
                      Copy
                    </button>
                  </div>
                </div>
              ) : (
                <div className="user-password-row">
                  <label>
                    Reset password
                    <input
                      type="password"
                      value={passwords[selectedUser?.id ?? ""] ?? ""}
                      onChange={(event) =>
                        selectedUser &&
                        setPasswords((current) => ({
                          ...current,
                          [selectedUser.id]: event.target.value,
                        }))
                      }
                      autoComplete="new-password"
                      placeholder="At least 8 characters"
                    />
                  </label>
                  <button
                    type="button"
                    className="button ghost small"
                    onClick={() => void resetPassword()}
                    disabled={busy}
                    title={`Set a new password for ${selectedUser?.username ?? "this user"}`}
                  >
                    Set password
                  </button>
                </div>
              )}
              {creating && (
                <p className="hint">
                  Give this seed to the user. It is visible on screen until the user is created.
                </p>
              )}
              <label
                className="checkbox permission-check"
                title="The user must choose a new password before they can use the rest of Service Maestro"
              >
                <input
                  type="checkbox"
                  checked={currentDraft.mustChangePassword}
                  onChange={(event) =>
                    patchDraft({ mustChangePassword: event.target.checked })
                  }
                />
                Require password change on first use
              </label>
            </>
          )}
        </div>
      </div>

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
