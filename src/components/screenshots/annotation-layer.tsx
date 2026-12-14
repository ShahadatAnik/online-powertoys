import { useEffect, useId, useState } from "react"
import {
  annotationBounds,
  arrowGeometry,
  fontSize,
  smoothPath,
  strokeWidth,
  TEXT_FONT,
  textBaseline,
  textOutline,
  viewRect,
} from "@/lib/screenshots/geometry"
import { decodeImage, pixelatedSource } from "@/lib/screenshots/render"
import type { Annotation, EditDocument } from "@/lib/screenshots/types"

type Size = { width: number; height: number }

/**
 * A data URL of the pixelated image, made only when a pixelate annotation needs it.
 * The source is tiny (about 90 blocks wide), so the URL stays small.
 */
export function usePixelatedUrl(blob: Blob | undefined, enabled: boolean) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob || !enabled) return
    let cancelled = false
    decodeImage(blob)
      .then((image) => {
        const small = pixelatedSource(image)
        image.close()
        if (!cancelled) setUrl(small.toDataURL("image/png"))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [blob, enabled])
  return enabled ? url : undefined
}

interface ShapeProps {
  annotation: Annotation
  image: Size
  pixelatedUrl?: string
  /** Hit area and data attribute for selecting in the editor. */
  interactive?: boolean
  hidden?: boolean
}

/** One annotation as SVG. Mirrors `drawAnnotation` in lib/screenshots/render.ts. */
export function AnnotationShape({
  annotation,
  image,
  pixelatedUrl,
  interactive,
  hidden,
}: ShapeProps) {
  const clipId = `${useId()}-clip`
  const common = {
    "data-annotation-id": interactive ? annotation.id : undefined,
    style: { visibility: hidden ? ("hidden" as const) : undefined },
  }

  if (annotation.kind === "pixelate") {
    const { x, y, width, height } = annotation.rect
    return (
      <g {...common}>
        <clipPath id={clipId}>
          <rect x={x} y={y} width={width} height={height} />
        </clipPath>
        {pixelatedUrl ? (
          <image
            href={pixelatedUrl}
            width={image.width}
            height={image.height}
            preserveAspectRatio="none"
            clipPath={`url(#${clipId})`}
            style={{ imageRendering: "pixelated" }}
          />
        ) : (
          <rect x={x} y={y} width={width} height={height} fill="rgb(120 120 120 / 0.85)" />
        )}
        {interactive ? <rect x={x} y={y} width={width} height={height} fill="transparent" /> : null}
      </g>
    )
  }

  const width = strokeWidth(annotation.size, image)
  // Invisible wide stroke so thin lines are easy to click in the editor.
  const hit = interactive ? (
    <HitArea annotation={annotation} width={Math.max(width * 4, 16)} />
  ) : null

  switch (annotation.kind) {
    case "arrow": {
      const { shaftEnd, head } = arrowGeometry(annotation.from, annotation.to, width)
      return (
        <g {...common}>
          <line
            x1={annotation.from.x}
            y1={annotation.from.y}
            x2={shaftEnd.x}
            y2={shaftEnd.y}
            stroke={annotation.color}
            strokeWidth={width}
            strokeLinecap="round"
          />
          <polygon
            points={head.map((p) => `${p.x},${p.y}`).join(" ")}
            fill={annotation.color}
            stroke={annotation.color}
            strokeWidth={width * 0.5}
            strokeLinejoin="round"
          />
          {hit}
        </g>
      )
    }
    case "rect":
      return (
        <g {...common}>
          <rect
            {...annotation.rect}
            rx={width}
            fill="none"
            stroke={annotation.color}
            strokeWidth={width}
          />
          {hit}
        </g>
      )
    case "pen":
    case "highlight": {
      const isHighlight = annotation.kind === "highlight"
      return (
        <g {...common}>
          <path
            d={smoothPath(annotation.points)}
            fill="none"
            stroke={annotation.color}
            strokeWidth={isHighlight ? width * 5 : width}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={isHighlight ? 0.4 : undefined}
            style={isHighlight ? { mixBlendMode: "multiply" } : undefined}
          />
          {hit}
        </g>
      )
    }
    case "text": {
      const size = fontSize(annotation.size, image)
      return (
        <g {...common}>
          <text
            fontFamily={TEXT_FONT}
            fontSize={size}
            fontWeight={600}
            fill={annotation.color}
            stroke={textOutline(annotation.color)}
            strokeWidth={Math.max(2, size * 0.16)}
            strokeLinejoin="round"
            paintOrder="stroke"
            style={{ whiteSpace: "pre", userSelect: "none" }}
          >
            {annotation.text.split("\n").map((line, index) => (
              <tspan
                // biome-ignore lint/suspicious/noArrayIndexKey: lines have no identity beyond position.
                key={index}
                x={annotation.at.x}
                y={textBaseline(annotation.at.y, index, size)}
              >
                {line || " "}
              </tspan>
            ))}
          </text>
          {interactive ? (
            <rect {...annotationBounds(annotation, image)} fill="transparent" />
          ) : null}
        </g>
      )
    }
  }
}

function HitArea({ annotation, width }: { annotation: Annotation; width: number }) {
  const props = {
    fill: "none",
    stroke: "transparent",
    strokeWidth: width,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    pointerEvents: "stroke" as const,
  }
  switch (annotation.kind) {
    case "arrow":
      return (
        <line
          {...props}
          x1={annotation.from.x}
          y1={annotation.from.y}
          x2={annotation.to.x}
          y2={annotation.to.y}
        />
      )
    case "rect":
      return <rect {...props} {...annotation.rect} />
    case "pen":
    case "highlight":
      return <path {...props} d={smoothPath(annotation.points)} />
    default:
      return null
  }
}

interface ScreenshotViewProps {
  url: string
  blob: Blob
  image: Size
  edits: EditDocument | null
  className?: string
  title?: string
  /** Never draw larger than the image itself (small screenshots would blur). */
  capToNaturalSize?: boolean
}

/** Read-only rendering of a screenshot with its edits, scaled to fit its box. */
export function ScreenshotView({
  url,
  blob,
  image,
  edits,
  className,
  title,
  capToNaturalSize,
}: ScreenshotViewProps) {
  const view = viewRect(edits, image)
  const annotations = edits?.annotations ?? []
  const pixelatedUrl = usePixelatedUrl(
    blob,
    annotations.some((a) => a.kind === "pixelate")
  )
  return (
    <svg
      viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
      className={className}
      style={
        capToNaturalSize
          ? { width: view.width, height: view.height, maxWidth: "100%", maxHeight: "100%" }
          : undefined
      }
      role="img"
      aria-label={title}
    >
      <image href={url} width={image.width} height={image.height} />
      {annotations.map((annotation) => (
        <AnnotationShape
          key={annotation.id}
          annotation={annotation}
          image={image}
          pixelatedUrl={pixelatedUrl}
        />
      ))}
    </svg>
  )
}
