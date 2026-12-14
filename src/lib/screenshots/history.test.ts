import { expect, test } from "bun:test"
import { createHistory, pushHistory, redo, undo } from "./history"

test("undo and redo walk through pushed states", () => {
  let h = createHistory("a")
  h = pushHistory(h, "b")
  h = pushHistory(h, "c")
  expect(h.present).toBe("c")
  h = undo(h)
  h = undo(h)
  expect(h.present).toBe("a")
  expect(undo(h)).toBe(h)
  h = redo(h)
  expect(h.present).toBe("b")
})

test("a new state clears the redo stack", () => {
  let h = pushHistory(createHistory(1), 2)
  h = undo(h)
  h = pushHistory(h, 3)
  expect(h.future).toEqual([])
  expect(redo(h)).toBe(h)
})

test("pushing the same state is a no-op", () => {
  const h = createHistory({ n: 1 })
  expect(pushHistory(h, h.present)).toBe(h)
})

test("history is capped at 100 steps", () => {
  let h = createHistory(0)
  for (let i = 1; i <= 150; i++) h = pushHistory(h, i)
  expect(h.past).toHaveLength(100)
  expect(h.past[0]).toBe(50)
})
