// A file written whole: beside it first, then over it, so that a crash mid-write leaves the one before.
//
// On Windows the move fails while somebody else holds the file for a moment -- a synced folder (Dropbox, OneDrive), a virus scanner,
// an indexer. That passes within a second or so, so the move is tried again; a save that gave up at once left a project half written.
// Reading what a session kept is tried again the same way (`unheld`): a file held for a moment is not one that cannot be read.

import { rename, rm, writeFile } from 'node:fs/promises';

const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);
const TRIES = 8;

/** *work*, tried again while somebody else holds the file for a moment. */
export async function unheld<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (attempt === TRIES || !HELD.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
      // Longer each time: a little over a second in all.
      await new Promise((wake) => { setTimeout(wake, 40 * attempt); });
    }
  }
}

/** Write *text* (or the *bytes* of a file that is none) to *path*, the file there or none replaced in one step; *mode* is the new file's, where the system honours one. */
export async function writeWhole(path: string, text: string | Uint8Array, mode?: number, move: typeof rename = rename): Promise<void> {
  const beside = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(beside, text, { encoding: 'utf8', ...(mode === undefined ? {} : { mode }) });
    await unheld(() => move(beside, path));
  } catch (error) {
    // Held like the file was: that must not hide why the write failed.
    await rm(beside, { force: true }).catch(() => undefined);
    throw error;
  }
}
