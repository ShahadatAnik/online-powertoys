import type { Annotation, EditDocument, Point, Rect, StrokeSize } from "./types"

/** Annotation colours: the usual markup red first, then the brand orange. */
export const annotationColors = [
  { name: "Red", value: "#ef4444" },
  { name: "Orange", value: "#f97316" },
  { name: "Yellow", value: "#facc15" },
  { name: "Green", value: "#22c55e" },
  { name: "Blue", value: "#3b82f6" },
  { name: "Purple", value: "#a855f7" },
  { name: "Black", value: "#111827" },
  { name: "White", value: "#ffffff" },
] as const

export const DEFAULT_COLOR = annotationColors[0].value

const STROKE_FACTOR: Record<StrokeSize, number> = { s: 0.0025, m: 0.004, l: 0.007 }
const FONT_FACTOR: Record<StrokeSize, number> = { s: 0.016, m: 0.024, l: 0.036 }

/** Line width in image pixels, so marks look the same on small and Retina screenshots. */
export function strokeWidth(size: StrokeSize, image: { width: number; height: number }) {
  return Math.max(2, Math.round(Math.max(image.width, image.height) * STROKE_FACTOR[size]))
}

export function fontSize(size: StrokeSize, image: { width: number; height: number }) {
  return Math.max(14, Math.round(Math.max(image.width, image.height) * FONT_FACTOR[size]))
}

export const TEXT_LINE_HEIGHT = 1.25

/** Alphabetic baseline of a text line; canvas and SVG both draw text from this point. */
export const textBaseline = (top: number, line: number, size: number) =>
  top + line * size * TEXT_LINE_HEIGHT + size * 0.95
export const TEXT_FONT = '"Geist Variable", ui-sans-serif, system-ui, sans-serif'

/** Edge length, in image pixels, of one block of the pixelate (redact) effect. */
export function pixelBlockSize(image: { width: number; height: number }) {
  return Math.max(6, Math.round(Math.max(image.width, image.height) / 90))
}

export function normalizeRect(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  }
}

/** Keeps a rectangle inside the image, rounding to whole pixels. */
export function clampRect(rect: Rect, image: { width: number; height: number }): Rect {
  const x = Math.round(Math.min(Math.max(rect.x, 0), image.width))
  const y = Math.round(Math.min(Math.max(rect.y, 0), image.height))
  const right = Math.round(Math.min(Math.max(rect.x + rect.width, 0), image.width))
  const bottom = Math.round(Math.min(Math.max(rect.y + rect.height, 0), image.height))
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) }
}

/** The region of the image that is shown and exported. */
export function viewRect(doc: EditDocument | null, image: { width: number; height: number }): Rect {
  return doc?.crop ?? { x: 0, y: 0, width: image.width, height: image.height }
}

export const emptyDocument = (): EditDocument => ({ crop: null, annotations: [] })

export const isEdited = (doc: EditDocument | null | undefined) =>
  Boolean(doc && (doc.crop || doc.annotations.length > 0))

/**
 * Arrow geometry: the shaft ends where the head starts so the tip stays sharp.
 * Returns the shaft end point and the three head corners (tip first).
 */
export function arrowGeometry(from: Point, to: Point, width: number) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const headLength = Math.min(Math.max(width * 4.5, 12), length * 0.6)
  const headHalf = headLength * 0.55
  const base = {
    x: to.x - Math.cos(angle) * headLength,
    y: to.y - Math.sin(angle) * headLength,
  }
  const normal = { x: -Math.sin(angle), y: Math.cos(angle) }
  return {
    shaftEnd: { x: base.x + Math.cos(angle) * 1, y: base.y + Math.sin(angle) * 1 },
    head: [
      to,
      { x: base.x + normal.x * headHalf, y: base.y + normal.y * headHalf },
      { x: base.x - normal.x * headHalf, y: base.y - normal.y * headHalf },
    ] as const,
  }
}

