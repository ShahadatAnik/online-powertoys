import {
  Check,
  Crop,
  Grid3x3,
  Highlighter,
  type LucideIcon,
  MousePointer2,
  MoveUpRight,
  PenLine,
  Redo2,
  RotateCcw,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react"
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { AnnotationShape, usePixelatedUrl } from "@/components/screenshots/annotation-layer"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Separator } from "@/components/ui/separator"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  annotationBounds,
  annotationColors,
  clampRect,
  DEFAULT_COLOR,
  emptyDocument,
  fontSize,
  isEdited,
  isMeaningful,
  normalizeRect,
  simplifyPoints,
  TEXT_FONT,
  TEXT_LINE_HEIGHT,
  textOutline,
  translateAnnotation,
} from "@/lib/screenshots/geometry"
import { createHistory, pushHistory, redo, undo } from "@/lib/screenshots/history"
import type {
  Annotation,
  EditDocument,
  Point,
  Rect,
  Screenshot,
  StrokeSize,
} from "@/lib/screenshots/types"
import { cn } from "@/lib/utils"

type Tool = "select" | "crop" | "arrow" | "rect" | "pen" | "highlight" | "text" | "pixelate"
type DrawTool = Exclude<Tool, "select" | "crop" | "text">
type TextAnnotation = Extract<Annotation, { kind: "text" }>
type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw"

const toolList: { id: Tool; label: string; key: string; icon: LucideIcon }[] = [
  { id: "select", label: "Select and move", key: "V", icon: MousePointer2 },
  { id: "crop", label: "Crop", key: "C", icon: Crop },
  { id: "arrow", label: "Arrow", key: "A", icon: MoveUpRight },
  { id: "rect", label: "Rectangle", key: "R", icon: Square },
  { id: "pen", label: "Pen", key: "P", icon: PenLine },
  { id: "highlight", label: "Highlighter", key: "H", icon: Highlighter },
  { id: "text", label: "Text", key: "T", icon: Type },
  { id: "pixelate", label: "Pixelate (hide private details)", key: "X", icon: Grid3x3 },
]

const sizes: { id: StrokeSize; label: string; dot: string }[] = [
  { id: "s", label: "Thin", dot: "size-1.5" },
  { id: "m", label: "Medium", dot: "size-2.5" },
  { id: "l", label: "Thick", dot: "size-3.5" },
]

type Gesture =
  | { type: "draw"; start: Point; annotation: Annotation }
  | { type: "move"; id: string; start: Point; original: Annotation; dx: number; dy: number }
  | { type: "crop"; mode: Handle | "move" | "new"; start: Point; startRect: Rect; rect: Rect }

interface ScreenshotEditorProps {
  screenshot: Screenshot
  url: string
  onClose: () => void
  onSave: (edits: EditDocument | null) => Promise<void>
}

const newId = () => crypto.randomUUID()
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

/** Snaps a line to 45° steps (Shift while drawing arrows). */
function snapAngle(from: Point, to: Point): Point {
  const angle = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) * (Math.PI / 4)
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length }
}

