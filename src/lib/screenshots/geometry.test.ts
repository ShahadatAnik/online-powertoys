import { describe, expect, test } from "bun:test"
import {
  annotationBounds,
  arrowGeometry,
  clampRect,
  fontSize,
  isEdited,
  isMeaningful,
  normalizeRect,
  simplifyPoints,
  smoothPath,
  strokeWidth,
  textOutline,
  translateAnnotation,
  viewRect,
} from "./geometry"
import type { Annotation } from "./types"

const image = { width: 2000, height: 1000 }

describe("rects", () => {
  test("normalizeRect works whichever way you drag", () => {
    expect(normalizeRect({ x: 50, y: 80 }, { x: 10, y: 20 })).toEqual({
      x: 10,
      y: 20,
      width: 40,
      height: 60,
    })
  })

  test("clampRect keeps the rect inside the image and rounds it", () => {
    expect(clampRect({ x: -10, y: 990.4, width: 100, height: 50 }, image)).toEqual({
      x: 0,
      y: 990,
      width: 90,
      height: 10,
    })
  })

  test("viewRect is the crop, or the whole image", () => {
    expect(viewRect(null, image)).toEqual({ x: 0, y: 0, width: 2000, height: 1000 })
    const crop = { x: 10, y: 10, width: 100, height: 100 }
    expect(viewRect({ crop, annotations: [] }, image)).toBe(crop)
  })
})

describe("sizes scale with the image", () => {
  test("bigger images get thicker strokes and larger text", () => {
    expect(strokeWidth("m", { width: 4000, height: 2000 })).toBeGreaterThan(strokeWidth("m", image))
    expect(fontSize("l", image)).toBeGreaterThan(fontSize("s", image))
  })

  test("tiny images still get readable minimums", () => {
    expect(strokeWidth("s", { width: 100, height: 50 })).toBe(2)
    expect(fontSize("s", { width: 100, height: 50 })).toBe(14)
  })
})

test("arrowGeometry puts the head tip exactly at the target", () => {
  const { head, shaftEnd } = arrowGeometry({ x: 0, y: 0 }, { x: 100, y: 0 }, 4)
  expect(head[0]).toEqual({ x: 100, y: 0 })
  expect(head[1].x).toBeCloseTo(head[2].x)
  expect(head[1].y).toBeCloseTo(-head[2].y)
  expect(shaftEnd.x).toBeLessThan(100)
})

describe("freehand paths", () => {
  test("smoothPath handles single points, lines and curves", () => {
    expect(smoothPath([])).toBe("")
    expect(smoothPath([{ x: 1, y: 2 }])).toBe("M1 2l0.01 0")
    expect(
      smoothPath([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ])
    ).toBe("M0 0L10 0")
    expect(
      smoothPath([
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 20, y: 0 },
      ])
    ).toBe("M0 0Q10 10 15 5L20 0")
  })

  test("simplifyPoints drops points that are too close but keeps the end", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0 },
      { x: 3, y: 0 },
      { x: 3.4, y: 0 },
    ]
    expect(simplifyPoints(points, 2)).toEqual([
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      { x: 3.4, y: 0 },
    ])
  })
})

describe("annotations", () => {
  const style = { color: "#ef4444", size: "m" as const }
  const samples: Annotation[] = [
    { id: "a", kind: "arrow", from: { x: 0, y: 0 }, to: { x: 10, y: 10 }, ...style },
    { id: "r", kind: "rect", rect: { x: 1, y: 2, width: 3, height: 4 }, ...style },
    {
      id: "p",
      kind: "pen",
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ],
      ...style,
    },
    { id: "t", kind: "text", at: { x: 7, y: 8 }, text: "hi", ...style },
    { id: "x", kind: "pixelate", rect: { x: 0, y: 0, width: 10, height: 10 } },
  ]

  test("translateAnnotation moves every kind by the same offset", () => {
    for (const annotation of samples) {
      const before = annotationBounds(annotation, image)
      const after = annotationBounds(translateAnnotation(annotation, 5, -3), image)
      expect(after.x).toBeCloseTo(before.x + 5)
      expect(after.y).toBeCloseTo(before.y - 3)
      expect(after.width).toBeCloseTo(before.width)
    }
  })

  test("isMeaningful ignores accidental clicks and empty text", () => {
    expect(
      isMeaningful({ id: "a", kind: "arrow", from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, ...style })
    ).toBe(false)
    expect(isMeaningful({ id: "t", kind: "text", at: { x: 0, y: 0 }, text: "  ", ...style })).toBe(
      false
    )
    expect(isMeaningful(samples[1] as Annotation)).toBe(false) // 3×4 px: a click, not a box
    expect(
      isMeaningful({ id: "r", kind: "rect", rect: { x: 0, y: 0, width: 40, height: 20 }, ...style })
    ).toBe(true)
  })

  test("isEdited is false for an empty document", () => {
    expect(isEdited(null)).toBe(false)
    expect(isEdited({ crop: null, annotations: [] })).toBe(false)
    expect(isEdited({ crop: null, annotations: samples })).toBe(true)
  })
})

test("textOutline contrasts with the text colour", () => {
  expect(textOutline("#ffffff")).toContain("17,24,39")
  expect(textOutline("#facc15")).toContain("17,24,39")
  expect(textOutline("#111827")).toContain("255,255,255")
  expect(textOutline("#ef4444")).toContain("255,255,255")
})
