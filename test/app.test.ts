import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { AppPlace } from '../config/gunesis/app-place.ts';
import { FileTree } from '../config/gunesis/file-tree.ts';
import { JsonFile } from '../config/gunesis/json-file.ts';
import { PackageFolders } from '../config/gunesis/package-folders.ts';
import { ProgramStarter } from '../config/gunesis/program-starter.ts';
import { startTestRoot } from '../node_modules/.pnpm-config/@gunesis-game/pnpm-plugin-gunesis-infra/pnpmfile.mjs';
import { BlendFiles } from '../src/blend-files.ts';
import { BlenderSession } from '../src/blender-session.ts';
import { ContentGiver } from '../src/content-giver.ts';

/** Stands for Blender with its script: it has the same options, and says the same things. */
const standIn = `
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const words = process.argv.slice(2), options = JSON.parse(words.at(-1)), tell = (news) => console.log('@app ' + JSON.stringify(news));
let file = words[0].endsWith('.blend') ? words[0] : join(options.files, 'untitled-1.blend');
if (options.new) writeFileSync(file, 'new');
const addOn = readFileSync(join(process.env.BLENDER_USER_RESOURCES, 'scripts/addons', options.addOns[0], '__init__.py'), 'utf8');
console.log('noise');
tell({ address: 'https://example.com/' + addOn });
tell({ file });
if (readFileSync(file, 'utf8') === 'crash') {
  writeFileSync(join(process.env.TEMP, 'level_12_autosave.blend'), 'saved by itself');
  console.log('the reason');
  process.exitCode = 3;
} else process.stdin.on('data', (text) => {
  if (!String(text).includes('restart')) return;
  tell({ restart: file });
  process.exit(0);
}).on('end', () => {
  mkdirSync(options.copies, { recursive: true });
  writeFileSync(join(options.copies, 'level 2027-01-01 10.00.00.blend'), 'not saved');
  tell({ copy: 'level 2027-01-01 10.00.00.blend', of: file });
  process.exit(0);
});
`;

async function folder(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'app-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));
  return dir;
}

async function write(dir: string, files: Record<string, string>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), text);
  }
}

async function until(right: () => boolean | Promise<boolean>, what: () => unknown): Promise<void> {
  for (const end = Date.now() + 15_000; !await right(); await wait(20)) assert.ok(Date.now() < end, `did not happen: ${JSON.stringify(what())}`);
}

/** A session with the stand-in, as in the app. */
async function session(t: TestContext) {
  const programs = new ProgramStarter(), log: string[] = [];
  // Before the folder is removed: these run in the order in which they were added.
  t.after(() => programs.stop(5));
  const dir = await folder(t);
  await write(dir, { 'stand-in.mjs': standIn, 'one/helper/__init__.py': 'one', 'two/helper/__init__.py': 'two', 'files/levels/level.blend': 'a level' });
  const place = { files: join(dir, 'files'), workspace: join(dir, 'kept'), start: (...all: Parameters<ProgramStarter['start']>) => programs.start(...all), log: (text: string) => log.push(text) } as unknown as AppPlace;
  const create = () => new BlenderSession(new FileTree(), new BlendFiles(new FileTree(), 2), 'the script', [join(dir, 'stand-in.mjs')]);
  await mkdir(place.workspace);
  return { dir, place, programs, log, create, blender: create(), file: join(dir, 'files/levels/level.blend') };
}

test('it waits for the add-on', async (t) => {
  let close = async () => {};
  t.after(() => close());
  const root = await startTestRoot({ projects: [join(import.meta.dirname, '..')], port: 0, identity: { user: 'u', email: 'u@example.test' }, dataDir: await folder(t), clear: false, freshInstances: false });
  close = () => root.close();
  const page = async () => (await fetch(root.origin)).text();
  let text = '';
  await until(async () => (text = await page()).includes('Waiting for gunesis-godot, which is not open'), () => text);
  assert.match(text, /as soon as the add-on of gunesis-godot is here/);
  assert.doesNotMatch(text, /New file/);
});

