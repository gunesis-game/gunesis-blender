/** A file that was exported from Blender for the game. */
export interface ExportedFile {
  /** As people know it, with forward slashes. */
  readonly path: string;
  /** Where it is on this PC. */
  readonly place: string;
  readonly exported: Date;
  /** What the add-on says it is, such as `level`, or an empty text. */
  readonly kind: string;
}
