import { join } from 'node:path';
import type { AppPlace } from '../config/gunesis/app-place.ts';
import type { AppRequest } from '../config/gunesis/app-request.ts';
import { FileTree } from '../config/gunesis/file-tree.ts';
import type { PageButton } from '../config/gunesis/page-button.ts';
import type { PagePart } from '../config/gunesis/page-part.ts';
import type { ProjectApp } from '../config/gunesis/project-app.ts';
import { BlendFiles } from './blend-files.ts';
import { BlenderSession } from './blender-session.ts';
import { ContentGiver } from './content-giver.ts';

/**
 * Starts Blender with the add-on that `gunesis-godot` makes, and gives that app what is exported. It builds nothing. Blender comes from a package, and the
 * files that people make with it are in the app's folder. None of them is ever in this repo.
 */
export class BlenderApp implements ProjectApp {
  readonly uses = ['gunesis-godot'];
  readonly #files = new BlendFiles(new FileTree(), 20);
  readonly #session = new BlenderSession(new FileTree(), this.#files, join(import.meta.dirname, 'run_in_blender.py'));
  readonly #content = new ContentGiver(new FileTree(), 'gunesis-godot', 5 * 1024 ** 2);
  /** So many files have a button. Blender itself can open all. */
  readonly #shown = 12;

  async refreshed(place: AppPlace): Promise<void> {
    if (!this.#session.ready) {
      await this.#session.begin(place);
      place.log('Looking whether Blender has to be put together, which takes some seconds');
    }
    await this.#session.use(join(await place.joined('@gunesis-game/blender'), 'blender.exe'), join(place.used('gunesis-godot'), 'add-on'));
  }

  changed(place: AppPlace): Promise<void> {
    return this.#content.look(place);
  }

  /**
   * `new` opens a new file, `copy` the last one that nobody has saved, and `open <path>` one in the app's folder.
   * `give <path>` gives a large file to the game. The query `content` is answered with the list of what was given.
   */
  async answer({ kind, name }: AppRequest, place: AppPlace): Promise<unknown> {
    if (kind === 'query' && name === 'content') return this.#content.given(place);
    if (kind !== 'command') throw new Error(`there is no ${kind} "${name}"`);
    if (name === 'new') await this.#session.start(place);
    else if (name === 'copy') await this.#session.startCopy(place);
    else if (name.startsWith('give ')) {
      await this.#content.want(place, name.slice('give '.length));
      // It can take long. The page shows what becomes of it.
      void this.#content.look(place).catch((error: Error) => place.log(error.message));
    } else {
      const path = /^open (.+)$/.exec(name)?.[1];
      if (path === undefined || !(await this.#files.list(place.files)).includes(path)) throw new Error('there is no such file');
      await this.#session.start(place, join(place.files, path));
    }
    return {};
  }

  async page(place: AppPlace): Promise<readonly PagePart[]> {
    const waiting = this.#content.waiting.map(({ path, size }) => ({ label: `Show ${path} in the game (${(size / 1024 ** 2).toFixed(0)} MB)`, command: `give ${path}` }));
    return [...await this.#blender(place), { title: 'In the game', lines: await this.#content.lines(place), buttons: waiting }];
  }

  async #blender(place: AppPlace): Promise<readonly PagePart[]> {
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
