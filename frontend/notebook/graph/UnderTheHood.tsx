// Under the hood: what every window of the page does, left to right -- what is asked, what is done, what is shown -- with
// what runs between them written on the wires. A box opens its cell in the list, which is where a window changes.

import { Fragment } from 'react';
import { resultsOf, taken, type Window, type Windows } from '../../../gui/notebook/windows.ts';
import { useNotebook } from '../document/store';

/** The list under the page, at the cell of *label* in the window *id*. */
function openCell(id: string, label: string): void {
  useNotebook.getState().show({ window: id, tab: 'cells', dockOpen: true });
  const selector = `.nb-dock-body [aria-label="${label.replace(/["\\]/g, '\\$&')}"]`;
  setTimeout(() => document.querySelector(selector)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }), 60);
}

export default function UnderTheHood({ doc }: { doc: Windows }) {
  return (
    <div className="nb-wide">
      {doc.windows.map((window) => <Flow key={window.id} doc={doc} window={window} />)}
    </div>
  );
}

function Flow({ doc, window }: { doc: Windows; window: Window }) {
  const names = window.inputs.map((one) => one.name);
  const last = window.steps[window.steps.length - 1];
  const shown = [...new Set(window.outputs.map((out) => out.of ?? (last ? resultsOf(last)[0] : '') ?? ''))];
  const from = window.inputs
    .filter((one) => one.kind === 'from')
    .map((one) => `“${one.from?.output}” of “${doc.windows.find((other) => other.id === one.from?.window)?.title}”`);

  return (
    <section aria-label={`Flow of ${window.title}`}>
      <h4 className="nb-hood-title">{window.title}{from.length > 0 && <span className="nb-note">takes {from.join(', ')}</span>}</h4>
      <div className="nb-chain">
        <button type="button" className="nb-node ask" onClick={() => openCell(window.id, 'Ask')}>
          <span className="nb-tag">Ask</span>
          <strong>{names.join(', ') || 'nothing'}</strong>
        </button>
        {window.steps.map((step, at) => (
          <Fragment key={at}>
            <div className="nb-wire">{taken(window, at).map((one) => <div key={one.name + (one.part ?? '')}>{one.name}</div>)}</div>
            <button type="button" className="nb-node do" onClick={() => openCell(window.id, `Do: ${step.name}`)}>
              <span className="nb-tag">Do · {step.how === 'ai' ? 'model call' : 'code'}</span>
              <strong>{step.name}</strong>
              <span className="nb-says">{step.sentence}</span>
            </button>
          </Fragment>
        ))}
        <div className="nb-wire">{shown.map((name) => <div key={name}>{name}</div>)}</div>
        <div className="nb-stack">
          {window.outputs.map((out) => (
            <button type="button" className="nb-node show" key={out.name} onClick={() => openCell(window.id, `Show: ${out.name}`)}>
              <span className="nb-tag">Show · {out.kind}</span>
              <strong>{out.name}</strong>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
