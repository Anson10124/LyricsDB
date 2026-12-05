import { toast } from "sonner";

// A newly added track as the live streams send it. Older payloads may carry
// an artists array instead of the joined artist string.
export interface NewTrackToastTrack {
  id?: string;
  title?: string;
  artist?: string;
  artists?: string[];
}

/**
 * The "New Track Available" toast shown when a track is added to the library,
 * with a View button when the track has an ID. Shared by the home page and the
 * stats page so both read the same.
 */
export function showNewTrackToast(
  track: NewTrackToastTrack,
  onView?: (trackId: string) => void,
): void {
  const title = track.title || "Unknown Track";
  const artist =
    track.artist ||
    (Array.isArray(track.artists) ? track.artists.join(", ") : "Unknown Artist");

  const trackId = track.id;
  const action =
    trackId && onView
      ? { label: "View", onClick: () => onView(trackId) }
      : undefined;

  toast.success("New Track Available", {
    description: `${title} • ${artist}`,
    action,
  });
}
