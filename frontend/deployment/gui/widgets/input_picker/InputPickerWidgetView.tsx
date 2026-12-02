import type { WidgetViewProps } from '../WidgetView';
import { asText } from '../../../../../gui/widgets/text_io/text.ts';
import PathField from '../../kit/dialogs/PathField';
import Button from '../../kit/ui/Button';
import { DIMMER, MUTED } from '../../kit/ui/theme';

/**
 * A file or folder picker.
 *
 * 📂 Browse… browses the machine the tool runs on. Not a native
 * `<input type="file">`: a browser exposes a chosen file's name, never its
 * location, so it cannot produce a path the server resolves.
 */
export default function InputPickerWidgetView({ widget, value, onChange, onTrigger, fires, busy, controlId }: WidgetViewProps) {
  const isDir = widget.mode === 'directory';
  const listed = Array.isArray(value);
  const hasValue = listed ? value.length > 0 : !!value;
  // Filled in already, it starts the graph only when chosen -- which a person
  // looking at a path that is there does not think of doing again: a button
  // beside it does. A line saying "Press Enter" under a tool that shows
  // "Waiting for data" was read as a tool that does not load.
  const starts = hasValue && !listed && fires === true;

  return (
    <div className="flex flex-col gap-2 h-full">
      <PathField
        id={controlId}
        value={listed ? '' : asText(value)}
        onChange={onChange}
        mode={isDir ? 'directory' : 'file'}
        extensions={widget.extensions || ''}
        placeholder={isDir ? 'Choose a folder…' : 'Choose a file…'}
        compact
        mono
        readOnly={listed}
        // A picker that starts the graph waits for the round in flight, as a
        // button does: a file picked meanwhile was kept, and started nothing.
        disabled={busy === true && fires === true}
        // Typing a path is not choosing one until it is finished: Enter says so.
        onKeyDown={(e) => { if (e.key === 'Enter') onTrigger(e.currentTarget.value); }}
        // Picking one is.
        onPicked={(picked) => onTrigger(picked)}
      >
        {starts && (
          <Button
            variant="primary"
            size="sm"
            className="shrink-0"
            disabled={busy === true}
            onClick={() => onTrigger(asText(value))}
            title={`Start with this ${isDir ? 'folder' : 'file'} -- or press Enter in the path`}
          >
            ▶ Start
          </Button>
        )}
        {hasValue && (
          <Button
            variant="quiet"
            className="shrink-0"
            onClick={() => onChange('')}
            title="Clear selection"
            aria-label={`Clear ${widget.label || widget.id}`}
          >
            ✕
          </Button>
        )}
      </PathField>
      {listed && (
        <span className="text-xs" style={{ color: MUTED }}>{`${value.length} file(s) selected`}</span>
      )}
      {widget.extensions && !isDir && (
        <span className="text-xs" style={{ color: DIMMER }}>{`Allowed: ${widget.extensions}`}</span>
      )}
    </div>
  );
}
