/** What the add-on wrote into an exported file. */
export interface FileDescription {
  /** Such as `level` or `menu`, or an empty text. */
  readonly kind: string;
  /** When a menu opens by itself, such as `start`, or an empty text. */
  readonly opens: string;
}
