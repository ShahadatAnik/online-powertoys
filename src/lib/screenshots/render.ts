/**
 * Canvas rendering for export (copy, download) and thumbnails. Browser-only.
 * The on-screen SVG in components/screenshots/annotation-layer.tsx draws the same shapes;
 * freehand and arrow paths share their geometry via `smoothPath` / `arrowGeometry`.
 */
import {
  arrowGeometry,
  fontSize,
  pixelBlockSize,
  smoothPath,
  strokeWidth,
  TEXT_FONT,
  textBaseline,
  textOutline,
  viewRect,
} from "./geometry"
import type { Annotation, EditDocument } from "./types"

const THUMB_WIDTH = 640

type Size = { width: number; height: number }

function canvas(width: number, height: number) {
  const element = document.createElement("canvas")
  element.width = Math.max(1, Math.round(width))
  element.height = Math.max(1, Math.round(height))
  const ctx = element.getContext("2d")
  if (!ctx) throw new Error("Canvas 2D is not available")
  return { element, ctx }
}

function toBlob(element: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => {
    element.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not encode image"))),
      type,
      quality
    )
  })
}

export async function decodeImage(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob)
}

/** A tiny copy of the image; drawn scaled up without smoothing, it gives the pixelate effect. */
export function pixelatedSource(image: CanvasImageSource & Size) {
  const block = pixelBlockSize(image)
  const { element, ctx } = canvas(Math.ceil(image.width / block), Math.ceil(image.height / block))
  ctx.imageSmoothingQuality = "medium"
  ctx.drawImage(image, 0, 0, element.width, element.height)
  return element
}

function drawAnnotation(
  ctx: CanvasRenderingContext2D,
  annotation: Annotation,
  image: Size,
  pixelated: () => HTMLCanvasElement
) {
  if (annotation.kind === "pixelate") {
    const { x, y, width, height } = annotation.rect
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, width, height)
    ctx.clip()
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(pixelated(), 0, 0, image.width, image.height)
    ctx.restore()
    return
  }

  const width = strokeWidth(annotation.size, image)
  ctx.save()
  ctx.strokeStyle = annotation.color
  ctx.fillStyle = annotation.color
  ctx.lineCap = "round"
  ctx.lineJoin = "round"

  switch (annotation.kind) {
    case "arrow": {
      const { shaftEnd, head } = arrowGeometry(annotation.from, annotation.to, width)
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.moveTo(annotation.from.x, annotation.from.y)
      ctx.lineTo(shaftEnd.x, shaftEnd.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(head[0].x, head[0].y)
      ctx.lineTo(head[1].x, head[1].y)
      ctx.lineTo(head[2].x, head[2].y)
      ctx.closePath()
      ctx.lineWidth = width * 0.5
      ctx.fill()
      ctx.stroke()
      break
    }
    case "rect": {
      const { x, y, width: w, height: h } = annotation.rect
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, width)
      ctx.stroke()
      break
    }
    case "pen":
      ctx.lineWidth = width
      ctx.stroke(new Path2D(smoothPath(annotation.points)))
      break
    case "highlight":
      ctx.globalAlpha = 0.4
      ctx.globalCompositeOperation = "multiply"
      ctx.lineWidth = width * 5
      ctx.stroke(new Path2D(smoothPath(annotation.points)))
      break
    case "text": {
      const size = fontSize(annotation.size, image)
      ctx.font = `600 ${size}px ${TEXT_FONT}`
      ctx.lineWidth = Math.max(2, size * 0.16)
      ctx.strokeStyle = textOutline(annotation.color)
      annotation.text.split("\n").forEach((line, index) => {
        const lineY = textBaseline(annotation.at.y, index, size)
        ctx.strokeText(line, annotation.at.x, lineY)
        ctx.fillText(line, annotation.at.x, lineY)
      })
      break
    }
  }
  ctx.restore()
}

/** Draws the image with its edits (crop and annotations) onto a new canvas at full size. */
export async function renderToCanvas(source: Blob, edits: EditDocument | null) {
  const image = await decodeImage(source)
  const view = viewRect(edits, image)
  const { element, ctx } = canvas(view.width, view.height)
  ctx.translate(-view.x, -view.y)
  ctx.drawImage(image, 0, 0)
  let pixelated: HTMLCanvasElement | undefined
  for (const annotation of edits?.annotations ?? []) {
    drawAnnotation(ctx, annotation, image, () => {
      pixelated ??= pixelatedSource(image)
      return pixelated
    })
  }
  image.close()
  return element
}

/**
 * The finished image for copy or download. Without edits the original file is returned
 * untouched, unless `asPng` is set (the clipboard only accepts PNG).
 */
export async function exportImage(
  source: Blob,
  edits: EditDocument | null,
  { asPng = false } = {}
): Promise<Blob> {
  const unedited = !edits || (!edits.crop && edits.annotations.length === 0)
  if (unedited && (!asPng || source.type === "image/png")) return source
  return toBlob(await renderToCanvas(source, edits), "image/png")
}

/** Gallery preview: the edited image scaled to a small WebP (PNG where WebP isn't supported). */
export async function makeThumbnail(source: Blob, edits: EditDocument | null) {
  const full = await renderToCanvas(source, edits)
  const scale = Math.min(1, THUMB_WIDTH / full.width)
  const { element, ctx } = canvas(full.width * scale, full.height * scale)
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(full, 0, 0, element.width, element.height)
  const webp = await toBlob(element, "image/webp", 0.82)
  return webp.type === "image/webp" ? webp : toBlob(element, "image/png")
}
