// Verifies implicit invariants over the built site in dist/.
// Run after `astro build` (pnpm run verify:dist). Exits non-zero and
// prints every counterexample found. Node standard library only.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { extname, join } from "node:path"

const DIST = "dist"
const SITE = "https://fadyio.com"
const failures = []
const fail = (message) => failures.push(message)

function walk(dir, prefix = "") {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...walk(join(dir, entry.name), rel))
    else out.push(rel)
  }
  return out
}

const files = walk(DIST)
const fileSet = new Set(files)
const pages = files.filter((f) => f.endsWith(".html"))
const htmlOf = (rel) => readFileSync(join(DIST, rel), "utf8")

function routeOf(rel) {
  if (rel === "index.html") return "/"
  return `/${rel.slice(0, -".html".length)}`
}

function fileForPath(pathname) {
  if (pathname === "/") return "index.html"
  const clean = pathname.replace(/^\//, "")
  return extname(clean) ? clean : `${clean}.html`
}

// Minimal tag scanner over our own build output (attribute values in
// Astro's output never contain ">"). Returns { name, raw, attrs }.
function parseTags(html) {
  const tags = []
  for (const match of html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g)) {
    const attrs = new Map()
    for (const attrMatch of match[0].matchAll(/([\w-]+)="([^"]*)"/g)) {
      attrs.set(attrMatch[1], attrMatch[2])
    }
    // Astro renders empty attributes bare (alt="" -> alt), so presence
    // checks need the quoted-value-stripped skeleton's attribute names.
    const skeleton = match[0].replace(/"[^"]*"/g, '""')
    const names = new Set(
      [...skeleton.matchAll(/([\w-]+)(?==|\s|\/?>)/g)].map((m) => m[1]),
    )
    tags.push({ name: match[1], raw: match[0], attrs, names })
  }
  return tags
}

function pathnameOf(url, context) {
  try {
    return new URL(url).pathname
  } catch {
    fail(`${context}: cannot parse url "${url}"`)
    return null
  }
}

function isExternal(url) {
  return /^(https?:)?\/\//.test(url)
}

function internalPath(url) {
  const [pathname] = url.split("#")
  const [clean] = pathname.split("?")
  try {
    return decodeURIComponent(clean)
  } catch {
    return clean
  }
}

// Dead-in-dist assets: README-only files must not be deployed.
for (const forbidden of [
  "static/pagespeed.png",
  "static/pagespeed.webp",
  "static/logo.svg",
]) {
  if (fileSet.has(forbidden)) {
    fail(`dist/${forbidden} exists but nothing on the site references it`)
  }
}

// First pass: collect ids per page for anchor validation.
const idsByFile = new Map()
for (const page of pages) {
  const ids = [...htmlOf(page).matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])
  idsByFile.set(page, new Set(ids))
  const seen = new Set()
  for (const id of ids) {
    if (seen.has(id)) fail(`${page}: duplicate id "${id}"`)
    seen.add(id)
  }
}

const sitemapRoutes = new Set()
const noindexRoutes = new Set()

