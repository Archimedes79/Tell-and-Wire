// How an AI writes an element's body, declared by the element.
//
// An element declares this, so a shell renders one ✨ button per element and
// knows nothing about which element it is -- and no element has a body with no
// way to fill it.
//
// A body is one of three things, and each is written with a standard prompt
// of its own (`graph/editor/prompts.ts`): code that runs, the instructions a
// model is given, or the data a node holds. A node that also has definitions
// -- what one call is handed, and what it returns (`NodeDefinition.definitions`)
// -- has them written by the same ✨, first, where they are missing.

import type { LogicFields } from '../files/logic.ts';

/** What the body is, and so which standard prompt writes it. */
export type GenerationKind = 'code' | 'prompt' | 'data';

/**
 * The programming language a body of code is written in, as whoever writes it
 * needs it: what a model is told, and the function it completes. Declared by
 * the design of the node that runs the body (the code node's is
 * `graph/authoring/nodes/code/javascript.ts`), so a node for another language
 * brings its own and the writer names none.
 */
export interface Language {
  /** The file the body is kept in: "code.js". */
  file: string;
  /** The fence its code block is opened with: "js". */
  fence: string;
  /** Who the model is told it is, writing such a body. */
  system: string;
  /** The empty function the model completes, for these input and output ids. */
  skeleton: (inputs: string[], outputs: string[]) => string;
  /** Whether a text a model wrote is such a body at all: it declares what is run. */
  isBody: (text: string) => boolean;
  /** What a body may use and what it may not -- its standard library, no packages. */
  limits: string;
}

/** One element's answer to "how does an AI write this?". */
export interface Generation {
  kind: GenerationKind;
  /** Where the body is kept: the same constant the element's `logic()` is built from, where it has one. */
  fields: LogicFields;
  /** For a body of code: the language it is written in. */
  language?: Language;
}
