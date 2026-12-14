import { format, isSameDay, startOfDay, subDays } from "date-fns"

export interface DayGroup<T> {
  /** Start of the day, as a timestamp; stable React key. */
  day: number
  label: string
  items: T[]
}

/** Groups items (already sorted newest first) into days labelled Today, Yesterday or a date. */
export function groupByDay<T extends { createdAt: number }>(items: readonly T[], now: Date) {
  const groups: DayGroup<T>[] = []
  for (const item of items) {
    const day = startOfDay(item.createdAt).getTime()
    let group = groups.at(-1)
    if (!group || group.day !== day) {
      group = { day, label: dayLabel(new Date(item.createdAt), now), items: [] }
      groups.push(group)
    }
    group.items.push(item)
  }
  return groups
}

export function dayLabel(date: Date, now: Date) {
  if (isSameDay(date, now)) return "Today"
  if (isSameDay(date, subDays(now, 1))) return "Yesterday"
  return format(date, date.getFullYear() === now.getFullYear() ? "EEEE, d MMMM" : "d MMMM yyyy")
}

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/avif": "avif",
}

/** e.g. screenshot-2026-12-13-14-32-05.png */
export function screenshotFilename(createdAt: number, type = "image/png") {
  return `screenshot-${format(createdAt, "yyyy-MM-dd-HH-mm-ss")}.${EXTENSIONS[type] ?? "png"}`
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const units = ["KB", "MB", "GB", "TB"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

export type Platform = "mac" | "windows" | "other"

export function detectPlatform(userAgent: string, platform = ""): Platform {
  const source = `${platform} ${userAgent}`.toLowerCase()
  if (/mac|iphone|ipad/.test(source)) return "mac"
  if (/win/.test(source)) return "windows"
  return "other"
}

/** How to put a screenshot on the clipboard and paste it, per platform. */
export const captureHints: Record<Platform, { capture: string[]; paste: string[] }> = {
  mac: { capture: ["⌘", "Ctrl", "⇧", "4"], paste: ["⌘", "V"] },
  windows: { capture: ["Win", "⇧", "S"], paste: ["Ctrl", "V"] },
  other: { capture: ["PrtSc"], paste: ["Ctrl", "V"] },
}

/** True for Safari, which deletes a site's storage after 7 days without a visit. */
export const isSafari = (userAgent: string) =>
  /safari/i.test(userAgent) && !/chrome|chromium|crios|edg|android/i.test(userAgent)

/** Gallery order: pinned first (most recently pinned on top), then everything else, newest first. */
export function splitPinned<T extends { createdAt: number; pinnedAt?: number | null }>(
  items: readonly T[]
) {
  const pinned = items
    .filter((item) => item.pinnedAt)
    .sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0))
  const rest = items.filter((item) => !item.pinnedAt)
  return { pinned, rest, ordered: [...pinned, ...rest] }
}

/** How a screenshot arrived, in words. */
export function sourceLabel(source: string) {
  switch (source) {
    case "paste":
      return "Pasted"
    case "drop":
      return "Dropped in"
    case "file":
      return "Chosen from files"
    case "clipboard":
      return "Auto-saved from the clipboard"
    case "folder":
      return "Auto-saved from a watched folder"
    default:
      return "Added"
  }
}

/** This browser's platform; call in the browser only. */
export function currentPlatform(): Platform {
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
  return detectPlatform(navigator.userAgent, data?.platform ?? navigator.platform)
}
