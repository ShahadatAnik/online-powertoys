import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react"
import {
  canWatchFolders,
  clipboardPermission,
  type FolderCursor,
  type FolderHandle,
  findNewImages,
  folderPermission,
  markFailed,
  markImported,
  newCursor,
  pickFolder,
  readClipboardImage,
} from "@/lib/screenshots/auto-save"
import { deleteSetting, getSetting, setSetting } from "@/lib/screenshots/db"
import {
  decodeFingerprint,
  encodeFingerprint,
  type Fingerprinted,
  fingerprintOf,
  sameImage,
} from "@/lib/screenshots/fingerprint"
import { currentPlatform } from "@/lib/screenshots/format"
import { decodeImage } from "@/lib/screenshots/render"
import type { ScreenshotSource } from "@/lib/screenshots/types"

const FOLDER_SETTING = "watch-folder"
const CLIPBOARD_ON = "screenshot-keeper:auto-clipboard"
const LAST_CLIPBOARD = "screenshot-keeper:last-clipboard"
/** How often a watched folder is checked while the tab is visible. Hidden tabs are throttled. */
const SCAN_EVERY_MS = 3000

interface StoredFolder {
  handle: FolderHandle
  /** Files modified before this were there already and aren't imported. */
  since: number
}

export type FolderState =
  | { status: "unsupported" | "off" }
  | { status: "watching" | "paused"; name: string }
  | { status: "missing"; name: string }

export type ClipboardState = "unsupported" | "off" | "on" | "blocked"

/** Saves one image; resolves to "added" or "duplicate", rejects when it can't be read. */
export type SaveImage = (
  blob: Blob,
  source: Extract<ScreenshotSource, "clipboard" | "folder">,
  meta?: { createdAt?: number; fileName?: string }
) => Promise<"added" | "duplicate">

