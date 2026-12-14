import { screenshotFilename } from "./format"
import { exportImage } from "./render"
import type { Screenshot } from "./types"

/** Copies the finished (edited) image to the clipboard as PNG, the one type every OS accepts. */
export async function copyScreenshot(screenshot: Screenshot) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("This browser can't copy images. Use Download instead.")
  }
  // Pass the Promise itself: Safari requires the ClipboardItem to be created synchronously
  // inside the click, before the image has finished rendering.
  const png = exportImage(screenshot.blob, screenshot.edits, { asPng: true })
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })])
  return png
}

/** Downloads the finished image: the original file when unedited, otherwise a PNG. */
export async function downloadScreenshot(screenshot: Screenshot) {
  const blob = await exportImage(screenshot.blob, screenshot.edits)
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = screenshotFilename(screenshot.createdAt, blob.type)
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
