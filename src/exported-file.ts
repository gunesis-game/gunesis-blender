import type { FileDescription } from './file-description.ts';

/** A file that was exported from Blender for the game. */
export interface ExportedFile extends FileDescription {
  /** As people know it, with forward slashes. */
  readonly path: string;
  /** Where it is on this PC. */
  readonly place: string;
  readonly exported: Date;
}
