import { SITE } from "@/consts"
import { getCollection, type CollectionEntry } from "astro:content"

export const pageTitle = (title: string) => `${title} | ${SITE.title}`

let _postsCache: Promise<CollectionEntry<"blog">[]> | undefined

export async function getPosts(): Promise<CollectionEntry<"blog">[]> {
  // Cache the query, but hand each caller a copy so a caller mutating its
  // result cannot corrupt the cached array for everyone else.
  if (!_postsCache) {
    _postsCache = getCollection("blog", ({ data }) => !data.draft).then(
      (posts) =>
        posts.sort((a, b) => b.data.date.getTime() - a.data.date.getTime()),
    )
  }

  return [...(await _postsCache)]
}

export async function getTags(): Promise<
  Map<string, CollectionEntry<"blog">[]>
> {
  const posts = await getPosts()
  // Tag routes are lowercased at every call site ("/tags/<lowercase>"), so
  // group case-insensitively: "AWS" and "aws" must become one entry, not
  // two entries competing for the same route. The display label is the
  // most frequent casing (lexicographic on ties), which keeps it stable
  // regardless of post order; a post joins a group only once.
  const groups = new Map<
    string,
    { votes: Map<string, number>; posts: CollectionEntry<"blog">[] }
  >()

  for (const post of posts) {
    const seen = new Set<string>()
    for (const tag of new Set(post.data.tags ?? [])) {
      const key = tag.toLowerCase()
      let group = groups.get(key)
      if (!group) {
        group = { votes: new Map(), posts: [] }
        groups.set(key, group)
      }
      group.votes.set(tag, (group.votes.get(tag) ?? 0) + 1)
      if (!seen.has(key)) {
        seen.add(key)
        group.posts.push(post)
      }
    }
  }

  const byLabel = (a: [string, number], b: [string, number]) => {
    if (a[1] !== b[1]) return b[1] - a[1]
    if (a[0] === b[0]) return 0
    return a[0] < b[0] ? -1 : 1
  }
  const labelOf = (votes: Map<string, number>) =>
    [...votes.entries()].sort(byLabel)[0]?.[0] as string

  const tags = [...groups.values()].map(
    (group) => [labelOf(group.votes), group.posts] as const,
  )

  return new Map(
    tags.sort(
      ([a, postsA], [b, postsB]) =>
        postsB.length - postsA.length || a.localeCompare(b),
    ),
  )
}
