import { expect, test } from "bun:test"
import { type FolderHandle, findNewImages, markFailed, markImported, newCursor } from "./auto-save"

/** A fake folder whose files can be changed between scans. */
function folder(files: Record<string, number>) {
  let reads = 0
  const handle: FolderHandle = {
    kind: "directory",
    name: "Screenshots",
    async *entries() {
      yield ["Sub folder", { kind: "directory" }]
      for (const [name, lastModified] of Object.entries(files)) {
        yield [
          name,
          {
            kind: "file",
            getFile: async () => {
              reads++
              return new File(["x"], name, { lastModified })
            },
          },
        ]
      }
    },
  }
  return { handle, files, reads: () => reads }
}

test("finds image files newer than the cursor, oldest first", async () => {
  const { handle } = folder({
    "Screenshot 3.png": 3000,
    "old.png": 500,
    "Screenshot 2.jpg": 2000,
    "notes.txt": 4000,
    ".Screenshot 4.png": 4000, // macOS temp file, renamed when complete
    "photo.HEIC": 5000,
  })
  const found = await findNewImages(handle, newCursor(1000))
  expect(found.map((file) => file.name)).toEqual(["Screenshot 2.jpg", "Screenshot 3.png"])
})

test("each file is only looked at once per visit", async () => {
  const fake = folder({ "a.png": 2000, "old.png": 1 })
  const cursor = newCursor(1000)
  const [first] = await findNewImages(fake.handle, cursor)
  if (!first) throw new Error("expected a file")
  markImported(cursor, first)
  expect(cursor.since).toBe(2000)
  expect(fake.reads()).toBe(2)

  fake.files["b.png"] = 3000
  const next = await findNewImages(fake.handle, cursor)
  expect(next.map((file) => file.name)).toEqual(["b.png"])
  expect(fake.reads()).toBe(3) // only the new file was opened
})

test("unreadable files are retried a few times, then skipped", async () => {
  const fake = folder({ "half-written.png": 2000 })
  const cursor = newCursor(1000)
  for (let attempt = 1; attempt <= 5; attempt++) {
    const [file] = await findNewImages(fake.handle, cursor)
    if (!file) throw new Error(`expected a retry on attempt ${attempt}`)
    markFailed(cursor, file)
  }
  expect(await findNewImages(fake.handle, cursor)).toEqual([])
})
