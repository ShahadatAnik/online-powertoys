/** Shapes and records for the Screenshot Keeper tool. All coordinates are in original image pixels. */

export interface Point {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export type StrokeSize = "s" | "m" | "l"

interface Styled {
  id: string
  color: string
  size: StrokeSize
}

export type Annotation =
  | (Styled & { kind: "arrow"; from: Point; to: Point })
  | (Styled & { kind: "rect"; rect: Rect })
  | (Styled & { kind: "pen"; points: Point[] })
  | (Styled & { kind: "highlight"; points: Point[] })
  | (Styled & { kind: "text"; at: Point; text: string })
  | { id: string; kind: "pixelate"; rect: Rect }

export type AnnotationKind = Annotation["kind"]

/** Non-destructive edits layered over the original image. */
export interface EditDocument {
  /** Visible region of the image; null shows the whole image. */
  crop: Rect | null
  /** Drawn in order, so later annotations sit on top. */
  annotations: Annotation[]
}

/** How a screenshot arrived: by hand (paste, drop, file) or saved automatically (clipboard, folder). */
export type ScreenshotSource = "paste" | "drop" | "file" | "clipboard" | "folder"

export interface Screenshot {
  id: string
  createdAt: number
  updatedAt: number
  /** The image exactly as pasted or dropped. Never modified. */
  blob: Blob
  /** MIME type of `blob`, e.g. image/png. */
  type: string
  /** Size of `blob` in bytes. */
  size: number
  width: number
  height: number
  /** Small preview for the gallery, reflecting any edits. */
  thumb: Blob
  note: string
  edits: EditDocument | null
  source: ScreenshotSource
  /** When it was pinned to the top of the gallery; null or missing when not pinned. */
  pinnedAt?: number | null
  /** Name of the file it came from (chosen, dropped or found in a watched folder). */
  fileName?: string
  /** Tiny greyscale copy used to spot the same screenshot arriving twice. See fingerprint.ts. */
  fingerprint?: Uint8Array
}
