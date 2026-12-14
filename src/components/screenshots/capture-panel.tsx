import { ClipboardPaste, HardDrive, ImageUp, ShieldCheck } from "lucide-react"
import { Fragment, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { useMounted } from "@/hooks/use-mounted"
import type { StorageInfo } from "@/lib/screenshots/db"
import { captureHints, currentPlatform, formatBytes } from "@/lib/screenshots/format"
import { cn } from "@/lib/utils"

export function Keys({ keys }: { keys: readonly string[] }) {
  return (
    <KbdGroup>
      {keys.map((key, index) => (
        <Fragment key={key}>
          {index > 0 ? <span className="text-muted-foreground">+</span> : null}
          <Kbd>{key}</Kbd>
        </Fragment>
      ))}
    </KbdGroup>
  )
}

/** Where screenshots come in: paste hint for this OS, drop target and file picker. */
export function CapturePanel({
  compact,
  onFiles,
}: {
  compact: boolean
  onFiles: (files: File[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const mounted = useMounted()
  // Platform is only known in the browser; prerender shows the Windows hint as a neutral default.
  const platform = mounted ? currentPlatform() : "windows"
  const hint = captureHints[platform]

  return (
    <div
      className={cn(
        "flex flex-col items-center gap-4 rounded-xl border-2 border-dashed border-primary/30 bg-primary/3 text-center",
        compact ? "px-4 py-5 sm:flex-row sm:text-left" : "px-6 py-12"
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/20",
          compact ? "size-11" : "size-14"
        )}
      >
        <ClipboardPaste className={compact ? "size-5" : "size-7"} aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className={cn("font-heading font-semibold", compact ? "text-base" : "text-lg")}>
          Paste a screenshot with <Keys keys={hint.paste} />
        </p>
        <p className="text-sm text-pretty text-muted-foreground">
          Copy one to the clipboard with <Keys keys={hint.capture} />
          {platform === "mac" ? (
            <>
              . <Keys keys={["⌘", "⇧", "4"]} /> saves to the desktop instead: drag that file here.
            </>
          ) : (
            <>, or drop image files anywhere on this page.</>
          )}
        </p>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          if (files.length > 0) onFiles(files)
          event.target.value = ""
        }}
      />
      <Button variant="outline" onClick={() => input.current?.click()}>
        <ImageUp />
        Choose images
      </Button>
    </div>
  )
}

/** How much this site stores, and whether the browser promised to keep it. */
export function StorageMeter({
  count,
  bytes,
  storage,
}: {
  count: number
  bytes: number
  storage: StorageInfo
}) {
  const share = storage.usage && storage.quota ? storage.usage / storage.quota : undefined
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <HardDrive className="size-3.5" aria-hidden="true" />
        {count} {count === 1 ? "screenshot" : "screenshots"} · {formatBytes(bytes)}
        {storage.quota ? <> of {formatBytes(storage.quota)} available</> : null}
      </span>
      {share !== undefined ? (
        // biome-ignore lint/a11y/useSemanticElements: a styled bar; <meter> can't be themed consistently.
        <span
          className="h-1.5 w-24 overflow-hidden rounded-full bg-muted"
          role="meter"
          aria-label="Storage used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
        >
          <span
            className="block h-full rounded-full bg-primary"
            style={{ width: `${Math.max(2, Math.min(100, share * 100))}%` }}
          />
        </span>
      ) : null}
      {count > 0 ? (
        <span className="flex items-center gap-1.5">
          <ShieldCheck
            className={cn("size-3.5", storage.persisted ? "text-primary" : "")}
            aria-hidden="true"
          />
          {storage.persisted
            ? "Protected from automatic cleanup"
            : "May be cleared if the disk runs low"}
        </span>
      ) : null}
    </div>
  )
}
