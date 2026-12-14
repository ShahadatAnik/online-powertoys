import { format, formatDistanceToNow } from "date-fns"
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  Info,
  Maximize,
  Minus,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
  X,
} from "lucide-react"
import { useCallback, useEffect, useEffectEvent, useId, useRef, useState } from "react"
import { ScreenshotView } from "@/components/screenshots/annotation-layer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
import { Separator } from "@/components/ui/separator"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useObjectUrl } from "@/hooks/use-object-url"
import { dayLabel, formatBytes, sourceLabel } from "@/lib/screenshots/format"
import { isEdited, viewRect } from "@/lib/screenshots/geometry"
import type { Screenshot } from "@/lib/screenshots/types"
import { cn } from "@/lib/utils"

interface ScreenshotViewerProps {
  items: Screenshot[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  onPin: (screenshot: Screenshot) => void
  onEdit: (screenshot: Screenshot) => void
  onCopy: (screenshot: Screenshot) => void
  onDownload: (screenshot: Screenshot) => void
  onDelete: (screenshot: Screenshot) => void
  onNoteChange: (screenshot: Screenshot, note: string) => void
}

/** Space kept around the image at "fit" zoom, in screen pixels. */
const PAD = 24
const MAX_ZOOM = 8
const INFO_KEY = "screenshot-keeper:viewer-info"
/** Longest wait for the next image to decode before moving anyway. */
const DECODE_WAIT_MS = 300

interface Frame {
  width: number
  height: number
  x: number
  y: number
}

/** The screenshot that was on screen, kept while it animates out. */
interface Leaving {
  screenshot: Screenshot
  edits: Screenshot["edits"]
  frame: Frame
  dir: 1 | -1
  key: number
}

/**
 * Object URLs for the viewer's images, created on first use and kept until the viewer closes,
 * so a screenshot never renders with a stale URL. Neighbours are decoded ahead of time.
 */
function useImageUrls() {
  const cache = useRef(
    new Map<Blob, { url: string; ready: Promise<void>; image?: HTMLImageElement }>()
  )
  const revokeTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    window.clearTimeout(revokeTimer.current)
    const entries = cache.current
    return () => {
      // Deferred so React's dev-mode remount doesn't revoke URLs that are still on screen.
      revokeTimer.current = window.setTimeout(() => {
        for (const entry of entries.values()) URL.revokeObjectURL(entry.url)
        entries.clear()
      }, 0)
    }
  }, [])

  const get = useCallback((blob: Blob) => {
    let entry = cache.current.get(blob)
    if (!entry) {
      const url = URL.createObjectURL(blob)
      const image = new Image()
      image.src = url
      entry = { url, ready: image.decode().catch(() => undefined), image }
      cache.current.set(blob, entry)
    } else if (!entry.image) {
      const image = new Image()
      image.src = entry.url
      entry.image = image
      entry.ready = image.decode().catch(() => undefined)
    }
    return entry
  }, [])

  /** Keeps decoded copies of only these blobs; a 4K screenshot decodes to ~30 MB. */
  const keepDecoded = useCallback(
    (blobs: Blob[]) => {
      for (const blob of blobs) get(blob)
      for (const [blob, entry] of cache.current) if (!blobs.includes(blob)) entry.image = undefined
    },
    [get]
  )

  return { get, keepDecoded }
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/**
 * Full-screen preview: zoom (wheel, double-click, +/−) and pan, swipe or ←/→ between
 * screenshots, a filmstrip, hold-to-compare with the original, and a details panel with the note.
 */
