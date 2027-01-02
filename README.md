# gunesis-blender

An app for [cf-infra](https://github.com/gunesis-game/gunesis-infra-app), set up by `gunesis-infra-app`. Here the game is made: it starts [Blender](https://www.blender.org) with an add-on, compiles the final engine, and starts games with it. The general C++ modules and the code of the add-on come from [gunesis-godot](https://github.com/gunesis-game/gunesis-godot).

**The C++ code, the add-on and the files are not in this repo.** They are in the app's folder on each developer's PC. The app's page shows where that is. Blender, the compiler, Python and the source of Godot are packages, which pnpm installs.

| In the app's folder `files` | What it is | Makes a release |
|---|---|---|
| `modules/<name>/` | The C++ modules of the game, in the same form as in `gunesis-godot` | Yes |
| `game/` | The project folder of Godot, with its scenes and their tests in `tests.json` | Yes |
| `samples/` | Blender files that show that everything arrives | Yes |
| anything else | What people make in Blender, and what they export beside it | No |

## What happens after a change

It starts with a change in one of the first three folders, or with a new release of `gunesis-core`, `gunesis-shard-manager` or `gunesis-godot`. Then one candidate is made:

1. **The add-on,** with the rules of all modules. This takes seconds.
2. **The sample,** exported by Blender without a window, with exactly this add-on. Nobody has to press a button. If a file has a problem, there is no release.
3. **The engine:** `godot.exe` for developers, and `game.exe` for players, which opens only an encrypted package beside it. The first build takes minutes. Later ones only make what a change can reach.

The tests use this engine and this sample. If all passed, it is the new release. Otherwise the last one stays in use, and the page says why. Two modules with the same name, one here and one in `gunesis-godot`, are refused.

In the options of a test, `{release}/content/samples/` has what was exported, and `{manager}` is the address of a manager for tests only.

## Blender and games

- **The page opens Blender,** with a new file or with one of the folder. One Blender at a time.
- **If a new release has another add-on, Blender saves the file, closes, and comes back with the same file.** So it never checks by old rules. Blender waits until a picture that it calculates is finished. If the file cannot be saved, it stays open, and the page says why.
- **What is exported can be seen at once.** The button "Export for the game" makes a `.glb` file beside the Blender file. On the page, "Show" opens a game that shows only this file, and again after each export. "Play" starts one more game in a level. A folder with levels and a menu that opens at the start also has "Play the game in …", which begins with that menu. If the objects of a level say in which order they are needed, "Watch" lets the game play it by itself, and the page says how that ended. Up to four run at once, and those with the same level meet on a shard.
- **When Blender has to end, a copy of what was open is kept,** such as for an update of the app. It is not saved into the file, because nobody asked for that. The page offers to open the copy. After a crash it offers what Blender had saved by itself, at most a minute before.
- **Blender opens no other programs,** because the launcher would end it for that. The page shows the address of a web page or folder that somebody wanted to open.

This Blender has settings of its own, apart from a Blender that is installed on the PC.

For this, the app starts the project in `game/` with its main scene, and says what is wanted: `--show=` with the path of a file, or `--folder=` with the path of a folder, and also `--level=` with the name of a level in it, or `--plays-itself=` with that name and `--longest=` with the most seconds that this may take. Which scene does it is up to the project, so scenes can change without a new version of this app. To play, it also gets the same options as in the README of `gunesis-godot` for the place where games meet.

## Work on the app

```sh
pnpm install
pnpm run test
pnpm run try --data <a folder outside of any repo>
```

The tests use a small stand-in for Blender, and the real one without a window for the scripts that run in it. `try` runs the app without the launcher, and keeps its files in the given folder.

- `src/blender-app.ts` says what is different about this app, and what its page shows. What builds the engine and the add-on is in `config/gunesis/`.
- `src/sample-exporter.ts` exports the sample, with `src/export_samples.py`, which runs inside Blender.
- `src/blender-session.ts` starts Blender, starts it again, and keeps what was open. `src/run_in_blender.py` runs inside Blender for as long as it is open, and connects it with the app.
- `src/blend-files.ts` finds the files, and looks after the copies.
- `src/exported-files.ts` finds what was exported, and `src/game-starter.ts` starts games with it.
- `src/programs.ts` lists every program that may run.
