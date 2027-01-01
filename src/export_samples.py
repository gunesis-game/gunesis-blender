"""Runs inside Blender without a window, and exports files with an add-on, as if somebody had pressed its button in each.

    blender --background --python export_samples.py -- <the options as JSON>

The files are only opened and never saved. What is wrong is written to the output, as JSON after a mark, and Blender then ends with 1.
"""

import json
import sys

import addon_utils
import bpy

MARK = "@app "
options = json.loads(sys.argv[sys.argv.index("--") + 1])
problems = [f'The add-on "{name}" does not start' for name in options["addOns"] if addon_utils.enable(name, default_set=True, persistent=True) is None]
group, name = options["operator"].split(".")
for file in [] if problems else options["files"]:
    try:
        bpy.ops.wm.open_mainfile(filepath=file["from"], load_ui=False)
        if getattr(getattr(bpy.ops, group), name)(filepath=file["to"]) != {"FINISHED"}:
            problems.append(f"{file['name']}: it was not exported")
    except RuntimeError as error:
        problems.append(f"{file['name']}: {str(error).removeprefix('Error: ').strip()}")
if problems:
    print("\n" + "\n".join(MARK + json.dumps(problem) for problem in problems), flush=True)
    sys.exit(1)
