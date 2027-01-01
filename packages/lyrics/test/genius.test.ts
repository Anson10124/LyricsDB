import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseGeniusHtml, pickGeniusSong } from "../src/fetchers/genius.js";

const PAGE = `
<html><body>
  <div data-lyrics-container="true">
    <div data-exclude-from-selection="true">12 Contributors</div>
    [Verse 1]<br>
    Paper lantern in the rain<br>
    Carry me back home again<br>
    <br>
    [Chorus]<br>
    Hold the light, hold the light<br>
    3You might also like<br>
    Burning softly through the night<br>
    12Embed
  </div>
</body></html>
`;

describe("Genius lyrics", () => {
  it("reads the lyric containers and drops page clutter", () => {
    assert.equal(
      parseGeniusHtml(PAGE),
      [
        "[Verse 1]",
        "Paper lantern in the rain",
        "Carry me back home again",
        "",
        "[Chorus]",
        "Hold the light, hold the light",
        "",
        "Burning softly through the night",
      ].join("\n"),
    );
  });

  it("matches the song, including curly apostrophes, and skips translations", () => {
    const hits = [
      {
        title: "She's a Lantern",
        artist_names: "Juno Vale",
        path: "/Juno-vale-shes-a-lantern-lyrics",
        url: "https://genius.com/Juno-vale-shes-a-lantern-lyrics",
        lyrics_state: "complete",
      },
      {
        title: "Juno Vale - She's a Lantern (Türkçe Çeviri)",
        artist_names: "Genius Türkçe Çeviriler",
        path: "/Genius-turkce-ceviriler-juno-vale-shes-a-lantern-turkce-ceviri-lyrics",
        url: "https://genius.com/Genius-turkce-ceviriler-juno-vale-shes-a-lantern-turkce-ceviri-lyrics",
        lyrics_state: "complete",
      },
    ];
    hits[0]!.title = "She’s a Lantern";

    const picked = pickGeniusSong(hits, "She's a Lantern", "Juno Vale");
    assert.equal(picked?.url, "https://genius.com/Juno-vale-shes-a-lantern-lyrics");
  });

  it("ignores instrumentals, unfinished pages, and other artists", () => {
    assert.equal(
      pickGeniusSong(
        [
          {
            title: "Paper Lantern",
            artist_names: "Juno Vale",
            url: "https://genius.com/Juno-vale-paper-lantern-lyrics",
            instrumental: true,
            lyrics_state: "complete",
          },
        ],
        "Paper Lantern",
        "Juno Vale",
      ),
      null,
    );
    assert.equal(
      pickGeniusSong(
        [
          {
            title: "Paper Lantern",
            artist_names: "Someone Else",
            url: "https://genius.com/Someone-else-paper-lantern-lyrics",
            lyrics_state: "complete",
          },
        ],
        "Paper Lantern",
        "Juno Vale",
      ),
      null,
    );
  });
});
