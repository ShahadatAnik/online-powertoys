import { ClipboardCheck, FolderOpen, FolderSync, Zap } from "lucide-react"
import { useId } from "react"
import { Keys } from "@/components/screenshots/capture-panel"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import type { ClipboardState, FolderState } from "@/hooks/use-auto-save"
import { useMounted } from "@/hooks/use-mounted"
import { currentPlatform } from "@/lib/screenshots/format"
import { cn } from "@/lib/utils"

interface AutoSavePanelProps {
  folder: FolderState
  clipboard: ClipboardState
  onChooseFolder: () => void
  onResumeFolder: () => void
  onStopFolder: () => void
  onClipboardChange: (enabled: boolean) => void
}

/** Opt-in automatic saving: watch the OS screenshot folder, and read the clipboard on focus. */
export function AutoSavePanel({
  folder,
  clipboard,
  onChooseFolder,
  onResumeFolder,
  onStopFolder,
  onClipboardChange,
}: AutoSavePanelProps) {
  const mounted = useMounted()
  const switchId = useId()
  const mac = mounted && currentPlatform() === "mac"
  const unsupported = folder.status === "unsupported" && clipboard === "unsupported"
  const active = folder.status === "watching" || clipboard === "on"

  return (
    <section
      aria-labelledby="auto-save-title"
      className="rounded-xl border border-border/70 bg-card/60 p-4 sm:p-5"
    >
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2
          id="auto-save-title"
          className="flex items-center gap-2 font-heading text-base font-semibold"
        >
          <Zap className="size-4 text-primary" aria-hidden="true" />
          Auto-save
        </h2>
        <span className="text-xs text-muted-foreground">
          {unsupported
            ? "Needs Chrome or Edge on a computer. Pasting and dropping work everywhere."
            : "Save new screenshots without pasting, while this page is open."}
        </span>
        {active ? <LiveDot label="On" className="ml-auto" /> : null}
      </div>

      <div className={cn("grid gap-3 md:grid-cols-2", unsupported && "opacity-60")}>
        <div className="flex flex-col gap-3 rounded-lg bg-muted/40 p-4">
          <div className="flex items-start gap-3">
            <FolderSync className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">Watch your screenshots folder</p>
              <p className="text-xs text-pretty text-muted-foreground">
                {mac ? (
                  <>
                    macOS saves <Keys keys={["⌘", "⇧", "3"]} /> and <Keys keys={["⌘", "⇧", "4"]} />{" "}
                    captures to the <strong className="font-medium">Desktop</strong>. Choose it and
                    new ones appear here by themselves.
                  </>
                ) : (
                  <>
                    Windows 11 saves every <Keys keys={["Win", "⇧", "S"]} /> capture to{" "}
                    <strong className="font-medium">Pictures › Screenshots</strong>. Choose that
                    folder and new ones appear here by themselves.
                  </>
                )}
              </p>
            </div>
          </div>
          <FolderControls
            folder={folder}
            onChoose={onChooseFolder}
            onResume={onResumeFolder}
            onStop={onStopFolder}
          />
        </div>

        <div className="flex flex-col gap-3 rounded-lg bg-muted/40 p-4">
          <div className="flex items-start gap-3">
            <ClipboardCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-1">
              <label htmlFor={switchId} className="block text-sm font-medium">
                Save from the clipboard
              </label>
              <p className="text-xs text-pretty text-muted-foreground">
                Each time you come back to this tab, a new screenshot on the clipboard is saved. No
                need to press <Keys keys={mac ? ["⌘", "V"] : ["Ctrl", "V"]} />.
              </p>
            </div>
            <Switch
              id={switchId}
              checked={clipboard === "on"}
              disabled={clipboard === "unsupported"}
              onCheckedChange={onClipboardChange}
            />
          </div>
          <p
            className={cn(
              "text-xs",
              clipboard === "blocked" ? "text-destructive" : "text-muted-foreground"
            )}
          >
            {clipboard === "on" ? (
              <LiveDot label="Saving new clipboard screenshots" />
            ) : clipboard === "blocked" ? (
              "Clipboard access is blocked. Turn the switch on and allow it when asked."
            ) : clipboard === "unsupported" ? (
              "This browser asks before every clipboard read, so it can't do this."
            ) : (
              "Your browser asks once for permission to see the clipboard."
            )}
          </p>
        </div>
      </div>

      {active ? (
        <p className="mt-3 text-xs text-pretty text-muted-foreground">
          Runs while this page is open. Keep it in a pinned tab, or install the site as an app from
          the address bar. Screenshots taken while it's closed are picked up from the folder next
          time.
        </p>
      ) : null}
    </section>
  )
}

function FolderControls({
  folder,
  onChoose,
  onResume,
  onStop,
}: {
  folder: FolderState
  onChoose: () => void
  onResume: () => void
  onStop: () => void
}) {
  switch (folder.status) {
    case "watching":
      return (
        <div className="flex flex-wrap items-center gap-2">
          <LiveDot label={`Watching “${folder.name}”`} className="mr-auto text-xs" />
          <Button size="sm" variant="ghost" onClick={onChoose}>
            Change
          </Button>
          <Button size="sm" variant="outline" onClick={onStop}>
            Stop
          </Button>
        </div>
      )
    case "paused":
      return (
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto text-xs text-muted-foreground">
            Paused: the browser needs your OK to read “{folder.name}” again.
          </span>
          <Button size="sm" onClick={onResume}>
            Resume watching
          </Button>
          <Button size="sm" variant="ghost" onClick={onStop}>
            Stop
          </Button>
        </div>
      )
    case "missing":
      return (
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto text-xs text-destructive">
            “{folder.name}” was moved or deleted.
          </span>
          <Button size="sm" onClick={onChoose}>
            Choose again
          </Button>
          <Button size="sm" variant="ghost" onClick={onStop}>
            Stop
          </Button>
        </div>
      )
    default:
      return (
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          disabled={folder.status === "unsupported"}
          onClick={onChoose}
        >
          <FolderOpen />
          Choose folder
        </Button>
      )
  }
}

function LiveDot({ label, className }: { label: string; className?: string }) {
  return (
    <span className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", className)}>
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60 motion-reduce:hidden" />
        <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
      </span>
      {label}
    </span>
  )
}
