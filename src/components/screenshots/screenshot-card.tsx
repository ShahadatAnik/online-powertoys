import { format } from "date-fns"
import { Copy, Download, Pencil, Pin, PinOff, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useObjectUrl } from "@/hooks/use-object-url"
import { isEdited, viewRect } from "@/lib/screenshots/geometry"
import type { Screenshot } from "@/lib/screenshots/types"
import { cn } from "@/lib/utils"

interface ScreenshotCardProps {
  screenshot: Screenshot
  /** Show the date as well as the time (in the Pinned section, which mixes days). */
  showDate?: boolean
  onOpen: () => void
  onPin: () => void
  onEdit: () => void
  onCopy: () => void
  onDownload: () => void
  onDelete: () => void
}

export function ScreenshotCard({
  screenshot,
  showDate,
  onOpen,
  onPin,
  onEdit,
  onCopy,
  onDownload,
  onDelete,
}: ScreenshotCardProps) {
  const thumb = useObjectUrl(screenshot.thumb)
  const view = viewRect(screenshot.edits, screenshot)
  const time = format(screenshot.createdAt, showDate ? "d MMM, HH:mm" : "HH:mm")
  const pinned = Boolean(screenshot.pinnedAt)

  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 transition-shadow hover:shadow-lg hover:shadow-primary/5 hover:ring-primary/40",
        pinned && "ring-primary/30"
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="block w-full text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
        aria-label={`Open ${pinned ? "pinned " : ""}screenshot from ${time}${screenshot.note ? `: ${screenshot.note}` : ""}`}
      >
        <div className="aspect-16/10 overflow-hidden bg-muted">
          {thumb ? (
            <img
              src={thumb}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.02] motion-reduce:transition-none"
            />
          ) : null}
        </div>
        <div className="flex items-center gap-2 px-3 py-2.5 text-xs">
          {pinned ? (
            <Pin className="size-3.5 shrink-0 fill-current text-primary" aria-hidden="true" />
          ) : null}
          <span className="font-medium tabular-nums">{time}</span>
          <span className="text-muted-foreground tabular-nums">
            {Math.round(view.width)}×{Math.round(view.height)}
          </span>
          {isEdited(screenshot.edits) ? (
            <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[0.65rem] font-medium text-primary">
              Edited
            </span>
          ) : null}
          {screenshot.note ? (
            <span className="min-w-0 flex-1 truncate text-right text-muted-foreground">
              {screenshot.note}
            </span>
          ) : null}
        </div>
      </button>

      <div className="absolute top-2 right-2 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
        <CardAction
          label={pinned ? "Unpin" : "Pin to top"}
          onClick={onPin}
          icon={pinned ? <PinOff /> : <Pin />}
        />
        <CardAction label="Edit" onClick={onEdit} icon={<Pencil />} />
        <CardAction label="Copy" onClick={onCopy} icon={<Copy />} />
        <CardAction label="Download" onClick={onDownload} icon={<Download />} />
        <CardAction label="Delete" onClick={onDelete} icon={<Trash2 />} />
      </div>
    </div>
  )
}

function CardAction({
  label,
  onClick,
  icon,
}: {
  label: string
  onClick: () => void
  icon: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="secondary"
          size="icon-sm"
          aria-label={label}
          onClick={onClick}
          className="shadow-sm backdrop-blur"
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
