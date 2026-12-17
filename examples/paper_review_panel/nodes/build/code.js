/**
 * The whole review as one report, in Markdown: the judge's advice first, then
 * what each reviewer found, under its name.
 *
 * @typedef {Object} Inputs
 * @property {string} advice  the judge's consolidated advice
 * @property {string} scientific  the scientific reviewer's findings, one per line
 * @property {string} adversarial  the adversarial reviewer's findings, the same way
 * @property {string} claims  the evidence and claims reviewer's findings, the same way
 * @property {string} references  the references reviewer's findings, the same way
 * @property {string} figures  the figures and tables reviewer's findings, the same way
 */

const REVIEWERS = [
  ['scientific', 'Scientific'],
  ['adversarial', 'Adversarial'],
  ['claims', 'Evidence & claims'],
  ['references', 'References'],
  ['figures', 'Figures & tables'],
];

/** @param {Inputs} inputs */
function run(inputs) {
  const part = (title, text) => '## ' + title + '\n\n' + (String(text ?? '').trim() || 'Nothing arrived.') + '\n';
  return {
    report: [
      '# Paper review\n',
      part('Consolidated advice', inputs.advice),
      ...REVIEWERS.map(([port, name]) => part(name + ' reviewer', inputs[port])),
    ].join('\n'),
  };
}

// ── Run on its own ─────────────────────────────────────────────────────────
// "node code.js" runs this node on the example in input_example.js and prints what
// comes out. In a graph Tell & Wire runs this node, and this part is left out.
if (/^code(\.js)?$/.test(process.getBuiltinModule('node:path').basename(process.argv[1] ?? ''))) {
  const input = { exports: null };
  const file = process.getBuiltinModule('node:path').join(process.argv[1], '..', 'input_example.js');
  process.getBuiltinModule('node:vm').runInNewContext(process.getBuiltinModule('node:fs').readFileSync(file, 'utf8'), { module: input });
  const example = input.exports;
  if (!example || typeof example !== 'object' || Array.isArray(example)) throw new Error('input_example.js has no example yet -- an object keyed by input, written by ✨ Input.');
  const node = { windows: [], llm: async () => { throw new Error('node.llm needs Tell & Wire: node backend/cli/main.ts run-node <project> <node id>'); } };
  Promise.resolve(run(example, node)).then((out) => console.log(JSON.stringify(out, null, 2)));
}
