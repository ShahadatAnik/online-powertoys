import { expect, test } from "bun:test"
import { decodeFingerprint, encodeFingerprint, lumaOf, sameImage } from "./fingerprint"

const print = (fill: number, width = 1920, height = 1080) => ({
  width,
  height,
  fingerprint: new Uint8Array(64 * 64).fill(fill),
})

test("lumaOf turns RGBA pixels into one brightness byte each", () => {
  expect([...lumaOf([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255])]).toEqual([255, 0, 76])
})

test("identical pixels and tiny colour-management differences count as the same image", () => {
  expect(sameImage(print(200), print(200))).toBe(true)
  expect(sameImage(print(200), print(204))).toBe(true)
})

test("a change in one cell, a different size or a missing fingerprint is a different image", () => {
  const changed = print(200)
  changed.fingerprint[1234] = 170 // e.g. one word changed somewhere on the screen
  expect(sameImage(print(200), changed)).toBe(false)
  expect(sameImage(print(200), print(200, 1920, 1081))).toBe(false)
  expect(sameImage(print(200), { width: 1920, height: 1080 })).toBe(false)
})

test("fingerprints survive a round trip through text", () => {
  const original = print(0)
  original.fingerprint.set([1, 2, 250, 255], 10)
  const decoded = decodeFingerprint(encodeFingerprint(original))
  expect(decoded?.width).toBe(1920)
  expect(decoded?.height).toBe(1080)
  expect([...(decoded?.fingerprint ?? [])]).toEqual([...original.fingerprint])
  expect(decodeFingerprint(null)).toBeNull()
  expect(decodeFingerprint("nonsense")).toBeNull()
})
