// 83085 -> "01:23.085"
export function formatTime(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const minutes = Math.floor(safe / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

// Accepts "1:23.085", "01:23.08", "83.085" or "83"; null when unreadable
export function parseTime(value: string): number | null {
  const match = value.trim().match(/^(?:(\d{1,3}):)?(\d{1,4})(?:[.,](\d{1,3}))?$/);
  if (!match) return null;
  const minutes = Number(match[1] ?? 0);
  const seconds = Number(match[2]);
  const millis = Number((match[3] ?? "0").padEnd(3, "0"));
  if (match[1] !== undefined && seconds >= 60) return null;
  return minutes * 60000 + seconds * 1000 + millis;
}
