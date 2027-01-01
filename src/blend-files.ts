import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { FileTree } from '../config/gunesis/file-tree.ts';

/** The Blender files that people work on, and the copies of what was open when Blender had to end. */
export class BlendFiles {
  readonly #tree: FileTree;
  /** So many copies are kept. */
  readonly #copies: number;

  constructor(tree: FileTree, copies: number) {
    this.#tree = tree;
    this.#copies = copies;
  }

  /** Their paths in the folder, the ones that changed last first. */
  async list(folder: string): Promise<string[]> {
    const paths = (await this.#tree.list(folder)).filter((path) => path.endsWith('.blend'));
    const found = await Promise.all(paths.map(async (path) => ({ path, time: (await stat(join(folder, path)).catch(() => undefined))?.mtimeMs ?? 0 })));
    return found.sort((one, other) => other.time - one.time).map(({ path }) => path);
  }

  /** Puts a copy beside the file that it was made of, or into the folder if that one is somewhere else. Returns its path. */
  async use(copy: string, of: string, folder: string): Promise<string> {
    const beside = this.inside(of, folder) ? dirname(of) : folder;
    const path = join(beside, basename(copy));
    await mkdir(beside, { recursive: true });
    await copyFile(copy, path);
    return path;
  }

  /** The name of the newest file of this kind that was written after a moment. */
  async newest(folder: string, kind: RegExp, after: number): Promise<string | undefined> {
    const names = (await readdir(folder).catch(() => [])).filter((name) => kind.test(name));
    const found = await Promise.all(names.map(async (name) => ({ name, time: (await stat(join(folder, name))).mtimeMs })));
    return found.filter(({ time }) => time >= after).sort((one, other) => other.time - one.time)[0]?.name;
  }

  async keep(from: string, copies: string, name: string): Promise<void> {
    await mkdir(copies, { recursive: true });
    await copyFile(from, join(copies, name));
  }

  /** As at the end of the names of copies. */
  stamp(date: Date): string {
    const two = (number: number): string => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${[date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join('.')}`;
  }

  /** Removes the oldest copies. Their names end with their time. */
  async thin(copies: string): Promise<void> {
    const names = (await readdir(copies).catch(() => [])).filter((name) => name.endsWith('.blend'));
    const time = (name: string): string => name.slice(-'2027-01-01 00.00.00.blend'.length);
    names.sort((one, other) => time(one) < time(other) ? 1 : -1);
    for (const name of names.slice(this.#copies)) await rm(join(copies, name), { force: true });
  }

  inside(path: string, folder: string): boolean {
    return path.replaceAll('\\', '/').toLowerCase().startsWith(`${folder.replaceAll('\\', '/').toLowerCase()}/`);
  }
}
