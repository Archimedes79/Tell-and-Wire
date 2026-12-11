import { nameToSave } from '../../deployment/gui/kit/dialogs/PathField';

/** The folder *path* is in: all of it before its last part -- '' for a bare name, the root itself for a file in one ('/', 'D:\'). */
export function folderOf(path: string): string {
  const whole = path.replace(/[\\/]+$/, '');
  const at = Math.max(whole.lastIndexOf('/'), whole.lastIndexOf('\\'));
  // A root needs its separator: '' is where the server was started, and 'D:' is the current folder of drive D.
  return at <= 0 || /^[A-Za-z]:$/.test(whole.slice(0, at)) ? whole.slice(0, at + 1) : whole.slice(0, at);
}

/**
 * Where Open's and Save as's file browser opens, and the name Save as starts
 * with, for the path box holding *path*:
 *
 * - a bare name -- a new graph's, or one typed -- in *lastFolder*, the folder
 *   a graph was last opened from or saved to, with that name: read as a
 *   folder, the name opened on "Directory not found: …\untitled_tool";
 * - a path saved to again, in the folder it is in, with its own name: a saved
 *   project's own folder opened, and "Save here" put a project inside it;
 * - a path to open from, in the folder it is in too: what is opened next is
 *   beside the tool that is open, not inside it.
 */
export function browseStart(mode: 'load' | 'save', path: string, lastFolder: string, suggested: string): { initialPath: string; defaultName: string } {
  const whole = path.trim().replace(/[\\/]+$/, '');
  if (!/[\\/]/.test(whole)) return { initialPath: lastFolder, defaultName: whole || suggested };
  return { initialPath: folderOf(whole), defaultName: mode === 'save' ? nameToSave(whole) ?? suggested : suggested };
}
