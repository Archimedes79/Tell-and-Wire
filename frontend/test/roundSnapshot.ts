// A round and a session as the server tells them, whole, for the tests of whoever reads them.
//
// Beside the frontend's folders like `runAnswers.ts`: a helper for tests that no frontend code imports. Written once, so that a field
// the types gain is added here and not in every test that builds one.
import type { RoundSnapshot, SessionView } from '../deployment/gui/kit/api/client';

/** Round *id*, ended well, with nothing said of what began it -- unless *over* says otherwise. */
export const roundSnapshot = (id: string, over: Partial<RoundSnapshot> = {}): RoundSnapshot => ({
  round_id: id, done: true, cancelled: false, completed: 1, total: 1, current_label: '', running: [], finished: {}, item_done: 0, item_total: 0,
  idle_seconds: null, error: null, result: { status: 'success', node_results: [], outputs: {} }, outputs: {}, started: null, ...over,
});

/** Session *session* as it is first told: *gui* is what each block holds, nothing shown yet, no round. */
export const sessionView = (session: string, gui: Record<string, unknown> = {}): SessionView => ({
  session, sent: {}, gui, shown: {}, kept: { nodes: {}, gui: {} }, outputs: {}, state: {}, rounds: 0, finished_at: null, round: null, dropped: [], design_revision: 0,
  clock: { running: false, runs_by_itself: false, ticks: false, next_at: null, problem: null },
});
