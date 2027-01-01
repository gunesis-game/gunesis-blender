import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { BuildPlace } from '../config/gunesis/build-place.ts';
import type { FileTree } from '../config/gunesis/file-tree.ts';

/**
 * Exports the sample files with the add-on of a candidate, so that the engine, the add-on and the sample always fit
 * together and nobody has to press a button for it. A file with a problem refuses the candidate.
 */
export class SampleExporter {
  readonly #tree: FileTree;
  readonly #script: string;
  /** What the add-on calls its export. */
  readonly #operator: string;
  readonly #mark = '@app ';

  constructor(tree: FileTree, script: string, operator: string) {
    this.#tree = tree;
    this.#script = script;
    this.#operator = operator;
  }

  /** Exports all Blender files of a folder into another one. Nothing is written beside the files themselves. */
  async build(place: BuildPlace, addOns: string, from: string, to: string): Promise<void> {
    const paths = (await this.#tree.list(from)).filter((path) => path.endsWith('.blend'));
    if (paths.length === 0) return;
    const blender = join(await place.joined('@gunesis-game/blender'), 'blender.exe'), began = Date.now();
    // Settings of its own, so that neither what people set nor an earlier add-on counts.
    const own = join(place.workspace, 'export'), scripts = join(own, 'scripts', 'addons'), temporary = join(own, 'temporary');
    await this.#tree.empty(own);
    await this.#tree.copy(addOns, scripts);
    await mkdir(temporary, { recursive: true });
    const names = [...new Set((await this.#tree.list(scripts)).filter((path) => path.includes('/')).map((path) => path.split('/')[0]!))];
    const files = paths.map((path) => ({ name: path, from: join(from, path), to: join(to, path.replace(/\.blend$/, '.glb')) }));
    for (const file of files) await mkdir(dirname(file.to), { recursive: true });
    const options = JSON.stringify({ addOns: names, operator: this.#operator, files }), problems: string[] = [];
    await place.run(blender, ['--background', '--python-exit-code', '1', '--python', this.#script, '--', options], {
      folder: temporary,
      environment: { BLENDER_USER_RESOURCES: own, TEMP: temporary, TMP: temporary, PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1' },
      hear: (line) => {
        if (line.startsWith(this.#mark)) problems.push(JSON.parse(line.slice(this.#mark.length)) as string);
      },
    }).catch((error: Error) => {
      throw problems.length > 0 ? new Error(problems.join('\n\n')) : error;
    });
    place.log(`Exported the sample in ${((Date.now() - began) / 1000).toFixed(1)} s`);
  }
}
