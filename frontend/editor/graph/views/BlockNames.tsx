import { Fragment, createContext, useContext } from 'react';
import type { GuiWidget } from '../../document/graph';
import { ACCENT_TEXT } from '../../../deployment/gui/kit/ui/theme';

/** The way to a block on the GUI tab, by the block's id: whoever draws the graph hands it in. */
export const ShowBlock = createContext<(blockId: string) => void>(() => {});

/**
 * The blocks of the GUI that name a node, by their labels -- "Go, Length" --,
 * each a click to it on the GUI tab: nothing is wired between the GUI and the
 * graph, so a name is the one way across.
 */
export default function BlockNames({ blocks }: { blocks: GuiWidget[] }) {
  const show = useContext(ShowBlock);
  return (
    <>
      {blocks.map((block, index) => (
        <Fragment key={block.id}>
          {index > 0 && ', '}
          <button
            type="button"
            className="nodrag hover:underline"
            style={{ color: ACCENT_TEXT }}
            title={`Show “${block.label || block.id}” on the GUI tab`}
            // Not a click on the card it stands on: that one chooses the card.
            onClick={(event) => { event.stopPropagation(); show(block.id); }}
          >
            {block.label || block.id}
          </button>
        </Fragment>
      ))}
    </>
  );
}
