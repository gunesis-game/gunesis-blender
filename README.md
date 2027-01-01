# gunesis-blender

An app for [cf-infra](https://github.com/gunesis-game/gunesis-infra-app), set up by `gunesis-infra-app`. It starts [Blender](https://www.blender.org) with the add-on that [gunesis-godot](https://github.com/gunesis-game/gunesis-godot) makes, and keeps the history of the files that people make with it.

**The add-on and the files are not in this repo.** The add-on comes from the release of `gunesis-godot`, and the files are in the app's folder on each developer's PC. The app's page shows where that is. Blender itself is a package, which pnpm installs, so nobody has to have it on the PC.

## What the app does

- **Its page opens Blender,** with a new file or with one of the folder. One Blender at a time.
- **When `gunesis-godot` has a new release, Blender saves the file, closes, and comes back with the same file** and the new add-on. So it never checks by old rules. Blender waits until a picture that it calculates is finished. If the file cannot be saved, it stays open, and the page says why.
- **What is exported goes into the game.** The button "Export for the game" makes a `.glb` file beside the Blender file. The app gives it to `gunesis-godot`, which shows it. A file of more than 5 MB waits until somebody presses its button on the page, and until then the game keeps the one before. If `gunesis-godot` is not open, it gets the files when it starts.
- **When Blender has to end, a copy of what was open is kept,** such as for an update of the app. It is not saved into the file, because nobody asked for that. The page offers to open the copy. After a crash it offers what Blender had saved by itself, at most a minute before.
- **Blender opens no other programs,** because the launcher would end it for that. The page shows the address of a web page or folder that somebody wanted to open.

This Blender has settings of its own, apart from a Blender that is installed on the PC.

## Work on the app

```sh
pnpm install
pnpm run test
pnpm run try --data <a folder outside of any repo>
```

The tests use a small stand-in for Blender, and the real one without a window for the script that runs in it. `try` runs the app without the launcher, and keeps its files in the given folder.

- `src/blender-app.ts` says what is different about this app, and what its page shows.
- `src/blender-session.ts` starts Blender, starts it again, and keeps what was open.
- `src/content-giver.ts` gives what was exported to `gunesis-godot`.
- `src/blend-files.ts` finds the files, and looks after the copies.
- `src/run_in_blender.py` runs inside Blender for as long as it is open, and connects it with the app.
- `src/programs.ts` lists every program that may run.
