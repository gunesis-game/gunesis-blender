import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppPlace } from '../config/gunesis/app-place.ts';
import type { FileTree } from '../config/gunesis/file-tree.ts';
import { JsonFile } from '../config/gunesis/json-file.ts';
import type { ReleasedFile } from '../config/gunesis/released-file.ts';

/**
 * Gives what was exported from Blender to the app that shows it in the game. A large file is only given when somebody
 * asks for it, because it takes time and space. Until then the one before stays in the game.
 */
export class ContentGiver {
  readonly #tree: FileTree;
  /** The app that gets the files. */
  readonly #to: string;
  /** Up to so many bytes a file is given by itself. */
  readonly #small: number;
  /** The files that wait for somebody. */
  #waiting: readonly ReleasedFile[] = [];
  /** Why the other app does not have the newest list. */
  #missing: string | undefined;
  #problem: string | undefined;
  #turn: Promise<void> = Promise.resolve();

  constructor(tree: FileTree, to: string, small: number) {
    this.#tree = tree;
    this.#to = to;
    this.#small = small;
  }

  /** Gives what has changed. */
  look(place: AppPlace): Promise<void> {
    return this.#next(() => this.#look(place));
  }

  /** One at a time, because each works on the same record. */
  #next(work: () => Promise<void>): Promise<void> {
    const done = this.#turn.then(work);
    this.#turn = done.catch(() => {});
    return done;
  }

  async #look(place: AppPlace): Promise<void> {
    // The export writes into a file with another name first.
    const files = (await this.#tree.describe(place.files)).filter(({ path }) => path.endsWith('.glb') && !path.endsWith('.making.glb'));
    const before = await this.#record(place).read(), given: ReleasedFile[] = [], waiting: ReleasedFile[] = [];
    for (const file of files) {
      const last = before.given.find(({ path }) => path === file.path);
      if (file.size <= this.#small || file.hash === last?.hash || before.wanted.includes(file.hash)) given.push(file);
      else {
        waiting.push(file);
        if (last !== undefined) given.push(last);
      }
    }
    this.#waiting = waiting;
    try {
      await place.give(given);
      await this.#record(place).write({ given, wanted: before.wanted.filter((hash) => files.some((file) => file.hash === hash)) });
      this.#problem = undefined;
    } catch (error) {
      this.#problem = `What was exported could not be given to ${this.#to}, and is tried again: ${(error as Error).message}`;
      throw error;
    }
    for (const { path } of given.filter(({ path, hash }) => !before.given.some((file) => file.path === path && file.hash === hash))) place.log(`${path} goes to ${this.#to}`);
    // If it is not open, it asks when it starts.
    this.#missing = await place.command(this.#to, 'content', given).then(() => undefined, (error: Error) => error.message);
  }

  /** Gives a large file too, as it is now. */
  async want(place: AppPlace, path: string): Promise<void> {
    const file = this.#waiting.find((one) => one.path === path);
    if (file === undefined) throw new Error('this file does not wait');
    await this.#next(async () => {
      const { given, wanted } = await this.#record(place).read();
      await this.#record(place).write({ given, wanted: [...wanted, file.hash] });
    });
  }

  async given(place: AppPlace): Promise<readonly ReleasedFile[]> {
    return (await this.#record(place).read()).given;
  }

  get waiting(): readonly ReleasedFile[] {
    return this.#waiting;
  }

  async lines(place: AppPlace): Promise<string[]> {
    if (this.#problem !== undefined) return [this.#problem];
    const given = await this.given(place);
    if (given.length === 0) return this.#waiting.length > 0 ? [] : ['Nothing was exported yet. In Blender, "Export for the game" is in the tab "Gunesis" at the side of the 3D view.'];
    const times = await Promise.all(given.map(async ({ path }) => ({ path, time: (await stat(join(place.files, path)).catch(() => undefined))?.mtime })));
    const lines = times.sort((one, other) => Number(other.time ?? 0) - Number(one.time ?? 0)).slice(0, 12).map(({ path, time }) => this.#waiting.some((one) => one.path === path) ? `${path}, as it was before the last export` : `${path}${time === undefined ? '' : `, exported ${time.toLocaleString('en-GB')}`}`);
    if (this.#missing !== undefined) lines.push(`${this.#to} does not have the newest yet: ${this.#missing}`);
    return given.length > 12 ? [...lines, `and ${given.length - 12} more`] : lines;
  }

  #record(place: AppPlace): JsonFile<{ given: readonly ReleasedFile[]; wanted: readonly string[] }> {
    return new JsonFile(join(place.workspace, 'content.json'), { given: [], wanted: [] });
  }
}
