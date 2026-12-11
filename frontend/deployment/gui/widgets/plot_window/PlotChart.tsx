import { DIM, DIMMER, HOVER, LINE, MUTED, RAISE, TEXT } from '../../kit/ui/theme';
import { cut } from '../../kit/ui/cut';
import { plotColours } from '../../kit/ui/scheme';

/**
 * The room a chart leaves around its plot, in the block's own pixels -- a
 * floor, since the room a value axis needs depends on how long its numbers
 * are (`chartMargins`). A chart is drawn at the size the block is: there is no
 * drawing space of its own scaled into the block.
 */
const MARGIN = { left: 46, right: 14, top: 16, bottom: 30 };

/**
 * The chart's text, in pixels: every label -- an axis, a category, a value, a
 * legend -- and the title, or what stands in the title's place while there is
 * nothing to plot. Named because the node feeding the chart is told them
 * (`PlotWindowWidgetGuiBuilder.textShown`), so a label it writes can fit.
 */
export const CHART_TEXT = { label: 11, title: 13 } as const;

interface PlotWidgetProps {
  data: unknown;
  width?: number;
  height?: number;
}

interface PlotPoint {
  label: string;
  value: number;
}

/** The four shapes the app draws itself. Anything else arrives as SVG, written by a node upstream. */
type PlotKind = 'bars' | 'columns' | 'line' | 'donut';

/**
 * What arrived at a chart, once it is understood.
 *
 * A node produces one of these -- it is ordinary data -- and the app draws it
 * at the size the block is. That is the whole point of the shape: choosing
 * between bars and a donut is a *value*, so it can come down a wire from a
 * dropdown on the GUI, where writing SVG in a node could never follow.
 */
export interface Figure {
  kind: PlotKind;
  title: string;
  points: PlotPoint[];
}

const KINDS: PlotKind[] = ['bars', 'columns', 'line', 'donut'];

/** A series colour that survives a scheme change, with a fallback for the canvas preview, which is outside the GUI. */
const FALLBACK = plotColours('night');
const colour = (index: number) => `var(--plot-${(index % 8) + 1}, ${FALLBACK[index % 8]})`;

/**
 * A value to plot: a finite number, or a text that is one -- "1450", as a CSV
 * cell arrives when nothing parsed it. Anything else is null.
 */
function numberOf(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
}

/** Coerce a list into `{label, value}` points, or `null` if it can't be charted. */
function toPoints(value: unknown): PlotPoint[] | null {
  if (!Array.isArray(value)) return null;

  const points: PlotPoint[] = [];
  for (let i = 0; i < value.length; i++) {
    const point = toPoint(value[i], i);
    if (!point) return null;
    points.push(point);
  }
  return points;
}

/**
 * One thing of a list as a point: a number, `{ label, value }` or `{ x, y }` -- or a row of one number and its name, `{ word, count }`,
 * which is what a table's row is and so what a step has at hand: the number is the value and the first text the label.
 */
function toPoint(item: unknown, at: number): PlotPoint | null {
  const obj = item && typeof item === 'object' ? item as Record<string, unknown> : undefined;
  if (!obj) {
    const number = numberOf(item);
    return number === null ? null : { label: String(at), value: number };
  }
  if ('y' in obj || 'value' in obj) {
    const number = numberOf(obj.y ?? obj.value);
    return number === null ? null : { label: String(obj.x ?? obj.label ?? at), value: number };
  }
  const numbers = Object.values(obj).filter((one) => typeof one === 'number');
  if (numbers.length !== 1) return null;
  const name = Object.values(obj).find((one) => typeof one === 'string');
  return { label: String(obj.x ?? obj.label ?? name ?? at), value: numbers[0] as number };
}

/**
 * What a step handed on under one name of its own -- `{ figure: { kind, points } }`, a key the page's cell was not called by -- is the thing
 * itself: a chart takes it as it is and says what it takes when it is not one.
 */
function soleValue(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const keys = Object.keys(data);
  return keys.length === 1 && !['points', 'values', 'data'].includes(keys[0]) ? soleValue((data as Record<string, unknown>)[keys[0]]) : data;
}

