import { describe, expect, it, vi } from "vitest"
import { formatDate, normalizePath } from "./utils"

// Property-based tests (seeded, dependency-free: no registry access in this
// environment). Every failure prints a reproducible counterexample
// (seed + case index + minimized input).
//
// Historical bug fixes pinned here (non-dependency commits on current code):
// - 4127dfc "Cache getPosts query"        -> getCollection called once
// - 05f7480 "async icons in callout.ts"   -> covered by scripts/verify-dist.mjs
// - 097333b "scroll listener DOM updates"-> browser-only, no harness; inspected
// - 2b34acd "remove execCommand fallback"-> covered by scripts/verify-dist.mjs
// - da9337a "extract BaseMeta component" -> covered by scripts/verify-dist.mjs
// - 10361bf "shared card CSS class"      -> covered by scripts/verify-dist.mjs
// - d62e7b7/62b7914 "Node 22.14 pin"     -> deploy-env only (local Node differs)

// --- Minimal seeded property harness ---------------------------------------

function mulberry32(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Rand = () => number

interface CheckOptions<T> {
  seed?: number
  cases?: number
  shrink?: (value: T) => T[]
}

function forAll<T>(
  label: string,
  generate: (rand: Rand) => T,
  predicate: (value: T) => void | Promise<void>,
  options: CheckOptions<T> = {},
) {
  it(label, async () => {
    const seed = options.seed ?? 42
    const cases = options.cases ?? 500
    const rand = mulberry32(seed)
    const holds = async (value: T) => {
      try {
        await predicate(value)
        return true
      } catch {
        return false
      }
    }
    for (let i = 0; i < cases; i++) {
      const value = generate(rand)
      if (await holds(value)) continue
      let minimal = value
      if (options.shrink) {
        for (let round = 0; round < 100; round++) {
          const candidates = options.shrink(minimal)
          let adopted = false
          for (const candidate of candidates) {
            if (!(await holds(candidate))) {
              minimal = candidate
              adopted = true
              break
            }
          }
          if (!adopted) break
        }
      }
      throw new Error(
        `Counterexample for "${label}" (seed=${seed}, case=${i}): ` +
          `${JSON.stringify(minimal)}`,
      )
    }
  })
}

function shrinkString(value: string): string[] {
  const out: string[] = []
  for (let i = 0; i < value.length; i++) {
    out.push(value.slice(0, i) + value.slice(i + 1))
  }
  return out
}

function pick<T>(rand: Rand, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)] as T
}

function int(rand: Rand, min: number, max: number): number {
  return min + Math.floor(rand() * (max - min + 1))
}

// --- formatDate --------------------------------------------------------------

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

