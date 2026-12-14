import { describe, expect, test } from "bun:test"
import {
  dayLabel,
  detectPlatform,
  formatBytes,
  groupByDay,
  isSafari,
  screenshotFilename,
  sourceLabel,
  splitPinned,
} from "./format"

const now = new Date(2026, 11, 13, 15, 0)
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime()

describe("groupByDay", () => {
  test("groups newest-first items into labelled days", () => {
    const items = [
      { id: 1, createdAt: at(13, 14) },
      { id: 2, createdAt: at(13, 9) },
      { id: 3, createdAt: at(12, 23) },
      { id: 4, createdAt: at(8, 10) },
    ]
    const groups = groupByDay(items, now)
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday", "Tuesday, 8 December"])
    expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([[1, 2], [3], [4]])
  })

  test("older years include the year", () => {
    expect(dayLabel(new Date(2025, 0, 2), now)).toBe("2 January 2025")
  })
})

test("screenshotFilename is sortable and uses the right extension", () => {
  const time = new Date(2026, 11, 13, 9, 5, 7).getTime()
  expect(screenshotFilename(time)).toBe("screenshot-2026-12-13-09-05-07.png")
  expect(screenshotFilename(time, "image/jpeg")).toBe("screenshot-2026-12-13-09-05-07.jpg")
})

test("formatBytes", () => {
  expect(formatBytes(512)).toBe("512 B")
  expect(formatBytes(1536)).toBe("1.5 KB")
  expect(formatBytes(3.2 * 1024 * 1024)).toBe("3.2 MB")
  expect(formatBytes(250 * 1024 * 1024)).toBe("250 MB")
})

describe("platform detection", () => {
  const mac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15"
  const win =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"

  test("detectPlatform", () => {
    expect(detectPlatform(mac)).toBe("mac")
    expect(detectPlatform(win)).toBe("windows")
    expect(detectPlatform("", "macOS")).toBe("mac")
    expect(detectPlatform("Mozilla/5.0 (X11; Linux x86_64)")).toBe("other")
  })

  test("isSafari matches Safari only, not Chrome or Edge", () => {
    expect(isSafari(mac)).toBe(true)
    expect(isSafari(win)).toBe(false)
    expect(isSafari(`${win} Edg/143.0.0.0`)).toBe(false)
  })
})

test("splitPinned puts the most recently pinned first, then the rest in their order", () => {
  const items = [
    { id: "a", createdAt: 5, pinnedAt: null },
    { id: "b", createdAt: 4, pinnedAt: 10 },
    { id: "c", createdAt: 3 },
    { id: "d", createdAt: 2, pinnedAt: 20 },
  ]
  const { pinned, rest, ordered } = splitPinned(items)
  expect(pinned.map((item) => item.id)).toEqual(["d", "b"])
  expect(rest.map((item) => item.id)).toEqual(["a", "c"])
  expect(ordered.map((item) => item.id)).toEqual(["d", "b", "a", "c"])
})

test("sourceLabel says how a screenshot arrived", () => {
  expect(sourceLabel("paste")).toBe("Pasted")
  expect(sourceLabel("folder")).toBe("Auto-saved from a watched folder")
  expect(sourceLabel("clipboard")).toBe("Auto-saved from the clipboard")
})
