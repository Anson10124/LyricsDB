// The browser extension is published as GitHub Releases by
// .github/workflows/release-extension.yml (tags named extension-v<version>).
// The /plugin/browser page reads the newest one from GitHub's API.

export const EXTENSION_REPO = "Anson10124/LyricsDB";
export const EXTENSION_RELEASES_URL = `https://github.com/${EXTENSION_REPO}/releases`;

const TAG_PREFIX = "extension-v";
const ASSET_NAME = "lyricsdb-extension-chrome.zip";

export interface ExtensionRelease {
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

/** The newest published extension release, or null if there's none (or GitHub can't be reached) */
export async function getLatestExtensionRelease(): Promise<ExtensionRelease | null> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${EXTENSION_REPO}/releases?per_page=30`,
      {
        headers: { Accept: "application/vnd.github+json" },
        // GitHub allows 60 unauthenticated requests an hour; one an hour is plenty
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
