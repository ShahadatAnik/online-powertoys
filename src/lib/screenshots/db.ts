import { type DBSchema, type IDBPDatabase, openDB } from "idb"
import type { Screenshot } from "./types"

/**
 * Screenshots live in IndexedDB, not localStorage: localStorage holds about 5 MB of text,
 * which a single Retina screenshot can fill, while IndexedDB stores image Blobs directly
 * and gets a share of the disk (typically hundreds of MB or more). Nothing leaves the browser.
 */
interface ScreenshotDB extends DBSchema {
  screenshots: {
    key: string
    value: Screenshot
    indexes: { "by-created": number }
  }
  /** Small values that must survive reloads but can't go in localStorage, like folder handles. */
  settings: {
    key: string
    value: unknown
  }
}

const DB_NAME = "powertoys-screenshots"
const STORE = "screenshots"
const SETTINGS = "settings"

let connection: Promise<IDBPDatabase<ScreenshotDB>> | undefined

function database() {
  connection ??= openDB<ScreenshotDB>(DB_NAME, 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        const store = db.createObjectStore(STORE, { keyPath: "id" })
        store.createIndex("by-created", "createdAt")
      }
      if (oldVersion < 2) db.createObjectStore(SETTINGS)
    },
  })
  return connection
}

/** All screenshots, newest first. */
export async function listScreenshots(): Promise<Screenshot[]> {
  const items = await (await database()).getAllFromIndex(STORE, "by-created")
  return items.reverse()
}

export async function getScreenshot(id: string) {
  return (await database()).get(STORE, id)
}

export async function saveScreenshot(screenshot: Screenshot) {
  await (await database()).put(STORE, screenshot)
}

export async function deleteScreenshot(id: string) {
  await (await database()).delete(STORE, id)
}

export async function clearScreenshots() {
  await (await database()).clear(STORE)
}

export async function getSetting<T>(key: string): Promise<T | undefined> {
  return (await (await database()).get(SETTINGS, key)) as T | undefined
}

export async function setSetting(key: string, value: unknown) {
  await (await database()).put(SETTINGS, value, key)
}

export async function deleteSetting(key: string) {
  await (await database()).delete(SETTINGS, key)
}

/** Closes the connection; tests use this to start from a fresh database. */
export async function closeDatabase() {
  const db = await connection
  db?.close()
  connection = undefined
}

export interface StorageInfo {
  /** Bytes used by this site (all storage types), if the browser reports it. */
  usage?: number
  /** Bytes the site may use, if the browser reports it. */
  quota?: number
  /** True when the browser won't evict this site's data under storage pressure. */
  persisted: boolean
}

/** Asks the browser to keep this site's storage when disk space runs low. Safe to call often. */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false
    if (await navigator.storage.persisted()) return true
    return await navigator.storage.persist()
  } catch {
    return false
  }
}

export async function storageInfo(): Promise<StorageInfo> {
  try {
    const [estimate, persisted] = await Promise.all([
      navigator.storage?.estimate?.() ?? Promise.resolve(undefined),
      navigator.storage?.persisted?.() ?? Promise.resolve(false),
    ])
    return { usage: estimate?.usage, quota: estimate?.quota, persisted }
  } catch {
    return { persisted: false }
  }
}
