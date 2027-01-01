"""Runs inside Blender for as long as it is open, and connects it with the app that has started it.

    blender --python run_in_blender.py -- <the options as JSON>

- Switches on the add-ons that the app has put into Blender's own folder for them, and only then opens the file. The other
  way round, Blender does not know yet what the add-ons have put into the file, and loses a part of it.
- The app writes commands to the input of Blender, one in each line. When it closes the input, Blender keeps a copy of
  what is open and ends.
- What the app has to know is written to the output, as JSON after a mark.
- Nothing opens a program outside Blender's folder, because the launcher would end Blender for that.
"""

import ctypes
import json
import msvcrt
import os
import sys
import time
import webbrowser
from ctypes import wintypes
from pathlib import Path

import addon_utils
import bpy
from bpy.app.handlers import persistent

MARK = "@app "


class App:
    """The line to the app."""

    def __init__(self):
        self.rest = b""

    @staticmethod
    def tell(**news):
        # An add-on can have put something else in the place of the usual output.
        print(MARK + json.dumps(news), file=sys.__stdout__, flush=True)

    def commands(self):
        """What the app has written since the last time, or None if it has closed the line. Never waits: while a program
        reads its input, Windows can hold up the start of others."""
        if sys.stdin is None:
            return []
        waiting = wintypes.DWORD()
        if not ctypes.windll.kernel32.PeekNamedPipe(wintypes.HANDLE(msvcrt.get_osfhandle(0)), None, 0, None, ctypes.byref(waiting), None):
            return None
        if waiting.value:
            self.rest += os.read(0, waiting.value)
        *lines, self.rest = self.rest.split(b"\n")
        return [line.decode().strip() for line in lines]


class Work:
    """The file that is open. Nothing that somebody has made may be lost."""

    def __init__(self, files, copies, app):
        self.files = Path(files)
        self.copies = Path(copies)
        self.app = app

    def begin(self):
        """A new file has its name from the start, so that it is saved in the right folder."""
        bpy.ops.wm.save_as_mainfile(filepath=str(self.free()))

    def free(self):
        number = 1
        while (self.files / f"untitled-{number}.blend").exists():
            number += 1
        return self.files / f"untitled-{number}.blend"

    def tell(self):
        self.app.tell(file=bpy.data.filepath)

    def save(self):
        """Returns whether everything is in the file now."""
        try:
            bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath or str(self.free()))
            return True
        except RuntimeError as error:
            self.app.tell(problem=f"Blender stays open with the old add-on, because the file could not be saved: {error}")
            return False

    def keep_copy(self):
        """Beside the file and not in it, because nobody has asked for saving. Blender is not asked whether there are changes: right after the start its answer can be wrong."""
        name = Path(bpy.data.filepath).stem or "untitled"
        path = self.copies / f"{name} {time.strftime('%Y-%m-%d %H.%M.%S')}.blend"
        try:
            self.copies.mkdir(parents=True, exist_ok=True)
            bpy.ops.wm.save_as_mainfile(filepath=str(path), copy=True)
            self.app.tell(copy=path.name, of=bpy.data.filepath)
        except (RuntimeError, OSError) as error:
            self.app.tell(problem=f"What was open could not be kept: {error}")


