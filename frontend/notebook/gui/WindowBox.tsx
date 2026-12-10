// A window on the page, to be used: its inputs, a button, and what came out -- at the size its elements give it.
//
// It never grows. An output has the height of its rows whatever arrives in it; a message about a run that came to
// nothing stands in the place of the first output that did not come to something, not under it.

import { NO_CHAT, chatsOf, numbering, inBlock, inputValue, outEnd } from '../document/values';
import { runOnChange, runWindow, stopRuns } from '../document/runs';
import { useNotebook } from '../document/store';
import { chipClass, STATE_WORDS, windowState } from '../document/status';
import Boundary from '../elements/Boundary';
import { ChatBox, Input, Output } from '../elements/Widgets';
import { chatValue } from '../../../gui/widgets/chat/value.ts';
import type { Window } from '../../../gui/notebook/windows.ts';

/** The share of a line an element takes, as a flex basis that leaves room for the gap between elements. */
const basis = (share: number | undefined): React.CSSProperties => {
  const part = Math.min(1, Math.max(0.1, share ?? 1));
  return { flex: `${part >= 1 ? 1 : 0} 1 calc(${(part * 100).toFixed(2)}% - 10px)`, maxWidth: '100%' };
};

export default function WindowBox({ window, writing }: { window: Window; writing: boolean }) {
  const state = useNotebook((s) => windowState(s, window.id));
  const values = useNotebook((s) => s.values);
  const result = useNotebook((s) => s.results[window.id]);
  const hot = useNotebook((s) => s.hot);
  const titles = useNotebook((s) => s.doc?.windows);
  // The window whose cells the list under the page shows: the one a person is in, else the first.
  const open = useNotebook((s) => s.dockOpen && s.tab === 'cells' && (s.window ?? s.doc?.windows[0]?.id) === window.id);
  const going = useNotebook((s) => s.going.length > 0);
  const { setValue, show, edit } = useNotebook.getState();
  const numbers = writing && open ? numbering(window) : null;
  /** Clicking or typing in a window makes it the one the list under the page shows: no button for it. */
  const enter = (): void => { if (writing && useNotebook.getState().window !== window.id) show({ window: window.id }); };
  const trigger = window.trigger ?? {};
  const failed = result && (result.outcome === 'failed' || result.outcome === 'empty') ? result : undefined;
  // An output whose end point came to something in this round is shown as it is; the message of the round stands in the first one that did not,
  // and in the first output where nothing is known of the ends (a round that did not get as far as running them).
  const ran = (end: string): boolean => result?.nodes[end]?.status === 'success';
  const home = failed ? Math.max(0, window.outputs.findIndex((out) => out.kind !== 'chat' && !ran(outEnd(window, out)))) : -1;

  const set = (blockId: string, value: unknown): void => {
    setValue(blockId, value);
    if (trigger.onChange) runOnChange(window.id);
  };
  /** Say something in a chat: it stands in hand, with what was said before it, and is answered by a round of the window. */
  const send = (blockId: string, text: string): void => {
    const said = chatValue(useNotebook.getState().values[blockId]).messages;
    useNotebook.setState((state) => ({ values: { ...state.values, [blockId]: { messages: said, pending: text } } }));
    void runWindow(window.id);
  };
  const mark = (blockId: string) => (numbers?.has(blockId)
    ? <button type="button" className="nb-mark" title="Show its cell" onClick={() => document.getElementById(`cell-${blockId}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })}>{numbers.get(blockId)}</button>
    : null);
  const lit = (blockId: string): string => (hot === blockId ? ' lit' : '');
  const pointing = (blockId: string) => (numbers ? { onMouseEnter: () => show({ hot: blockId }), onMouseLeave: () => show({ hot: null }) } : {});

  return (
    <section className={`nb-win${open && writing ? ' open' : ''}`} aria-label={window.title} data-window={window.id} onPointerDownCapture={enter} onFocusCapture={enter}>
      <div className="nb-win-head">
        {writing
          ? <input className="nb-name nb-win-title" aria-label="Window title" value={window.title} onChange={(event) => edit((doc) => ({ ...doc, windows: doc.windows.map((one) => (one.id === window.id ? { ...one, title: event.target.value } : one)) }), `title-${window.id}`)} />
          : <h3>{window.title}</h3>}
        <span className={`nb-chip ${chipClass(state)}`} role="status">{STATE_WORDS[state]}</span>
      </div>

      {window.inputs.length > 0 && (
        <div className="nb-inputs">
          {window.inputs.map((one) => {
            const id = inBlock(window, one);
            return (
              <div key={id} className={`nb-field in${lit(id)}`} style={basis(one.width)} {...pointing(id)}>
                <label htmlFor={id}>{one.kind === 'from' ? 'Takes' : one.name}</label>
                <Input id={id} one={one} fromTitle={titles?.find((other) => other.id === one.from?.window)?.title} value={inputValue(one, values, id)} onChange={(value) => set(id, value)} onRun={() => { void runWindow(window.id); }} />
                {mark(id)}
              </div>
            );
          })}
        </div>
      )}

      {trigger.button !== false && !chatsOf(window).length && (
        <div className="nb-run" {...pointing(`${window.id}_run`)}>
          {state === 'running' || state === 'waiting'
            ? <button className="nb-btn" onClick={() => { void stopRuns(); }}>■ Stop</button>
            : <button className="nb-btn primary" disabled={going} onClick={() => { void runWindow(window.id); }}>{trigger.label?.trim() || 'Run'}</button>}
        </div>
      )}

      {window.outputs.length > 0 && (
        <div className="nb-outputs">
          {window.outputs.map((out, at) => {
            const id = outEnd(window, out);
            const shown = result?.shown[id];
            const height = Math.max(1, out.rows) * 30 + 12;
            return (
              <div key={id} className={`nb-field res${lit(id)}${failed && at !== home && out.kind !== 'chat' && !ran(id) ? ' old' : ''}`} style={basis(out.width)} {...pointing(id)}>
                <span className="nb-label">{out.name}</span>
                {out.kind === 'chat'
                  ? (
                    <>
                      <ChatBox value={values[id] ?? NO_CHAT} rows={out.rows} busy={state === 'running' || state === 'waiting'} held={going} error={failed?.message} onSend={(text) => send(id, text)} />
                      {failed && <div className={`nb-out msg ${failed.outcome}`} style={{ marginTop: 6 }}>{failed.message}</div>}
                    </>
                  )
                  // Said even where an earlier answer still stands in the box (the host holds it): a window that failed does not show it as if it were new.
                  : failed && at === home
                  ? (
                    <div className={`nb-out msg ${failed.outcome}`} style={{ height }}>
                      <div>{failed.message}</div>
                      {writing && <button type="button" className="nb-link" onClick={() => show({ tab: 'debug', dockOpen: true, window: window.id })}>Show it in Debug</button>}
                    </div>
                  )
                  : <Boundary value={shown}><Output kind={out.kind} value={shown} rows={out.rows} /></Boundary>}
                {mark(id)}
              </div>
            );
          })}
        </div>
      )}

      {state === 'done' && result?.message && <div className="nb-hint">{result.message}</div>}
    </section>
  );
}
