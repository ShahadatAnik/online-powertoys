import { useCallback, useEffect, useRef, useState } from "react"
import {
  clearScreenshots,
  deleteScreenshot,
  listScreenshots,
  requestPersistence,
  type StorageInfo,
  saveScreenshot,
  storageInfo,
} from "@/lib/screenshots/db"
import { fingerprintOf, sameImage } from "@/lib/screenshots/fingerprint"
import { isEdited } from "@/lib/screenshots/geometry"
import { decodeImage, makeThumbnail } from "@/lib/screenshots/render"
import type { EditDocument, Screenshot, ScreenshotSource } from "@/lib/screenshots/types"

type Status = "loading" | "ready" | "unsupported"

/** An image to save, with what's known about it. */
export interface IncomingImage {
  blob: Blob
  /** When it was taken; defaults to now. Files from a watched folder use their modified time. */
  createdAt?: number
  fileName?: string
}

export interface AddResult {
  added: Screenshot[]
  /** Already-saved screenshots that the incoming images matched. */
  duplicates: Screenshot[]
}

/** Creates a screenshot record from an image Blob: reads its size and renders a thumbnail. */
export async function createScreenshot(
  blob: Blob,
  source: ScreenshotSource,
  createdAt: number,
  fileName?: string
): Promise<Screenshot> {
  const image = await decodeImage(blob)
  const { width, height } = image
  const fingerprint = fingerprintOf(image)
  image.close()
  return {
    id: crypto.randomUUID(),
    createdAt,
    updatedAt: createdAt,
    blob,
    type: blob.type || "image/png",
    size: blob.size,
    width,
    height,
    thumb: await makeThumbnail(blob, null),
    note: "",
    edits: null,
    source,
    pinnedAt: null,
    fingerprint,
    ...(fileName ? { fileName } : {}),
  }
}

const isQuotaError = (error: unknown) =>
  error instanceof DOMException && error.name === "QuotaExceededError"

const newestFirst = (a: Screenshot, b: Screenshot) => b.createdAt - a.createdAt

/**
 * Screenshot history backed by IndexedDB. Loads after mount only, so prerendered HTML and
 * the first client render agree.
 */
export function useScreenshots() {
  const [status, setStatus] = useState<Status>("loading")
  const [items, setItems] = useState<Screenshot[]>([])
  const [storage, setStorage] = useState<StorageInfo>({ persisted: false })
  // The list as of the latest change, readable synchronously: duplicate checks must see
  // screenshots added a moment ago, before React re-renders.
  const current = useRef<Screenshot[]>([])
  // Saves run one at a time, so the clipboard and a watched folder delivering the same
  // capture together can't both pass the duplicate check.
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const commit = useCallback((change: (list: Screenshot[]) => Screenshot[]) => {
    current.current = change(current.current)
    setItems(current.current)
  }, [])

  const refreshStorage = useCallback(() => {
    storageInfo().then(setStorage)
  }, [])

  useEffect(() => {
    if (typeof indexedDB === "undefined") {
      setStatus("unsupported")
      return
    }
    listScreenshots()
      .then((list) => {
        commit(() => list)
        setStatus("ready")
      })
      .catch(() => setStatus("unsupported"))
    refreshStorage()
  }, [commit, refreshStorage])

  /**
   * Saves images, skipping ones already saved. Throws a readable error when nothing could
   * be saved because of a problem (not because everything was a duplicate).
   */
  const add = useCallback(
    (incoming: IncomingImage[], source: ScreenshotSource): Promise<AddResult> => {
      const run = async () => {
        const images = incoming.filter((image) => image.blob.type.startsWith("image/"))
        if (images.length === 0) throw new Error("That isn't an image.")
        const now = Date.now()
        const added: Screenshot[] = []
        const duplicates: Screenshot[] = []
        try {
          for (const [index, image] of images.entries()) {
            // Offset by index so several images pasted at once keep their order.
            const screenshot = await createScreenshot(
              image.blob,
              source,
              image.createdAt ?? now + index,
              image.fileName
            )
            const existing = current.current.find((item) => sameImage(item, screenshot))
            if (existing) {
              duplicates.push(existing)
              continue
            }
            await saveScreenshot(screenshot)
            added.push(screenshot)
            commit((list) => [screenshot, ...list].sort(newestFirst))
          }
        } catch (error) {
          if (isQuotaError(error))
            throw new Error("Browser storage is full. Delete a few screenshots.")
          if (added.length === 0) throw new Error("That image couldn't be read.")
        } finally {
          if (added.length > 0) {
            await requestPersistence()
            refreshStorage()
          }
        }
        return { added, duplicates }
      }
      const result = queue.current.then(run, run)
      queue.current = result.catch(() => undefined)
      return result
    },
    [commit, refreshStorage]
  )

  const update = useCallback(
    async (screenshot: Screenshot) => {
      const next = { ...screenshot, updatedAt: Date.now() }
      await saveScreenshot(next)
      commit((list) => list.map((item) => (item.id === next.id ? next : item)))
      return next
    },
    [commit]
  )

  /** Saves edits (or clears them with null) and refreshes the thumbnail. */
  const saveEdits = useCallback(
    async (screenshot: Screenshot, edits: EditDocument | null) => {
      const kept = isEdited(edits) ? edits : null
      const thumb = await makeThumbnail(screenshot.blob, kept)
      return update({ ...screenshot, edits: kept, thumb })
    },
    [update]
  )

  /** Pins to the top of the gallery, or unpins. */
  const togglePin = useCallback(
    (screenshot: Screenshot) =>
      update({ ...screenshot, pinnedAt: screenshot.pinnedAt ? null : Date.now() }),
    [update]
  )

  const remove = useCallback(
    async (screenshot: Screenshot) => {
      await deleteScreenshot(screenshot.id)
      commit((list) => list.filter((item) => item.id !== screenshot.id))
      refreshStorage()
    },
    [commit, refreshStorage]
  )

  /** Puts a deleted screenshot back (for Undo). */
  const restore = useCallback(
    async (screenshot: Screenshot) => {
      await saveScreenshot(screenshot)
      commit((list) =>
        [...list.filter((item) => item.id !== screenshot.id), screenshot].sort(newestFirst)
      )
      refreshStorage()
    },
    [commit, refreshStorage]
  )

  const removeAll = useCallback(async () => {
    await clearScreenshots()
    commit(() => [])
    refreshStorage()
  }, [commit, refreshStorage])

  return {
    status,
    items,
    storage,
    add,
    update,
    saveEdits,
    togglePin,
    remove,
    restore,
    removeAll,
  }
}
