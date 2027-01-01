import type { ChildProcesses } from '../config/child-processes.ts';

/**
 * Every program that may run because of this app, also what its programs start themselves. The launcher ends any other.
 * Whoever reviews the app looks here first.
 */
export interface Programs extends ChildProcesses<
  | 'folder:Work/packages/blender/blender.exe' // also plays a finished animation, and starts itself again for that
  | 'folder:Work/packages/blender/*/python/bin/python.exe' // Blender's own, for its list of extensions
> {}
