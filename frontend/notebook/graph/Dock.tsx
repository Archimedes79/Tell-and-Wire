// Under the page: the cells of a window (the list, A2), what every window does (under the hood), and the debug window.
//
// A bar that is always there, and a body that opens when a tab is chosen -- as tall as the person pulls it. Nothing has to
// be chosen first: the list shows the window the person is in, else the first.

import { useEffect, useRef, useState } from 'react';
import Cells from './Cells';
import Debug from './Debug';
import UnderTheHood from './UnderTheHood';
import Boundary from '../elements/Boundary';
import { useNotebook, type DockTab } from '../document/store';
import type { Windows } from '../../../gui/notebook/windows.ts';

const TABS: [DockTab, string][] = [['cells', 'List'], ['hood', 'Under the hood'], ['debug', 'Debug']];

export default function Dock({ doc }: { doc: Windows }) {
  const open = useNotebook((s) => s.dockOpen);
  const tab = useNotebook((s) => s.tab);
  const selected = useNotebook((s) => s.window);
  const failures = useNotebook((s) => Object.values(s.results).filter((one) => one.outcome === 'failed').length);
  const source = useNotebook((s) => s.source);
  const { show } = useNotebook.getState();
  const [height, setHeight] = useState(() => Math.min(440, Math.max(200, Math.round(window.innerHeight * 0.42))));
  const drag = useRef<{ y: number; h: number } | null>(null);
  const shown = doc.windows.find((one) => one.id === selected) ?? doc.windows[0];
  const shownId = shown?.id;

  // The dock takes room from the page: the window whose cells are shown stays in sight above it.
  useEffect(() => {
    if (open && tab === 'cells') document.querySelector(`[data-window="${shownId}"]`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [open, tab, shownId]);

  const press = (event: React.PointerEvent): void => {
    drag.current = { y: event.clientY, h: height };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  // A pointer the browser takes away (touch scroll, a system gesture) ends the drag as well; no pointerup comes after it.
  const release = (): void => { drag.current = null; };
  const pull = (event: React.PointerEvent): void => {
    if (!drag.current) return;
    setHeight(Math.max(160, Math.min(window.innerHeight - 140, drag.current.h + (drag.current.y - event.clientY))));
  };

  return (
    <section className="nb-dock" aria-label="Under the page" style={open ? { height } : undefined}>
      <div className="nb-dock-bar">
        <div className="nb-seg" role="tablist" aria-label="Under the page">
          {TABS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={open && tab === id} aria-pressed={open && tab === id} onClick={() => show(open && tab === id ? { dockOpen: false } : { tab: id, dockOpen: true })}>
              {label}{id === 'debug' && failures > 0 ? ` (${failures})` : ''}
            </button>
          ))}
        </div>
        <span className="nb-note">{open && tab === 'cells' && shown && <>Window: <b>{shown.title}</b>{doc.windows.length > 1 && !source && ' · click another window to switch'}</>}</span>
        {open
          ? <div className="nb-dock-grip" onPointerDown={press} onPointerMove={pull} onPointerUp={release} onPointerCancel={release} aria-hidden />
          : <span className="nb-sp" />}
        {open && <button className="nb-btn quiet small" aria-label="Close" onClick={() => show({ dockOpen: false })}>✕</button>}
        {open && <button className="nb-btn small nb-dock-back" onClick={() => show({ dockOpen: false })}>← Back to the page</button>}
      </div>
      {open && (
        <div className="nb-dock-body">
          {/* One for each tab, and for each window's cells: one that cannot be drawn leaves the others to be chosen. */}
          <Boundary key={tab === 'cells' ? `${tab} ${shown?.id}` : tab} value={doc} what="This could not be shown">
            {tab === 'debug' ? <Debug />
              : !shown ? <p className="nb-lead">The page has no window yet. Add one with <b>+</b> between the words.</p>
              : tab === 'cells' ? <Cells key={shown.id} doc={doc} window={shown} /> : <UnderTheHood doc={doc} />}
          </Boundary>
        </div>
      )}
    </section>
  );
}
