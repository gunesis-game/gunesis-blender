import { copyFile, mkdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { AppPlace } from '../config/gunesis/app-place.ts';
import type { AppRequest } from '../config/gunesis/app-request.ts';
import { BlenderBuilder } from '../config/gunesis/blender-builder.ts';
import type { BuildPlace } from '../config/gunesis/build-place.ts';
import { CppCompiler } from '../config/gunesis/cpp-compiler.ts';
import { FileTree } from '../config/gunesis/file-tree.ts';
import { GodotBuilder } from '../config/gunesis/godot-builder.ts';
import type { GodotProgram } from '../config/gunesis/godot-program.ts';
import type { PageButton } from '../config/gunesis/page-button.ts';
import type { PagePart } from '../config/gunesis/page-part.ts';
import type { ProjectApp } from '../config/gunesis/project-app.ts';
import type { ProjectTest } from '../config/gunesis/project-test.ts';
import { SourceFolders } from '../config/gunesis/source-folders.ts';
import { BlendFiles } from './blend-files.ts';
import { BlenderSession } from './blender-session.ts';
import { ExportedFiles } from './exported-files.ts';
import { GameFolders } from './game-folders.ts';
import { GameStarter } from './game-starter.ts';
import { SampleExporter } from './sample-exporter.ts';

/**
 * Here the game is made. Compiles the final engine and the add-on for Blender, from the C++ modules that `gunesis-godot`
 * gives and those of the game, tests both with a sample from Blender, and starts Blender and games with them. The code
 * and the files are in the app's folder. None of them is ever in this repo.
 */
export class BlenderApp implements ProjectApp {
  readonly uses = ['gunesis-core', 'gunesis-shard-manager', 'gunesis-godot'];
  /** Godot writes into the first one while a game runs, and Python into the second one. */
  readonly ignores = ['.godot', '__pycache__'];
  /** Everything else is what people make in Blender. It is no reason to build anything. */
  readonly builds = ['modules/', 'tests/', 'game/', 'samples/'];
  readonly #tree = new FileTree();
  readonly #sources = new SourceFolders(this.#tree);
  readonly #addOn = new BlenderBuilder(this.#sources, new CppCompiler(this.#tree), 'add-on', 'gunesis/rules.dll', 'rule_tests.exe');
  readonly #sample = new SampleExporter(this.#tree, join(import.meta.dirname, 'export_samples.py'), 'gunesis.export');
  readonly #engine = new GodotBuilder(this.#tree, this.#sources);
  readonly #programs: readonly GodotProgram[] = [
    // It has to open the project folder that it is told to. The compressors make textures smaller when a game is packaged.
    { name: 'godot.exe', target: 'template_debug', options: ['disable_path_overrides=no', 'etcpak_export_templates=yes', 'cvtt_export_templates=yes'], locked: false },
    // A player must not be able to make the game open something else, or give away its content.
    { name: 'game.exe', target: 'template_release', options: ['disable_overrides=yes', 'disable_path_overrides=yes'], locked: true },
  ];
  readonly #certificate = 'development/certificate';
  readonly #files = new BlendFiles(this.#tree, 20);
  readonly #session = new BlenderSession(this.#tree, this.#files, join(import.meta.dirname, 'run_in_blender.py'));
  readonly #exported = new ExportedFiles(this.#tree, this.ignores, 'samples/', 'content');
  readonly #folders = new GameFolders();
  readonly #game = new GameStarter('godot.exe', 'gunesis-shard-manager', this.#certificate);
  /** So many files have a button. Blender itself can open all. */
  readonly #shown = 24;
  /** In seconds. After that a game that plays by itself ends. Whoever watches can end it at any time. */
  readonly #longest = 600;
  /** Whether the manager for tests was started and not ended yet. */
  #testing = false;

  async build(place: BuildPlace): Promise<void> {
    const folders = [place.files, place.release('gunesis-core'), join(place.release('gunesis-godot'), 'code')];
    // First what says within seconds whether something is wrong.
    await this.#addOn.build(place, folders);
    await this.#sample.build(place, join(place.candidate, 'add-on'), join(place.files, 'samples'), join(place.candidate, 'content/samples'));
    await this.#engine.build(place, folders, this.#programs);
    // A game for developers only trusts a manager that has the key of this one.
    const certificate = join(place.candidate, this.#certificate);
    await mkdir(dirname(certificate), { recursive: true });
    await copyFile(join(place.release('gunesis-shard-manager'), this.#certificate), certificate);
  }

  tests(): readonly ProjectTest[] {
    return this.#programs.map(({ name }) => ({ name: `${name} starts`, program: name, options: ['--headless', '--version'], says: ['custom_build'], seconds: 20, together: 'start' }));
  }

  /** Tests get a manager of their own, which begins with nothing. `{manager}` in their options is its address. */
  async prepareTests(place: AppPlace): Promise<Readonly<Record<string, string>>> {
    const input = { tests: true };
    await place.command('gunesis-shard-manager', 'stop', input);
    this.#testing = true;
    const { address } = await place.command('gunesis-shard-manager', 'manager', input) as { address: string };
    return { manager: address };
  }

  async released(place: AppPlace): Promise<void> {
    // First, and never later again: by then it can be the manager for the tests of the next candidate.
    await this.#endTests(place);
    if (!this.#session.ready) await this.#session.begin(place);
    await this.#session.use(join(await place.joined('@gunesis-game/blender'), 'blender.exe'), join((await place.release())!, 'add-on'));
  }

  /**
   * `new` opens a new file, `copy` the last one that nobody has saved, and `open <path>` one in the app's folder.
   * `show <path>` shows an exported file by itself. `play <path>` starts one more game in an exported level, and
   * `game <folder>` at the start menu of a folder. With `watch <path>` the game plays a level by itself. `stop` ends all games.
   */
  async answer({ kind, name }: AppRequest, place: AppPlace): Promise<unknown> {
    if (kind !== 'command') throw new Error(`there is no ${kind} "${name}"`);
    if (name === 'new') await this.#session.start(place);
    else if (name === 'copy') await this.#session.startCopy(place);
    // It can take longer than whoever asked waits.
    else if (name === 'stop') void this.#game.stop();
    else {
      const [, what, path] = /^(open|show|play|watch|game) (.+)$/.exec(name) ?? [];
      if (what === 'open' && (await this.#files.list(place.files)).includes(path!)) {
        await this.#session.start(place, join(place.files, path!));
        return {};
      }
      const exported = what === 'open' ? [] : await this.#exported.list(place);
      if (what === 'game') {
        const folder = this.#folders.list(exported).find((one) => one.path === path);
        if (folder === undefined) throw new Error('there is no such game');
        return { player: await this.#game.start(place, [`--folder=${this.#slashes(folder.place)}`], true) };
      }
      const file = exported.find((one) => one.path === path);
      if (file === undefined) throw new Error('there is no such file');
      if (what === 'show') return { player: await this.#game.start(place, [`--show=${this.#slashes(file.place)}`], false) };
      if (file.kind !== 'level') throw new Error('this file is no level');
      const folder = `--folder=${this.#slashes(dirname(file.place))}`, level = basename(file.place, '.glb');
      if (what === 'watch') {
        if (!file.steps) throw new Error('nothing in this level says in which order it is played');
        return { player: await this.#game.start(place, [folder, `--plays-itself=${level}`, `--longest=${this.#longest}`], true, true) };
      }
      return { player: await this.#game.start(place, [folder, `--level=${level}`], true) };
    }
    return {};
  }

  async page(place: AppPlace): Promise<readonly PagePart[]> {
    const all = await this.#exported.list(place), exported = all.slice(0, this.#shown), games = this.#folders.list(all);
    return [
      ...await this.#blender(place),
      {
        title: 'Exported for the game',
        lines: exported.length > 0 ? exported.map(({ path, exported: time }) => `${path}, exported ${time.toLocaleString('en-GB')}`) : ['Nothing was exported yet. In Blender, "Export for the game" is in the tab "Gunesis" at the side of the 3D view.'],
        buttons: exported.flatMap(({ path, kind, steps }) => [{ label: `Show ${path}`, command: `show ${path}` }, ...kind === 'level' ? [{ label: `Play ${path}`, command: `play ${path}` }] : [], ...kind === 'level' && steps ? [{ label: `Watch ${path}`, command: `watch ${path}` }] : []]),
      },
      {
        title: 'Games',
        lines: [...this.#game.lines(), ...games.flatMap(({ remarks }) => remarks)],
        buttons: [...games.slice(0, this.#shown).map(({ path }) => ({ label: `Play the game in ${path === '.' ? 'the main folder' : path}`, command: `game ${path}` })), ...this.#game.open ? [{ label: 'Stop all', command: 'stop' }] : []],
      },
    ];
  }

  /** As Godot writes paths. */
  #slashes(path: string): string {
    return path.replaceAll('\\', '/');
  }

  /**
   * A level that nobody has finished waits half an hour for its players, and so would the manager for tests.
   * `gunesis-shard-manager` cannot be updated as long as it runs.
   */
  async #endTests(place: AppPlace): Promise<void> {
    if (!this.#testing) return;
    this.#testing = false;
    try {
      await place.command('gunesis-shard-manager', 'stop', { tests: true });
    } catch (error) {
      place.log(`The manager for tests ends by itself later: ${(error as Error).message}`);
    }
  }

  async #blender(place: AppPlace): Promise<readonly PagePart[]> {
    const lines = this.#session.lines(place);
    if (this.#session.open) return [{ title: 'Blender', lines: lines.length > 0 ? lines : ['Blender starts'] }];
    if (!this.#session.ready) return [{ title: 'Blender', lines: [...lines, 'Blender can be opened as soon as there is a release.'] }];
    const files = await this.#files.list(place.files), copy = await this.#session.copy(place);
    const buttons: PageButton[] = [{ label: 'New file', command: 'new' }, ...files.slice(0, this.#shown).map((path) => ({ label: `Open ${path}`, command: `open ${path}` }))];
    if (files.length > this.#shown) lines.push(`There are ${files.length - this.#shown} more files. Open any one, and then those in Blender.`);
    return [
      ...copy === undefined ? [] : [{ title: 'Blender had to end', lines: ['What was open then was kept. It can have changes that are not in the file.'], buttons: [{ label: `Open ${copy}`, command: 'copy' }] }],
      { title: 'Blender', lines, buttons },
    ];
  }
}