/** Full-screen, non-destructive editor: the original image is never changed. */
export function ScreenshotEditor({ screenshot, url, onClose, onSave }: ScreenshotEditorProps) {
  const image = useMemo(
    () => ({ width: screenshot.width, height: screenshot.height }),
    [screenshot.width, screenshot.height]
  )
  const fullRect = useMemo(() => ({ x: 0, y: 0, ...image }), [image])
  const initial = useMemo(() => screenshot.edits ?? emptyDocument(), [screenshot.edits])

  const [history, setHistory] = useState(() => createHistory(initial))
  const doc = history.present
  const [tool, setTool] = useState<Tool>("arrow")
  const [color, setColor] = useState<string>(DEFAULT_COLOR)
  const [size, setSize] = useState<StrokeSize>("m")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [gesture, setGesture] = useState<Gesture | null>(null)
  const [textDraft, setTextDraft] = useState<{ annotation: TextAnnotation; isNew: boolean } | null>(
    null
  )
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [saving, setSaving] = useState(false)
  /** Image pixels per screen pixel, for handles and outlines that should look the same at any zoom. */
  const [unit, setUnit] = useState(1)

  const svgRef = useRef<SVGSVGElement>(null)
  const textDraftRef = useRef(textDraft)
  textDraftRef.current = textDraft

  const dirty = doc !== initial
  const commit = useCallback(
    (next: EditDocument) => setHistory((current) => pushHistory(current, next)),
    []
  )

  // The document as drawn right now, including the gesture in progress.
  const live = useMemo<EditDocument>(() => {
    if (!gesture) return doc
    switch (gesture.type) {
      case "draw":
        return { ...doc, annotations: [...doc.annotations, gesture.annotation] }
      case "move":
        return {
          ...doc,
          annotations: doc.annotations.map((a) =>
            a.id === gesture.id ? translateAnnotation(gesture.original, gesture.dx, gesture.dy) : a
          ),
        }
      case "crop":
        return { ...doc, crop: gesture.rect }
    }
  }, [doc, gesture])

  const cropping = tool === "crop"
  // In crop mode, show the whole image plus a small margin so the edge handles aren't clipped.
  const cropMargin = Math.round(Math.max(image.width, image.height) * 0.015)
  const view = cropping
    ? {
        x: -cropMargin,
        y: -cropMargin,
        width: image.width + cropMargin * 2,
        height: image.height + cropMargin * 2,
      }
    : (live.crop ?? fullRect)
  const pixelatedUrl = usePixelatedUrl(screenshot.blob, true)
  const selected = live.annotations.find((a) => a.id === selectedId)

  // Track the zoom level so handles keep a constant on-screen size.
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const measure = () => {
      const ctm = svg.getScreenCTM()
      if (ctm && ctm.a > 0) setUnit(1 / ctm.a)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(svg)
    return () => observer.disconnect()
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the viewBox changes.
  useEffect(() => {
    const ctm = svgRef.current?.getScreenCTM()
    if (ctm && ctm.a > 0) setUnit(1 / ctm.a)
  }, [view.width, view.height])

  const toImagePoint = (event: { clientX: number; clientY: number }, clampToImage = true) => {
    const ctm = svgRef.current?.getScreenCTM()
    if (!ctm) return { x: 0, y: 0 }
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse())
    return clampToImage
      ? { x: clamp(p.x, 0, image.width), y: clamp(p.y, 0, image.height) }
      : { x: p.x, y: p.y }
  }

  // ---------- text ----------

  const commitText = useCallback(() => {
    const draft = textDraftRef.current
    if (!draft) return
    textDraftRef.current = null
    setTextDraft(null)
    const { annotation, isNew } = draft
    const keep = annotation.text.trim().length > 0
    setHistory((current) => {
      const annotations = current.present.annotations
      if (isNew) {
        return keep
          ? pushHistory(current, { ...current.present, annotations: [...annotations, annotation] })
          : current
      }
      const next = keep
        ? annotations.map((a) => (a.id === annotation.id ? annotation : a))
        : annotations.filter((a) => a.id !== annotation.id)
      return pushHistory(current, { ...current.present, annotations: next })
    })
    if (keep) setSelectedId(annotation.id)
  }, [])

  // ---------- pointer gestures ----------

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return
    const target = event.target as Element
    if (target.closest("foreignObject")) return
    if (textDraftRef.current) {
      commitText()
      return
    }
    const p = toImagePoint(event)
    const hitId = target.closest("[data-annotation-id]")?.getAttribute("data-annotation-id")
    const hit = doc.annotations.find((a) => a.id === hitId)
    let next: Gesture | null = null

    if (tool === "select") {
      setSelectedId(hit?.id ?? null)
      if (hit) next = { type: "move", id: hit.id, start: p, original: hit, dx: 0, dy: 0 }
    } else if (tool === "text") {
      if (hit?.kind === "text") {
        setSelectedId(hit.id)
        setTextDraft({ annotation: hit, isNew: false })
      } else {
        const annotation: TextAnnotation = {
          id: newId(),
          kind: "text",
          at: p,
          text: "",
          color,
          size,
        }
        setTextDraft({ annotation, isNew: true })
      }
      event.preventDefault()
      return
    } else if (tool === "crop") {
      const handle = target.closest("[data-handle]")?.getAttribute("data-handle") as Handle | null
      const current = doc.crop ?? fullRect
      const inside =
        p.x >= current.x &&
        p.x <= current.x + current.width &&
        p.y >= current.y &&
        p.y <= current.y + current.height
      const mode = handle ?? (doc.crop && inside ? "move" : "new")
      next = { type: "crop", mode, start: p, startRect: current, rect: current }
    } else {
      setSelectedId(null)
      next = { type: "draw", start: p, annotation: createShape(tool, p) }
    }

    if (next) {
      setGesture(next)
      svgRef.current?.setPointerCapture(event.pointerId)
    }
  }

  const createShape = (kind: DrawTool, p: Point): Annotation => {
    const id = newId()
    switch (kind) {
      case "arrow":
        return { id, kind, from: p, to: p, color, size }
      case "rect":
        return { id, kind, rect: { ...p, width: 0, height: 0 }, color, size }
      case "pixelate":
        return { id, kind, rect: { ...p, width: 0, height: 0 } }
      case "pen":
      case "highlight":
        return { id, kind, points: [p], color, size }
    }
  }

  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!gesture) return
    const p = toImagePoint(event)
    setGesture((g) => (g ? updateGesture(g, p, event.shiftKey) : g))
  }

  const updateGesture = (g: Gesture, p: Point, shift: boolean): Gesture => {
    if (g.type === "move") return { ...g, dx: p.x - g.start.x, dy: p.y - g.start.y }
    if (g.type === "crop") return { ...g, rect: cropRect(g, p) }
    const a = g.annotation
    switch (a.kind) {
      case "arrow":
        return { ...g, annotation: { ...a, to: shift ? snapAngle(a.from, p) : p } }
      case "rect":
      case "pixelate": {
        let end = p
        if (shift) {
          const side = Math.max(Math.abs(p.x - g.start.x), Math.abs(p.y - g.start.y))
          end = {
            x: g.start.x + Math.sign(p.x - g.start.x || 1) * side,
            y: g.start.y + Math.sign(p.y - g.start.y || 1) * side,
          }
        }
        return { ...g, annotation: { ...a, rect: normalizeRect(g.start, end) } }
      }
      case "pen":
      case "highlight":
        return { ...g, annotation: { ...a, points: [...a.points, p] } }
      default:
        return g
    }
  }

  const cropRect = (g: Extract<Gesture, { type: "crop" }>, p: Point): Rect => {
    const dx = p.x - g.start.x
    const dy = p.y - g.start.y
    const r = g.startRect
    if (g.mode === "new") return clampRect(normalizeRect(g.start, p), image)
    if (g.mode === "move") {
      return {
        ...r,
        x: clamp(r.x + dx, 0, image.width - r.width),
        y: clamp(r.y + dy, 0, image.height - r.height),
      }
    }
    let { x: left, y: top } = r
    let right = r.x + r.width
    let bottom = r.y + r.height
    if (g.mode.includes("w")) left += dx
    if (g.mode.includes("e")) right += dx
    if (g.mode.includes("n")) top += dy
    if (g.mode.includes("s")) bottom += dy
    return clampRect(normalizeRect({ x: left, y: top }, { x: right, y: bottom }), image)
  }

  const onPointerUp = () => {
    const g = gesture
    setGesture(null)
    if (!g) return
    if (g.type === "draw") {
      let annotation = g.annotation
      if (annotation.kind === "pen" || annotation.kind === "highlight") {
        annotation = { ...annotation, points: simplifyPoints(annotation.points, unit * 1.5) }
      }
      if (isMeaningful(annotation)) {
        commit({ ...doc, annotations: [...doc.annotations, annotation] })
      }
    } else if (g.type === "move") {
      if (g.dx !== 0 || g.dy !== 0) {
        commit({
          ...doc,
          annotations: doc.annotations.map((a) =>
            a.id === g.id ? translateAnnotation(g.original, g.dx, g.dy) : a
          ),
        })
      }
    } else if (g.rect.width >= 8 && g.rect.height >= 8) {
      const isFull = g.rect.width === image.width && g.rect.height === image.height
      commit({ ...doc, crop: isFull ? null : g.rect })
    }
  }

  // ---------- commands ----------

  const deleteSelected = useCallback(() => {
    if (!selectedId) return
    setHistory((current) =>
      pushHistory(current, {
        ...current.present,
        annotations: current.present.annotations.filter((a) => a.id !== selectedId),
      })
    )
    setSelectedId(null)
  }, [selectedId])

  const restyleSelected = (patch: { color?: string; size?: StrokeSize }) => {
    if (!selected || selected.kind === "pixelate") return
    commit({
      ...doc,
      annotations: doc.annotations.map((a) =>
        a.id === selected.id && a.kind !== "pixelate" ? { ...a, ...patch } : a
      ),
    })
  }

  const save = useCallback(async () => {
    commitText()
    setSaving(true)
    try {
      await onSave(isEdited(history.present) ? history.present : null)
    } finally {
      setSaving(false)
    }
  }, [commitText, history.present, onSave])

  const requestClose = useCallback(() => {
    if (dirty) setConfirmDiscard(true)
    else onClose()
  }, [dirty, onClose])

  // Keyboard shortcuts (not while typing text).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const typing = (event.target as HTMLElement).closest("textarea, input")
      if (typing) return
      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (mod && key === "z") {
        event.preventDefault()
        setHistory((h) => (event.shiftKey ? redo(h) : undo(h)))
        setSelectedId(null)
      } else if (mod && key === "y") {
        event.preventDefault()
        setHistory(redo)
      } else if (mod && (key === "s" || key === "enter")) {
        event.preventDefault()
        void save()
      } else if ((key === "delete" || key === "backspace") && selectedId) {
        event.preventDefault()
        deleteSelected()
      } else if (!mod && !event.altKey) {
        const match = toolList.find((t) => t.key.toLowerCase() === key)
        if (match) {
          setTool(match.id)
          if (match.id !== "select") setSelectedId(null)
        }
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [deleteSelected, save, selectedId])

  const cursor =
    tool === "select"
      ? "default"
      : tool === "text"
        ? "text"
        : tool === "crop"
          ? "crosshair"
          : "crosshair"

  return (
    <Dialog open onOpenChange={(open) => !open && requestClose()}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          if (textDraftRef.current) commitText()
          else if (selectedId) setSelectedId(null)
          else requestClose()
        }}
        className="top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none p-0 ring-0 sm:max-w-none data-open:zoom-in-100"
      >
        <DialogTitle className="sr-only">Edit screenshot</DialogTitle>
        <DialogDescription className="sr-only">
          Crop, draw, add text or pixelate parts of the screenshot. The original is kept.
        </DialogDescription>

        {/* Toolbar */}
        <div className="flex items-center gap-2 overflow-x-auto border-b border-border/60 bg-background/95 px-3 py-2 backdrop-blur">
          <ToggleGroup
            type="single"
            value={tool}
            onValueChange={(value) => {
              if (!value) return
              if (textDraftRef.current) commitText()
              setTool(value as Tool)
              if (value !== "select") setSelectedId(null)
            }}
            aria-label="Tool"
            spacing={1}
          >
            {toolList.map(({ id, label, key, icon: Icon }) => (
              <Tooltip key={id}>
                <TooltipTrigger asChild>
                  <ToggleGroupItem value={id} aria-label={label} variant="outline">
                    <Icon />
                  </ToggleGroupItem>
                </TooltipTrigger>
                <TooltipContent>
                  {label} <span className="opacity-60">({key})</span>
                </TooltipContent>
              </Tooltip>
            ))}
          </ToggleGroup>

          <Separator orientation="vertical" className="mx-1 h-6" />

          <ToggleGroup
            type="single"
            value={selected && "color" in selected ? selected.color : color}
            onValueChange={(value) => {
              if (!value) return
              setColor(value)
              restyleSelected({ color: value })
            }}
            aria-label="Colour"
            spacing={1}
          >
            {annotationColors.map((swatch) => (
              <ToggleGroupItem
                key={swatch.value}
                value={swatch.value}
                aria-label={swatch.name}
                className="group/swatch size-8 min-w-8 rounded-full p-0 hover:bg-transparent data-[state=on]:bg-transparent"
              >
                <span
                  className="size-5 rounded-full ring-1 ring-foreground/25 transition-transform group-hover/swatch:scale-110 group-data-[state=on]/swatch:ring-2 group-data-[state=on]/swatch:ring-foreground group-data-[state=on]/swatch:ring-offset-2 group-data-[state=on]/swatch:ring-offset-background"
                  style={{ backgroundColor: swatch.value }}
                />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          <Separator orientation="vertical" className="mx-1 h-6" />

          <ToggleGroup
            type="single"
            value={selected && "size" in selected ? selected.size : size}
            onValueChange={(value) => {
              if (!value) return
              setSize(value as StrokeSize)
              restyleSelected({ size: value as StrokeSize })
            }}
            aria-label="Size"
            spacing={1}
          >
            {sizes.map((s) => (
              <ToggleGroupItem key={s.id} value={s.id} aria-label={s.label} variant="outline">
                <span className={cn("rounded-full bg-current", s.dot)} />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          <Separator orientation="vertical" className="mx-1 h-6" />

          <IconButton
            label="Undo (Ctrl+Z)"
            icon={Undo2}
            disabled={history.past.length === 0}
            onClick={() => setHistory(undo)}
          />
          <IconButton
            label="Redo (Ctrl+Shift+Z)"
            icon={Redo2}
            disabled={history.future.length === 0}
            onClick={() => setHistory(redo)}
          />
          <IconButton
            label="Delete selected (Del)"
            icon={Trash2}
            disabled={!selectedId}
            onClick={deleteSelected}
          />

          <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
            {confirmDiscard ? (
              <>
                <span className="text-sm text-muted-foreground">Discard changes?</span>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDiscard(false)}>
                  Keep editing
                </Button>
                <Button variant="destructive" size="sm" onClick={onClose}>
                  Discard
                </Button>
              </>
            ) : (
              <>
                {isEdited(doc) ? (
                  <Button variant="ghost" size="sm" onClick={() => commit(emptyDocument())}>
                    <RotateCcw />
                    <span className="hidden md:inline">Revert to original</span>
                  </Button>
                ) : null}
                <Button variant="outline" size="sm" onClick={requestClose}>
                  <X />
                  Cancel
                </Button>
                <Button size="sm" onClick={() => void save()} disabled={saving || !dirty}>
                  <Check />
                  Save
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Canvas */}
        <div
          className={cn(
            "relative min-h-0 flex-1 bg-[conic-gradient(var(--color-muted)_25%,transparent_0_50%,var(--color-muted)_0_75%,transparent_0)] bg-size-[24px_24px] p-4 sm:p-8",
            // Room below the image for the crop hint, so it never covers a handle.
            cropping && "pb-16 sm:pb-16"
          )}
        >
          <svg
            ref={svgRef}
            viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
            className="size-full touch-none drop-shadow-xl select-none"
            style={{ cursor }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => setGesture(null)}
            aria-label="Screenshot canvas"
            role="application"
          >
            <image href={url} width={image.width} height={image.height} />
            {live.annotations.map((annotation) => (
              <AnnotationShape
                key={annotation.id}
                annotation={annotation}
                image={image}
                pixelatedUrl={pixelatedUrl}
                interactive={tool === "select" || tool === "text"}
                hidden={textDraft?.annotation.id === annotation.id}
              />
            ))}

            {selected && tool === "select" ? (
              <SelectionOutline rect={annotationBounds(selected, image)} unit={unit} />
            ) : null}

            {textDraft ? (
              <TextEditor
                draft={textDraft.annotation}
                image={image}
                unit={unit}
                onChange={(text) =>
                  setTextDraft((d) => (d ? { ...d, annotation: { ...d.annotation, text } } : d))
                }
                onDone={commitText}
              />
            ) : null}

            {cropping ? (
              <CropOverlay rect={live.crop ?? fullRect} image={image} unit={unit} />
            ) : null}
          </svg>

          {cropping ? (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
              <div className="pointer-events-auto flex items-center gap-2 rounded-full bg-background/95 px-4 py-1.5 text-sm shadow-lg ring-1 ring-foreground/10">
                <span className="text-muted-foreground">Drag to choose the area to keep</span>
                {doc.crop ? (
                  <Button variant="ghost" size="sm" onClick={() => commit({ ...doc, crop: null })}>
                    Reset crop
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function IconButton({
  label,
  icon: Icon,
  disabled,
  onClick,
}: {
  label: string
  icon: LucideIcon
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function SelectionOutline({ rect, unit }: { rect: Rect; unit: number }) {
  const pad = 6 * unit
  return (
    <rect
      x={rect.x - pad}
      y={rect.y - pad}
      width={rect.width + pad * 2}
      height={rect.height + pad * 2}
      fill="none"
      stroke="#3b82f6"
      strokeWidth={1.5 * unit}
      strokeDasharray={`${5 * unit} ${4 * unit}`}
      pointerEvents="none"
    />
  )
}

function TextEditor({
  draft,
  image,
  unit,
  onChange,
  onDone,
}: {
  draft: TextAnnotation
  image: { width: number; height: number }
  unit: number
  onChange: (text: string) => void
  onDone: () => void
}) {
  const size = fontSize(draft.size, image)
  const lines = Math.max(1, draft.text.split("\n").length)
  const width = Math.max(image.width - draft.at.x, size * 4)
  return (
    <foreignObject
      x={draft.at.x}
      y={draft.at.y - size * 0.1}
      width={width}
      height={(lines + 1) * size * TEXT_LINE_HEIGHT}
    >
      <textarea
        // biome-ignore lint/a11y/noAutofocus: the user just clicked to start typing here.
        autoFocus
        aria-label="Annotation text"
        value={draft.text}
        rows={lines}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onDone}
        onKeyDown={(event) => {
          if (
            event.key === "Escape" ||
            (event.key === "Enter" && (event.ctrlKey || event.metaKey))
          ) {
            event.preventDefault()
            event.stopPropagation()
            onDone()
          }
        }}
        placeholder="Type…"
        className="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 placeholder:text-current/50 focus:outline-none"
        style={{
          fontFamily: TEXT_FONT,
          fontSize: size,
          fontWeight: 600,
          lineHeight: TEXT_LINE_HEIGHT,
          color: draft.color,
          caretColor: draft.color,
          whiteSpace: "pre",
          WebkitTextStroke: `${Math.max(2, size * 0.16)}px ${textOutline(draft.color)}`,
          paintOrder: "stroke fill",
          outline: `${1.5 * unit}px dashed #3b82f6`,
          outlineOffset: `${4 * unit}px`,
        }}
      />
    </foreignObject>
  )
}

const handles: { id: Handle; x: number; y: number; cursor: string }[] = [
  { id: "nw", x: 0, y: 0, cursor: "nwse-resize" },
  { id: "n", x: 0.5, y: 0, cursor: "ns-resize" },
  { id: "ne", x: 1, y: 0, cursor: "nesw-resize" },
  { id: "e", x: 1, y: 0.5, cursor: "ew-resize" },
  { id: "se", x: 1, y: 1, cursor: "nwse-resize" },
  { id: "s", x: 0.5, y: 1, cursor: "ns-resize" },
  { id: "sw", x: 0, y: 1, cursor: "nesw-resize" },
  { id: "w", x: 0, y: 0.5, cursor: "ew-resize" },
]

function CropOverlay({
  rect,
  image,
  unit,
}: {
  rect: Rect
  image: { width: number; height: number }
  unit: number
}) {
  const visual = 14 * unit
  const hit = 32 * unit
  return (
    <g>
      <path
        d={`M0 0H${image.width}V${image.height}H0Z M${rect.x} ${rect.y}v${rect.height}h${rect.width}v${-rect.height}Z`}
        fill="rgb(0 0 0 / 0.55)"
        fillRule="evenodd"
        pointerEvents="none"
      />
      {/* Dark edge under a white line, so the frame shows on light and dark screenshots. */}
      <rect
        {...rect}
        fill="none"
        stroke="rgb(0 0 0 / 0.5)"
        strokeWidth={4 * unit}
        pointerEvents="none"
      />
      <rect
        {...rect}
        fill="transparent"
        stroke="#fff"
        strokeWidth={2 * unit}
        style={{ cursor: "move" }}
      />
      {[1 / 3, 2 / 3].map((f) => (
        <g key={f} stroke="rgb(255 255 255 / 0.45)" strokeWidth={unit} pointerEvents="none">
          <line
            x1={rect.x + rect.width * f}
            x2={rect.x + rect.width * f}
            y1={rect.y}
            y2={rect.y + rect.height}
          />
          <line
            y1={rect.y + rect.height * f}
            y2={rect.y + rect.height * f}
            x1={rect.x}
            x2={rect.x + rect.width}
          />
        </g>
      ))}
      {handles.map((h) => {
        const cx = rect.x + rect.width * h.x
        const cy = rect.y + rect.height * h.y
        return (
          <g key={h.id} data-handle={h.id} style={{ cursor: h.cursor }}>
            <rect x={cx - hit / 2} y={cy - hit / 2} width={hit} height={hit} fill="transparent" />
            <rect
              x={cx - visual / 2}
              y={cy - visual / 2}
              width={visual}
              height={visual}
              rx={3 * unit}
              fill="#fff"
              stroke="rgb(0 0 0 / 0.6)"
              strokeWidth={1.5 * unit}
            />
          </g>
        )
      })}
    </g>
  )
}
