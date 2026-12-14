import { createFileRoute } from "@tanstack/react-router"
import { ImageDown, Info, Pin, Search, SearchX, Trash2, TriangleAlert, X } from "lucide-react"
import { useDeferredValue, useState } from "react"
import { toast } from "sonner"
import { AutoSavePanel } from "@/components/screenshots/auto-save-panel"
import { CapturePanel, StorageMeter } from "@/components/screenshots/capture-panel"
import { ScreenshotCard } from "@/components/screenshots/screenshot-card"
import { ScreenshotEditor } from "@/components/screenshots/screenshot-editor"
import { ScreenshotViewer } from "@/components/screenshots/screenshot-viewer"
import { ToolLayout } from "@/components/tool-layout"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group"
import { Skeleton } from "@/components/ui/skeleton"
import { type SaveImage, useAutoSave } from "@/hooks/use-auto-save"
import { useImageInput } from "@/hooks/use-image-input"
import { useMounted } from "@/hooks/use-mounted"
import { useObjectUrl } from "@/hooks/use-object-url"
import { useScreenshots } from "@/hooks/use-screenshots"
import { copyScreenshot, downloadScreenshot } from "@/lib/screenshots/actions"
import { groupByDay, isSafari, splitPinned } from "@/lib/screenshots/format"
import type { EditDocument, Screenshot, ScreenshotSource } from "@/lib/screenshots/types"
import { toolSeo } from "@/lib/seo"
import { getTool } from "@/lib/tools"

const tool = getTool("/tools/screenshot-keeper")

