import { useState } from "react";
import type { PublicUser } from "@sm/shared";
import { api, ApiError } from "../api";

export function ForcedPasswordChange({
  user,
  onChanged,
  onLogout,
  notify,
}: {
  user: PublicUser;
  onChanged: (user: PublicUser) => void;
  onLogout: () => Promise<void>;
  notify: (text: string, kind?: "info" | "error") => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (newPassword.length < 8) {
      setError("The new password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmation) {
      setError("The new passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.changePassword(currentPassword, newPassword);
      onChanged({ ...user, mustChangePassword: false });
      notify("Password changed");
    } catch (problem) {
      setError(
        problem instanceof ApiError
          ? problem.message
          : "Could not change the password.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="forced-password-page">
      <section className="panel forced-password-card">
        <h1>Choose a new password</h1>
        <p className="muted">
          {user.username}, your account was created with a temporary seed password. Choose a
          personal password before continuing.
        </p>
        <form onSubmit={submit} className="forced-password-form">
          <label>
            Current seed password
            <input
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              autoComplete="current-password"
              autoFocus
              required
            />
          </label>
          <label>
            New password
            <input
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              required
            />
          </label>
          <label>
            Repeat new password
            <input
              type="password"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="new-password"
              required
            />
          </label>
          {error && <p className="banner error">{error}</p>}
          <div className="button-row">
            <button type="submit" className="button primary" disabled={busy}>
              {busy ? "Changing…" : "Change password"}
            </button>
            <button
              type="button"
              className="button ghost"
              onClick={() => void onLogout()}
              disabled={busy}
            >
              Sign out
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