async function fingerprintBlob(blob: Blob): Promise<Fingerprinted> {
  const image = await decodeImage(blob)
  try {
    return { width: image.width, height: image.height, fingerprint: fingerprintOf(image) }
  } finally {
    image.close()
  }
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError"

/**
 * Saves screenshots without pasting while the page is open: from a watched folder (checked every
 * few seconds and whenever the tab comes back) and from the clipboard (whenever the tab gets
 * focus). Both are opt-in, Chromium-only, and remembered across visits.
 */
export function useAutoSave({ ready, save }: { ready: boolean; save: SaveImage }) {
  const [folder, setFolder] = useState<FolderState>({ status: "off" })
  const [clipboard, setClipboard] = useState<ClipboardState>("off")
  const handle = useRef<FolderHandle | null>(null)
  const cursor = useRef<FolderCursor | null>(null)
  const scanning = useRef(false)
  const reading = useRef(false)
  // Byte size of the clipboard image last looked at: a cheap "nothing changed" check.
  const lastClipboardSize = useRef<number | null>(null)

  // Restore both settings once storage is ready.
  useEffect(() => {
    if (!ready) return
    let cancelled = false
    ;(async () => {
      const permission = await clipboardPermission()
      if (cancelled) return
      if (permission === "unsupported") setClipboard("unsupported")
      else if (localStorage.getItem(CLIPBOARD_ON) === "1")
        setClipboard(permission === "granted" ? "on" : "blocked")

      if (!canWatchFolders()) {
        setFolder({ status: "unsupported" })
        return
      }
      const stored = await getSetting<StoredFolder>(FOLDER_SETTING)
      if (cancelled || !stored) return
      handle.current = stored.handle
      cursor.current = newCursor(stored.since)
      const state = await folderPermission(stored.handle).catch(() => "prompt" as const)
      if (cancelled) return
      setFolder({ status: state === "granted" ? "watching" : "paused", name: stored.handle.name })
    })()
    return () => {
      cancelled = true
    }
  }, [ready])

  // ---- Clipboard ---------------------------------------------------------------------------

  /** Remembers an image as "already seen on the clipboard", so it isn't saved again. */
  const rememberClipboard = useCallback(async (blob: Blob) => {
    if (localStorage.getItem(CLIPBOARD_ON) !== "1") return
    try {
      localStorage.setItem(LAST_CLIPBOARD, encodeFingerprint(await fingerprintBlob(blob)))
    } catch {
      // Not an image this browser can decode; nothing to remember.
    }
  }, [])

  const checkClipboard = useEffectEvent(async () => {
    if (clipboard !== "on" || reading.current || !document.hasFocus()) return
    reading.current = true
    try {
      const blob = await readClipboardImage().catch(() => null)
      if (!blob || blob.size === lastClipboardSize.current) return
      lastClipboardSize.current = blob.size
      const seen = await fingerprintBlob(blob)
      const last = decodeFingerprint(localStorage.getItem(LAST_CLIPBOARD))
      localStorage.setItem(LAST_CLIPBOARD, encodeFingerprint(seen))
      // Same image as last time (perhaps since deleted here, or copied from here): leave it.
      if (last && sameImage(last, seen)) return
      await save(blob, "clipboard")
    } catch {
      // An unreadable clipboard image is skipped; the next one is tried as normal.
    } finally {
      reading.current = false
    }
  })

  useEffect(() => {
    if (clipboard !== "on") return
    const onFocus = () => void checkClipboard()
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkClipboard()
    }
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [clipboard])

  /** Turns clipboard auto-save on (asking for permission) or off. Call from a click. */
  const setClipboardEnabled = useCallback(
    async (enabled: boolean) => {
      if (!enabled) {
        localStorage.removeItem(CLIPBOARD_ON)
        setClipboard("off")
        return
      }
      try {
        // Reading inside the click shows Chrome's permission prompt. What's on the clipboard now
        // is only remembered: auto-save covers screenshots taken from here on.
        const current = await readClipboardImage()
        localStorage.setItem(CLIPBOARD_ON, "1")
        if (current) {
          lastClipboardSize.current = current.size
          await rememberClipboard(current)
        }
        setClipboard("on")
      } catch {
        setClipboard("blocked")
        throw new Error(
          "Clipboard access was blocked. Allow it from the icon in the address bar, then try again."
        )
      }
    },
    [rememberClipboard]
  )

  // ---- Folder ------------------------------------------------------------------------------

  const scan = useEffectEvent(async () => {
    const folderHandle = handle.current
    const folderCursor = cursor.current
    if (folder.status !== "watching" || scanning.current || !folderHandle || !folderCursor) return
    scanning.current = true
    try {
      const files = await findNewImages(folderHandle, folderCursor)
      let imported = false
      for (const file of files) {
        try {
          await save(file, "folder", { createdAt: file.lastModified, fileName: file.name })
          markImported(folderCursor, file)
          imported = true
        } catch {
          markFailed(folderCursor, file)
        }
      }
      if (imported)
        await setSetting(FOLDER_SETTING, { handle: folderHandle, since: folderCursor.since })
    } catch (error) {
      const name = error instanceof DOMException ? error.name : ""
      setFolder(
        name === "NotFoundError"
          ? { status: "missing", name: folderHandle.name }
          : { status: "paused", name: folderHandle.name }
      )
    } finally {
      scanning.current = false
    }
  })

  useEffect(() => {
    if (folder.status !== "watching") return
    void scan()
    const timer = window.setInterval(() => void scan(), SCAN_EVERY_MS)
    const onWake = () => void scan()
    window.addEventListener("focus", onWake)
    document.addEventListener("visibilitychange", onWake)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener("focus", onWake)
      document.removeEventListener("visibilitychange", onWake)
    }
  }, [folder.status])

  /** Opens the folder picker and starts watching. Call from a click. */
  const chooseFolder = useCallback(async () => {
    try {
      const picked = await pickFolder(currentPlatform() === "mac" ? "desktop" : "pictures")
      const since = Date.now()
      await setSetting(FOLDER_SETTING, { handle: picked, since } satisfies StoredFolder)
      handle.current = picked
      cursor.current = newCursor(since)
      setFolder({ status: "watching", name: picked.name })
      return picked.name
    } catch (error) {
      if (isAbort(error)) return null
      throw error
    }
  }, [])

  /** Asks for access to the remembered folder again (browsers forget it after a restart). */
  const resumeFolder = useCallback(async () => {
    const folderHandle = handle.current
    if (!folderHandle) return
    const state = await folderPermission(folderHandle, true)
    if (state === "granted") setFolder({ status: "watching", name: folderHandle.name })
  }, [])

  const stopFolder = useCallback(async () => {
    await deleteSetting(FOLDER_SETTING)
    handle.current = null
    cursor.current = null
    setFolder(canWatchFolders() ? { status: "off" } : { status: "unsupported" })
  }, [])

  return {
    folder,
    chooseFolder,
    resumeFolder,
    stopFolder,
    clipboard,
    setClipboardEnabled,
    rememberClipboard,
  }
}
