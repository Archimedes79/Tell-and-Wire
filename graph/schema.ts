// What a node's outputs look like, written down: its output interface.
//
// A node that has an output definition (its `output.js`) is held to the
// shape of that definition's example: `inferSchema` reads the shape off
// the example, every run is checked against it (`mismatches`), and a wire
// from it into a port that takes something else is found before anything runs.
//
// JSON Schema, and only the part of it that plain JSON values need: types,
// properties, required keys and list items. Enough to say "rows is a list of
// objects with a numeric Population", which is what goes wrong between two
// nodes; not a validator for everything the standard can express.

import { ERROR_PORT } from './wiring.ts';

/** A JSON Schema, as far as this module writes and reads one. */
export interface Schema {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  description?: string;
}

/** Past this depth a value is described as "anything": an interface, not a copy of the data. */
const DEPTH = 6;
/** How many items of a list are looked at to describe one. */
const SAMPLED = 25;

function typeOf(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

/** The schema one value satisfies. */
export function inferSchema(value: unknown, depth = 0): Schema {
  // Null says nothing about what the port carries the rest of the time.
  if (value === null || value === undefined || depth > DEPTH) return {};
  const type = typeOf(value);
  if (type === 'array') {
    const items = (value as unknown[]).slice(0, SAMPLED).map((item) => inferSchema(item, depth + 1));
    return items.length ? { type, items: items.reduce(merge) } : { type };
  }
  if (type === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    return {
      type,
      properties: Object.fromEntries(entries.map(([key, item]) => [key, inferSchema(item, depth + 1)])),
      required: entries.filter(([, item]) => item !== null && item !== undefined).map(([key]) => key),
    };
  }
  return { type };
}

/**
 * One schema both *a* and *b* satisfy: what several items of one list have in
 * common. A side that says nothing -- a null, one row's missing value -- leaves
 * the other side's word standing: one empty cell in a column of numbers does
 * not make the column "anything".
 */
function merge(a: Schema, b: Schema): Schema {
  if (!a.type) return b;
  if (!b.type) return a;
  if (JSON.stringify(a) === JSON.stringify(b)) return a;
  const types = new Set([...[a.type].flat(), ...[b.type].flat()]);
  if (types.has('integer') && types.has('number')) types.delete('integer');
  if (types.size > 1) return { type: [...types].sort() };
  const [type] = types;
  if (type === 'object') {
    const keys = new Set([...Object.keys(a.properties ?? {}), ...Object.keys(b.properties ?? {})]);
    return {
      type,
      properties: Object.fromEntries([...keys].map((key) => {
        const left = a.properties?.[key];
        const right = b.properties?.[key];
        return [key, left && right ? merge(left, right) : left ?? right ?? {}];
      })),
      // Required only where every item had it.
      required: (a.required ?? []).filter((key) => (b.required ?? []).includes(key)),
    };
  }
  if (type === 'array') {
    if (!a.items || !b.items) return { type };
    return { type, items: merge(a.items, b.items) };
  }
  return { type };
}

/**
 * What a node run once per item hands on, from what one call returns
 * (*schema*), as `mergeBatchOutputs` collects it: run over a list (*fanned*),
 * every output but the error port is the list of the calls' answers; with no
 * input to run over, only the outputs declared lists (*lists*) are. On one of
 * those, a list one call returns is flattened into it.
 */
export function collectedInterface(schema: Schema, lists: Set<string>, fanned: boolean): Schema {
  if (!schema.properties) return schema;
  return {
    ...schema,
    properties: Object.fromEntries(Object.entries(schema.properties).map(([port, one]) => {
      const collected = fanned ? port !== ERROR_PORT : lists.has(port);
      const flattened = lists.has(port) && [one.type].flat().includes('array');
      return [port, !collected || flattened ? one : { type: 'array', ...(one.type ? { items: one } : {}) }];
    })),
  };
}

/**
 * *shape*, what an output definition's example has, as the JSON Schema a model server is held to while it answers
 * (`AiRequest.schema`): an object with these keys, each of its kind, and nothing one example cannot promise. An example
 * that held 120 does not promise whole numbers, an object in it may have keys of its own, and every value may be null:
 * a model with nothing to say is not made to invent something. What is checked after the call is as before (`mismatches`).
 */
export function answerSchema(shape: Schema): Record<string, unknown> {
  return objectSchema(shape, Object.keys(shape.properties ?? {}));
}

/** The object *shape* describes, *required* of its keys; with no key known, any object. */
function objectSchema(shape: Schema, required: string[]): Record<string, unknown> {
  const keys = Object.entries(shape.properties ?? {});
  if (!keys.length) return { type: 'object' };
  return { type: 'object', properties: Object.fromEntries(keys.map(([key, one]) => [key, valueSchema(one)])), required };
}

/** One value of it, or null. `anyOf`, not a list of types: a server's grammar keeps what is inside each that way. */
function valueSchema(shape: Schema): Record<string, unknown> {
  const types = shape.type ? [shape.type].flat() : ['string', 'number', 'boolean', 'object', 'array'];
  const one = (type: string): Record<string, unknown> => {
    if (type === 'object') return { ...objectSchema(shape, shape.required ?? []), additionalProperties: true };
    if (type === 'array') return { type, ...(shape.items?.type ? { items: valueSchema(shape.items) } : {}) };
    return { type: type === 'integer' ? 'number' : type };
  };
  return { anyOf: [...types.filter((type) => type !== 'null').map(one), { type: 'null' }] };
}

/** A JSON type as a sentence says it. */
const TYPE_WORDS: Record<string, string> = {
  string: 'text', integer: 'a number', number: 'a number', boolean: 'true or false', array: 'a list', object: 'an object', null: 'empty',
};

/** Types in words, each once -- an integer is "a number" too. */
function typeWords(types: string[]): string {
  return [...new Set(types.map((type) => TYPE_WORDS[type] ?? type))].join(' or ');
}

/**
 * Where in what one call returned, as a person reads it: the output, named
 * once, and the place inside it -- `output "rows" at [3].Population`. *path*
 * is the keys and list positions down to it; none, for the whole of it.
 */
function placeOf(path: string[], side: Side): string {
  if (!path.length) return side === 'output' ? 'what it returned' : 'what it was handed';
  const [port, ...inside] = path;
  const rest = inside.map((part, at) => (part.startsWith('[') || at === 0 ? part : `.${part}`)).join('');
  return `${side} "${port}"${rest ? ` at ${rest}` : ''}`;
}

/** Which of a node's two definitions a value is held to: what it returned to its output.js, what it was handed to its input_example.js. */
type Side = 'output' | 'input';

/** The file that says it, by side. */
const FILE: Record<Side, string> = { output: 'output.js', input: 'input_example.js' };

/**
 * Where *value* breaks *schema*, as sentences naming the place: `output "rows"
 * at [3].Population is text; output.js says a number`. Empty when it fits.
 * Stops after a few: one broken list of a thousand rows is one problem, not a
 * thousand.
 */
export function mismatches(value: unknown, schema: Schema, path: string[] = [], found: string[] = [], side: Side = 'output'): string[] {
  // A failure standing in for a value -- a file that could not be read -- is said where it failed.
  if (found.length >= 5 || !schema.type || value instanceof Error) return found;
  const actual = typeOf(value);
  const allowed = [schema.type].flat();
  // A number is a number: an example that happened to hold 120 does not
  // promise whole numbers.
  const numeric = (type: string): string => (type === 'integer' ? 'number' : type);
  const fits = allowed.map(numeric).includes(numeric(actual));
  if (!fits) {
    const place = placeOf(path, side);
    // Null where something was expected is a missing value, and said as such.
    found.push(actual === 'null' ? `${place} is empty; ${FILE[side]} says ${typeWords(allowed)}`
      : `${place} is ${typeWords([actual])}; ${FILE[side]} says ${typeWords(allowed)}`);
    return found;
  }
  if (actual === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      // Handed to a node, a key that is there and empty is not missing: a start point's package has `event: null` in every
      // round that did not begin at it. Nor is a gap inside what a node hands on: a value its input did not say. A whole output left empty is.
      if (record[key] === undefined || (side === 'output' && !path.length && record[key] === null)) found.push(`${placeOf([...path, key], side)} is missing`);
    }
    for (const [key, property] of Object.entries(schema.properties ?? {})) {
      if (record[key] !== undefined && record[key] !== null) mismatches(record[key], property, [...path, key], found, side);
    }
  }
  if (actual === 'array' && schema.items) {
    (value as unknown[]).slice(0, 200).forEach((item, index) => {
      if (item !== null && item !== undefined) mismatches(item, schema.items!, [...path, `[${index}]`], found, side);
    });
  }
  return found.slice(0, 5);
}

/** The JSON types a port of each declared type takes. Absent: it takes anything (text, json, any, binary). */
const TAKES: Partial<Record<string, string[]>> = {
  number: ['number', 'integer'],
  boolean: ['boolean'],
  list: ['array'],
  file_path: ['string'],
  image: ['string'],
};

/**
 * Why what *schema* describes cannot go into a port declared as *dataType*, or
 * '' when it can -- or when either side says too little to tell.
 *
 * A list into a port that is not itself a list is judged by its items: that is
 * a port collecting several values, or a node running once per item.
 */
export function portMisfit(schema: Schema, dataType: string, multi: boolean): string {
  const takes = TAKES[dataType];
  if (!takes || !schema.type) return '';
  let given = [schema.type].flat().filter((type) => type !== 'null');
  if (given.includes('array') && dataType !== 'list') {
    if (!multi && given.length > 1) return '';
    const items = schema.items;
    if (!items?.type) return '';
    given = [items.type].flat().filter((type) => type !== 'null');
  }
  if (!given.length || given.some((type) => takes.includes(type))) return '';
  return `it gives ${given.join(' or ')}, and the port takes ${dataType}`;
}
