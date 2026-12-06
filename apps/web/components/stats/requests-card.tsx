import type { LibraryRequestStats } from "@repo/types";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatPercent, REQUEST_CLIENTS } from "./stats-format";
import { AnimatedCount, AnimatedPercent } from "./animated-value";

export function RequestsCard({ requests }: { requests: LibraryRequestStats }) {
  const { total, clients } = requests;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Requests</CardTitle>
        <CardDescription>API requests served, by where they came from</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-8">
        <div className="flex shrink-0 flex-col gap-1">
          <span className="text-xs text-muted-foreground">Total requests</span>
          <span className="font-heading text-3xl font-semibold tabular-nums tracking-tight">
            <AnimatedCount value={total} />
          </span>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div
            className="flex h-3 gap-[2px] overflow-hidden rounded-full bg-muted"
            role="img"
            aria-label={clients
              .map((c) => `${REQUEST_CLIENTS[c.client].label} ${formatPercent(c.count, total)}`)
              .join(", ")}
          >
            {clients.map((c) =>
              c.count > 0 ? (
                <span
                  key={c.client}
                  className="h-full transition-[flex-grow] duration-700 ease-out motion-reduce:transition-none"
                  style={{ flexGrow: c.count, background: REQUEST_CLIENTS[c.client].color }}
                />
              ) : null,
            )}
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-1.5 text-sm">
            {clients.map((c) => (
              <li key={c.client} className="flex items-center gap-1.5">
                <span
                  className="size-2.5 rounded-[3px]"
                  style={{ background: REQUEST_CLIENTS[c.client].color }}
                />
                <span>{REQUEST_CLIENTS[c.client].label}</span>
                <span className="font-medium tabular-nums">
                  <AnimatedPercent part={c.count} whole={total} />
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  <AnimatedCount value={c.count} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