class Guard:
    """Keeps Blender from opening other programs."""

    def __init__(self, app):
        self.app = app
        self.own = os.path.normcase(os.path.dirname(os.path.abspath(bpy.app.binary_path))) + os.sep

    def start(self):
        webbrowser.open = webbrowser.open_new = webbrowser.open_new_tab = self.show
        os.startfile = self.show
        # An add-on cannot take this out again.
        sys.addaudithook(self.look)
        menu = bpy.types.FILEBROWSER_MT_context_menu
        menu.draw = self.without(menu.draw, "FILEBROWSER_MT_operations_menu")

    def show(self, address, *_, **__):
        self.app.tell(address=str(address))
        if not bpy.app.background:
            bpy.context.window_manager.popup_menu(lambda menu, _: menu.layout.label(text="The page of the app shows it"), title="Not opened here", icon="INFO")
        return True

    def look(self, event, details):
        if event in ("os.system", "os.startfile", "os.startfile/2"):
            program = details[0]
        elif event == "subprocess.Popen":
            program = details[0] or self.first(details[1])
        else:
            return
        program = os.fsdecode(program)
        # Windows looks for a name without a folder in many places.
        if event != "subprocess.Popen" or not os.path.isabs(program) or not os.path.normcase(os.path.abspath(program)).startswith(self.own):
            raise PermissionError(f"Blender may not start other programs here: {program}")

    @staticmethod
    def first(line):
        """The program in a command line of Windows."""
        if not isinstance(line, (str, bytes)):
            return line[0]
        line = os.fsdecode(line)
        return line[1:].split('"')[0] if line.startswith('"') else line.split(" ")[0]

    @staticmethod
    def without(draw, name):
        """This entry of the menu opens files with other programs, and is not written in Python."""

        class Layout:
            def __init__(self, layout):
                self.layout = layout

            def __getattr__(self, what):
                return getattr(self.layout, what)

            def menu(self, menu, **options):
                if menu != name:
                    self.layout.menu(menu, **options)

        class Menu:
            def __init__(self, menu):
                self.layout = Layout(menu.layout)

        return lambda menu, context: draw(Menu(menu), context)


class Side:
    """The part at the side of the 3D view, with the tab of the add-on. In a new file Blender hides it."""

    def __init__(self, tab):
        self.tab = tab
        self.waiting = []

    def open(self):
        for window in bpy.context.window_manager.windows:
            for area in window.screen.areas:
                if area.type == "VIEW_3D":
                    area.spaces.active.show_region_ui = True
                    self.waiting = [(area, 20)]

    def choose(self):
        """It has its tabs only after Blender has drawn it."""
        waiting, self.waiting = self.waiting, []
        for area, times in waiting:
            try:
                next(region for region in area.regions if region.type == "UI").active_panel_category = self.tab
            except (TypeError, AttributeError, StopIteration):
                if times:
                    self.waiting.append((area, times - 1))
            except ReferenceError:  # The area is gone.
                pass


class Session:
    def __init__(self, options):
        self.app = App()
        self.options = options
        self.work = Work(options["files"], options["copies"], self.app)
        self.guard = Guard(self.app)
        self.new = options["new"]
        self.side = Side(options["tab"])
        self.restart = False

    def start(self):
        self.guard.start()
        self.set_preferences()
        for name in self.options["addOns"]:
            if addon_utils.enable(name, default_set=True, persistent=True) is None:
                self.app.tell(problem=f'The add-on "{name}" does not start')
        for moments in (bpy.app.handlers.load_post, bpy.app.handlers.save_post):
            moments.append(self.file_changed())
        self.open()
        self.work.tell()
        bpy.app.timers.register(self.look, first_interval=0.2, persistent=True)

    def open(self):
        if self.new:
            return
        try:
            bpy.ops.wm.open_mainfile(filepath=self.options["file"])
        except RuntimeError as error:
            self.app.tell(problem=f"The file could not be opened: {error}")

    @staticmethod
    def set_preferences():
        paths = bpy.context.preferences.filepaths
        # The app keeps every state of a file, so Blender does not have to.
        paths.save_version = 0
        paths.use_file_compression = True
        paths.use_auto_save_temporary_files = True
        paths.auto_save_time = 1

    def file_changed(self):
        @persistent
        def changed(*_):
            self.work.tell()

        return changed

    def look(self):
        commands = self.app.commands()
        if commands is None:
            self.work.keep_copy()
            self.end()
            return None
        # Not at once, because the add-ons prepare a new file first.
        if self.new:
            self.new = False
            self.work.begin()
            self.side.open()
        else:
            self.side.choose()
        self.restart = self.restart or "restart" in commands
        if self.restart and not any(bpy.app.is_job_running(job) for job in ("RENDER", "OBJECT_BAKE", "COMPOSITE")):
            self.restart = False
            if self.work.save():
                self.app.tell(restart=bpy.data.filepath)
                self.end()
                return None
        return 0.2

    @staticmethod
    def end():
        # Also ends when a question of Blender is open. The file is safe by now.
        bpy.ops.wm.quit_blender()


if __name__ == "__main__":
    Session(json.loads(sys.argv[sys.argv.index("--") + 1])).start()
