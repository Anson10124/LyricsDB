import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

export const baseOptions: BaseLayoutProps = {
  nav: {
    // The same wordmark as the site header
    title: (
      <span className="inline-flex items-baseline text-lg font-black">
        Lyrics<span className="text-primary">DB</span>
      </span>
    ),
  },
  // Back to the rest of the site
  links: [
    { text: "Search", url: "/" },
    { text: "Listen", url: "/listen" },
    { text: "Stats", url: "/stats" },
    { text: "Extension", url: "/extension" },
    { text: "Navidrome", url: "/navidrome" },
  ],
  // The site is dark only, so there is nothing to switch to
  themeSwitch: { enabled: false },
};