export function ScreenshotViewer({
  items,
  index,
  onIndexChange,
  onClose,
  onPin,
  onEdit,
  onCopy,
  onDownload,
  onDelete,
  onNoteChange,
}: ScreenshotViewerProps) {
  const screenshot = items[index]
  const images = useImageUrls()
  const url = screenshot ? images.get(screenshot.blob).url : undefined
  const [leaving, setLeaving] = useState<Leaving | null>(null)
  const [entering, setEntering] = useState<{ id: string; dir: 1 | -1 } | null>(null)
  // Where navigation is heading; quick repeated clicks add up instead of being lost.
  const target = useRef(index)
  const displayed = useRef<{
    screenshot: Screenshot
    edits: Screenshot["edits"]
    frame: Frame
  } | null>(null)
  const [note, setNote] = useState(screenshot?.note ?? "")
  const noteId = useId()
  const [infoOpen, setInfoOpen] = useState(
    () =>
      localStorage.getItem(INFO_KEY) === "1" ||
      (localStorage.getItem(INFO_KEY) === null && window.matchMedia("(min-width: 64rem)").matches)
  )
  const [showOriginal, setShowOriginal] = useState(false)

  // Zoom: null means "fit to the stage"; otherwise screen pixels per image pixel.
  const [zoom, setZoom] = useState<number | null>(null)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  // A state ref: the dialog renders into a portal a moment after mount, so a plain ref would
  // still be empty when the effects below first run.
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const drag = useRef<{
    id: number
    x: number
    y: number
    origin: { x: number; y: number }
    pointerType: string
  } | null>(null)
  const [panning, setPanning] = useState(false)

  useEffect(() => setNote(screenshot?.note ?? ""), [screenshot?.note])

  // Follow index changes made outside (deleting or pinning the shown screenshot).
  useEffect(() => {
    target.current = index
  }, [index])

  // Decode the neighbours so stepping to them is instant.
  useEffect(() => {
    images.keepDecoded(
      [items[index - 1], items[index], items[index + 1]].flatMap((item) =>
        item ? [item.blob] : []
      )
    )
  }, [images, items, index])

  // Each screenshot opens fitted, showing its edits.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the screenshot changes.
  useEffect(() => {
    setZoom(null)
    setOffset({ x: 0, y: 0 })
    setShowOriginal(false)
  }, [screenshot?.id])

  useEffect(() => {
    if (!stage) return
    const measure = () => setStageSize({ width: stage.clientWidth, height: stage.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [stage])

  const edits = showOriginal ? null : (screenshot?.edits ?? null)
  const view = screenshot ? viewRect(edits, screenshot) : { x: 0, y: 0, width: 1, height: 1 }
  const fit =
    stageSize.width > 0
      ? Math.max(
          0.01,
          Math.min(
            1,
            (stageSize.width - PAD * 2) / view.width,
            (stageSize.height - PAD * 2) / view.height
          )
        )
      : 0
  const scale = zoom ?? fit
  const zoomed = zoom !== null
  const frame: Frame = { width: view.width * scale, height: view.height * scale, ...offset }
  displayed.current = screenshot ? { screenshot, edits, frame } : null

  const clampOffset = (next: { x: number; y: number }, at: number) => {
    const maxX = Math.max(0, (view.width * at - stageSize.width) / 2 + PAD)
    const maxY = Math.max(0, (view.height * at - stageSize.height) / 2 + PAD)
    return { x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) }
  }

  /** Zooms keeping the image point under `anchor` (relative to the stage centre) in place. */
  const zoomTo = (target: number, anchor = { x: 0, y: 0 }) => {
    const next = clamp(target, fit, Math.max(MAX_ZOOM, fit))
    if (next <= fit * 1.001) {
      setZoom(null)
      setOffset({ x: 0, y: 0 })
      return
    }
    const ratio = next / scale
    setZoom(next)
    setOffset(
      clampOffset(
        {
          x: anchor.x - (anchor.x - offset.x) * ratio,
          y: anchor.y - (anchor.y - offset.y) * ratio,
        },
        next
      )
    )
  }

  const anchorOf = (event: { clientX: number; clientY: number }) => {
    const rect = stage?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return {
      x: event.clientX - rect.left - rect.width / 2,
      y: event.clientY - rect.top - rect.height / 2,
    }
  }

  /** Fit ↔ actual size (or 2× for images already shown at full size). */
  const toggleZoom = (anchor?: { x: number; y: number }) => {
    if (zoomed) zoomTo(fit)
    else zoomTo(fit < 1 ? 1 : 2, anchor)
  }

  const onWheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault()
    const delta = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY
    zoomTo(scale * Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)), anchorOf(event))
  })
  useEffect(() => {
    if (!stage) return
    const listener = (event: WheelEvent) => onWheel(event)
    stage.addEventListener("wheel", listener, { passive: false })
    return () => stage.removeEventListener("wheel", listener)
  }, [stage])

  const saveNote = () => {
    if (screenshot && note !== screenshot.note) onNoteChange(screenshot, note)
  }

  const close = () => {
    saveNote()
    onClose()
  }

  /** Moves by `step`, once the next image is decoded, animating in the direction of travel. */
  const go = (step: number) => {
    const next = clamp(target.current + step, 0, items.length - 1)
    if (next === target.current) return
    target.current = next
    const incoming = items[next]
    if (!incoming) return
    saveNote()
    const wait = new Promise((resolve) => window.setTimeout(resolve, DECODE_WAIT_MS))
    void Promise.race([images.get(incoming.blob).ready, wait]).then(() => {
      if (target.current !== next) return // a later click already moved on
      const shown = displayed.current
      const from = items.findIndex((item) => item.id === shown?.screenshot.id)
      const dir = (from >= 0 ? next > from : step > 0) ? 1 : -1
      if (shown && shown.screenshot.id !== incoming.id) {
        setLeaving({ ...shown, dir, key: Date.now() })
      }
      setEntering({ id: incoming.id, dir })
      setZoom(null)
      setOffset({ x: 0, y: 0 })
      setShowOriginal(false)
      onIndexChange(next)
    })
  }

  const toggleInfo = () =>
    setInfoOpen((open) => {
      localStorage.setItem(INFO_KEY, open ? "0" : "1")
      return !open
    })

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if ((event.target as HTMLElement).closest("textarea, input")) return
    if (event.ctrlKey || event.metaKey || event.altKey || !screenshot) return
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
    switch (key) {
      case "ArrowLeft":
        go(-1)
        break
      case "ArrowRight":
        go(1)
        break
      case "Home":
        go(-index)
        break
      case "End":
        go(items.length - 1 - index)
        break
      case "p":
        onPin(screenshot)
        break
      case "e":
        onEdit(screenshot)
        break
      case "c":
        onCopy(screenshot)
        break
      case "d":
        onDownload(screenshot)
        break
      case "i":
        toggleInfo()
        break
      case "Delete":
        onDelete(screenshot)
        break
      case "+":
      case "=":
        zoomTo(scale * 1.25)
        break
      case "-":
        zoomTo(scale / 1.25)
        break
      case "0":
        zoomTo(fit)
        break
      case "1":
        zoomTo(1)
        break
      case "o":
        if (isEdited(screenshot.edits)) setShowOriginal(true)
        break
      default:
        return
    }
    event.preventDefault()
  })
  useEffect(() => {
    const down = (event: KeyboardEvent) => onKeyDown(event)
    const up = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "o") setShowOriginal(false)
    }
    const blur = () => setShowOriginal(false)
    window.addEventListener("keydown", down)
    window.addEventListener("keyup", up)
    window.addEventListener("blur", blur)
    return () => {
      window.removeEventListener("keydown", down)
      window.removeEventListener("keyup", up)
      window.removeEventListener("blur", blur)
    }
  }, [])

  if (!screenshot) return null
  const edited = isEdited(screenshot.edits)
  const pinned = Boolean(screenshot.pinnedAt)
  const annotationCount = screenshot.edits?.annotations.length ?? 0
  const croppedView = viewRect(screenshot.edits, screenshot)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        showCloseButton={false}
        // Focus the dialog itself rather than its first button, which would pop up a tooltip
        // and take the first Escape press.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          ;(event.currentTarget as HTMLElement).focus()
        }}
        className="top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0 ring-0 sm:max-w-none data-open:zoom-in-100"
      >
        {/* Top bar */}
        <header className="flex items-center gap-1.5 border-b border-border/60 bg-background/95 px-2 py-2 backdrop-blur sm:gap-2 sm:px-3">
          <BarButton label="Close (Esc)" onClick={close} icon={<X />} />
          <div className="min-w-0 flex-1 px-1">
            <DialogTitle className="flex items-center gap-2 truncate font-heading text-sm font-semibold">
              {dayLabel(new Date(screenshot.createdAt), new Date())},{" "}
              {format(screenshot.createdAt, "HH:mm")}
              {pinned ? (
                <Badge className="hidden sm:inline-flex">
                  <Pin className="fill-current" />
                  Pinned
                </Badge>
              ) : null}
            </DialogTitle>
            <DialogDescription className="text-xs tabular-nums">
              {index + 1} of {items.length}
            </DialogDescription>
          </div>

          <div className="hidden items-center gap-0.5 md:flex">
            <BarButton
              label="Zoom out (−)"
              onClick={() => zoomTo(scale / 1.25)}
              icon={<Minus />}
              disabled={!zoomed}
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-16 tabular-nums"
                  onClick={() => toggleZoom()}
                  aria-label={zoomed ? "Fit to screen" : "Actual size"}
                >
                  {Math.round(scale * 100)}%
                </Button>
              </TooltipTrigger>
              <TooltipContent>{zoomed ? "Fit to screen (0)" : "Actual size (1)"}</TooltipContent>
            </Tooltip>
            <BarButton
              label="Zoom in (+)"
              onClick={() => zoomTo(scale * 1.25)}
              icon={<Plus />}
              disabled={scale >= MAX_ZOOM}
            />
            <BarButton
              label="Fit to screen (0)"
              onClick={() => zoomTo(fit)}
              icon={<Maximize />}
              disabled={!zoomed}
            />
            <Separator orientation="vertical" className="mx-1.5 h-6" />
          </div>

          <BarButton
            label={pinned ? "Unpin (P)" : "Pin to top (P)"}
            onClick={() => onPin(screenshot)}
            icon={pinned ? <PinOff /> : <Pin />}
            active={pinned}
          />
          <BarButton label="Copy (C)" onClick={() => onCopy(screenshot)} icon={<Copy />} />
          <BarButton
            label="Download (D)"
            onClick={() => onDownload(screenshot)}
            icon={<Download />}
          />
          <BarButton
            label="Delete (Del)"
            onClick={() => onDelete(screenshot)}
            icon={<Trash2 />}
            className="hover:text-destructive"
          />
          <BarButton
            label={infoOpen ? "Hide details (I)" : "Show details (I)"}
            onClick={toggleInfo}
            icon={<Info />}
            active={infoOpen}
          />
          <Button onClick={() => onEdit(screenshot)} className="ml-1" aria-label="Edit (E)">
            <Pencil />
            <span className="hidden sm:inline">Edit</span>
          </Button>
        </header>

        <div className="relative flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Stage */}
            <div
              ref={setStage}
              role="application"
              aria-label="Screenshot preview. Scroll or press + and − to zoom, drag to move."
              className={cn(
                "relative min-h-0 flex-1 touch-none overflow-hidden bg-muted/50 select-none",
                zoomed ? (panning ? "cursor-grabbing" : "cursor-grab") : "cursor-zoom-in"
              )}
              style={{
                backgroundImage:
                  "radial-gradient(color-mix(in oklab, var(--foreground) 12%, transparent) 1px, transparent 1px)",
                backgroundSize: "18px 18px",
              }}
              onDoubleClick={(event) => {
                if ((event.target as Element).closest("button")) return
                toggleZoom(anchorOf(event))
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || (event.target as Element).closest("button")) return
                event.currentTarget.setPointerCapture(event.pointerId)
                drag.current = {
                  id: event.pointerId,
                  x: event.clientX,
                  y: event.clientY,
                  origin: offset,
                  pointerType: event.pointerType,
                }
                if (zoomed) setPanning(true)
              }}
              onPointerMove={(event) => {
                const start = drag.current
                if (!start || start.id !== event.pointerId || !zoomed) return
                setOffset(
                  clampOffset(
                    {
                      x: start.origin.x + event.clientX - start.x,
                      y: start.origin.y + event.clientY - start.y,
                    },
                    scale
                  )
                )
              }}
              onPointerUp={(event) => {
                const start = drag.current
                drag.current = null
                setPanning(false)
                if (!start || zoomed || start.pointerType === "mouse") return
                // Swipe between screenshots on touch screens.
                const dx = event.clientX - start.x
                const dy = event.clientY - start.y
                if (Math.abs(dx) > 60 && Math.abs(dy) < 80) go(dx < 0 ? 1 : -1)
              }}
              onPointerCancel={() => {
                drag.current = null
                setPanning(false)
              }}
            >
              {leaving && fit > 0 ? (
                <ImageLayer
                  key={`leaving-${leaving.key}`}
                  screenshot={leaving.screenshot}
                  url={images.get(leaving.screenshot.blob).url}
                  edits={leaving.edits}
                  frame={leaving.frame}
                  phase="exit"
                  dir={leaving.dir}
                  onDone={() =>
                    setLeaving((current) => (current?.key === leaving.key ? null : current))
                  }
                />
              ) : null}
              {url && fit > 0 ? (
                <ImageLayer
                  key={screenshot.id}
                  screenshot={screenshot}
                  url={url}
                  edits={edits}
                  frame={frame}
                  phase={entering?.id === screenshot.id ? "enter" : undefined}
                  dir={entering?.dir ?? 1}
                  animateFrame={!panning}
                  onDone={() => setEntering(null)}
                />
              ) : null}

              <NavButton side="left" disabled={index === 0} onClick={() => go(-1)} />
              <NavButton side="right" disabled={index === items.length - 1} onClick={() => go(1)} />

              {edited ? (
                <Button
                  variant="secondary"
                  size="sm"
                  className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md select-none"
                  aria-pressed={showOriginal}
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId)
                    setShowOriginal(true)
                  }}
                  onPointerUp={() => setShowOriginal(false)}
                  onPointerCancel={() => setShowOriginal(false)}
                  onKeyDown={(event) => {
                    if (event.key === " " || event.key === "Enter") setShowOriginal(true)
                  }}
                  onKeyUp={() => setShowOriginal(false)}
                  onContextMenu={(event) => event.preventDefault()}
                >
                  <Eye />
                  {showOriginal ? "Showing the original" : "Hold to see the original (O)"}
                </Button>
              ) : null}
            </div>

            {items.length > 1 ? (
              <Filmstrip items={items} index={index} onSelect={(next) => go(next - index)} />
            ) : null}
          </div>

          {/* Details */}
          <aside
            aria-label="Screenshot details"
            className={cn(
              "absolute inset-y-0 right-0 z-10 w-full max-w-sm flex-col gap-5 overflow-y-auto border-l border-border/60 bg-background p-4 shadow-xl lg:static lg:w-80 lg:shadow-none",
              infoOpen ? "flex" : "hidden"
            )}
          >
            <div className="flex items-center justify-between lg:hidden">
              <p className="font-heading text-sm font-semibold">Details</p>
              <BarButton label="Hide details" onClick={toggleInfo} icon={<X />} />
            </div>

            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-sm">
              <dt className="text-muted-foreground">Taken</dt>
              <dd>
                {format(screenshot.createdAt, "EEEE, d MMMM yyyy")}
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {format(screenshot.createdAt, "HH:mm:ss")} ·{" "}
                  {formatDistanceToNow(screenshot.createdAt, { addSuffix: true })}
                </span>
              </dd>
              <dt className="text-muted-foreground">Size</dt>
              <dd className="tabular-nums">
                {Math.round(croppedView.width)} × {Math.round(croppedView.height)} px
                {screenshot.edits?.crop ? (
                  <span className="block text-xs text-muted-foreground">
                    cropped from {screenshot.width} × {screenshot.height}
                  </span>
                ) : null}
              </dd>
              <dt className="text-muted-foreground">File</dt>
              <dd className="min-w-0 tabular-nums">
                {formatBytes(screenshot.size)} ·{" "}
                {screenshot.type.replace("image/", "").toUpperCase()}
                {screenshot.fileName ? (
                  <span
                    className="block truncate text-xs text-muted-foreground"
                    title={screenshot.fileName}
                  >
                    {screenshot.fileName}
                  </span>
                ) : null}
              </dd>
              <dt className="text-muted-foreground">Source</dt>
              <dd>{sourceLabel(screenshot.source)}</dd>
              <dt className="text-muted-foreground">Edits</dt>
              <dd>
                {edited ? (
                  <span className="flex flex-wrap gap-1">
                    {screenshot.edits?.crop ? <Badge variant="secondary">Cropped</Badge> : null}
                    {annotationCount > 0 ? (
                      <Badge variant="secondary">
                        {annotationCount} {annotationCount === 1 ? "mark" : "marks"}
                      </Badge>
                    ) : null}
                  </span>
                ) : (
                  "None, this is the original"
                )}
              </dd>
            </dl>

            <div className="flex flex-col gap-1.5">
              <label htmlFor={noteId} className="text-sm font-medium">
                Note
              </label>
              <Textarea
                id={noteId}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                onBlur={saveNote}
                placeholder="What's this for? Notes are searchable."
                className="min-h-28 resize-y"
              />
            </div>

            <Shortcuts />
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** One screenshot on the stage, positioned by `frame`; animates in or out when given a phase. */
function ImageLayer({
  screenshot,
  url,
  edits,
  frame,
  phase,
  dir,
  animateFrame,
  onDone,
}: {
  screenshot: Screenshot
  url: string
  edits: Screenshot["edits"]
  frame: Frame
  phase?: "enter" | "exit"
  dir: 1 | -1
  animateFrame?: boolean
  onDone: () => void
}) {
  // Fallback for when no animation runs (and so animationend never fires).
  useEffect(() => {
    if (!phase) return
    const timer = window.setTimeout(onDone, 700)
    return () => window.clearTimeout(timer)
  }, [phase, onDone])

  return (
    <div
      className={cn(
        "absolute top-1/2 left-1/2",
        phase === "exit" && "pointer-events-none",
        animateFrame && "transition-[width,height,transform] duration-150 ease-out"
      )}
      style={{
        width: frame.width,
        height: frame.height,
        transform: `translate(calc(-50% + ${frame.x}px), calc(-50% + ${frame.y}px))`,
        zIndex: phase === "exit" ? 0 : 1,
      }}
    >
      <div
        className="viewer-layer size-full"
        data-phase={phase}
        style={{ "--dir": dir } as React.CSSProperties}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) onDone()
        }}
      >
        <ScreenshotView
          url={url}
          blob={screenshot.blob}
          image={screenshot}
          edits={edits}
          title={screenshot.note || "Screenshot"}
          className="size-full shadow-2xl ring-1 ring-foreground/10"
        />
      </div>
    </div>
  )
}

