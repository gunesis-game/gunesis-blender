import { dirname } from 'node:path';
import type { ExportedFile } from './exported-file.ts';
import type { GameFolder } from './game-folder.ts';

/** Finds the games among the exported files. The levels and menus in one folder belong together. */
export class GameFolders {
  /** What the file at the start of a game says. */
  readonly #start = 'start';

  list(files: readonly ExportedFile[]): readonly GameFolder[] {
    const folders = Map.groupBy(files, ({ place }) => dirname(place));
    return [...folders].flatMap(([place, inside]) => {
      const menus = inside.filter(({ kind, opens }) => kind === 'menu' && opens !== '');
      if (!menus.some(({ opens }) => opens === this.#start) || !inside.some(({ kind }) => kind === 'level')) return [];
      return [{ path: dirname(inside[0]!.path), place, remarks: this.#remarks(menus) }];
    }).sort((one, other) => one.path.localeCompare(other.path));
  }

  /** Blender sees only one file, so only here it can be said that two open at the same moment. */
  #remarks(menus: readonly ExportedFile[]): readonly string[] {
    return [...Map.groupBy(menus, ({ opens }) => opens)].filter(([, same]) => same.length > 1).map(([, same]) => {
      const [first, ...others] = same.map(({ path }) => path).sort();
      return `${others.join(' and ')} never ${others.length > 1 ? 'open' : 'opens'} by ${others.length > 1 ? 'themselves' : 'itself'}, because ${first} opens at the same moment.`;
    });
  }
}
