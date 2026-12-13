import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { notFound } from "next/navigation";
import { OG_IMAGE_SIZE, THEME_COLOR } from "@/lib/seo";
import { getOgCard, listOgCards } from "@/lib/og-pages";

// Share images for the static pages, drawn once at build time

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return listOgCards().map(({ slug }) => ({ slug }));
}

// Static Allo weights: the renderer can't read the variable woff2 the site
// uses, so Medium and Bold were cut from it (see assets/fonts/allo)
const assets = join(process.cwd(), "assets", "fonts", "allo");

async function loadLogo() {
  const svg = await readFile(join(process.cwd(), "public", "favicon-light.svg"), "utf8");
  const yellow = svg.replace(/fill="white"/g, `fill="${THEME_COLOR}"`);
  return `data:image/svg+xml;base64,${Buffer.from(yellow).toString("base64")}`;
}

function titleSize(title: string) {
  if (title.length <= 32) return 80;
  if (title.length <= 56) return 68;
  return 58;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string[] }> },
) {
  const { slug } = await params;
  const card = getOgCard(slug);
  if (!card) notFound();

  const [medium, bold, logo] = await Promise.all([
    readFile(join(assets, "allo-latin-500-normal.woff")),
    readFile(join(assets, "allo-latin-700-normal.woff")),
    loadLogo(),
  ]);

  // The first two thirds of the title are "sung" (yellow), the rest is still
  // to come (dimmed), like a line of word-synced lyrics mid-way through
  const words = card.title.split(" ");
  const sung = Math.max(1, Math.ceil((words.length * 2) / 3));
  const fontSize = titleSize(card.title);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "76px 84px",
          backgroundColor: "#111111",
          backgroundImage:
            "radial-gradient(circle at 88% 12%, rgba(255, 214, 0, 0.28) 0%, rgba(255, 214, 0, 0) 45%)",
          color: "#ffffff",
          fontFamily: "Allo",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- drawn by next/og, not a page */}
          <img src={logo} width={76} height={76} alt="" />
          <div style={{ fontSize: 46, fontWeight: 700 }}>LyricsDB</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 26 }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              maxWidth: 980,
              fontSize,
              fontWeight: 700,
              lineHeight: 1.1,
              letterSpacing: "-0.02em",
            }}
          >
            {words.map((word, i) => (
              <span
                key={i}
                style={{
                  color: i < sung ? THEME_COLOR : "rgba(255, 255, 255, 0.35)",
                  marginRight: Math.round(fontSize * 0.24),
                }}
              >
                {word}
              </span>
            ))}
          </div>
          <div style={{ fontSize: 32, fontWeight: 500, color: "#b8b8b8" }}>
            {card.subtitle}
          </div>
        </div>
      </div>
    ),
    {
      ...OG_IMAGE_SIZE,
      fonts: [
        { name: "Allo", data: medium, weight: 500, style: "normal" },
        { name: "Allo", data: bold, weight: 700, style: "normal" },
      ],
    },
  );
}
