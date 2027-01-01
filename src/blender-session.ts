import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { AppPlace } from '../config/gunesis/app-place.ts';
import type { FileTree } from '../config/gunesis/file-tree.ts';
import { JsonFile } from '../config/gunesis/json-file.ts';
import type { StartedProgram } from '../config/gunesis/started-program.ts';
import type { BlendFiles } from './blend-files.ts';
import type { BlenderNews } from './blender-news.ts';

/** Starts Blender with the newest add-ons, one at a time, and starts it again when there are newer ones. */
export class BlenderSession {
  readonly #tree: FileTree;
  readonly #files: BlendFiles;
  /** What is given to Blender before its other options, and the script that runs in it. */
  readonly #before: readonly string[];
  readonly #script: string;
  readonly #mark = '@app ';
  /** The program, once it is known. */
  #program: string | undefined;
  /** The folder with the newest add-ons, each in a folder of its own. */
  #addOns: string | undefined;
  /** What is in it. */
  #newest = '';
  /** What Blender has now, or had last. */
  #used = '';
  #running: StartedProgram | undefined;
  #starting = false;
  #file = '';
  #addresses: readonly string[] = [];
  #problem: string | undefined;
  #turn: Promise<void> = Promise.resolve();

  constructor(tree: FileTree, files: BlendFiles, script: string, before: readonly string[] = []) {
    this.#tree = tree;
    this.#files = files;
    this.#script = script;
    this.#before = before;
  }

  /** Whether it can be started. */
  get ready(): boolean {
    return this.#program !== undefined;
  }

  get open(): boolean {
    return this.#running !== undefined || this.#starting;
  }

  /** Called once, before Blender is started: this app, or the PC, can have been ended by force while it was open. */
  async begin(place: AppPlace): Promise<void> {
    const { file, began } = await this.#opened(place).read();
    if (began !== undefined) await this.#rescue(place, file ?? '', began);
  }

