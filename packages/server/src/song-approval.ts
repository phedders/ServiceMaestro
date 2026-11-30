import type { PublicUser, SongApprovalMode } from "@sm/shared";
import { getAppSettings } from "./settings.js";
import { hasSongApprovalPermission } from "./users.js";

export interface SongApprovalSong {
  id: string;
  title: string;
  approved_by: string | null;
}

export type SongApprovalCheck =
  | { allowed: true }
  | {
      allowed: false;
      mode: Exclude<SongApprovalMode, "not-required">;
      song: {
        id: string;
        title: string;
        approvedBy: string | null;
      };
    };

export function checkSongApproval(
  user: PublicUser,
  song: SongApprovalSong,
  confirmUnapproved: boolean,
): SongApprovalCheck {
  if (hasSongApprovalPermission(user) || song.approved_by) return { allowed: true };
  const mode = getAppSettings().songApproval;
  if (mode === "not-required") return { allowed: true };
  if (mode === "warning" && confirmUnapproved) return { allowed: true };
  return {
    allowed: false,
    mode,
    song: {
      id: song.id,
      title: song.title,
      approvedBy: song.approved_by,
    },
  };
}

export function songApprovalErrorBody(
  check: Extract<SongApprovalCheck, { allowed: false }>,
) {
  return {
    error:
      check.mode === "required"
        ? "This song has not been approved. A user with song approval permission must approve it first."
        : "This song has not been approved. Add it to the set list anyway?",
    code: "song-not-approved",
    mode: check.mode,
    requiresConfirmation: check.mode === "warning",
    song: check.song,
  };
}