function Filmstrip({
  items,
  index,
  onSelect,
}: {
  items: Screenshot[]
  index: number
  onSelect: (index: number) => void
}) {
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const current = listRef.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)
    current?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" })
  }, [index])

  return (
    <div
      ref={listRef}
      className="flex shrink-0 gap-2 overflow-x-auto border-t border-border/60 bg-background/95 px-3 py-2"
    >
      {items.map((item, position) => (
        <FilmstripThumb
          key={item.id}
          screenshot={item}
          position={position}
          current={position === index}
          onSelect={() => onSelect(position)}
        />
      ))}
    </div>
  )
}

function FilmstripThumb({
  screenshot,
  position,
  current,
  onSelect,
}: {
  screenshot: Screenshot
  position: number
  current: boolean
  onSelect: () => void
}) {
  const url = useObjectUrl(screenshot.thumb)
  return (
    <button
      type="button"
      data-index={position}
      onClick={onSelect}
      aria-label={`Show screenshot ${position + 1}, ${format(screenshot.createdAt, "d MMM HH:mm")}`}
      aria-current={current ? "true" : undefined}
      className={cn(
        "relative h-12 w-20 shrink-0 overflow-hidden rounded-md bg-muted ring-1 ring-foreground/10 transition outline-none focus-visible:ring-3 focus-visible:ring-ring/60 sm:h-14 sm:w-24",
        current ? "ring-2 ring-primary" : "opacity-60 hover:opacity-100"
      )}
    >
      {url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover object-top"
        />
      ) : null}
      {screenshot.pinnedAt ? (
        <span className="absolute top-0.5 left-0.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Pin className="size-2.5 fill-current" aria-hidden="true" />
        </span>
      ) : null}
    </button>
  )
}