/**
 * What a chart was handed, as a figure.
 *
 * Three shapes are accepted and they are not alternatives so much as a ladder.
 * A bare list of points is the shortest thing that works. A `{kind, title, points}` object is the same list with the two
 * decisions a caller usually also has -- and with no points, its title alone:
 * what a node says before there is anything to plot ("Choose a CSV file to
 * plot."). Neither is SVG: a body that draws its own is caught before this,
 * by `asDrawing`.
 */
export function toFigure(given: unknown): Figure | null {
  let value = soleValue(given);
  if (typeof value === 'string') {
    try {
      value = soleValue(JSON.parse(value));
    } catch {
      return null;
    }
  }

  const listed = toPoints(value);
  if (listed?.length) return { kind: listed.length > 12 ? 'line' : 'columns', title: '', points: listed };

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const object = value as Record<string, unknown>;
    const points = toPoints(object.points ?? object.values ?? object.data);
    const title = String(object.title ?? '');
    if (!points || (!points.length && !title.trim())) return null;
    // What else a kind is called -- a model writing the figure says "pie" or
    // "doughnut" as often as "donut", and was drawn columns for it.
    const said = String(object.kind ?? '').toLowerCase();
    const asked = ({ pie: 'donut', doughnut: 'donut', bar: 'bars', column: 'columns', lines: 'line' } as Record<string, string>)[said] ?? said;
    const kind = KINDS.includes(asked as PlotKind) ? asked as PlotKind
      : points.length > 12 ? 'line' : 'columns';
    return { kind, title, points };
  }
  return null;
}

/**
 * What to say about a value that arrived and is no figure: rows whose number
 * is not called "value", a record, a lone number.
 */
function notAFigure(value: unknown): string {
  const seen = JSON.stringify(value) ?? String(value);
  return `⚠ A chart draws numbers, {"label", "value"} points or a figure {"kind", "title", "points"}, and what arrived is ${cut(seen, 120)}. `
    + 'A code node wired in before it can turn it into points.';
}

/**
 * Auto-scale a set of values to an axis range that always includes 0 (so the baseline stays on-chart for all-negative or all-positive data), guarding against a zero-size range.
 * A loop, not `Math.max(...values)`, which throws for a list of 120,000 values or more.
 */
export function computeAxisRange(values: number[]): { min: number; max: number; range: number } {
  let max = 0;
  let min = 0;
  for (const value of values) {
    if (value > max) max = value;
    if (value < min) min = value;
  }
  const range = max - min || Math.max(1, Math.abs(max) || 1);
  return { min, max: min + range, range };
}

/**
 * A number short enough to sit beside an axis: 1430000000 becomes 1.4B.
 *
 * An axis whose labels do not fit is an axis that hides the chart, and the
 * numbers plotted are often large.
 */
function axisLabel(value: number): string {
  const abs = Math.abs(value);
  // Billions and trillions as English says them: "1.4G" read as gigabytes beside a population.
  const units: [number, string][] = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'k']];
  const short = (scaled: number) => (Math.abs(scaled) < 10 ? Number(scaled.toFixed(1)) : Math.round(scaled));
  for (const [size, suffix] of units) {
    // What rounds up to 1000 of the unit below is one of this one: 999600 is 1M, not 1000k.
    if (Math.round((abs / size) * 1000) >= 1000) return `${short(value / size)}${suffix}`;
  }
  if (abs === 0) return '0';
  if (abs < 1) return String(Number(value.toFixed(2)));
  return String(Math.round(value));
}

/**
 * A value named beside its bar or in a legend: as it is, to two decimals, up to the thousands -- 274.4 is not 274 -- and short
 * ('1.4B') beyond, where an exact figure would not fit its room.
 */
export function valueLabel(value: number): string {
  return Math.abs(value) < 10000 ? String(Number(value.toFixed(2))) : axisLabel(value);
}

/**
 * Room for axes, in the block's own pixels, or the bare sparkline a canvas
 * preview has space for.
 *
 * The left margin grows with the numbers rather than staying at a constant:
 * `1.4B` and `128,500` do not need the same room, and an axis that guesses one
 * width for both either crops the long one or wastes the short one's space.
 */
