/**
 * Spotting the same screenshot arriving twice. Windows 11 both copies a Win+Shift+S capture
 * and saves it to Pictures\Screenshots, so with clipboard and folder auto-save on, one capture
 * arrives as two different files (the browser re-encodes clipboard images). Comparing bytes
 * misses that; comparing a small greyscale copy of the pixels catches it.
 *
 * 64×64 cells are fine enough that changing one short word in a 1080p screenshot moves its
 * cell by well over the tolerance, while identical pixels give a difference of 0.
 */

export const FINGERPRINT_SIZE = 64
/** Largest per-cell brightness difference (0–255) still treated as the same image. */
const TOLERANCE = 6

export interface Fingerprinted {
  width: number
  height: number
  fingerprint?: Uint8Array
}

/** Greyscale 64×64 copy of an image. Browser-only (canvas). */
export function fingerprintOf(image: CanvasImageSource): Uint8Array {
  const canvas = document.createElement("canvas")
  canvas.width = FINGERPRINT_SIZE
  canvas.height = FINGERPRINT_SIZE
  const ctx = canvas.getContext("2d", { willReadFrequently: true })
  if (!ctx) throw new Error("Canvas 2D is not available")
  ctx.imageSmoothingQuality = "medium"
  ctx.drawImage(image, 0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE)
  return lumaOf(ctx.getImageData(0, 0, FINGERPRINT_SIZE, FINGERPRINT_SIZE).data)
}

/** RGBA pixels → one brightness byte per pixel (Rec. 601 weights). */
export function lumaOf(rgba: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(rgba.length / 4)
  for (let i = 0; i < out.length; i++) {
    const r = rgba[i * 4] ?? 0
    const g = rgba[i * 4 + 1] ?? 0
    const b = rgba[i * 4 + 2] ?? 0
    out[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
  }
  return out
}

/** True when both have the same size and near-identical pixels. */
export function sameImage(a: Fingerprinted, b: Fingerprinted) {
  if (a.width !== b.width || a.height !== b.height) return false
  const fa = a.fingerprint
  const fb = b.fingerprint
  if (!fa || !fb || fa.length !== fb.length) return false
  for (let i = 0; i < fa.length; i++) {
    if (Math.abs((fa[i] ?? 0) - (fb[i] ?? 0)) > TOLERANCE) return false
  }
  return true
}

/** Compact text form, for keeping a fingerprint in localStorage. */
export function encodeFingerprint(value: Fingerprinted): string {
  const bytes = value.fingerprint ?? new Uint8Array()
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return `${value.width}x${value.height}:${btoa(binary)}`
}

export function decodeFingerprint(text: string | null): Fingerprinted | null {
  const match = text?.match(/^(\d+)x(\d+):(.*)$/)
  if (!match) return null
  try {
    const binary = atob(match[3] ?? "")
    const fingerprint = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    return { width: Number(match[1]), height: Number(match[2]), fingerprint }
  } catch {
    return null
  }
}
