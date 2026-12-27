export function formatDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date)
}

export const normalizePath = (pathname: string) => {
  let normalized = pathname
  // Decode to a fixpoint so double-encoded input ("%2520") is fully
  // decoded; malformed escapes keep the last successfully decoded form.
  for (;;) {
    try {
      const decoded = decodeURIComponent(normalized)
      if (decoded === normalized) break
      normalized = decoded
    } catch {
      break
    }
  }

  // Strip to a fixpoint so "/a/index.html/" and "/a.html/" normalize in
  // a single pass, keeping the function idempotent for any input.
  let previous: string
  do {
    previous = normalized
    normalized = normalized
      .replace(/\/+$/, "")
      .replace(/\/index\.html$/, "")
      .replace(/\.html$/, "")
  } while (normalized !== previous)

  return normalized || "/"
}
