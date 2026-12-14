/**
 * Saving screenshots without pasting, while this page is open:
 * - Folder: watch the folder the OS saves screenshots to (File System Access API,
 *   Chrome and Edge on desktop). Windows 11 saves Win+Shift+S and Win+PrtSc captures to
 *   Pictures\Screenshots; macOS saves ⌘⇧3 / ⌘⇧4 captures to the Desktop.
 * - Clipboard: when the tab gets focus again, save the image on the clipboard (Chromium, once
 *   clipboard permission is granted).
 * A web page can't run when the browser is closed, so captures taken then are picked up
 * (from the folder) the next time the page opens.
 */

/** The parts of FileSystemDirectoryHandle used here; also what tests fake. */
export interface FolderHandle {
  readonly kind: "directory"
  readonly name: string
  entries(): AsyncIterable<[string, FolderEntry]>
  queryPermission?(descriptor: { mode: "read" }): Promise<PermissionState>
  requestPermission?(descriptor: { mode: "read" }): Promise<PermissionState>
}

type FolderEntry = { kind: "file"; getFile(): Promise<File> } | { kind: "directory" }

type PickerWindow = Window & {
  showDirectoryPicker?: (options?: {
    id?: string
    mode?: "read" | "readwrite"
    startIn?: "desktop" | "pictures" | "documents" | "downloads"
  }) => Promise<FolderHandle>
}

/** Formats every desktop browser can show. HEIC (iPhone) isn't decodable in Chrome or Edge. */
const IMAGE_FILE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i
/** Reads that fail this many times are given up on (a broken file, not one still being written). */
const MAX_FAILURES = 5

export const canWatchFolders = () =>
  typeof window !== "undefined" &&
  typeof (window as PickerWindow).showDirectoryPicker === "function"

export async function pickFolder(startIn: "desktop" | "pictures"): Promise<FolderHandle> {
  const picker = (window as PickerWindow).showDirectoryPicker
  if (!picker) throw new Error("This browser can't watch folders. Use Chrome or Edge.")
  return picker({ id: "screenshot-folder", mode: "read", startIn })
}

/** Current read permission for a remembered folder ("prompt" after the browser restarts). */
export async function folderPermission(
  folder: FolderHandle,
  ask = false
): Promise<PermissionState> {
  const check = ask ? folder.requestPermission : folder.queryPermission
  if (!check) return "granted"
  return check.call(folder, { mode: "read" })
}

/** Progress through a folder: what's been handled, and the time new files must be newer than. */
export interface FolderCursor {
  /** Files last modified before this time are old and ignored. */
  since: number
  /** Names handled during this visit: imported, older than `since`, or given up on. */
  known: Set<string>
  failures: Map<string, number>
}

export const newCursor = (since: number): FolderCursor => ({
  since,
  known: new Set(),
  failures: new Map(),
})

/** Image files that appeared since the last scan, oldest first. Doesn't read their contents. */
export async function findNewImages(folder: FolderHandle, cursor: FolderCursor) {
  const found: File[] = []
  for await (const [name, entry] of folder.entries()) {
    if (entry.kind !== "file" || cursor.known.has(name)) continue
    // macOS writes a hidden ".Screenshot …" file first, then renames it.
    if (name.startsWith(".") || !IMAGE_FILE.test(name)) {
      cursor.known.add(name)
      continue
    }
    const file = await entry.getFile()
    if (file.lastModified < cursor.since) cursor.known.add(name)
    else found.push(file)
  }
  return found.sort((a, b) => a.lastModified - b.lastModified)
}

export function markImported(cursor: FolderCursor, file: File) {
  cursor.known.add(file.name)
  cursor.failures.delete(file.name)
  cursor.since = Math.max(cursor.since, file.lastModified)
}

/** A file that can't be read yet may still be being written; retry it a few times. */
export function markFailed(cursor: FolderCursor, file: File) {
  const count = (cursor.failures.get(file.name) ?? 0) + 1
  cursor.failures.set(file.name, count)
  if (count >= MAX_FAILURES) cursor.known.add(file.name)
}

/** Clipboard reading needs Chromium's "clipboard-read" permission; other browsers ask every time. */
export async function clipboardPermission(): Promise<PermissionState | "unsupported"> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.read || !navigator.permissions) {
    return "unsupported"
  }
  try {
    const status = await navigator.permissions.query({ name: "clipboard-read" as PermissionName })
    return status.state
  } catch {
    return "unsupported"
  }
}

/** The image on the clipboard, or null when it holds something else. */
export async function readClipboardImage(): Promise<Blob | null> {
  const items = await navigator.clipboard.read()
  for (const item of items) {
    const type = item.types.find((candidate) => candidate.startsWith("image/"))
    if (type) return item.getType(type)
  }
  return null
}
