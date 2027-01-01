/** What the script inside Blender tells the app. Each time only some of it is there. */
export interface BlenderNews {
  /** The path of the file that is open now, or an empty text. */
  readonly file?: string;
  /** Blender ends, and is to be started again with this file. */
  readonly restart?: string;
  /** The name of the copy that was made of what was open, and the path of the file that it belongs to. */
  readonly copy?: string;
  readonly of?: string;
  /** Somebody wanted to open this web page or folder. */
  readonly address?: string;
  readonly problem?: string;
}