const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * Smooth SVG path through freehand points (quadratic curves via midpoints). The same string
 * drives the on-screen SVG and the exported canvas (`new Path2D(d)`), so they always match.
 */
export function smoothPath(points: readonly Point[]): string {
  const first = points[0]
  if (!first) return ""
  if (points.length === 1) return `M${round1(first.x)} ${round1(first.y)}l0.01 0`
  let d = `M${round1(first.x)} ${round1(first.y)}`
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i] as Point
    const next = points[i + 1] as Point
    d += `Q${round1(p.x)} ${round1(p.y)} ${round1((p.x + next.x) / 2)} ${round1((p.y + next.y) / 2)}`
  }
  const last = points.at(-1) as Point
  return `${d}L${round1(last.x)} ${round1(last.y)}`
}

/** Drops points closer than `min` pixels to the previous kept point, to keep paths small. */
export function simplifyPoints(points: readonly Point[], min: number): Point[] {
  const kept: Point[] = []
  for (const point of points) {
    const previous = kept.at(-1)
    if (!previous || Math.hypot(point.x - previous.x, point.y - previous.y) >= min) {
      kept.push(point)
    }
  }
  const last = points.at(-1)
  if (last && kept.at(-1) !== last && kept.length > 0) kept.push(last)
  return kept
}

const movePoint = (p: Point, dx: number, dy: number): Point => ({ x: p.x + dx, y: p.y + dy })
const moveRect = (r: Rect, dx: number, dy: number): Rect => ({ ...r, x: r.x + dx, y: r.y + dy })

export function translateAnnotation(annotation: Annotation, dx: number, dy: number): Annotation {
  switch (annotation.kind) {
    case "arrow":
      return {
        ...annotation,
        from: movePoint(annotation.from, dx, dy),
        to: movePoint(annotation.to, dx, dy),
      }
    case "rect":
    case "pixelate":
      return { ...annotation, rect: moveRect(annotation.rect, dx, dy) }
    case "pen":
    case "highlight":
      return { ...annotation, points: annotation.points.map((p) => movePoint(p, dx, dy)) }
    case "text":
      return { ...annotation, at: movePoint(annotation.at, dx, dy) }
  }
}

/** Approximate bounding box, used for the selection outline. */
export function annotationBounds(
  annotation: Annotation,
  image: { width: number; height: number }
): Rect {
  switch (annotation.kind) {
    case "arrow":
      return normalizeRect(annotation.from, annotation.to)
    case "rect":
    case "pixelate":
      return annotation.rect
    case "pen":
    case "highlight": {
      const xs = annotation.points.map((p) => p.x)
      const ys = annotation.points.map((p) => p.y)
      return normalizeRect(
        { x: Math.min(...xs), y: Math.min(...ys) },
        { x: Math.max(...xs), y: Math.max(...ys) }
      )
    }
    case "text": {
      const size = fontSize(annotation.size, image)
      const lines = annotation.text.split("\n")
      const longest = Math.max(...lines.map((line) => line.length), 1)
      return {
        x: annotation.at.x,
        y: annotation.at.y,
        width: longest * size * 0.56,
        height: lines.length * size * TEXT_LINE_HEIGHT,
      }
    }
  }
}

/** True when a freshly drawn annotation is big enough to keep (not an accidental click). */
export function isMeaningful(annotation: Annotation): boolean {
  switch (annotation.kind) {
    case "arrow":
      return (
        Math.hypot(annotation.to.x - annotation.from.x, annotation.to.y - annotation.from.y) > 4
      )
    case "rect":
    case "pixelate":
      return annotation.rect.width > 3 && annotation.rect.height > 3
    case "pen":
    case "highlight":
      return annotation.points.length > 1
    case "text":
      return annotation.text.trim().length > 0
  }
}

/** Outline colour that keeps text readable on any background: light text gets a dark edge. */
export function textOutline(color: string): string {
  const hex = color.replace("#", "")
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [
    number,
    number,
    number,
  ]
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 0.6 ? "rgba(17,24,39,0.9)" : "rgba(255,255,255,0.95)"
}
