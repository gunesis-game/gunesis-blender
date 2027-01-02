import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppPlace } from '../config/gunesis/app-place.ts';
import type { FileTree } from '../config/gunesis/file-tree.ts';
import type { ExportedFile } from './exported-file.ts';
import type { FileDescription } from './file-description.ts';

/**
 * Finds what was exported from Blender: what people have exported beside their files, and the sample, which the app
 * exports itself. Of the sample only that in the release counts, because it fits the engine.
 */
export class ExportedFiles {
  readonly #tree: FileTree;
  readonly #ignored: readonly string[];
  /** The folder of the sample, with a `/` at the end, in the app's files and in `content`. */
  readonly #sample: string;
  /** Where a release has what was exported. */
  readonly #content: string;
  /** What each file says about itself, with the time and size that it had then. */
  readonly #known = new Map<string, { state: string; description: FileDescription }>();
  readonly #nothing: FileDescription = { kind: '', opens: '', steps: false };

  constructor(tree: FileTree, ignored: readonly string[], sample: string, content: string) {
    this.#tree = tree;
    this.#ignored = ignored;
    this.#sample = sample;
    this.#content = content;
  }

  /** What people have exported last comes first, and the sample at the end. */
  async list(place: AppPlace): Promise<ExportedFile[]> {
    const release = await place.release();
    const own = await this.#find(place.files, (path) => !path.startsWith(this.#sample));
    const sample = release === undefined ? [] : await this.#find(join(release, this.#content), () => true);
    return [...own.sort((one, other) => other.exported.getTime() - one.exported.getTime()), ...sample];
  }

  async #find(folder: string, wanted: (path: string) => boolean): Promise<ExportedFile[]> {
    // The export writes into a file with another name first.
    const paths = (await this.#tree.list(folder, this.#ignored)).filter((path) => path.endsWith('.glb') && !path.endsWith('.making.glb') && wanted(path));
    const found = await Promise.all(paths.map(async (path) => {
      const at = join(folder, path), state = await stat(at).catch(() => undefined);
      return state === undefined ? [] : [{ path, place: at, exported: state.mtime, ...await this.#describe(at, `${state.mtimeMs} ${state.size}`) }];
    }));
    return found.flat();
  }

  async #describe(path: string, state: string): Promise<FileDescription> {
    const known = this.#known.get(path);
    if (known?.state === state) return known.description;
    const description = await this.#read(path).catch(() => this.#nothing);
    this.#known.set(path, { state, description });
    return description;
  }

  /** A `.glb` file begins with 12 bytes, and then the size, the name and the text of its description. */
  async #read(path: string): Promise<FileDescription> {
    await using file = await open(path);
    const { buffer: start } = await file.read(Buffer.alloc(20), 0, 20, 0);
    if (start.toString('latin1', 0, 4) !== 'glTF') return this.#nothing;
    const size = Math.min(start.readUInt32LE(12), (await file.stat()).size), { buffer: text } = await file.read(Buffer.alloc(size), 0, size, 20);
    const { kind, objects }: { kind?: unknown; objects?: readonly { meaning?: unknown; settings?: { opens?: unknown; step?: unknown } }[] } = JSON.parse(text.toString('utf8')).extras?.gunesis ?? {};
    const opens = objects?.find(({ meaning }) => meaning === 'base.screen')?.settings?.opens;
    return { kind: typeof kind === 'string' ? kind : '', opens: typeof opens === 'string' && opens !== 'never' ? opens : '', steps: objects?.some(({ settings }) => typeof settings?.step === 'number' && settings.step > 0) ?? false };
  }
}
