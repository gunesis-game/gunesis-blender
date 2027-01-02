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
import type { BuildPlace } from '../config/gunesis/build-place.ts';
import { FileTree } from '../config/gunesis/file-tree.ts';
import { JsonFile } from '../config/gunesis/json-file.ts';
import { PackageFolders } from '../config/gunesis/package-folders.ts';
import { ProgramStarter } from '../config/gunesis/program-starter.ts';
import { startTestRoot } from '../node_modules/.pnpm-config/@gunesis-game/pnpm-plugin-gunesis-infra/pnpmfile.mjs';
import { BlenderApp } from '../src/blender-app.ts';
import { BlendFiles } from '../src/blend-files.ts';
import { BlenderSession } from '../src/blender-session.ts';
import { ExportedFiles } from '../src/exported-files.ts';
import { GameFolders } from '../src/game-folders.ts';
import { GameStarter } from '../src/game-starter.ts';
import { SampleExporter } from '../src/sample-exporter.ts';

/** Stands for Blender with its script: it has the same options, and says the same things. */
const standIn = `
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
const words = process.argv.slice(2), options = JSON.parse(words.at(-1)), tell = (news) => console.log('@app ' + JSON.stringify(news));
let file = options.new ? join(options.files, 'untitled-1.blend') : options.file;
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

test('it waits for the code of gunesis-godot', async (t) => {
  let close = async () => {};
  t.after(() => close());
  const root = await startTestRoot({ projects: [join(import.meta.dirname, '..')], port: 0, identity: { user: 'u', email: 'u@example.test' }, dataDir: await folder(t), clear: false, freshInstances: false });
  close = () => root.close();
  const page = async () => (await fetch(root.origin)).text();
  let text = '';
  await until(async () => /Waiting for gunesis-core, which is not open[^]*Waiting for gunesis-godot, which is not open/.test(text = await page()), () => text);
  assert.match(text, /as soon as there is a release/);
  assert.doesNotMatch(text, /New file/);
});

test('Blender comes back with the same file and the new add-on', async (t) => {
  const { dir, place, blender, file, log, programs } = await session(t), lines = () => blender.lines(place).join('\n');
  await assert.rejects(blender.start(place, file), /not ready/);
  await blender.use(process.execPath, join(dir, 'one'));
  await blender.start(place, file);
  await assert.rejects(blender.start(place), /open already/);
  await until(() => lines().includes('open with levels/level.blend') && lines().includes('https://example.com/one'), lines);
  // Otherwise saving a sample, which makes a release too, would go on for ever.
  await write(dir, { 'same/helper/__init__.py': 'one' });
  const { id } = programs.running()[0]!;
  await blender.use(process.execPath, join(dir, 'same'));
  await wait(500);
  assert.equal(programs.running()[0]!.id, id, 'it stays open if the add-on is the same');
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
  assert.equal((await readFile(join(place.workspace, 'open.json'), 'utf8')).trim(), '{}', 'it was written down before');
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

/** What an add-on has put into a file is lost if Blender opens the file before the add-on is on. */
test('a file keeps what an add-on has put into it', { timeout: 120_000 }, async (t) => {
  const dir = await folder(t), tree = new FileTree(), file = join(dir, 'files/rules.blend');
  const blender = join(await new PackageFolders(join(import.meta.dirname, '../package.json'), join(dir, 'packages'), tree, new JsonFile(join(dir, 'packages.json'), {})).joined('@gunesis-game/blender'), 'blender.exe');
  await write(dir, {
    'files/.keep': '',
    'user/scripts/addons/helper/__init__.py': `import bpy
class Tree(bpy.types.NodeTree):
    bl_idname, bl_label, bl_icon = "HelperTree", "Tree", "NODETREE"
class Line(bpy.types.NodeSocket):
    bl_idname, bl_label = "HelperLine", "Line"
    def draw(self, context, layout, node, text): pass
    @classmethod
    def draw_color_simple(cls): return (1, 1, 1, 1)