  /**
   * There is a new release. If its add-ons are others and Blender is open, it saves, ends and comes back with the same
   * file. Not each time: saving a sample makes a release too, and that would begin again and again.
   */
  async use(program: string, addOns: string): Promise<void> {
    const newest = JSON.stringify(await this.#tree.describe(addOns));
    this.#program = program;
    this.#addOns = addOns;
    this.#newest = newest;
    if (this.#newest !== this.#used) this.#running?.send('restart');
  }

  /** Opens a file, or a new one. */
  async start(place: AppPlace, file?: string): Promise<void> {
    if (this.#program === undefined) throw new Error('Blender is not ready yet');
    if (this.open) throw new Error('Blender is open already. Open the file there');
    this.#starting = true;
    try {
      await this.#start(place, this.#program, file);
    } finally {
      this.#starting = false;
    }
  }

  /** What was open when Blender had to end and nobody had saved, put back beside its file. */
  async startCopy(place: AppPlace): Promise<void> {
    const { copy, of } = await this.#copy(place).read();
    if (copy === undefined) throw new Error('there is no copy');
    const path = await this.#files.use(join(this.#copies(place), copy), of ?? '', place.files);
    await this.#copy(place).write({});
    await this.start(place, path);
  }

  async copy(place: AppPlace): Promise<string | undefined> {
    return (await this.#copy(place).read()).copy;
  }

  lines(place: AppPlace): string[] {
    const lines: string[] = [];
    if (this.#running !== undefined) {
      const inside = this.#files.inside(this.#file, place.files);
      lines.push(this.#file === '' ? 'Blender is open' : `Blender is open with ${inside ? this.#file.slice(place.files.length + 1).replaceAll('\\', '/') : this.#file}`);
      if (this.#file !== '' && !inside) lines.push('This file is not in the folder of the app, so its history is not kept and nobody else gets it. Save it there.');
    }
    if (this.#problem !== undefined) lines.push(this.#problem);
    return [...lines, ...this.#addresses.map((address) => `Wanted to open: ${address}`)];
  }

  async #start(place: AppPlace, program: string, file: string | undefined): Promise<void> {
    const own = join(place.workspace, 'blender'), temporary = this.#temporary(place), scripts = join(own, 'scripts', 'addons'), began = Date.now();
    for (const folder of [temporary, place.files, join(own, 'config')]) await mkdir(folder, { recursive: true });
    // While Blender runs, Windows does not let anybody change a library that it uses. So it has a copy.
    await this.#tree.empty(scripts);
    // Together, because another release can come while they are copied.
    const newest = this.#used = this.#newest;
    await this.#tree.copy(this.#addOns!, scripts);
    const addOns = [...new Set((await this.#tree.list(scripts)).filter((path) => path.includes('/')).map((path) => path.split('/')[0]!))];
    await this.#files.thin(this.#copies(place));
    await this.#opened(place).write({ file: file ?? '', began });
    const options = JSON.stringify({ files: place.files, copies: this.#copies(place), addOns, new: file === undefined, file: file ?? '', tab: 'Gunesis' });
    this.#problem = undefined;
    this.#addresses = [];
    this.#file = file ?? '';
    let restart: string | undefined;
    const running = this.#running = place.start(program, [...this.#before, '--python-exit-code', '1', '--python', this.#script, '--', options], {
      folder: place.files,
      window: true,
      environment: { BLENDER_USER_RESOURCES: own, TEMP: temporary, TMP: temporary, PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1' },
      hear: (line) => {
        if (!line.startsWith(this.#mark)) return;
        const news = JSON.parse(line.slice(this.#mark.length)) as BlenderNews;
        restart = news.restart ?? restart;
        this.#hear(place, news);
      },
    });
    place.log(`Blender was started${file === undefined ? '' : ` with ${basename(file)}`}`);
    void running.ended.then(async ({ code, output }) => {
      await this.#turn;
      // Otherwise Blender has crashed, or was ended by force.
      if (code === 0) await this.#opened(place).write({});
      else await this.#rescue(place, this.#file, began);
      // Only now, because the next start writes into the same files.
      this.#running = undefined;
      if (restart !== undefined) {
        place.log('Blender starts again with the new add-on');
        await this.start(place, restart);
      } else if (code !== 0) {
        this.#problem = `Blender ended with ${code}: ${output.trim().split(/\r?\n/).filter((line) => !line.startsWith(this.#mark)).slice(-5).join(' ')}`;
        place.log(this.#problem);
      } else place.log('Blender was closed');
    }).catch((error: Error) => {
      this.#running = undefined;
      this.#problem = `Blender could not be started: ${error.message}`;
      place.log(this.#problem);
    });
    // Another release can have come since the add-ons were copied.
    if (this.#newest !== newest) running.send('restart');
  }

  /** Each minute Blender saves what is open by itself. */
  async #rescue(place: AppPlace, file: string, began: number): Promise<void> {
    const temporary = this.#temporary(place), name = await this.#files.newest(temporary, /_autosave\.blend$/, began);
    await this.#opened(place).write({});
    if (name === undefined || (await this.copy(place)) !== undefined) return;
    const copy = `${name.replace(/(?:_\d+)?_autosave\.blend$/, '') || 'untitled'} ${this.#files.stamp(new Date())}.blend`;
    await this.#files.keep(join(temporary, name), this.#copies(place), copy);
    await this.#copy(place).write({ copy, of: file });
    place.log(`What Blender had saved by itself was kept: ${copy}`);
  }

  #hear(place: AppPlace, { file, copy, of, address, problem }: BlenderNews): void {
    if (file !== undefined && file !== this.#file) {
      this.#file = file;
      this.#turn = this.#turn.then(async () => {
        const { began } = await this.#opened(place).read();
        if (began !== undefined) await this.#opened(place).write({ file, began });
      });
    }
    if (address !== undefined) this.#addresses = [address, ...this.#addresses.filter((one) => one !== address)].slice(0, 5);
    if (problem !== undefined) {
      this.#problem = problem;
      place.log(problem);
    }
    if (copy !== undefined) {
      place.log(`A copy of what was open was kept: ${copy}`);
      this.#turn = this.#turn.then(() => this.#copy(place).write({ copy, of }));
    }
  }

  #temporary(place: AppPlace): string {
    return join(place.workspace, 'blender', 'temporary');
  }

  /** There as long as Blender is open. */
  #opened(place: AppPlace): JsonFile<{ file?: string; began?: number }> {
    return new JsonFile(join(place.workspace, 'open.json'), {});
  }

  #copies(place: AppPlace): string {
    return join(place.workspace, 'copies');
  }

  /** The newest copy that nobody has opened yet. */
  #copy(place: AppPlace): JsonFile<{ copy?: string; of?: string }> {
    return new JsonFile(join(place.workspace, 'copy.json'), {});
  }
}