function utcOracle(date: Date): string {
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`
}

describe("formatDate properties", () => {
  forAll(
    "always renders the UTC calendar components",
    (rand) =>
      new Date(
        Date.UTC(1000, 0, 1) +
          rand() * (Date.UTC(9999, 11, 31) - Date.UTC(1000, 0, 1)),
      ),
    (date) => {
      expect(formatDate(date)).toBe(utcOracle(date))
    },
    { cases: 1000 },
  )

  it("throws RangeError on an invalid date (pinned hazard)", () => {
    expect(() => formatDate(new Date(Number.NaN))).toThrow(RangeError)
  })
})

// --- normalizePath -----------------------------------------------------------

const PATH_SEGMENTS = [
  "a",
  "blog",
  "index.html",
  "x.html",
  "a.html",
  "",
  "%41",
  "%zz",
  "%2F",
  "index.htm",
  "html",
  ".",
]

function arbPath(rand: Rand): string {
  if (rand() < 0.5) {
    const alphabet = "ab./%htmlinde-%2x"
    const length = int(rand, 0, 28)
    let out = ""
    for (let i = 0; i < length; i++) out += pick(rand, alphabet.split(""))
    return out
  }
  const segments = Array.from({ length: int(rand, 0, 5) }, () =>
    pick(rand, PATH_SEGMENTS),
  )
  let path = `/${segments.join("/")}`
  if (rand() < 0.3) path += "/"
  if (rand() < 0.2) path += "index.html"
  if (rand() < 0.1) path += ".html/"
  return path
}

function stripOracle(pathname: string): string {
  let current = pathname
  for (;;) {
    try {
      const decoded = decodeURIComponent(current)
      if (decoded === current) break
      current = decoded
    } catch {
      break
    }
  }
  let previous: string
  do {
    previous = current
    current = current
      .replace(/\/+$/, "")
      .replace(/\/index\.html$/, "")
      .replace(/\.html$/, "")
  } while (current !== previous)
  return current || "/"
}

describe("normalizePath properties", () => {
  forAll(
    "is idempotent for arbitrary strings",
    arbPath,
    (path) => {
      const once = normalizePath(path)
      expect(normalizePath(once)).toBe(once)
    },
    { cases: 2000, shrink: shrinkString },
  )

  forAll(
    "never leaves a trailing slash (except root) or .html suffix",
    arbPath,
    (path) => {
      const out = normalizePath(path)
      if (out !== "/") expect(out.endsWith("/")).toBe(false)
      expect(out.endsWith(".html")).toBe(false)
      expect(out.endsWith("/index.html")).toBe(false)
    },
    { cases: 2000, shrink: shrinkString },
  )

  forAll(
    "never throws on malformed percent escapes",
    arbPath,
    (path) => {
      expect(() => normalizePath(path)).not.toThrow()
      expect(normalizePath(path)).toBe(stripOracle(path))
    },
    { cases: 2000 },
  )

  it("maps known routes exactly as before", () => {
    expect(normalizePath("")).toBe("/")
    expect(normalizePath("/")).toBe("/")
    expect(normalizePath("/blog/")).toBe("/blog")
    expect(normalizePath("/blog/index.html")).toBe("/blog")
    expect(normalizePath("/index.html")).toBe("/")
    expect(normalizePath("/a%20b")).toBe("/a b")
    expect(normalizePath("/%zz")).toBe("/%zz")
  })
})

// --- getPosts / getTags / pageTitle ------------------------------------------

interface FakePost {
  id: string
  dateMs: number
  draft?: boolean
  tags?: string[]
}

const holder = vi.hoisted(() => ({ posts: [] as FakePost[], calls: 0 }))

vi.mock("@/consts", () => ({
  SITE: { title: "Mocked Title" },
}))

vi.mock("astro:content", () => ({
  getCollection: vi.fn(
    async (
      _name: string,
      filter?: (entry: { data: { draft?: boolean } }) => boolean,
    ) => {
      holder.calls += 1
      const entries = holder.posts.map((post) => ({
        id: post.id,
        data: {
          title: post.id,
          description: "",
          date: new Date(post.dateMs),
          draft: post.draft,
          tags: post.tags,
        },
      }))
      return filter ? entries.filter(filter) : entries
    },
  ),
}))

const TAG_POOL = ["AWS", "aws", "EKS", "eks", "ECS", "Kubernetes", "kubernetes"]

const DATE_POOL = [
  Date.UTC(2022, 0, 1),
  Date.UTC(2023, 5, 15),
  Date.UTC(2024, 0, 10),
  Date.UTC(2024, 0, 10),
]

function arbPosts(rand: Rand): FakePost[] {
  return Array.from({ length: int(rand, 0, 7) }, (_, index) => {
    const post: FakePost = {
      id: `post-${index}`,
      dateMs: pick(rand, DATE_POOL),
    }
    if (rand() < 0.2) post.draft = true
    if (rand() < 0.85) {
      post.tags = Array.from({ length: int(rand, 0, 4) }, () =>
        pick(rand, TAG_POOL),
      )
    }
    return post
  })
}

async function loadContent() {
  vi.resetModules()
  return import("./content")
}

function expectedGroups(posts: FakePost[]) {
  const groups = new Map<
    string,
    { votes: Map<string, number>; ids: string[] }
  >()
  for (const post of posts.filter((p) => !p.draft)) {
    for (const tag of new Set(post.tags ?? [])) {
      const key = tag.toLowerCase()
      let group = groups.get(key)
      if (!group) {
        group = { votes: new Map(), ids: [] }
        groups.set(key, group)
      }
      group.votes.set(tag, (group.votes.get(tag) ?? 0) + 1)
      if (!group.ids.includes(post.id)) group.ids.push(post.id)
    }
  }
  return groups
}

function expectedLabel(group: { votes: Map<string, number> }): string {
  return [...group.votes.entries()].sort(
    (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
  )[0]?.[0] as string
}

describe("content properties", () => {
  forAll(
    "pageTitle always appends the site title",
    (rand) =>
      Array.from({ length: int(rand, 0, 30) }, () =>
        String.fromCharCode(int(rand, 32, 0x2fff)),
      ).join(""),
    async (title) => {
      const { pageTitle } = await loadContent()
      expect(pageTitle(title)).toBe(`${title} | Mocked Title`)
    },
    { cases: 200 },
  )

  forAll(
    "getPosts excludes drafts and sorts by date descending",
    arbPosts,
    async (posts) => {
      holder.posts = posts
      holder.calls = 0
      const { getPosts } = await loadContent()
      const result = await getPosts()
      const live = posts.filter((p) => !p.draft)
      expect(result.map((p) => p.id).sort()).toEqual(
        live.map((p) => p.id).sort(),
      )
      const times = result.map((p) => p.data.date.getTime())
      const sorted = [...times].sort((a, b) => b - a)
      expect(times).toEqual(sorted)
    },
    { cases: 250 },
  )

  forAll(
    "getPosts calls getCollection exactly once (4127dfc cache)",
    arbPosts,
    async (posts) => {
      holder.posts = posts
      holder.calls = 0
      const { getPosts } = await loadContent()
      await getPosts()
      await getPosts()
      await getPosts()
      expect(holder.calls).toBe(1)
    },
    { cases: 100 },
  )

  forAll(
    "mutating a getPosts result does not corrupt later calls",
    arbPosts,
    async (posts) => {
      holder.posts = posts
      holder.calls = 0
      const { getPosts } = await loadContent()
      const first = await getPosts()
      const expectedLength = first.length
      first.push({ id: "injected" } as never)
      first.length = 0
      const second = await getPosts()
      expect(second).toHaveLength(expectedLength)
      expect(second.map((p) => p.id)).not.toContain("injected")
    },
    { cases: 100 },
  )

  forAll(
    "getTags groups case-insensitively, once per post per group",
    arbPosts,
    async (posts) => {
      holder.posts = posts
      holder.calls = 0
      const { getTags } = await loadContent()
      const tags = await getTags()
      const expected = expectedGroups(posts)
      expect(tags.size).toBe(expected.size)
      for (const [label, entries] of tags) {
        const group = expected.get(label.toLowerCase())
        expect(group, `unexpected tag group for ${label}`).toBeDefined()
        if (!group) continue
        expect(label).toBe(expectedLabel(group))
        expect(entries.map((e) => e.id).sort()).toEqual([...group.ids].sort())
      }
    },
    { cases: 250 },
  )

  forAll(
    "getTags labels and counts are permutation invariant",
    arbPosts,
    async (posts) => {
      const summarize = async (input: FakePost[]) => {
        holder.posts = input
        holder.calls = 0
        const { getTags } = await loadContent()
        return [...(await getTags())]
          .map(([label, entries]) => ({
            label,
            count: entries.length,
            ids: entries.map((e) => e.id).sort(),
          }))
          .sort((a, b) => a.label.localeCompare(b.label))
      }
      const forward = await summarize(posts)
      const reversed = await summarize([...posts].reverse())
      expect(reversed).toEqual(forward)
    },
    { cases: 200 },
  )

  it("picks the most frequent casing, lexicographic on ties", async () => {
    holder.posts = [
      { id: "a", dateMs: DATE_POOL[0] as number, tags: ["aws"] },
      { id: "b", dateMs: DATE_POOL[1] as number, tags: ["AWS"] },
      { id: "c", dateMs: DATE_POOL[2] as number, tags: ["AWS"] },
    ]
    holder.calls = 0
    const { getTags } = await loadContent()
    expect([...(await getTags()).keys()]).toEqual(["AWS"])

    holder.posts = [
      { id: "a", dateMs: DATE_POOL[0] as number, tags: ["aws"] },
      { id: "b", dateMs: DATE_POOL[1] as number, tags: ["AWS"] },
    ]
    const fresh = await loadContent()
    expect([...(await fresh.getTags()).keys()]).toEqual(["AWS"])
  })
})