class Box(bpy.types.Node):
    bl_idname, bl_label = "HelperBox", "Box"
    def init(self, context):
        self.inputs.new("HelperLine", "in")
        self.outputs.new("HelperLine", "out")
def register():
    for one in (Tree, Line, Box): bpy.utils.register_class(one)
def unregister(): pass
`,
    'make.py': `import addon_utils, bpy, sys
addon_utils.enable("helper", default_set=True, persistent=True)
tree = bpy.data.node_groups.new("Rules", "HelperTree")
tree.use_fake_user = True
one, other = tree.nodes.new("HelperBox"), tree.nodes.new("HelperBox")
tree.links.new(one.outputs[0], other.inputs[0])
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1])
`,
    'look.py': `import bpy
print("lines:", [len(tree.links) for tree in bpy.data.node_groups], bpy.data.filepath)
`,
  });
  const run = async (...options: string[]) => (await promisify(execFile)(blender, ['--background', '--python-exit-code', '1', ...options], { env: { SYSTEMROOT: process.env.SYSTEMROOT!, TEMP: dir, TMP: dir, BLENDER_USER_RESOURCES: join(dir, 'user'), PYTHONDONTWRITEBYTECODE: '1' } })).stdout;
  await run('--python', join(dir, 'make.py'), '--', file);
  const options = (name: string) => JSON.stringify({ files: join(dir, 'files'), copies: join(dir, 'copies'), addOns: ['helper'], new: false, file: name, tab: 'Helper' });
  const script = join(import.meta.dirname, '../src/run_in_blender.py');
  const [said, missing] = await Promise.all([run('--python', script, '--python', join(dir, 'look.py'), '--', options(file)), run('--python', script, '--', options(join(dir, 'files/none.blend')))]);
  assert.match(said, /lines: \[1\] .*rules\.blend/);
  assert.match(missing, /@app .*"problem": "The file could not be opened/);
});

/** The real Blender again, with an add-on that only writes what is in the file. */
test('the sample is exported with the add-on of the candidate, and a problem is said', { timeout: 120_000 }, async (t) => {
  const dir = await folder(t), tree = new FileTree(), programs = new ProgramStarter(), log: string[] = [];
  const packages = new PackageFolders(join(import.meta.dirname, '../package.json'), join(dir, 'packages'), tree, new JsonFile(join(dir, 'packages.json'), {}));
  const blender = join(await packages.joined('@gunesis-game/blender'), 'blender.exe'), samples = join(dir, 'files/samples');
  await write(dir, {
    'add-on/helper/__init__.py': `import bpy
class Export(bpy.types.Operator):
    bl_idname, bl_label = "helper.export", "Export"
    filepath: bpy.props.StringProperty()
    def execute(self, context):
        if bpy.data.objects.get("Wrong"):
            self.report({"ERROR"}, "To be corrected first:\\nthe name")
            return {"CANCELLED"}
        open(self.filepath, "w").write(",".join(sorted(one.name for one in bpy.data.objects)))
        return {"FINISHED"}
def register(): bpy.utils.register_class(Export)
def unregister(): bpy.utils.unregister_class(Export)
`,
    'make.py': `import bpy, sys
