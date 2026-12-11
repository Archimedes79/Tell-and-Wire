import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import FileBrowserDialog from './FileBrowserDialog';
import { call } from '../api/client';
import { errorText } from '../api/errorText';
import { carriesFiles, droppedFile, droppedPath } from '../../../../../gui/widgets/input_picker/dropped.ts';
import Button from '../ui/Button';
import { FIELD, FIELD_ON_SURFACE, MUTED } from '../ui/theme';

interface PathFieldProps {
  value: string;
  onChange: (path: string) => void;
  /**
   * What 📂 Browse… picks: a file, a folder, or where to save a file -- which
   * starts with the name in the box filled in (`nameToSave`).
   */
  mode: 'file' | 'directory' | 'save';
  /** The file types the browser offers for a file, e.g. ".md, .txt". */
  extensions?: string;
  placeholder?: string;
  ariaLabel?: string;
  /** The box's id, for the label over it (`htmlFor`): a click on the label is a click in the box. */
  id?: string;
  /** Sits on a raised surface, as a block's settings do: the surface's colour and the smaller size. */
  onSurface?: boolean;
  /** The smaller size, on the GUI's own background. */
  compact?: boolean;
  mono?: boolean;
  autoFocus?: boolean;
  /** Shown, not typed into: a picker holding a list of files has no one path to edit. */
  readOnly?: boolean;
  /** Neither typed into nor browsed from, for now: see `InputPickerWidgetView`. */
  disabled?: boolean;
  /** A path was picked in the browser -- besides `onChange`, for a GUI where picking is the event. */
  onPicked?: (path: string) => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  /**
   * Given, a ✕ stands in the box's right end, saying `clearLabel` and calling this. Inside the box and not after
   * 📂 Browse…: a button that comes and goes after it moves it, as the first letter typed made the ✕ appear.
   */
  onClear?: () => void;
  clearLabel?: string;
  /** What stands after 📂 Browse… on the same line: the GUI's ▶ Start -- always there, for the same reason. */
  children?: React.ReactNode;
}

/**
 * The name a file to be saved starts with in the browser: the one in the box.
 * The browser opens in that file's folder, and choosing another folder must
 * not lose the name.
 */
export function nameToSave(path: string): string | undefined {
  return path.split(/[\\/]/).pop() || undefined;
}

/**
 * A path, typed or picked: the box, 📂 Browse… beside it, and the file
 * browser it opens, which puts what is picked into the box.
 *
 * Written out once, for every place that asks for a path: the folder a start
 * point reads, where an end point writes, a picker's panel and the picker on
 * the GUI, what a round asks for first.
 */
export default function PathField({
  value, onChange, mode, extensions, placeholder, ariaLabel, id,
  onSurface, compact, mono, autoFocus, readOnly, disabled, onPicked, onKeyDown, onClear, clearLabel, children,
}: PathFieldProps) {
  const [browsing, setBrowsing] = useState(false);
  // A file dropped on the box: taken as its path (`droppedPath`), said when it cannot be. Only where a file is chosen.
  const takesDrops = mode === 'file' && !disabled && !readOnly;
  const [over, setOver] = useState(false);
  const [dropError, setDropError] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const drop = (event: React.DragEvent): void => {
    event.preventDefault();
    setOver(false);
    const file = droppedFile(event.dataTransfer);
    if (!file) return;
    setDropError('');
    droppedPath(file, (name, size) => call('findFile', { name, size: String(size) }))
      .then((path) => { onChange(path); onPicked?.(path); }, (error: unknown) => { setDropError(errorText(error, 'That file could not be taken.')); });
  };
  // A path longer than the box shows its end, the name of the file, until it is clicked into -- not the folders it begins with.
  const showEnd = (): void => { const node = box.current; if (node && document.activeElement !== node) node.scrollLeft = node.scrollWidth; };
  useLayoutEffect(showEnd, [value]);
  const size = onSurface || compact ? 'px-2 py-1.5' : 'px-3 py-2';

  return (
    <>
      <div
        className="flex items-center gap-2"
        style={over ? { outline: '2px dashed currentColor', outlineOffset: 2, borderRadius: 8 } : undefined}
        onDragOver={takesDrops ? (event) => { if (carriesFiles(event.dataTransfer)) { event.preventDefault(); setOver(true); } } : undefined}
        onDragLeave={takesDrops ? () => { setOver(false); } : undefined}
        onDrop={takesDrops ? drop : undefined}
      >
        <div className="relative flex-1 min-w-0">
          <input
            id={id}
            ref={box}
            title={value || undefined}
            onBlur={showEnd}
            className={`w-full rounded-lg ${size} text-sm${mono ? ' font-mono' : ''}`}
            style={{ ...(onSurface ? FIELD_ON_SURFACE : FIELD), paddingRight: onClear ? 28 : undefined }}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            aria-label={ariaLabel}
            autoFocus={autoFocus}
            readOnly={readOnly}
            disabled={disabled}
          />
          {onClear && (
            <button
              type="button"
              title="Clear selection"
              aria-label={clearLabel ?? 'Clear'}
              className="hover-raise absolute flex items-center justify-center rounded-md text-xs"
              style={{ right: 4, top: '50%', transform: 'translateY(-50%)', width: 22, height: 22, color: MUTED }}
              onClick={onClear}
            >
              ✕
            </button>
          )}
        </div>
        <Button
          size={onSurface || compact ? 'sm' : 'md'}
          className="shrink-0"
          disabled={disabled}
          onClick={() => setBrowsing(true)}
          title={mode === 'directory' ? 'Choose a folder' : mode === 'save' ? 'Choose where to save it' : 'Choose a file'}
        >
          📂 Browse…
        </Button>
        {children}
      </div>
      {dropError && <p role="alert" className="text-xs mt-1" style={{ color: MUTED }}>{dropError}</p>}
      {browsing && (
        <FileBrowserDialog
          mode={mode}
          initialPath={value}
          defaultName={mode === 'save' ? nameToSave(value) : undefined}
          extensions={extensions}
          onPick={(picked) => { onChange(picked); setBrowsing(false); onPicked?.(picked); }}
          onClose={() => setBrowsing(false)}
        />
      )}
    </>
  );
}

/**
 * Which kinds of file a path field takes: what 📂 Browse… offers for a file,
 * and what a folder's listing keeps. The same setting on a start point and on
 * a picker on a GUI, so it is asked in the same words.
 */
export function FileTypesField({ value, onChange, onSurface }: {
  value: string;
  onChange: (extensions: string) => void;
  onSurface?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium mb-1" style={{ color: MUTED }}>
        File types (comma-separated, e.g. .md, .txt)
      </label>
      <input
        id={id}
        className={`w-full rounded-lg ${onSurface ? 'px-2 py-1.5' : 'px-3 py-2'} text-sm font-mono`}
        style={onSurface ? FIELD_ON_SURFACE : FIELD}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Leave empty for all file types"
        aria-label="File types"
      />
    </div>
  );
}
