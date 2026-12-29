// The Navidrome plugin is published as GitHub Releases by
// .github/workflows/release-navidrome-plugin.yml (tags named navidrome-plugin-v<version>).
// The /plugin/navidrome page reads the newest one from GitHub's API.

export const NAVIDROME_PLUGIN_REPO = "Anson10124/LyricsDB";
export const NAVIDROME_PLUGIN_RELEASES_URL = `https://github.com/${NAVIDROME_PLUGIN_REPO}/releases`;

const TAG_PREFIX = "navidrome-plugin-v";
const ASSET_NAME = "lyricsdb.ndp";

export interface NavidromePluginRelease {
  version: string;
  downloadUrl: string;
  releaseUrl: string;
  publishedAt: Date;
}

interface GitHubRelease {
  tag_name: string;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  assets: { name: string; browser_download_url: string }[];
}

/** The newest published Navidrome plugin release, or null if there's none (or GitHub can't be reached) */
export async function getLatestNavidromePluginRelease(): Promise<NavidromePluginRelease | null> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${NAVIDROME_PLUGIN_REPO}/releases?per_page=30`,
      {
        headers: { Accept: "application/vnd.github+json" },
        next: { revalidate: 3600 },
      },
    );
    if (!res.ok) return null;

    const releases = (await res.json()) as GitHubRelease[];
    for (const release of releases) {
      if (release.draft || release.prerelease) continue;
      if (!release.tag_name.startsWith(TAG_PREFIX)) continue;
      const asset = release.assets.find((a) => a.name === ASSET_NAME);
      if (!asset || !release.published_at) continue;
      return {
        version: release.tag_name.slice(TAG_PREFIX.length),
        downloadUrl: asset.browser_download_url,
        releaseUrl: release.html_url,
        publishedAt: new Date(release.published_at),
      };
    }
    return null;
  } catch {
    return null;
  }
}