test('Blender comes back with the same file and the new add-on', async (t) => {
  const { dir, place, blender, file, log, programs } = await session(t), lines = () => blender.lines(place).join('\n');
  await assert.rejects(blender.start(place, file), /not ready/);
  await blender.use(process.execPath, join(dir, 'one'));
  await blender.start(place, file);
  await assert.rejects(blender.start(place), /open already/);
  await until(() => lines().includes('open with levels/level.blend') && lines().includes('https://example.com/one'), lines);
  await blender.use(process.execPath, join(dir, 'two'));
  await until(() => lines().includes('open with levels/level.blend') && lines().includes('https://example.com/two'), lines);
  // It was not closed by force, and nothing was left to be opened.
  assert.equal(await blender.copy(place), undefined);
  assert.equal(programs.running().length, 1);
  assert.ok(log.includes('Blender starts again with the new add-on'));
});

test('what was open is there again after Blender had to end', async (t) => {
  const { dir, place, blender, file, programs, create } = await session(t), lines = () => blender.lines(place).join('\n');
  await blender.use(process.execPath, join(dir, 'one'));
  await blender.start(place, file);
  await until(() => lines().includes('open with'), lines);
  await programs.running()[0]!.finish();
  await until(() => !blender.open, lines);
  assert.equal(await readFile(file, 'utf8'), 'a level', 'the file itself stays as it was saved');

  // Also after the app has started again.
  const later = create();
  await later.begin(place);
  await later.use(process.execPath, join(dir, 'one'));
  assert.equal(await later.copy(place), 'level 2027-01-01 10.00.00.blend');
  await later.startCopy(place);
  await until(() => later.lines(place).some((line) => line.endsWith('open with levels/level 2027-01-01 10.00.00.blend')), () => later.lines(place));
  assert.equal(await readFile(join(dirname(file), 'level 2027-01-01 10.00.00.blend'), 'utf8'), 'not saved');
  assert.equal(await later.copy(place), undefined);
});

test('after a crash, what Blender had saved by itself is kept', async (t) => {
  const { dir, place, blender, file, create } = await session(t), lines = () => blender.lines(place).join('\n');
  const kept = async (copy: string | undefined) => {
    assert.match(copy ?? '', /^level \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.blend$/);
    assert.equal(await readFile(join(place.workspace, 'copies', copy!), 'utf8'), 'saved by itself');
  };
  await writeFile(file, 'crash');
  await blender.use(process.execPath, join(dir, 'one'));
  await blender.start(place, file);
  await until(async () => await blender.copy(place) !== undefined, lines);
  assert.match(lines(), /Blender ended with 3: noise the reason/);
  await kept(await blender.copy(place));

  // The app was ended by force too, so it only finds out at its next start.
  await rm(join(place.workspace, 'copy.json'));
  await writeFile(join(place.workspace, 'open.json'), JSON.stringify({ file, began: Date.now() - 60_000 }));
  const later = create();
  await later.begin(place);
  await kept(await later.copy(place));
  // Once is enough.
  await rm(join(place.workspace, 'copy.json'));
  await later.begin(place);
  assert.equal(await later.copy(place), undefined);
});

test('files are listed by their last change, and old copies are removed', async (t) => {
  const dir = await folder(t), files = new BlendFiles(new FileTree(), 2);
  await write(dir, { 'work/old.blend': '', 'work/below/new.blend': '', 'work/picture.png': '', 'copies/b 2027-01-01 10.00.00.blend': '', 'copies/a 2027-01-02 10.00.00.blend': '', 'copies/c 2026-12-31 10.00.00.blend': '' });
  await utimes(join(dir, 'work/old.blend'), 1, 1);
  assert.deepEqual(await files.list(join(dir, 'work')), ['below/new.blend', 'old.blend']);
  await files.thin(join(dir, 'copies'));
  assert.deepEqual(await readdir(join(dir, 'copies')), ['a 2027-01-02 10.00.00.blend', 'b 2027-01-01 10.00.00.blend']);
});

