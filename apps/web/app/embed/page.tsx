import type { Metadata } from "next";
import {
  EMBED_BACKGROUNDS,
  EMBED_PLATFORMS,
  type EmbedBackground,
  type EmbedPlatform,
} from "@repo/embed-protocol";
import { EmbedView } from "@/components/embed/embed-view";
import type { SongRequest } from "@/lib/embed/resolve-song";
import { parseLayerParam } from "@/lib/lyric-layers";

export const metadata: Metadata = {
  title: "Lyrics - LyricsDB",
  robots: { index: false, follow: false },
};

interface EmbedPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// Which LyricsDB client framed the player, passed on to the API's request counts
const CLIENT_TAG = /^extension(?:\/[0-9A-Za-z.+-]{1,32})?$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

// The song named in the URL: ?platform=apple&id=… or ?track=<LyricsDB UUID>
function requestFrom(
  params: Record<string, string | string[] | undefined>,
): SongRequest | null {
  const trackId = first(params.track)?.trim();
  if (trackId && UUID.test(trackId)) return { kind: "track", trackId };

  const platform = first(params.platform)?.trim().toLowerCase();
  const id = first(params.id)?.trim();
  if (
    platform &&
    id &&
    id.length <= 64 &&
    (EMBED_PLATFORMS as readonly string[]).includes(platform)
  ) {
    return { kind: "platform", platform: platform as EmbedPlatform, id };
  }
  return null;
}

export default async function EmbedPage({ searchParams }: EmbedPageProps) {
  const params = await searchParams;
  const bg = first(params.bg);
  const offset = Number(first(params.offset));
  const client = first(params.client)?.trim();

  return (
    <EmbedView
      initialRequest={requestFrom(params)}
      initialBackground={
        (EMBED_BACKGROUNDS as readonly string[]).includes(bg ?? "")
          ? (bg as EmbedBackground)
          : "cover"
      }
      initialOffsetMs={
        Number.isFinite(offset) ? Math.max(-10_000, Math.min(10_000, offset)) : 0
      }
      initialTranslation={parseLayerParam(first(params.translation))}
      initialPronunciation={parseLayerParam(first(params.pronunciation))}
      client={client && CLIENT_TAG.test(client) ? client : undefined}
    />
  );
}
