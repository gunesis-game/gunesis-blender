import { join } from 'node:path';
import type { AppPlace } from '../config/gunesis/app-place.ts';
import type { AppRequest } from '../config/gunesis/app-request.ts';
import { FileTree } from '../config/gunesis/file-tree.ts';
import type { PageButton } from '../config/gunesis/page-button.ts';
import type { PagePart } from '../config/gunesis/page-part.ts';
import type { ProjectApp } from '../config/gunesis/project-app.ts';
import { BlendFiles } from './blend-files.ts';
import { BlenderSession } from './blender-session.ts';

/**
 * Starts Blender with the add-on that `gunesis-godot` makes. It builds nothing. Blender comes from a package, and the
 * files that people make with it are in the app's folder. None of them is ever in this repo.
 */
export class BlenderApp implements ProjectApp {
  readonly uses = ['gunesis-godot'];
  readonly #files = new BlendFiles(new FileTree(), 20);
  readonly #session = new BlenderSession(new FileTree(), this.#files, join(import.meta.dirname, 'run_in_blender.py'));
  /** So many files have a button. Blender itself can open all. */
  readonly #shown = 12;

  async refreshed(place: AppPlace): Promise<void> {
    if (!this.#session.ready) {
      await this.#session.begin(place);
      place.log('Looking whether Blender has to be put together, which takes some seconds');
    }
    await this.#session.use(join(await place.joined('@gunesis-game/blender'), 'blender.exe'), join(place.used('gunesis-godot'), 'add-on'));
  }

  /** `new` opens a new file, `copy` the last one that nobody has saved, and `open <path>` one in the app's folder. */
  async answer({ kind, name }: AppRequest, place: AppPlace): Promise<unknown> {
    if (kind !== 'command') throw new Error(`there is no ${kind} "${name}"`);
    if (name === 'new') await this.#session.start(place);
    else if (name === 'copy') await this.#session.startCopy(place);
    else {
      const path = /^open (.+)$/.exec(name)?.[1];
      if (path === undefined || !(await this.#files.list(place.files)).includes(path)) throw new Error('there is no such file');
      await this.#session.start(place, join(place.files, path));
    }
    return {};
  }

  async page(place: AppPlace): Promise<readonly PagePart[]> {
    const lines = this.#session.lines(place);
    if (this.#session.open) return [{ title: 'Blender', lines: lines.length > 0 ? lines : ['Blender starts'] }];
    if (!this.#session.ready) return [{ title: 'Blender', lines: [...lines, 'Blender can be opened as soon as the add-on of gunesis-godot is here.'] }];
    const files = await this.#files.list(place.files), copy = await this.#session.copy(place);
    const buttons: PageButton[] = [{ label: 'New file', command: 'new' }, ...files.slice(0, this.#shown).map((path) => ({ label: `Open ${path}`, command: `open ${path}` }))];
    if (files.length > this.#shown) lines.push(`There are ${files.length - this.#shown} more files. Open any one, and then those in Blender.`);
    return [
      ...copy === undefined ? [] : [{ title: 'Blender had to end', lines: ['What was open then was kept. It can have changes that are not in the file.'], buttons: [{ label: `Open ${copy}`, command: 'copy' }] }],
      { title: 'Blender', lines, buttons },
    ];
  }
}