/** The real Blender, without a window. */
test('the script works in Blender', { timeout: 120_000 }, async (t) => {
  const dir = await folder(t), manifest = join(import.meta.dirname, '../package.json'), tree = new FileTree();
  const blender = join(await new PackageFolders(manifest, join(dir, 'packages'), tree, new JsonFile(join(dir, 'packages.json'), {})).joined('@gunesis-game/blender'), 'blender.exe');
  await write(dir, {
    'user/scripts/addons/helper/__init__.py': 'bl_info = {"name": "helper", "blender": (5, 0, 0), "category": "Test"}\ndef register(): print("the add-on is on")\ndef unregister(): pass\n',
    'try.py': await readFile(join(import.meta.dirname, 'try_in_blender.py'), 'utf8'), 'files/untitled-1.blend': '',
  });
  const options = JSON.stringify({ script: join(import.meta.dirname, '../src/run_in_blender.py'), files: join(dir, 'files'), copies: join(dir, 'copies'), addOns: ['helper', 'missing'], new: true, tab: 'Helper' });
  const running = promisify(execFile)(blender, ['--background', '--python-exit-code', '1', '--python', join(dir, 'try.py'), '--', options], { env: { SYSTEMROOT: process.env.SYSTEMROOT!, TEMP: dir, TMP: dir, BLENDER_USER_RESOURCES: join(dir, 'user'), PYTHONDONTWRITEBYTECODE: '1' } });
  const { stdout } = await running.catch((error) => { throw new Error(`${error.stdout}\n${error.stderr}`); });
  assert.match(stdout, /the add-on is on/);
  assert.match(stdout, /everything was tried/);
  const news = stdout.split(/\r?\n/).filter((line) => line.startsWith('@app ')).map((line) => JSON.parse(line.slice(5)));
  const files = join(dir, 'files/untitled-2.blend');
  assert.ok(news.some(({ problem }) => problem === 'The add-on "missing" does not start'));
  assert.ok(news.some(({ address }) => address === 'https://example.com/'));
  assert.ok(news.some(({ address }) => address === dir), 'a folder is not opened either');
  assert.ok(news.some(({ file }) => file?.toLowerCase() === files.toLowerCase()), 'the first free name');
  assert.ok(news.some(({ restart }) => restart?.toLowerCase() === files.toLowerCase()));
  const { copy } = news.find((one) => one.copy !== undefined);
  assert.ok(existsSync(join(dir, 'copies', copy)));
});

test('small files that were exported are given by themselves, and large ones when somebody wants them', async (t) => {
  const dir = await folder(t), log: string[] = [], given: string[][] = [];
  let open = false, failing = false;
  const place = {
    files: join(dir, 'files'), workspace: join(dir, 'kept'), log: (text: string) => log.push(text),
    give: async (files: { path: string; hash: string }[]) => { if (failing) throw new Error('no connection'); given.push(files.map(({ path, hash }) => `${path} ${hash.slice(0, 4)}`)); },
    command: async (app: string, name: string) => { assert.deepEqual([app, name], ['game', 'content']); if (!open) throw new Error('game is not open'); },
  } as unknown as AppPlace;
  const giver = new ContentGiver(new FileTree(), 'game', 10), lines = async () => (await giver.lines(place)).join('\n');
  await mkdir(place.workspace);
  await giver.look(place);
  assert.match(await lines(), /Nothing was exported yet/);
  await write(place.files, { 'a.glb': 'small', 'a.blend': '', 'below/b.glb': 'small too', 'b.making.glb': 'half' });
  await giver.look(place);
  assert.deepEqual(given.at(-1)!.map((one) => one.split(' ')[0]), ['a.glb', 'below/b.glb']);
  assert.match(await lines(), /a\.glb, exported .*\n.*\n?game does not have the newest yet: game is not open/s);
  open = true;

  // It has become too large. The one before stays, also after a new start.
  const before = given.at(-1)!;
  await write(place.files, { 'a.glb': 'larger than before' });
  const later = new ContentGiver(new FileTree(), 'game', 10);
  await later.look(place);
  assert.deepEqual(given.at(-1), before);
  assert.deepEqual(later.waiting.map(({ path }) => path), ['a.glb']);
  assert.match((await later.lines(place)).join('\n'), /a\.glb, as it was before the last export/);
  await later.want(place, 'a.glb');
  await later.look(place);
  assert.notDeepEqual(given.at(-1), before);
  assert.deepEqual(later.waiting, []);
  await assert.rejects(later.want(place, 'a.glb'), /does not wait/);
  await later.look(place);
  assert.deepEqual(later.waiting, [], 'the same one does not wait again');

  failing = true;
  await rm(join(place.files, 'a.glb'));
  await assert.rejects(later.look(place), /no connection/);
  assert.match((await later.lines(place)).join(), /tried again: no connection/);
  failing = false;
  await later.look(place);
  assert.deepEqual(given.at(-1), [before[1]]);
});