function chartMargins(width: number, height: number, longestLabel = 3) {
  const labelled = width >= 160 && height >= 80;
  if (!labelled) return { left: 6, right: 6, top: 6, bottom: 6, labelled };
  const forNumbers = Math.min(Math.round(width * 0.3), 12 + longestLabel * 7);
  return {
    ...MARGIN,
    left: Math.max(MARGIN.left, forNumbers),
    labelled,
  };
}

/**
 * Which categories are named when there are more than names have room for:
 * every *n*-th, so that each name has *room* pixels -- its own slot and the
 * unnamed ones beside it. Twenty bars say what some of them are.
 */
function labelEvery(slot: number, room: number): number {
  return Math.max(1, Math.ceil(room / Math.max(slot, 0.01)));
}

/** Keep a category label inside its slot rather than letting it overlap the next. */
function fit(label: string, slotWidth: number): string {
  const chars = Math.max(1, Math.floor(slotWidth / 6.2));
  return label.length <= chars ? label : `${label.slice(0, Math.max(1, chars - 1))}…`;
}

/**
 * A drawing that arrived finished.
 *
 * The four kinds below cover the ordinary case, and nothing beyond it: a
 * scatter, two series against each other, a legend of its own. Rather than
 * growing a chart library one option at a time, a node upstream may hand on
 * finished SVG and this shows it -- so what can be plotted is whatever that
 * node can write, not whatever was foreseen here.
 *
 * It is shown as a picture (`drawingSource`), never as markup in the page: a
 * picture runs no script and fetches nothing, whatever its SVG holds. The
 * markup is made by code the person asked for, but it also travels inside a
 * graph that may be handed on -- a chart's stored value is drawn before any
 * run -- and stripping scripts out of it by pattern left ways in that markup
 * in the page would have run, in the editor's own origin.
 */
export function asDrawing(given: unknown): string | null {
  const data = soleValue(given);
  if (typeof data !== 'string') return null;
  const text = data.trim();
  if (!/^<svg[\s>]/i.test(text)) return null;
  // A picture's SVG has to say it is SVG, which markup inside a page need not.
  return /^<svg\b[^>]*\sxmlns=/i.test(text) ? text : text.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
}

