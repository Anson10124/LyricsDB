import { source } from "@/lib/source";
import { openapi } from "@/lib/openapi";
import { OpenAPIPage } from "@/components/api-page";
import { Mermaid } from "@/components/mdx/mermaid";
import {
  DocsPage,
  DocsBody,
  DocsDescription,
  DocsTitle,
} from "fumadocs-ui/page";
import { notFound } from "next/navigation";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { Metadata } from "next";
import { JsonLd } from "@/components/json-ld";
import { SITE_NAME, absoluteUrl, staticPageMetadata } from "@/lib/seo";
import { docsOgPath, isApiReference } from "@/lib/og-pages";

type DocsPageData = NonNullable<ReturnType<typeof source.getPage>>;

function docsTitle(page: DocsPageData) {
  if (!page.slugs.length) return "Documentation · LyricsDB";
  const suffix = isApiReference(page.slugs) ? "LyricsDB API Docs" : "LyricsDB Docs";
  return `${page.data.title} · ${suffix}`;
}

function docsDescription(page: DocsPageData) {
  // Descriptions are written as markdown; meta tags want plain text
  const written = page.data.description?.replace(/`/g, "").trim();
  if (written) return written;
  const title = page.data.title;
  return `LyricsDB API reference: ${title.charAt(0).toLowerCase()}${title.slice(1)}. Endpoint, parameters and example responses.`;
}

function docsStructuredData(page: DocsPageData) {
  const url = absoluteUrl(page.url);
  const crumbs = [
    { name: SITE_NAME, url: absoluteUrl("/") },
    { name: "Docs", url: absoluteUrl("/docs") },
    ...(page.slugs.length ? [{ name: page.data.title, url }] : []),
  ];
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        headline: page.data.title,
        description: docsDescription(page),
        url,
        image: absoluteUrl(docsOgPath(page.slugs)),
        inLanguage: "en",
        isPartOf: { "@type": "WebSite", name: SITE_NAME, url: absoluteUrl("/") },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: crumbs.map((crumb, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: crumb.name,
          item: crumb.url,
        })),
      },
    ],
  };
}

export default async function Page(props: {
  params: Promise<{ slug?: string[] }>;
}) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const MDX = page.data.body;

  return (
    <DocsPage toc={page.data.toc} full={page.data.full}>
      <JsonLd data={docsStructuredData(page)} />
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <MDX
          components={{
            ...defaultMdxComponents,
            Mermaid,
            mermaid: Mermaid,
            OpenAPIPage: async (
              compProps: React.ComponentProps<typeof OpenAPIPage>,
            ) => (
              <OpenAPIPage
                {...(await openapi.preloadOpenAPIPage(page))}
                {...compProps}
              />
            ),
            APIPage: async (
              compProps: React.ComponentProps<typeof OpenAPIPage>,
            ) => (
              <OpenAPIPage
                {...(await openapi.preloadOpenAPIPage(page))}
                {...compProps}
              />
            ),
          }}
        />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: {
  params: Promise<{ slug?: string[] }>;
}): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  return staticPageMetadata({
    title: docsTitle(page),
    description: docsDescription(page),
    path: page.url,
    image: docsOgPath(page.slugs),
    imageAlt: `${page.data.title} · LyricsDB Docs`,
    type: "article",
  });
}
