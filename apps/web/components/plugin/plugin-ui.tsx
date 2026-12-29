import type { ReactNode } from "react";
import Link from "next/link";
import {
  Download,
  ExternalLink,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface PluginReleaseInfo {
  version: string;
  downloadUrl: string;
  releaseUrl: string;
  releasedOn: string;
}

export const releasedOn = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

export function toPluginReleaseInfo(
  release: {
    version: string;
    downloadUrl: string;
    releaseUrl: string;
    publishedAt: Date;
  } | null,
): PluginReleaseInfo | null {
  if (!release) return null;
  return {
    version: release.version,
    downloadUrl: release.downloadUrl,
    releaseUrl: release.releaseUrl,
    releasedOn: releasedOn.format(release.publishedAt),
  };
}

export function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-md bg-white/8 px-1.5 py-0.5 font-mono text-[0.85em] text-foreground">
      {children}
    </code>
  );
}

export function PluginSwitcher({
  current,
}: {
  current: "browser" | "navidrome";
}) {
  const items = [
    { key: "browser", href: "/plugin/browser", label: "Browser extension" },
    { key: "navidrome", href: "/plugin/navidrome", label: "Navidrome" },
  ] as const;

  return (
    <nav aria-label="Plugins" className="flex flex-wrap gap-2">
      {items.map((item) => {
        const active = item.key === current;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-xs font-bold ring-1 ring-white/8 transition-colors",
              active
                ? "bg-primary text-primary-foreground"
                : "bg-card text-foreground/80 hover:text-foreground",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function FeatureGrid({
  features,
}: {
  features: { title: string; body: string; Icon: LucideIcon; accent: string }[];
}) {
  return (
    <section className="grid gap-3 sm:grid-cols-2">
      {features.map((feature) => (
        <Card key={feature.title} className="gap-2 px-5">
          <span
            className="flex size-10 items-center justify-center rounded-full"
            style={{
              color: `var(--allo-${feature.accent})`,
              backgroundColor: `color-mix(in oklab, var(--allo-${feature.accent}) 15%, transparent)`,
            }}
          >
            <feature.Icon className="size-5" strokeWidth={2.5} />
          </span>
          <h2 className="text-base font-bold">{feature.title}</h2>
          <p className="text-muted-foreground">{feature.body}</p>
        </Card>
      ))}
    </section>
  );
}

export function DownloadBlock({
  release,
  downloadLabel,
  meta,
  releasesUrl,
}: {
  release: PluginReleaseInfo | null;
  downloadLabel: string;
  meta: string;
  releasesUrl: string;
}) {
  if (!release) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex h-14 items-center gap-2.5 rounded-full bg-card px-7 text-base font-bold text-muted-foreground ring-1 ring-white/8">
          <Download className="size-4" />
          Coming soon
        </span>
        <a
          href={releasesUrl}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          Check releases on GitHub
          <ExternalLink className="size-3" />
        </a>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <a
          href={release.downloadUrl}
          className="rond-hover inline-flex h-14 items-center gap-2.5 rounded-full bg-primary px-7 text-base font-bold text-primary-foreground shadow-lg shadow-black/30 hover:brightness-105 active:scale-95"
        >
          <Download className="size-5" strokeWidth={2.5} />
          {downloadLabel}
        </a>
        <span className="text-sm text-muted-foreground">
          Version {release.version} - released {release.releasedOn} - {meta}
        </span>
      </div>
      <a
        href={release.releaseUrl}
        className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ShieldCheck className="size-3.5" />
        Built on GitHub from the public source - view release
        <ExternalLink className="size-3" />
      </a>
    </div>
  );
}

export function InstallSteps({ steps }: { steps: ReactNode[] }) {
  return (
    <Card className="px-4">
      <ol className="flex flex-col gap-3">
        {steps.map((step, i) => (
          <li key={i} className="flex gap-3">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-black text-primary-foreground">
              {i + 1}
            </span>
            <span className="pt-1 leading-relaxed">{step}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

export function Attestation({
  fileLabel,
  command,
}: {
  fileLabel: string;
  command: string;
}) {
  return (
    <div className="flex gap-3 rounded-(--site-card-r) bg-card p-5 text-sm ring-1 ring-white/6">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-allo-green" strokeWidth={2.5} />
      <div className="flex min-w-0 flex-col gap-2 text-muted-foreground">
        <p>
          <span className="font-medium text-foreground">
            Check where the {fileLabel} came from.
          </span>{" "}
          Every release is built by GitHub Actions from this
          repository&apos;s source and signed with a build provenance
          attestation. With the{" "}
          <a
            href="https://cli.github.com"
            className="underline underline-offset-2 hover:text-foreground"
          >
            GitHub CLI
          </a>{" "}
          installed, run:
        </p>
        <pre className="overflow-x-auto rounded-(--site-row-r) bg-background px-4 py-3 font-mono text-xs text-foreground">
          {command}
        </pre>
      </div>
    </div>
  );
}