/** A finished drawing, as the source of the picture that shows it. */
export function drawingSource(drawing: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing)}`;
}

/**
 * Whether *data* is drawn as a picture -- finished SVG, or a figure with points
 * -- rather than said: a chart still waiting, a figure's title alone, or what
 * arrived and is no figure. What there is to save of a chart.
 */
export function drawsSomething(data: unknown): boolean {
  return asDrawing(data) !== null || Boolean(toFigure(data)?.points.length);
}

/**
 * A chart, dependency-free, drawn from a figure at the size the block is.
 *
 * It draws its own axes: a value scale and the category names.
 *
 * Every coordinate below is a screen pixel. There is no inner coordinate space
 * scaled into the block, so a label's size does not depend on how big the
 * window is dragged.
 */
export default function PlotChart({ data, width = 220, height = 90 }: PlotWidgetProps) {
  // Finished SVG wins: a node upstream drew something this could not have.
  const drawing = asDrawing(data);
  if (drawing) {
    return (
      <div className="w-full h-full flex items-center justify-center overflow-hidden" style={{ borderRadius: 4 }}>
        <img src={drawingSource(drawing)} alt="" className="w-full h-full object-contain" />
      </div>
    );
  }

  const figure = toFigure(data);

  // Something arrived that is no figure: said, not drawn as a chart still
  // waiting. A string as it is -- a message from upstream as likely as not --
  // anything else with what a chart takes.
  const arrived = data !== undefined && data !== null && (typeof data !== 'string' || data.trim() !== '');
  if (!figure && arrived) {
    return (
      <div
        className="text-xs px-2 py-1.5 rounded whitespace-pre-wrap break-words"
        style={{ background: HOVER, color: DIM, maxHeight: 160, overflowY: 'auto' }}
      >
        {typeof data === 'string' ? data.trim() : notAFigure(data)}
      </div>
    );
  }

  // Nothing to plot yet: a chart waiting for data, or one saying what its
  // figure's title says instead.
  const plotted = figure?.points.length ? figure : null;
  const frame = { width: Math.max(1, width), height: Math.max(1, height) };
  const values = plotted ? plotted.points.map((p) => p.value) : [0, 1];
  const { min, max, range } = computeAxisRange(values);
  const widest = Math.max(...[max, min + range / 2, min].map((t) => axisLabel(t).length));
  const margin = chartMargins(frame.width, frame.height, widest);

  // The title is part of the drawing, not a label above it: a block may be
  // wired to a node that renames the chart every run, and a widget's own label
  // cannot follow that.
  const titleH = plotted?.title && margin.labelled && frame.height >= 110 ? 22 : 0;
  const top = margin.top + titleH;

  const common = { frame, margin, top, min, range };
  const waiting = figure?.title || 'Waiting for data';
  const body = !plotted ? <Empty {...common} text={waiting} />
    : plotted.kind === 'donut' ? <Donut figure={plotted} {...common} />
      : plotted.kind === 'bars' ? <Bars figure={plotted} {...common} />
        : <Upright figure={plotted} {...common} />;

  return (
    <svg
      width={frame.width}
      height={frame.height}
      viewBox={`0 0 ${frame.width} ${frame.height}`}
      role="img"
      aria-label={plotted
        ? `${plotted.kind} chart of ${plotted.points.length} point${plotted.points.length === 1 ? '' : 's'}`
        : figure ? waiting : 'Empty chart, waiting for data'}
      style={{ borderRadius: 4 }}
    >
      {titleH > 0 && (
        <text x={margin.left} y={margin.top + 8} fontSize={CHART_TEXT.title} fontWeight={600} fill={TEXT}>
          {fit(plotted!.title, frame.width - margin.left - margin.right)}
        </text>
      )}
      {body}
    </svg>
  );
}

interface Common {
  frame: { width: number; height: number };
  margin: ReturnType<typeof chartMargins>;
  top: number;
  min: number;
  range: number;
}

/** Where the chart will be, with *text* in its middle: waiting, or what the figure's title says. */
function Empty({ frame, margin, top, text }: Common & { text: string }) {
  return (
    <text
      x={frame.width / 2} y={top + (frame.height - top - margin.bottom) / 2}
      textAnchor="middle" fontSize={CHART_TEXT.title} fill={DIMMER}
    >
      {fit(text, frame.width - 16)}
    </text>
  );
}

/** The value axis and its gridlines, shared by everything with a baseline. */
function ValueAxis({ frame, margin, top, min, range, vertical }: Common & { vertical: boolean }) {
  const ticks = [min + range, min + range / 2, min];
  const plotW = Math.max(1, frame.width - margin.left - margin.right);
  const plotH = Math.max(1, frame.height - top - margin.bottom);
  if (!margin.labelled) return null;
  return (
    <g>
      {ticks.map((tick, i) => {
        const along = (tick - min) / range;
        const x = vertical ? margin.left : margin.left + along * plotW;
        const y = vertical ? top + plotH - along * plotH : top;
        return (
          <g key={i}>
            <line
              x1={vertical ? margin.left : x} x2={vertical ? margin.left + plotW : x}
              y1={vertical ? y : top} y2={vertical ? y : top + plotH}
              stroke={LINE} strokeWidth={1}
            />
            <text
              x={vertical ? margin.left - 5 : x} y={vertical ? y + 3 : top + plotH + 14}
              textAnchor={vertical ? 'end' : 'middle'} fontSize={CHART_TEXT.label} fill={DIMMER}
            >
              {axisLabel(tick)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

/** Columns and a line: categories along the bottom, values up the side. */
function Upright({ figure, ...common }: Common & { figure: Figure }) {
  const { frame, margin, top, min, range } = common;
  const plotW = Math.max(1, frame.width - margin.left - margin.right);
  const plotH = Math.max(1, frame.height - top - margin.bottom);
  const scaleY = (v: number) => top + plotH - ((v - min) / range) * plotH;
  const points = figure.points;
  const slot = plotW / points.length;
  // A name needs its letters and a gap (at most ten of them are drawn); narrower than that, every n-th has the room of n.
  const longest = Math.min(10, points.reduce((most, p) => Math.max(most, p.label.length), 1));
  const every = labelEvery(slot, Math.max(22, longest * 6.2 + 8));
  const alongX = (i: number) => margin.left
    + (points.length === 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);

  return (
    <g>
      <ValueAxis {...common} vertical />
      <line
        x1={margin.left} x2={margin.left + plotW}
        y1={scaleY(0)} y2={scaleY(0)} stroke={DIMMER} strokeWidth={1}
      />
      {/* The category names, for whichever shape is above them: a line chart
          without them is a shape with no idea what it is a shape of. */}
      {margin.labelled && points.map((p, i) => i % every === 0 && (
        <text
          key={`label-${i}`}
          x={figure.kind === 'line' ? alongX(i) : margin.left + i * slot + slot / 2}
          y={top + plotH + 26}
          textAnchor="middle" fontSize={CHART_TEXT.label} fill={MUTED}
        >
          {fit(p.label, slot * every)}
        </text>
      ))}
      {figure.kind === 'line' ? (
        <g>
          <polyline
            fill="none" style={{ stroke: colour(0) }} strokeWidth={1.5}
            points={points.map((p, i) => `${alongX(i)},${scaleY(p.value)}`).join(' ')}
          />
          {/* A dot per reading, while they are far enough apart to be read as
              readings rather than as a texture on the line. */}
          {plotW / points.length > 14 && points.map((p, i) => (
            <circle key={i} cx={alongX(i)} cy={scaleY(p.value)} r={2.5} style={{ fill: colour(0) }}>
              <title>{`${p.label}: ${p.value}`}</title>
            </circle>
          ))}
        </g>
      ) : points.map((p, i) => {
        const x = margin.left + i * slot + slot * 0.15;
        const w = Math.max(1, slot * 0.7);
        const yZero = scaleY(0);
        const yValue = scaleY(p.value);
        return (
          <rect
            key={i}
            x={x} y={Math.min(yZero, yValue)} width={w}
            height={Math.max(1, Math.abs(yValue - yZero))}
            rx={Math.min(4, w / 3)}
            style={{ fill: colour(0) }}
          >
            <title>{`${p.label}: ${p.value}`}</title>
          </rect>
        );
      })}
    </g>
  );
}

/**
 * Horizontal bars: the shape to reach for when the categories are names.
 *
 * A name reads along the bar rather than under it, so nothing has to be turned
 * on its side or cropped to a slot, which is what columns do to "United
 * States" the moment there are more than a handful.
 */
function Bars({ figure, ...common }: Common & { figure: Figure }) {
  const { frame, margin, top, min, range } = common;
  const points = figure.points;
  const longest = points.reduce((most, p) => Math.max(most, p.label.length), 1);
  // The room `fit` gives a name (6.2 pixels a letter, 10 beside it) is the room it is asked for: a name that fits is not cut.
  const names = Math.min(Math.round(frame.width * 0.32), 18 + longest * 6.2);
  const left = margin.labelled ? Math.max(24, names) : 4;
  const right = margin.labelled ? 52 : 4;
  const plotW = Math.max(1, frame.width - left - right);
  const plotH = Math.max(1, frame.height - top - (margin.labelled ? 22 : 4));
  // The scale includes 0, and a bar runs from there: a negative value to the left of it.
  const x = (value: number) => left + ((value - min) / range) * plotW;
  const zero = x(0);
  const slot = plotH / points.length;
  // Capped, so three rows in a tall block are bars and not three fat stripes;
  // generous enough that six rows do not read as a sparse list either.
  const bar = Math.max(2, Math.min(slot * 0.74, 40));
  // A name and its value need a row of 12 pixels; thinner, every n-th bar has them.
  const every = labelEvery(slot, 12);

  return (
    <g>
      {points.map((p, i) => {
        const y = top + i * slot + (slot - bar) / 2;
        const end = x(p.value);
        const w = Math.max(2, Math.abs(end - zero));
        const named = margin.labelled && i % every === 0;
        return (
          <g key={i}>
            {named && (
              <text
                x={left - 8} y={y + bar / 2 + 4}
                textAnchor="end" fontSize={CHART_TEXT.label} fill={MUTED}
              >
                {fit(p.label, left - 10)}
              </text>
            )}
            <rect
              x={Math.min(zero, end)} y={y} width={w} height={bar}
              rx={Math.min(4, bar / 3)} style={{ fill: colour(0) }}
            >
              <title>{`${p.label}: ${p.value}`}</title>
            </rect>
            {named && (
              <text
                x={(p.value < 0 ? zero : Math.min(zero, end) + w) + 6} y={y + bar / 2 + 4}
                fontSize={CHART_TEXT.label} fill={DIM}
              >
                {valueLabel(p.value)}
              </text>
            )}
          </g>
        );
      })}
      <line
        x1={zero} x2={zero} y1={top} y2={top + plotH}
        stroke={DIMMER} strokeWidth={1}
      />
    </g>
  );
}

/**
 * A donut, with a legend when there is room for one.
 *
 * Shares out one whole, which is the one question bars cannot answer at a
 * glance. Below about 260px wide the legend is dropped rather than squeezed:
 * a ring with no names is still a shape, a legend in 4px type is nothing.
 */
function Donut({ figure, ...common }: Common & { figure: Figure }) {
  const { frame, margin, top } = common;
  const points = figure.points.filter((p) => p.value > 0);
  const total = points.reduce((sum, p) => sum + p.value, 0) || 1;
  const bottom = margin.labelled ? margin.bottom - 12 : 4;
  const room = Math.max(1, frame.height - top - bottom);
  const withLegend = frame.width >= 260 && margin.labelled;
  const ringBox = withLegend ? Math.min(room, frame.width * 0.45) : Math.min(room, frame.width);
  const radius = Math.max(8, ringBox / 2 - 4);
  const cx = withLegend ? 12 + radius : frame.width / 2;
  const cy = top + room / 2;
  const inner = radius * 0.58;

  let angle = -Math.PI / 2;
  const at = (r: number, a: number) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  // An arc that ends where it began is not drawn: the one slice that is the whole ring is two circles, the inner one a hole.
  const circle = (r: number) => `M ${at(r, Math.PI)} A ${r} ${r} 0 1 1 ${at(r, 0)} A ${r} ${r} 0 1 1 ${at(r, Math.PI)} Z`;
  const slices = points.map((p, i) => {
    const sweep = (p.value / total) * Math.PI * 2;
    const from = angle;
    const to = angle + sweep;
    angle = to;
    const large = sweep > Math.PI ? 1 : 0;
    const path = points.length === 1 ? `${circle(radius)} ${circle(inner)}`
      : `M ${at(radius, from)} A ${radius} ${radius} 0 ${large} 1 ${at(radius, to)}`
      + ` L ${at(inner, to)} A ${inner} ${inner} 0 ${large} 0 ${at(inner, from)} Z`;
    return { path, point: p, index: i };
  });

  const legendTop = cy - Math.min(points.length, 8) * 9;
  return (
    <g>
      {slices.map(({ path, point, index }) => (
        <path key={index} d={path} fillRule="evenodd" style={{ fill: colour(index) }} stroke={RAISE} strokeWidth={1}>
          <title>{`${point.label}: ${point.value}`}</title>
        </path>
      ))}
      {radius > 34 && (
        <>
          <text x={cx} y={cy - 1} textAnchor="middle" fontSize={Math.min(20, radius / 2.4)} fontWeight={600} fill={TEXT}>
            {axisLabel(total)}
          </text>
          <text x={cx} y={cy + 15} textAnchor="middle" fontSize={CHART_TEXT.label} fill={DIMMER}>in total</text>
        </>
      )}
      {withLegend && points.slice(0, 8).map((p, i) => {
        const y = legendTop + i * 18;
        const x = cx + radius + 20;
        return (
          <g key={i}>
            <rect x={x} y={y - 9} width={11} height={11} rx={3} style={{ fill: colour(i) }} />
            <text x={x + 18} y={y} fontSize={CHART_TEXT.label} fill={MUTED}>
              {fit(p.label, frame.width - x - 90)}
            </text>
            <text x={frame.width - margin.right} y={y} textAnchor="end" fontSize={CHART_TEXT.label} fill={DIM}>
              {`${valueLabel(p.value)} · ${(100 * p.value / total).toFixed(1)}%`}
            </text>
          </g>
        );
      })}
    </g>
  );
}