for (const page of pages) {
  const html = htmlOf(page)
  const allTags = parseTags(html)
  const byName = (name) => allTags.filter((t) => t.name === name)
  const route = routeOf(page)

  if ((html.match(/<title>/g) ?? []).length !== 1) {
    fail(`${page}: expected exactly one <title>`)
  }

  // Canonical: one per page, absolute on the site origin, self-matching,
  // and already in normalized form (no trailing slash / .html suffix).
  const canonicals = byName("link").filter(
    (t) => t.attrs.get("rel") === "canonical",
  )
  if (canonicals.length !== 1) {
    fail(`${page}: expected exactly one canonical link`)
  } else {
    const href = canonicals[0].attrs.get("href") ?? ""
    if (!href.startsWith(`${SITE}/`) && href !== SITE) {
      fail(`${page}: canonical "${href}" is not on ${SITE}`)
    }
    const pathname = pathnameOf(href, page)
    if (pathname !== null) {
      if (pathname !== route) {
        fail(`${page}: canonical pathname "${pathname}" != route "${route}"`)
      }
      if (pathname !== "/" && pathname.endsWith("/")) {
        fail(`${page}: canonical "${pathname}" has a trailing slash`)
      }
      if (pathname.endsWith(".html")) {
        fail(`${page}: canonical "${pathname}" ends in .html`)
      }
    }
  }

  // BaseMeta extraction (da9337a): exactly one og:title / twitter:card.
  if ((html.match(/property="og:title"/g) ?? []).length !== 1) {
    fail(`${page}: expected exactly one og:title`)
  }
  if ((html.match(/name="twitter:card"/g) ?? []).length !== 1) {
    fail(`${page}: expected exactly one twitter:card`)
  }

  if (/\bname="robots" content="noindex/.test(html)) noindexRoutes.add(route)

  // Links and assets resolve inside dist; fragment anchors exist.
  const urls = []
  for (const tagName of ["a", "link", "img", "script"]) {
    for (const tag of byName(tagName)) {
      const url = tag.attrs.get(tagName === "img" ? "src" : "href")
      if (url) urls.push(url)
      if (tagName === "img") {
        const srcset = tag.attrs.get("srcset")
        if (srcset) {
          for (const candidate of srcset.split(",")) {
            const candidateUrl = candidate.trim().split(/\s+/)[0]
            if (candidateUrl) urls.push(candidateUrl)
          }
        }
        // No CLS: every image carries alt text and intrinsic dimensions.
        if (!tag.names.has("alt")) {
          fail(`${page}: <img> without alt: ${tag.raw}`)
        }
        if (!tag.names.has("width") || !tag.names.has("height")) {
          fail(`${page}: <img> without width/height: ${tag.raw}`)
        }
      }
    }
  }

  for (const url of urls) {
    if (url.startsWith("#")) {
      const id = url.slice(1)
      if (id && !idsByFile.get(page)?.has(id)) {
        fail(`${page}: anchor "#${id}" has no matching id`)
      }
      continue
    }
    if (isExternal(url) || /^(mailto|tel|data|javascript):/.test(url)) {
      continue
    }
    if (!url.startsWith("/")) continue
    const pathname = internalPath(url)
    const target = fileForPath(pathname)
    if (!fileSet.has(target)) {
      fail(`${page}: internal url "${url}" -> dist/${target} missing`)
      continue
    }
    const fragment = url.split("#")[1]
    if (fragment && target.endsWith(".html")) {
      if (!idsByFile.get(target)?.has(fragment)) {
        fail(`${page}: url "${url}" anchor missing in ${target}`)
      }
    }
  }

  // External links open safely (markdown plugin + hand-written attrs).
  for (const tag of byName("a")) {
    const href = tag.attrs.get("href") ?? ""
    if (!/^https?:\/\//.test(href)) continue
    if (tag.attrs.get("target") !== "_blank") {
      fail(`${page}: external link without target=_blank: ${tag.raw}`)
    }
    const rel = tag.attrs.get("rel") ?? ""
    if (!rel.includes("noopener") || !rel.includes("noreferrer")) {
      fail(`${page}: external link without noopener/noreferrer: ${tag.raw}`)
    }
  }

  // Heading anchors (heading-anchors plugin): markdown prose headings
  // (inside <prose-content>) carry ids, one in-page anchor link each.
  // Template headings (cards, page titles) are out of the plugin's scope.
  const proseSegments = [
    ...html.matchAll(/<prose-content[^>]*>([\s\S]*?)<\/prose-content>/g),
  ].map((m) => m[1])
  for (const prose of proseSegments) {
    const headings = parseTags(prose).filter((t) => /^h[2-6]$/.test(t.name))
    for (const heading of headings) {
      if (!heading.attrs.get("id")) {
        fail(`${page}: prose heading without id: ${heading.raw}`)
      }
    }
    const anchors = (prose.match(/data-heading-anchor/g) ?? []).length
    if (anchors !== headings.length) {
      fail(
        `${page}: ${anchors} heading anchors for ${headings.length} prose headings`,
      )
    }
  }

  // Callout directive plugin ran: no raw directives left in the output,
  // and every rendered callout carries an aria-hidden icon.
  if (/:::(note|tip|warning|caution|important)\b/.test(html)) {
    fail(`${page}: raw callout directive leaked into output`)
  }
  const callouts = [
    ...html.matchAll(/<details\b[^>]*\bdata-callout="([^"]+)"[^>]*>/g),
  ]
  for (const match of callouts) {
    const [markup, name] = match
    if (!["note", "tip", "warning", "caution", "important"].includes(name)) {
      fail(`${page}: unknown callout variant "${name}"`)
    }
    if (!/\bopen\b/.test(markup)) {
      fail(`${page}: callout "${name}" missing open attribute`)
    }
  }
  const hiddenIcons = (html.match(/<svg aria-hidden="true"/g) ?? []).length
  if (callouts.length > 0 && hiddenIcons < callouts.length) {
    fail(`${page}: callout icons missing aria-hidden svg`)
  }
}

// Sitemap: excludes /tags (astro.config filter) and noindex pages,
// includes every other page, and every entry resolves to a file.
const sitemapPath = join(DIST, "sitemap-0.xml")
if (!existsSync(sitemapPath)) {
  fail("dist/sitemap-0.xml missing")
} else {
  const xml = readFileSync(sitemapPath, "utf8")
  for (const loc of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const pathname = pathnameOf(loc[1], "sitemap")
    if (pathname === null) continue
    sitemapRoutes.add(pathname)
    if (/^\/tags(?:\/|$)/.test(pathname)) {
      fail(`sitemap: unexpectedly includes tag route "${pathname}"`)
    }
    if (!fileSet.has(fileForPath(pathname))) {
      fail(`sitemap: "${pathname}" has no file in dist`)
    }
  }
  for (const page of pages) {
    const route = routeOf(page)
    if (noindexRoutes.has(route) && sitemapRoutes.has(route)) {
      fail(`sitemap: includes noindex page "${route}"`)
    }
    if (!noindexRoutes.has(route) && !sitemapRoutes.has(route)) {
      fail(`sitemap: missing indexable page "${route}"`)
    }
  }
}

// RSS: one item per published post, newest first, links resolve.
const rssPath = join(DIST, "rss.xml")
if (!existsSync(rssPath)) {
  fail("dist/rss.xml missing")
} else {
  const xml = readFileSync(rssPath, "utf8")
  const postFiles = pages.filter((p) => /^blog\/[^/]+\.html$/.test(p))
  const items = xml.match(/<item>/g) ?? []
  if (items.length !== postFiles.length) {
    fail(`rss: ${items.length} items for ${postFiles.length} posts`)
  }
  const dates = [...xml.matchAll(/<pubDate>([^<]+)<\/pubDate>/g)].map((m) =>
    new Date(m[1]).getTime(),
  )
  for (let i = 1; i < dates.length; i++) {
    if (dates[i] > dates[i - 1]) fail("rss: items not in descending date order")
  }
  for (const link of xml.matchAll(/<link>([^<]+)<\/link>/g)) {
    const pathname = pathnameOf(link[1], "rss")
    if (pathname !== null && !fileSet.has(fileForPath(pathname))) {
      fail(`rss: link "${link[1]}" has no file in dist`)
    }
  }
}

// PGP page renders the exact public key file (2b34acd copy refactor).
const keyPath = "public/gpg-key.txt"
const pgpPath = join(DIST, "pgp-key.html")
if (existsSync(keyPath) && existsSync(pgpPath)) {
  const normalize = (text) =>
    text
      .replace(/<script[\s\S]*?<\/script>/g, " ")
      .replace(/<style[\s\S]*?<\/style>/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replaceAll("&amp;", "&")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'")
      .split(/\s+/)
      .filter(Boolean)
      .join(" ")
  const key = normalize(readFileSync(keyPath, "utf8"))
  const pageText = normalize(htmlOf("pgp-key.html"))
  if (!pageText.includes(key)) {
    fail("pgp-key.html: rendered text does not contain public/gpg-key.txt")
  }
}

// Summary (informational; deletions and payload both show up here).
const sized = files
  .map((rel) => ({ rel, bytes: statSync(join(DIST, rel)).size }))
  .sort((a, b) => b.bytes - a.bytes)
const totalBytes = sized.reduce((sum, f) => sum + f.bytes, 0)
console.log(
  `dist: ${pages.length} pages, ${files.length} files, ${(totalBytes / 1e6).toFixed(2)} MB`,
)
for (const file of sized.slice(0, 5)) {
  console.log(`  ${(file.bytes / 1e3).toFixed(0)} KB  ${file.rel}`)
}

if (failures.length > 0) {
  console.error(`\nverify-dist: ${failures.length} failure(s)`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log("verify-dist: all invariants hold")
