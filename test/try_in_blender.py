"""Does in Blender, without a window, what its timer and a person would do. The test reads what comes out."""

import importlib.util
import json
import os
import subprocess
import sys
import webbrowser
from pathlib import Path

import bpy

sys.dont_write_bytecode = True  # Blender does not look at the variable for this, and the script is in the repo.
options = json.loads(sys.argv[sys.argv.index("--") + 1])
found = importlib.util.spec_from_file_location("run_in_blender", options["script"])
script = importlib.util.module_from_spec(found)
found.loader.exec_module(script)

session = script.Session(options)
ended = []
session.end = lambda: ended.append(True)  # Otherwise the test would end here.
written = []
session.app.commands = lambda: written.pop(0)
session.start()

written.append([])
assert session.look() == 0.2 and not ended, "it goes on"
paths = bpy.context.preferences.filepaths
assert paths.save_version == 0 and paths.use_file_compression and paths.auto_save_time == 1

webbrowser.open("https://example.com/")
bpy.ops.wm.path_open(filepath=os.environ["TEMP"])


def refused(start):
    try:
        start()
    except PermissionError as error:
        assert "may not start other programs" in str(error)
        return True
    return False


windows = os.environ["SYSTEMROOT"]
for start in (
    lambda: subprocess.run([windows + "\\System32\\where.exe", "/?"]), lambda: subprocess.run("where.exe /?"), lambda: subprocess.run(["where.exe", "/?"]),
    lambda: subprocess.run("echo", shell=True), lambda: subprocess.run(["x"], executable=windows + "\\System32\\where.exe"), lambda: os.system("echo"),
):
    assert refused(start)
version = ".".join(str(part) for part in bpy.app.version[:2])
own = Path(bpy.app.binary_path).parent / version / "python/bin/python.exe"
assert subprocess.run([str(own), "-c", "print('own')"], capture_output=True, text=True).stdout.strip() == "own"


class Layout:
    """Only remembers what is put into the menu."""

    def __init__(self):
        self.menus, self.entries = [], []

    def __getattr__(self, name):
        def add(*what, **_):
            self.entries.append((name, what))
            return self

        return add

    def menu(self, name, **_):
        self.menus.append(name)


class Files:
    class space_data:
        class params:
            display_type = "THUMBNAIL"


menu = type("Menu", (), {"layout": Layout()})()
bpy.types.FILEBROWSER_MT_context_menu.draw(menu, Files)
assert menu.layout.menus == [], menu.layout.menus
assert ("operator", ("file.rename",)) in menu.layout.entries

bpy.data.objects.new("Unsaved", None)
written.append(["restart"])
assert session.look() is None and ended.pop(), "it saves and ends"
assert not bpy.data.is_dirty
written.append(None)
assert session.look() is None and ended.pop(), "it keeps a copy and ends"
print("everything was tried")
