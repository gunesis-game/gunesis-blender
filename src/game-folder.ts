/** A folder with exported files that is a game, because it has levels and a menu that opens at the start. */
export interface GameFolder {
  /** As people know it, with forward slashes. */
  readonly path: string;
  /** Where it is on this PC. */
  readonly place: string;
  /** What is wrong with it, for people. */
  readonly remarks: readonly string[];
}