from pathlib import Path
folder = Path(sys.argv[-1])
(folder / "below").mkdir(parents=True)
for name in ("One", "Two", "Wrong"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.data.scenes[0].collection.objects.link(bpy.data.objects.new(name, None))
    bpy.ops.wm.save_as_mainfile(filepath=str(folder / ("below" if name == "Two" else ".") / (name + ".blend")))
`,
  });
  await promisify(execFile)(blender, ['--background', '--python-exit-code', '1', '--python', join(dir, 'make.py'), '--', samples], { env: { SYSTEMROOT: process.env.SYSTEMROOT!, TEMP: dir, TMP: dir } });
  const before = await tree.describe(samples);
  const place = { workspace: join(dir, 'workspace'), joined: (name: string) => packages.joined(name), run: (...all: Parameters<ProgramStarter['runWell']>) => programs.runWell(...all), log: (text: string) => log.push(text) } as unknown as BuildPlace;
  const exporter = new SampleExporter(tree, join(import.meta.dirname, '../src/export_samples.py'), 'helper.export');
  const run = (to: string) => exporter.build(place, join(dir, 'add-on'), samples, join(dir, to));
  await assert.rejects(run('refused'), /^Error: Wrong\.blend: To be corrected first:\nthe name$/);
  assert.deepEqual(await tree.describe(samples), before, 'nothing is written beside the files');
  await rm(join(samples, 'Wrong.blend'));
  await run('made');
  assert.deepEqual(await tree.list(join(dir, 'made')), ['One.glb', 'below/Two.glb']);
  assert.equal(await readFile(join(dir, 'made/below/Two.glb'), 'utf8'), 'Two');
  await exporter.build(place, join(dir, 'add-on'), join(dir, 'files/none'), join(dir, 'none'));
  assert.ok(!existsSync(join(dir, 'none')), 'without a sample there is nothing to do');
});

test('the manager for tests is ended once after they have passed', async (t) => {
  const dir = await folder(t), asked: string[] = [], log: string[] = [], app = new BlenderApp();
  let closed = false;
  await write(dir, { 'release/add-on/helper/__init__.py': 'one' });
  const place = {
    files: join(dir, 'files'), workspace: join(dir, 'kept'), release: async () => join(dir, 'release'), joined: async () => dir, log: (text: string) => log.push(text),
    command: async (to: string, name: string, input: unknown) => {
      if (closed) throw new Error('it is closed');
      asked.push(`${to} ${name} ${JSON.stringify(input)}`);
      return { address: '127.0.0.1:2' };
    },
  } as unknown as AppPlace;
  const stop = 'gunesis-shard-manager stop {"tests":true}', start = 'gunesis-shard-manager manager {"tests":true}';
  await app.released(place);
  assert.deepEqual(asked, [], 'there is none when the app starts');
  assert.deepEqual(await app.prepareTests(place), { manager: '127.0.0.1:2' });
  await app.released(place);
  await app.released(place);
  assert.deepEqual(asked, [stop, start, stop]);
  await app.prepareTests(place);
  closed = true;
  await app.released(place);
  assert.match(log.join(), /ends by itself later: it is closed/, 'the release can be used all the same');
});

/** The beginning of a file as the add-on writes it. */
const glb = (kind: string, ...steps: number[]): string => {
  const text = JSON.stringify({ asset: {}, extras: { gunesis: { kind, objects: steps.map((step) => ({ settings: { step } })) } } }), start = Buffer.alloc(20);
  start.write('glTF', 'latin1');
  start.writeUInt32LE(text.length, 12);
  return start.toString('latin1') + text;
};

test('what was exported is found with its kind, and the sample comes from the release', async (t) => {
  const dir = await folder(t), files = new ExportedFiles(new FileTree(), ['.godot'], 'samples/', 'content');
  let release: string | undefined;
  const place = { files: join(dir, 'files'), release: async () => release } as unknown as AppPlace;
  const found = async () => (await files.list(place)).map(({ path, kind, place: at }) => [path, kind, at.startsWith(join(dir, 'release'))]);
  assert.deepEqual(await found(), []);
  await write(dir, {
    'files/levels/one.glb': glb('level'), 'files/new.glb': glb('model'), 'files/half.making.glb': '', 'files/other.glb': 'something else', 'files/one.blend': '',
    'files/samples/level.glb': glb('level'), 'files/game/.godot/kept.glb': '', 'release/content/samples/level.glb': glb('level'),
  });
  for (const [path, time] of [['levels/one.glb', 1], ['new.glb', 3], ['other.glb', 2]] as const) await utimes(join(dir, 'files', path), time, time);
  const own = [['new.glb', 'model', false], ['other.glb', '', false], ['levels/one.glb', 'level', false]];
  assert.deepEqual(await found(), own);
  release = join(dir, 'release');
  assert.deepEqual(await found(), [...own, ['samples/level.glb', 'level', true]]);
  await write(dir, { 'files/new.glb': glb('effect') });
  assert.deepEqual((await found())[0], ['new.glb', 'effect', false]);
  await write(dir, { 'files/new.glb': glb('level', 0, 10), 'files/other.glb': glb('level', 0) });
  assert.deepEqual((await files.list(place)).filter(({ steps }) => steps).map(({ path }) => path), ['new.glb'], 'only this one can be played without anybody');
});

test('a folder with levels and a start menu is a game', async () => {
  const file = (path: string, kind: string, opens = '') => ({ path, steps: false, place: join('C:/made', path), exported: new Date(0), kind, opens });
  const level = file('one/level.glb', 'level'), start = file('one/start.glb', 'menu', 'start');
  const names = (...files: ReturnType<typeof file>[]) => new GameFolders().list(files).map(({ path, remarks }) => [path, remarks]);
  assert.deepEqual(names(level, start, file('two/start.glb', 'menu', 'start'), file('three/level.glb', 'level')), [['one', []]]);
  assert.match(String(names(level, start, file('one/another.glb', 'menu', 'start'))), /one\/start\.glb never opens by itself, because one\/another\.glb/);
});

test('up to four games run at once, each with a place of their own', async (t) => {
  const dir = await folder(t), started: { program: string; options: readonly string[]; own: string; end: () => void }[] = [], asked: unknown[] = [], log: string[] = [];
  let release: string | undefined, answer: unknown = {};
  const place = {
    files: join(dir, 'files'), workspace: join(dir, 'kept'), release: async () => release, log: (text: string) => log.push(text),
    command: async (...words: unknown[]) => (asked.push(words), answer),
    start: (program: string, options: readonly string[], settings: { window: boolean; environment: Record<string, string> }) => {
      assert.ok(settings.window);
      const { promise, resolve } = Promise.withResolvers<unknown>(), end = () => resolve({ code: 0, output: 'much\nthe end\n' });
      started.push({ program, options, own: settings.environment.APPDATA!, end });
      return { since: new Date(), ended: promise, finish: async () => end() };
    },
  } as unknown as AppPlace;
  const games = new GameStarter('godot.exe', 'manager', 'development/certificate');
  await assert.rejects(games.start(place, [], false), /no release yet/);
  release = join(dir, 'release');
  await assert.rejects(games.start(place, [], false), /has no project\.godot/);
  await write(dir, { 'files/game/project.godot': '' });
  await games.start(place, ['--show=C:/a.glb'], false);
  assert.deepEqual(asked, [], 'a file by itself needs no manager');
  assert.deepEqual([started[0]!.program, started[0]!.options], [join(release, 'godot.exe'), ['--path', join(dir, 'files/game'), '--position', '8,40', '--', '--show=C:/a.glb', '--player=player 1']]);
  await assert.rejects(games.start(place, [], true), /did not say where the manager is/);
  answer = { address: '127.0.0.1:2' };
  const players = await Promise.all([1, 2, 3].map(() => games.start(place, ['--level=C:/b.glb'], true)));
  assert.deepEqual(players.sort(), [2, 3, 4]);
  assert.deepEqual(started[1]!.options.slice(5, 8), ['--level=C:/b.glb', '--manager=127.0.0.1:2', `--certificate=${join(release, 'development/certificate')}`]);
  assert.deepEqual([new Set(started.map(({ own }) => own)).size, new Set(started.map(({ options }) => options[3])).size], [4, 4], 'neither a folder nor a place on the screen twice');
  await assert.rejects(games.start(place, [], false), /4 games are running already/);
  assert.equal(games.lines().length, 4);
  await games.stop();
  await until(() => !games.open, () => games.lines());
  assert.match(games.lines().join(), /^Player \d ended with 0$/);
  await games.start(place, ['--plays-itself=b'], true, true);
  await games.stop();
  await until(() => !games.open, () => games.lines());
  assert.deepEqual(games.lines(), ['Player 1 ended with 0: the end']);
});
