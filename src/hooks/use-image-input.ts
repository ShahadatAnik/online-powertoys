import { useEffect, useEffectEvent, useState } from "react"
import type { ScreenshotSource } from "@/lib/screenshots/types"

const imagesFrom = (list: FileList | DataTransferItemList | undefined | null): File[] => {
  if (!list) return []
  const entries: (File | DataTransferItem)[] = Array.from(
    list as ArrayLike<File | DataTransferItem>
  )
  const files: File[] = []
  for (const entry of entries) {
    const file = entry instanceof File ? entry : entry.kind === "file" ? entry.getAsFile() : null
    if (file?.type.startsWith("image/")) files.push(file)
  }
  return files
}

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || Boolean(target.closest("input, textarea, select")))

const hasFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes("Files"))

/**
 * Page-wide image input: paste (Ctrl/⌘+V) and drag-and-drop anywhere on the page.
 * Pasting into a text field is left alone unless the clipboard holds only an image.
 */
export function useImageInput({
  enabled,
  onImages,
}: {
  enabled: boolean
  onImages: (files: File[], source: ScreenshotSource) => void
}) {
  const [dragging, setDragging] = useState(false)
  const handle = useEffectEvent(onImages)

  useEffect(() => {
    if (!enabled) return
    let depth = 0

    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData
      const files =
        imagesFrom(data?.files).length > 0 ? imagesFrom(data?.files) : imagesFrom(data?.items)
      if (files.length === 0) return
      if (isEditable(event.target) && data?.types.includes("text/plain")) return
      event.preventDefault()
      handle(files, "paste")
    }
    const onDragEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth++
      setDragging(true)
    }
    const onDragLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"
    }
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth = 0
      setDragging(false)
      const files = imagesFrom(event.dataTransfer?.files)
      if (files.length > 0) handle(files, "drop")
    }

    window.addEventListener("paste", onPaste)
    window.addEventListener("dragenter", onDragEnter)
    window.addEventListener("dragleave", onDragLeave)
    window.addEventListener("dragover", onDragOver)
    window.addEventListener("drop", onDrop)
    return () => {
      window.removeEventListener("paste", onPaste)
      window.removeEventListener("dragenter", onDragEnter)
      window.removeEventListener("dragleave", onDragLeave)
      window.removeEventListener("dragover", onDragOver)
      window.removeEventListener("drop", onDrop)
      setDragging(false)
    }
  }, [enabled])

  return { dragging }
}
