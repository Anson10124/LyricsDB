// Regenerates the API reference pages in content/docs from openapi.json (which
// the API writes to apps/web when it starts in development). Fumadocs names
// its files after the operation IDs, so they're generated into a temporary
// folder and copied to the page each operation has in the docs.
import { mkdtemp, readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { generateFiles } from 'fumadocs-openapi';
import { createOpenAPI } from 'fumadocs-openapi/server';

const DOCS_DIR = './content/docs';

// Docs page (under content/docs) -> operation ID, with an optional shorter title
const PAGES = {
  'tracks/getTrack': { op: 'TracksController_getTrack', title: 'Get or synchronize a track' },
  'tracks/postTrack': { op: 'TracksController_postTrack', title: 'Get or synchronize a track (POST body)' },
  'tracks/getTrackById': { op: 'TracksController_getById' },
  'tracks/searchTracks': { op: 'TracksController_search' },
  'tracks/checkTracksExist': { op: 'TracksController_exists', title: 'Check which track IDs are stored' },
  'tracks/getNeighbors': { op: 'TracksController_getNeighbors' },
  'tracks/getPreview': { op: 'TracksController_getPreview' },
  'tracks/editTrack': { op: 'TracksController_edit' },
  'tracks/searchPlatform': { op: 'TracksController_searchPlatform' },
  'tracks/listLyricsCandidates': { op: 'TracksController_listLyricsCandidates' },
  'tracks/listVersions': { op: 'TracksController_listVersions' },
  'tracks/getVersion': { op: 'TracksController_getVersion' },
  'lyrics/getLyrics': { op: 'TracksController_getLyrics' },
  'lyrics/getLyricsById': { op: 'TracksController_getLyricsById' },
  'lyrics/getLyricsFuzzy': { op: 'TracksController_getLyricsFuzzy' },
  'lyrics/streamLyrics': { op: 'TracksController_streamLyrics' },
  'lyrics/listLayers': { op: 'TracksController_listLayers' },
  'lyrics/getLayer': { op: 'TracksController_getLayer' },
  'lyrics/matchAudio': { op: 'MatchController_match' },
  'artists/findArtist': { op: 'ArtistsController_findArtist' },
  'artists/getArtistById': { op: 'ArtistsController_getById' },
  'artists/listArtistTracks': { op: 'ArtistsController_listTracks' },
  'resolver/resolveByQuery': { op: 'ResolverController_resolveByQuery' },
  'resolver/resolveByBody': { op: 'ResolverController_resolveByBody' },
  'library/getStats': { op: 'StatsController_getStats' },
  'library/streamStats': { op: 'StatsController_streamStats' },
  'library/getActivityCount': { op: 'ActivityController_getCount' },
  'library/streamActivity': { op: 'ActivityController_streamActivity' },
  'system/getProviderMetrics': { op: 'SystemController_getProviderMetrics' },
  'system/getHealth': { op: 'AppController_getHealth' },
  'admin/verifyTrack': { op: 'TracksController_verify' },
  'admin/unverifyTrack': { op: 'TracksController_unverify' },
  'admin/listRevisions': { op: 'TracksController_listRevisions' },
  'admin/revertRevision': { op: 'TracksController_revert' },
};

async function main() {
  const tmp = await mkdtemp(join(tmpdir(), 'lyricsdb-openapi-'));
  try {
    await generateFiles({
      input: createOpenAPI({ input: ['./openapi.json'] }),
      output: tmp,
    });

    // Every route is served with and without /api; the [0] variant is the /api one
    const generated = new Set(await readdir(tmp));
    const used = new Set();
    for (const [page, { op, title }] of Object.entries(PAGES)) {
      const file = `${op}[0].mdx`;
      if (!generated.has(file)) {
        throw new Error(`openapi.json has no operation ${op} (for ${page})`);
      }
      used.add(op);
      let text = await readFile(join(tmp, file), 'utf8');
      if (title) text = text.replace(/^title: .*$/m, `title: ${title}`);
      const target = join(DOCS_DIR, `${page}.mdx`);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text);
    }

    const unmapped = [...generated]
      .filter((file) => file.endsWith('[0].mdx'))
      .map((file) => file.slice(0, -'[0].mdx'.length))
      .filter((op) => !used.has(op));
    if (unmapped.length) {
      console.log(`[OpenAPI] Operations without a docs page: ${unmapped.join(', ')}`);
    }
    console.log(`[OpenAPI] Wrote ${used.size} API reference pages.`);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[OpenAPI] Failed to generate files:', err);
  process.exit(1);
});
