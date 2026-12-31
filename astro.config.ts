import { defineConfig } from "astro/config"
import sitemap from "@astrojs/sitemap"
import { satteri } from "@astrojs/markdown-satteri"
import {
  blockExpressiveCode,
  inlineExpressiveCode,
} from "./src/lib/expressive-code"
import { calloutDirective } from "./src/lib/callout"
import { externalLinks } from "./src/lib/external-links"
import { contentImages } from "./src/lib/content-images"
import { headingAnchors } from "./src/lib/heading-anchors"

export default defineConfig({
  site: "https://fadyio.com",
  trailingSlash: "never",
  build: {
    format: "file",
    // 17 KB of CSS: inlining removes the only render-blocking request.
    inlineStylesheets: "always",
  },
  prefetch: { prefetchAll: true },
  server: {
    port: 1234,
    host: true,
  },
  devToolbar: {
    enabled: false,
  },
  integrations: [
    sitemap({
      filter: (page) => !/^\/tags(?:\/|$)/.test(new URL(page).pathname),
    }),
  ],
  markdown: {
    syntaxHighlight: false,
    processor: satteri({
      features: { directive: true },
      mdastPlugins: [calloutDirective, inlineExpressiveCode],
      hastPlugins: [
        externalLinks,
        blockExpressiveCode,
        headingAnchors,
        contentImages,
      ],
    }),
  },
})