export const Route = createFileRoute("/tools/screenshot-keeper")({
  head: () => toolSeo(tool),
  component: ScreenshotKeeperPage,
})

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function ScreenshotKeeperPage() {
  const { status, items, storage, add, update, saveEdits, togglePin, remove, restore, removeAll } =
    useScreenshots()
  const mounted = useMounted()
  const [query, setQuery] = useState("")
  const deferredQuery = useDeferredValue(query.trim().toLowerCase())
  const [viewingId, setViewingId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  const filtered = deferredQuery
    ? items.filter((item) =>
        `${item.note}\n${item.fileName ?? ""}`.toLowerCase().includes(deferredQuery)
      )
    : items
  // Pinned screenshots come first, in the gallery and when stepping through the viewer.
  const { pinned, rest, ordered } = splitPinned(filtered)
  const groups = groupByDay(rest, new Date())
  const totalBytes = items.reduce((sum, item) => sum + item.size, 0)
  const viewingIndex = ordered.findIndex((item) => item.id === viewingId)
  const editing = items.find((item) => item.id === editingId)

  const saveAutomatically: SaveImage = async (blob, source, meta) => {
    const { added } = await add([{ blob, ...meta }], source)
    const [saved] = added
    if (!saved) return "duplicate"
    toast.success(
      source === "folder" ? "New screenshot saved from your folder" : "Saved from the clipboard",
      { action: { label: "View", onClick: () => setViewingId(saved.id) } }
    )
    return "added"
  }

  const autoSave = useAutoSave({ ready: status === "ready", save: saveAutomatically })

  const ingest = async (files: File[], source: ScreenshotSource) => {
    try {
      const { added, duplicates } = await add(
        // Pasted images are all called "image.png"; only real file names are worth keeping.
        files.map((file) => ({ blob: file, fileName: source === "paste" ? undefined : file.name })),
        source
      )
      const [existing] = duplicates
      if (added.length === 0 && existing) {
        toast("Already saved", {
          description: "That screenshot is already in your history.",
          action: { label: "View", onClick: () => setViewingId(existing.id) },
        })
      } else {
        const saved = added.length === 1 ? "Screenshot saved" : `${added.length} screenshots saved`
        toast.success(duplicates.length > 0 ? `${saved}, ${duplicates.length} already here` : saved)
      }
      if (source === "paste" && files[0]) void autoSave.rememberClipboard(files[0])
    } catch (error) {
      toast.error(message(error))
    }
  }

  const { dragging } = useImageInput({
    enabled: status === "ready" && !editing,
    onImages: (files, source) => void ingest(files, source),
  })

  const pin = async (screenshot: Screenshot) => {
    try {
      const next = await togglePin(screenshot)
      toast.success(next.pinnedAt ? "Pinned to the top" : "Unpinned")
    } catch (error) {
      toast.error(message(error))
    }
  }

  const copy = async (screenshot: Screenshot) => {
    try {
      const png = await copyScreenshot(screenshot)
      // So clipboard auto-save doesn't save our own copy back as a new screenshot.
      void autoSave.rememberClipboard(png)
      toast.success("Copied to clipboard")
    } catch (error) {
      toast.error(message(error))
    }
  }

  const download = async (screenshot: Screenshot) => {
    try {
      await downloadScreenshot(screenshot)
    } catch (error) {
      toast.error(message(error))
    }
  }

  const del = async (screenshot: Screenshot) => {
    // Keep the viewer open on a neighbour when deleting the one being viewed.
    if (screenshot.id === viewingId) {
      const neighbour = ordered[viewingIndex + 1] ?? ordered[viewingIndex - 1]
      setViewingId(neighbour?.id ?? null)
    }
    try {
      await remove(screenshot)
      toast("Screenshot deleted", {
        action: { label: "Undo", onClick: () => void restore(screenshot) },
      })
    } catch (error) {
      toast.error(message(error))
    }
  }

  const saveNote = async (screenshot: Screenshot, note: string) => {
    try {
      await update({ ...screenshot, note })
    } catch (error) {
      toast.error(message(error))
    }
  }

  const saveEditor = async (screenshot: Screenshot, edits: EditDocument | null) => {
    try {
      await saveEdits(screenshot, edits)
      setEditingId(null)
      toast.success(edits ? "Edits saved. The original is kept." : "Reverted to the original")
    } catch (error) {
      toast.error(message(error))
    }
  }

  return (
    <ToolLayout
      tool={tool}
      actions={
        items.length > 0 ? (
          <Button variant="outline" size="sm" onClick={() => setConfirmClear(true)}>
            <Trash2 />
            Delete all
          </Button>
        ) : null
      }
    >
      <div className="space-y-6">
        {status === "unsupported" ? (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>This browser can't store screenshots here</AlertTitle>
            <AlertDescription>
              Storage is blocked, which usually means a private window or disabled site data. Open
              this page in a normal window to keep screenshots.
            </AlertDescription>
          </Alert>
        ) : null}
        {mounted && isSafari(navigator.userAgent) ? (
          <Alert>
            <Info />
            <AlertTitle>Safari clears storage after 7 days away</AlertTitle>
            <AlertDescription>
              If you don't open this page for a week, Safari may delete your screenshots. Download
              the ones you need to keep, or use Chrome, Edge or Firefox for long-term history.
            </AlertDescription>
          </Alert>
        ) : null}

        <CapturePanel compact={items.length > 0} onFiles={(files) => void ingest(files, "file")} />

        <AutoSavePanel
          folder={autoSave.folder}
          clipboard={autoSave.clipboard}
          onChooseFolder={async () => {
            try {
              const name = await autoSave.chooseFolder()
              if (name)
                toast.success(`Watching “${name}”`, {
                  description: "New screenshots saved there will appear here.",
                })
            } catch (error) {
              toast.error(message(error))
            }
          }}
          onResumeFolder={() => void autoSave.resumeFolder().catch(() => undefined)}
          onStopFolder={() => void autoSave.stopFolder()}
          onClipboardChange={async (enabled) => {
            try {
              await autoSave.setClipboardEnabled(enabled)
              if (enabled) toast.success("New screenshots on the clipboard will be saved")
            } catch (error) {
              toast.error(message(error))
            }
          }}
        />

        {status === "loading" ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="aspect-16/12 rounded-xl" />
            ))}
          </div>
        ) : null}

        {status === "ready" && items.length > 0 ? (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <StorageMeter count={items.length} bytes={totalBytes} storage={storage} />
              <InputGroup className="sm:max-w-64">
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput
                  type="search"
                  aria-label="Search notes"
                  placeholder="Search notes"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query ? (
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      size="icon-xs"
                      aria-label="Clear search"
                      onClick={() => setQuery("")}
                    >
                      <X />
                    </InputGroupButton>
                  </InputGroupAddon>
                ) : null}
              </InputGroup>
            </div>

            {filtered.length === 0 ? (
              <Empty className="border border-dashed">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <SearchX />
                  </EmptyMedia>
                  <EmptyTitle>No notes match “{query}”</EmptyTitle>
                  <EmptyDescription>Search looks through the notes you've added.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <div className="space-y-10">
                {pinned.length > 0 ? (
                  <section aria-labelledby="pinned-heading">
                    <h2
                      id="pinned-heading"
                      className="mb-3 flex items-baseline gap-2 text-sm font-medium"
                    >
                      <Pin
                        className="size-3.5 self-center fill-current text-primary"
                        aria-hidden="true"
                      />
                      Pinned
                      <span className="text-xs font-normal text-muted-foreground">
                        {pinned.length}
                      </span>
                    </h2>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {pinned.map((item) => (
                        <ScreenshotCard
                          key={item.id}
                          screenshot={item}
                          showDate
                          onOpen={() => setViewingId(item.id)}
                          onPin={() => void pin(item)}
                          onEdit={() => setEditingId(item.id)}
                          onCopy={() => void copy(item)}
                          onDownload={() => void download(item)}
                          onDelete={() => void del(item)}
                        />
                      ))}
                    </div>
                  </section>
                ) : null}
                {groups.map((group) => (
                  <section key={group.day} aria-labelledby={`day-${group.day}`}>
                    <h2
                      id={`day-${group.day}`}
                      className="mb-3 flex items-baseline gap-2 text-sm font-medium"
                    >
                      {group.label}
                      <span className="text-xs font-normal text-muted-foreground">
                        {group.items.length}
                      </span>
                    </h2>
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {group.items.map((item) => (
                        <ScreenshotCard
                          key={item.id}
                          screenshot={item}
                          onOpen={() => setViewingId(item.id)}
                          onPin={() => void pin(item)}
                          onEdit={() => setEditingId(item.id)}
                          onCopy={() => void copy(item)}
                          onDownload={() => void download(item)}
                          onDelete={() => void del(item)}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}
          </>
        ) : null}

        {status === "ready" && items.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground">
            Your screenshots will appear here, grouped by day. They stay on this device only.
          </p>
        ) : null}
      </div>

      {viewingIndex >= 0 && !editing ? (
        <ScreenshotViewer
          items={ordered}
          index={viewingIndex}
          onIndexChange={(index) => setViewingId(ordered[index]?.id ?? null)}
          onClose={() => setViewingId(null)}
          onPin={(screenshot) => void pin(screenshot)}
          onEdit={(screenshot) => setEditingId(screenshot.id)}
          onCopy={(screenshot) => void copy(screenshot)}
          onDownload={(screenshot) => void download(screenshot)}
          onDelete={(screenshot) => void del(screenshot)}
          onNoteChange={(screenshot, note) => void saveNote(screenshot, note)}
        />
      ) : null}

      {editing ? (
        <EditorHost
          key={editing.id}
          screenshot={editing}
          onClose={() => setEditingId(null)}
          onSave={(edits) => saveEditor(editing, edits)}
        />
      ) : null}

      {dragging ? (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-6 backdrop-blur-sm">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-primary px-12 py-10 text-primary">
            <ImageDown className="size-10" aria-hidden="true" />
            <p className="font-heading text-lg font-semibold">Drop to save</p>
          </div>
        </div>
      ) : null}

      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete all {items.length} screenshots?</DialogTitle>
            <DialogDescription>
              They are removed from this browser for good. This can't be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmClear(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                await removeAll()
                setConfirmClear(false)
                toast.success("All screenshots deleted")
              }}
            >
              Delete all
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ToolLayout>
  )
}

/** Loads the original image URL, then shows the editor. */
function EditorHost({
  screenshot,
  onClose,
  onSave,
}: {
  screenshot: Screenshot
  onClose: () => void
  onSave: (edits: EditDocument | null) => Promise<void>
}) {
  const url = useObjectUrl(screenshot.blob)
  if (!url) return null
  return <ScreenshotEditor screenshot={screenshot} url={url} onClose={onClose} onSave={onSave} />
}
