import { ApiError } from "./api";

interface SongApprovalDetails {
  mode?: string;
  song?: {
    title?: string;
  };
}

/**
 * The server returns a confirmable 409 when the approval policy is "warning".
 * Callers can retry with confirmUnapprovedSong after the operator accepts.
 */
export function songApprovalPrompt(error: unknown): "retry" | "cancelled" | null {
  if (!(error instanceof ApiError) || error.code !== "song-not-approved") {
    return null;
  }
  const details = error.details as SongApprovalDetails | null | undefined;
  if (details?.mode !== "warning") return null;
  const title = details.song?.title?.trim();
  const message = title
    ? `“${title}” has not been approved by a song reviewer.\n\nAdd it to the set list anyway?`
    : "This song has not been approved by a song reviewer.\n\nAdd it to the set list anyway?";
  return window.confirm(message) ? "retry" : "cancelled";
}