const SHORTCUTS: [keys: string[], action: string][] = [
  [["←", "→"], "Previous / next"],
  [["P"], "Pin or unpin"],
  [["E"], "Edit"],
  [["C"], "Copy"],
  [["D"], "Download"],
  [["+", "−"], "Zoom"],
  [["0"], "Fit"],
  [["1"], "Actual size"],
  [["O"], "Hold for original"],
  [["I"], "Details"],
  [["Del"], "Delete"],
]

function Shortcuts() {
  return (
    <div className="mt-auto hidden space-y-2 pt-2 md:block">
      <p className="text-xs font-medium text-muted-foreground">Keyboard</p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
        {SHORTCUTS.map(([keys, action]) => (
          <div key={action} className="flex items-center gap-2">
            <dt className="flex gap-0.5">
              {keys.map((key) => (
                <Kbd key={key}>{key}</Kbd>
              ))}
            </dt>
            <dd className="truncate text-muted-foreground">{action}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function BarButton({
  label,
  onClick,
  icon,
  disabled,
  active,
  className,
}: {
  label: string
  onClick: () => void
  icon: React.ReactNode
  disabled?: boolean
  active?: boolean
  className?: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-pressed={active}
          onClick={onClick}
          disabled={disabled}
          className={cn(active && "bg-primary/10 text-primary hover:bg-primary/15", className)}
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function NavButton({
  side,
  disabled,
  onClick,
}: {
  side: "left" | "right"
  disabled: boolean
  onClick: () => void
}) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight
  return (
    <Button
      variant="secondary"
      aria-label={side === "left" ? "Previous screenshot (←)" : "Next screenshot (→)"}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "absolute top-1/2 z-10 size-11 -translate-y-1/2 rounded-full bg-background/85 shadow-lg ring-1 ring-foreground/10 backdrop-blur disabled:pointer-events-none disabled:opacity-0 [&_svg:not([class*='size-'])]:size-5",
        side === "left" ? "left-3" : "right-3"
      )}
    >
      <Icon />
    </Button>
  )
}
