import "fake-indexeddb/auto"
import { afterEach, expect, test } from "bun:test"
import { openDB } from "idb"
import {
  clearScreenshots,
  closeDatabase,
  deleteScreenshot,
  deleteSetting,
  getScreenshot,
  getSetting,
  listScreenshots,
  saveScreenshot,
  setSetting,
} from "./db"
import type { Screenshot } from "./types"

const shot = (id: string, createdAt: number): Screenshot => ({
  id,
  createdAt,
  updatedAt: createdAt,
  blob: new Blob(["png"], { type: "image/png" }),
  type: "image/png",
  size: 3,
  width: 10,
  height: 10,
  thumb: new Blob(["webp"], { type: "image/webp" }),
  note: "",
  edits: null,
  source: "paste",
})

afterEach(async () => {
  await clearScreenshots()
  await closeDatabase()
})

test("lists screenshots newest first", async () => {
  await saveScreenshot(shot("old", 1))
  await saveScreenshot(shot("new", 3))
  await saveScreenshot(shot("mid", 2))
  expect((await listScreenshots()).map((s) => s.id)).toEqual(["new", "mid", "old"])
})

test("saving again updates the same record", async () => {
  await saveScreenshot(shot("a", 1))
  await saveScreenshot({ ...shot("a", 1), note: "login bug" })
  const all = await listScreenshots()
  expect(all).toHaveLength(1)
  expect((await getScreenshot("a"))?.note).toBe("login bug")
})

test("deletes one screenshot or all of them", async () => {
  await saveScreenshot(shot("a", 1))
  await saveScreenshot(shot("b", 2))
  await deleteScreenshot("a")
  expect((await listScreenshots()).map((s) => s.id)).toEqual(["b"])
  await clearScreenshots()
  expect(await listScreenshots()).toEqual([])
})

test("settings are stored by key and can be removed", async () => {
  await setSetting("watch-folder", { since: 42 })
  expect(await getSetting<{ since: number }>("watch-folder")).toEqual({ since: 42 })
  await deleteSetting("watch-folder")
  expect(await getSetting("watch-folder")).toBeUndefined()
})

test("upgrading a version 1 database keeps its screenshots", async () => {
  await closeDatabase()
  indexedDB.deleteDatabase("powertoys-screenshots")
  const v1 = await openDB("powertoys-screenshots", 1, {
    upgrade(db) {
      db.createObjectStore("screenshots", { keyPath: "id" }).createIndex("by-created", "createdAt")
    },
  })
  await v1.put("screenshots", shot("kept", 1))
  v1.close()

  expect((await listScreenshots()).map((s) => s.id)).toEqual(["kept"])
  await setSetting("works", true)
  expect(await getSetting("works")).toBe(true)
  await deleteSetting("works")
})
