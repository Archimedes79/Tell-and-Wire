# User guide

How to build a tool in Tell & Wire, step by step. The running example is
[examples/population_plotter](../examples/population_plotter/): choose a CSV, see a bar
chart. `frontend/editor/app/masterExamples.test.ts` builds this example, folder_summaries and
chat the way this guide does (blocks added, a node dropped, a wire dragged) and runs them.

Start the editor and set up a model first, as the [README](../README.md) says. Auto generate needs a
model; a small, fast one (for example `gemini-flash-lite-latest`) writes a node's files in
seconds. A local model costs nothing per call but can take minutes per answer.

## The words

| Word | What it is |
|---|---|
| tool | All of it: its name, graph and gui. It is saved, run and deployed as one. |
| graph | The nodes and the wires between them: what the tool does (Graph tab). |
| node | One step. A heading, a short text, and settings or files. |
| port | A dot on a node's edge: an input on the left, an output on the right. |
| wire | Carries an output to an input. |
| run | One run of the graph, from a start point to the end points it reaches. The API calls it a round. |
| gui | The blocks a person uses: what the tool looks like (GUI tab). |
| block | One thing on the GUI: a picker, a button, a chart, a chat. |

## The node kinds

The palette on the left of the Graph tab lists them. Click one, or drag it onto the canvas.

| Node | What it does |
|---|---|
| **Start point** | Where a run begins. Started by the GUI (a block fires it), by a call (a script, the command line, MCP, the graph above) or by itself (when the tool starts, or every `5m`, `2h`, ...). Hands on one package: `{event, values}`. Started by itself, it can also read for the graph, as a file or folder block on a GUI does: one file (its path and content) or the paths of the files in a folder, filtered by file types, optionally with subfolders. |
| **AI** | Asks a model. Its instructions are `prompt.md`; it answers in text, or in JSON when `output.js` names several outputs. |
| **Code** | Runs `code.js`: a JavaScript `run(inputs)` that returns an object keyed by output. It may ask a model with `await node.llm({ prompt })`, and `node.windows` tells it how large the GUI blocks are that show its result (`[{ port, block, kind, label, w, h, width, height }]`, cells and pixels), for code that draws. It may load files that stand beside it in the node's folder (helpers, a table of rates). It runs sandboxed: it reads the working directory except `ai-settings.json`, writes only its own folder, starts no program and stops after 10 minutes (`TW_BODY_TIMEOUT_MS`). A file elsewhere reaches it as an input that reads a file path (section 4). |
| **Data** | A struct kept between rounds: its fields are in `data.json`, and each field is an input and an output of the node. It fills, then forwards: what arrives on a field replaces it, and the struct as it is then goes on to what reads it. A loop goes through a data node: a wire from it to a card in an earlier column reads what it held when the round began. A GUI block can show a field, with no run. |
| **End point** | Where a run ends: what arrives is the tool's result, under its name. It can also write the value to a file, or each item to a file in a folder. |
| **Subgraph** | Holds a graph of its own. Its ports are that graph's start and end points. **Open this graph ▸** goes inside. |

## 1. Build the GUI

Name the tool in the field at the top left, then open the **GUI** tab. Click **File or
folder**, then **Chart** in the left column (or type `/` on the GUI). Each block comes
connected: what the picker holds goes to a new start point, *Start*, and the chart shows a
new end point, *Chart*.

Click a block to see everything about it in the right column: its label, one small box
**On the graph**, and the block's own settings. The box shows how the block meets the graph,
by name:

- **Sends to**: the start points whose package carries what the block holds.
- **Starts a run**: a switch for whether using the block begins a run. With several start
  points it becomes *Starts a run at*, and you choose which.
- **Shows**: the end point, or the memory node, whose value the block draws.

With no block selected the right column holds the GUI's own settings: its colour scheme.

The first block that can fire a start point fires it, so choosing a file runs the graph. A
button or a chat always fires its start point. A dropdown that only sends is a setting: it
starts nothing, and the next run picks up its value.

A graph built first can draw its own GUI: **From the graph**, at the foot of the left
column, adds a block for each start point and end point that has none -- an input for what
a start point reads, a button that starts it, a text for what an end point hands back. They come
laid out: inputs two to a row with the button beside the last, a rule, then the outputs in raised boxes,
two to a row. A start
point a call starts is put on the GUI only if you say so, one at a time: the GUI can only
start one the GUI starts, and switched, it no longer serves the command line or a script.

## 2. Add a node and wire it

On the **Graph** tab the two points are already there. A start point's card says which
blocks fire it and send to it; an end point's card says which blocks show it. Click
**Code** in the palette: the node appears right of the selected one, chosen. Every node is
one card: its icon, its heading, a row for each port with the port's name, and below them
what it holds or made. A click chooses a node; **a double-click, or Enter, opens it** (the
next section). Drag a node from the palette to put it where you want it.

Drag from the start point's *Data* dot (the amber diamond) to the code node's input, and
from the code node's output to the end point's *Value* dot. A wire let go on **empty canvas**
opens a search: type `code` and press Enter, and the node arrives already wired. The first
wire also sets what the input **takes** of the package: here the chosen file's content
(`file.content`). The node's settings show it and let you change it.

### The order the nodes run in

The Graph tab is a table. **Time runs to the right**: a ruler on top counts the steps, one to a
column, and a node runs after every node whose wire leads to it, so every wire ends in a later
column than it starts. Cards **stacked in one column** have no wire between them: they may run
in parallel or in any order, and a chip says so. A faint **+** marks the centre of each cell.

- **Move a card** by dragging it. The cells it may stand in light up -- after the cards that feed
  it, before the cards that need it -- and it is pulled to the nearest. Hold it in the **space
  between two columns** and the columns after it slide over: it gets a column of its own. A column
  that ends up empty closes by itself. A card dragged from the palette does the same.
- **Make a card bigger** with the grip at its corner when it is chosen; the columns and rows after
  it move over.
- **Pull a wire** to another cell, by the wire itself or by the dot on it (the dot shows on a chosen
  card's wires and under the pointer), and it is drawn through that cell, round the cards. Only a
  wire with a column between its two cards has a cell to go through; a click on it still chooses it.
  Double-click the dot for the straight way; Esc while pulling lets go.
- **A wire behind a card fades out** round it and does not reach the card's dots: a card standing on a
  wire is not wired to it. Only a wire that ends at a card touches that card's dots.
- **Thin out** moves every card to the earliest column its wires allow and closes the empty rows.
  Wires drawn round cards are straightened by it.

An empty Graph tab says where to start. A node's card has a 🗑 to delete it, as the Delete
key does: nothing is asked, and Ctrl+Z brings it back (Ctrl+Y or Ctrl+Shift+Z redoes). A **⚠ N problems** chip in the bar
under the canvas lists what `check` finds, for example a loop that no data node closes or
a block connected to nothing.

## 3. Say what the node does; Auto generate writes its files

Double-click a node (or press Enter on it) and it opens where the canvas was: **Esc**, or
**← Graph**, goes back, and ‹ › step to the node before and the node after. On the left is
the node in your words, and what it is made of; on the right, the one thing you chose to
work on. There is no Save: a change is in the graph at once, and Undo takes it back.

The box on top, **What it does**, is the node in your words:

> Read the population CSV (a country column and a population column) and show a bar chart
> of the population per country.

Below it, **Auto generate** writes everything in order, each file from the ones before it (once a
file it would write holds something, the button reads **Rewrite all** and replaces them). It
stops after **Pull input** where a wired input has no example to pull -- the message says why --
rather than write against nothing. Under that are the node's files, a card each -- its name in
bold, the ports it holds as chips, and a button for each way of working on it. The one open is lit.
Above the open file, one line says what the node takes in and what it hands on, from its ports:
`file · path → text · info`. A click on a side opens its file, and `≠ input_example.js` says the file
names other ports than the node has.

| Card | Buttons | File |
|---|---|---|
| **Input** | **File**, and ⟳ (**Pull input**) beside the name | `input_example.js`: what one call is handed -- a JSDoc typedef, then one example as plain JSON. |
| **Output** | **Chat** or ⟳ (**Pull output**), **File** | `output.js`: what one call returns, the same way. Its keys are the node's outputs. |
| **Code** (AI node: **Prompt**) | **Chat**, **File** | `code.js`, or `prompt.md`: the AI node's instructions. |
| a file beside `code.js` (code node) | **File**, ✕ | A helper or the data it reads: `.js`, `.mjs`, `.cjs`, `.json`, `.csv` or `.txt`, in the node's folder. **Add file** under the cards takes a name; `code.js` loads it with `require('./tax.js')` or `import './steps.mjs'`, and reads a table with `readFileSync(new URL('./rates.csv', import.meta.url))`. ✨ Code is shown the files, and Check names a file that code.js loads and the node does not have. |
| **Fields** (a data node) | **Chat**, **File** | `data.json`: the struct as it starts. Under the chat -- and above the file -- **Add field** takes a name and what it starts as, by hand, with no AI. |
| **Example** (a data node) | **File** | `example.json`: the same struct filled, one example of what it holds. Auto generate writes it together with the fields; left empty, the start stands in. |

- **Pull input** writes `input_example.js` from the graph, with no model: its types from the
  `output.js` of the node wired before it, its example from running what comes before it on
  the example data -- a file an input reads is read for you. If a node before it asks a model,
  that is a model call, and the button says so. A message typed on the GUI is sent once, so
  its example is what the last run handed the node; where there is neither, the pull says the
  example is empty.
- **Pull output** takes the place of the output's **Chat** where every output goes into a field of a
  data node: `output.js` is read off the field -- its type, and the filled example of what it
  holds. No model, no run.
- **Chat** says what you want, in your words: *the number of words, and how long it takes to
  read*. The first message writes the file; each message after that changes the file as said.
  Under the line, *Sent with it* lists what goes along with your words -- the node's text, its
  input, its output and the graph around it, the same for every file of every kind of node --
  and **Show what is sent** shows the prompt word for word.
- **File** is the file itself, editable in place; **Full screen** opens it across the window, and
  **Open in my editor** opens it in your own. A dot says whether anything is written in it
  (the legend under the cards says which is which).
  Files an input or an output is written from -- examples, a spec -- are folded under the
  file; drop one on the node on the canvas to add it.
- The gear holds the settings: the ports where they are yours to name, *Run once per item*,
  *Catch failures*, the model and tools, **What runs, technically** (a start or end point has none), and `history.md` -- every
  exchange with the model about this node. Each chat also lists its own exchanges.
- **Last run** at the foot of the pane, once the tool has run, says how the node went and what
  arrived and what it made.

New code is tried on the example in `input_example.js` and repaired once if it fails. Under the code,
**▶ Try** runs the node once on that example and holds the result to `output.js`; **✨ Fix**
repairs the body where it failed. An AI node's **▶ Try** asks the model on the example.

- **The bar under the canvas** (*Say what to change in the graph*) changes the whole graph, and
  shows what it adds, removes and changes before you **Apply** it. A change to one node is said
  in that node's Chat.
- **Generate all** in the toolbar writes every empty node, in the order the graph runs. It pulls
  what it can -- `input_example.js` off the nodes before, `output.js` off the data node an output goes
  into -- and asks the model for the rest.
  On an empty tool the bar under the canvas reads *Say what the tool should do…* and **Build** designs a whole graph from a
  description at once (Undo takes it back): good for a first sketch. What it builds is the spec -- the nodes, what each does,
  the wires -- and **Generate all** then starts by itself; where a file or folder block has no example yet it waits, and goes
  on once you have chosen one.
  A graph the model writes is checked, as the problem list checks it; where the check finds problems the model brought, it is
  shown them once, with what to do about each, and the better answer is taken.
- **A run holds every node to its files**: what a node is handed to its `input_example.js`, what it hands on to its `output.js`. What
  does not fit is said on the node and in the run's **Report** -- as is an end point that was handed nothing.

A start point, an end point and a subgraph have no files: they open on their
settings. A node a block uses names the block -- **On the GUI: Report** -- and a click on the
name opens the GUI tab on that block; the node's card on the canvas does the same.

Two things save the most time. Wire a node to what feeds it before **Pull input**, so the
example is real data. And name inputs for what they hold (`story`, not `prompt`): Auto generate reads the names.

**A data node is a struct.** Its **Fields** file, `data.json`, is an object: each key is a field,
with its starting value. Each field is an input and an output of the node under its name. The node fills, then forwards: what arrives on a field
replaces it, and the struct as it is then goes on to whatever the node feeds, in the same round. A field
keeps its value when nothing arrives.

**Where a wire goes decides what it carries.** A wire from the node to a card in a *later* column carries
what the node holds then, after what arrives has filled it. A wire to a card in an *earlier* column -- left of
the node on the schedule -- reads what the node held when the round began: it is drawn dotted, orders nothing
and carries no event. That is how a loop reads its memory: a node that adds one to a count stands before the
data node and writes the new value into the field; the field's output goes back to that node (the input's
*field* can name a key of it), and that wire is the read. Drag the card across the data node and the same wire
carries the current value instead. A wire to a card in the same column is a `check` problem, as is any wire
that does not end in a later column, and a loop with no data node in it is a cycle, which `check` says too.
A card fed by nothing but such reads has no event to run it: it never runs and shows nothing, and the problem
list says so -- drag it to a later column than the data node (a **Text output** that stays left of the counter shows
nothing). Without a schedule the wire that closes a loop is the read. A GUI, or a script, reads what the last round
left, never a round half done. The node holds no code: working out a new value is a code node, and the button
that makes it happen is wired to that code node, not to the memory. What the struct holds can be read without
a run: a block of the GUI can show a field (`count`, or the node's name and a dot and the field), and the
session answers by name. The **Example** file is what a node before it is shaped as: the fields start empty in
`data.json`, and the example shows how they look once rounds have filled them.
[examples/counter](../examples/counter/) is the smallest tool built this way.

## 4. Wiring in more detail

- **Types.** A port is `text`, `number`, `boolean`, `json`, `list`, `file_path`, `image`,
  `binary` or `any`. An input marked *Read the file at this path* (`file_path`) is handed
  the file's content: text as text, a picture or a PDF as itself, which an AI node sends to
  its model. A Word document is handed on as its path: the document reader reads it
  ([mcp/](../mcp/README.md)).
- **What an input takes.** A start point hands on one package, for example
  `{"event": {"name": "draw", "by": "file"}, "values": {"file": {"path": "...", "content": "..."}}}`.
  From a GUI, `values` has one key for each block that sends to the start point, named by the
  block's id (`file` here); from a call, the names the caller gave. An input's **takes** picks
  one part of it by a dotted path (`file.content`, `chat.message`), or the whole package.
- **Once per item.** A new node runs once on what arrives. Tick **Run once per item**
  (in the node's settings; it shows when a list arrives) and each item of a list is its own
  call; *Items at once* sets how many run together (four by default).
- **The ◆ gate.** Every node but a start point has a ◆ on its top edge. Unwired, the node
  runs whenever a run reaches it. Wired, it runs only when the run began at a start
  point wired to it, or a node put `true` on it. A code node that returns booleans is the
  filter and the router. A node whose gate stays shut keeps what it made last, until it runs again; a tool in use keeps that in memory only, so after a restart the gate has to be opened once more.
- **Failures.** A failed node skips what depends on it. **Catch failures** (in the node's
  settings) puts the reason on an `error` output instead; a data node it feeds keeps what it held.
- **A model that slips.** A small or cheap model now and then answers with a sentence where the
  JSON should be, leaves a key out, calls a list text, or runs into the length limit. An AI node
  does not hand such an answer on to fail further down: it asks again, showing the model what it
  said and what was wrong -- twice more by default (**Ask again when the answer is unusable**, in
  the node's settings; `TW_AI_REPAIRS` for the machine). A JSON object that still lacks something
  after that goes on as it is; an answer that is no JSON fails the node, saying how often it asked.
  Each repair shows in the node's activity. A line that dropped, a busy server and an empty answer
  are tried again before any of that (`TW_AI_ATTEMPTS`, `TW_AI_RETRY_DELAY`). Each ask is a call: put
  0 on a node whose model is costly.
- **A local model is held to the shape.** Where the answer is JSON, `ollama` and `lmstudio` are also
  handed the shape of `output.js` -- its keys and what kind of thing each holds -- and hold the model
  to it while it writes. Any value may still be `null`, so a model with nothing to say need not invent
  something. Not for a node with tools; a server that refuses is asked as before. What comes back is
  checked all the same.
- **Tools for the model.** An AI node can let its model call tools while it answers: a web page
  to read, a Word or PDF file in a folder you name. In the node's settings, **Tools the model may
  use → + Add MCP server** lists the servers that come with Tell & Wire (one click for the web
  reader; the document reader asks for its folders first) and takes any other MCP server by the
  name this machine's settings file gives it (`mcp_servers`). **Edit config** changes a server's
  settings on this machine, **Remove** takes it off the node. See [mcp/](../mcp/README.md).

## 5. Start points and end points

A run goes through what its start point is wired to, everything after that, and what
those nodes need upstream. So one GUI with two start points is two tools in one window.
A start point wired to nothing starts everything; a run of the whole graph counts every
start point as started.

A node upstream that only provides context is reused when nothing about it changed, so a
second run does not ask the model again. A start point that reads a folder lists it every time it starts.

**The command line as a start point.** A start point started by *a call, or the command line* can say
what it takes: **Add parameter** gives a name, a kind (`text`, `number` or `flag`), a default or
*required*, and a sentence. The tool is then run with them -- and the same words are in `--help`. For
a tool of your own, `my_tool`, with a text `text`, a number `words` and a flag `loud`:

```bash
node backend/cli/main.ts my_tool --text "one two three" --words 2 --loud
echo "a longer text" | node backend/cli/main.ts my_tool --text -     # a text of - is read from standard input
node backend/cli/main.ts my_tool --help                              # what it takes, and the defaults
```

They arrive as the start point's values under their names, so an input wired from it takes one by name
(**takes**, in the node's settings, lists them as `--words`). A run that names no `--event` runs that start
point, a missing required value or a name that is none is said before anything runs, and `--value name=text`
still sends what it names. A bundle's `run.cmd` and `run.sh` pass the options on, and its README says them.
With several such start points, `--event NAME` says which.

An end point's value is the tool's result under its name: a block shows it, a script and
the command line read it. **Also write it to** writes it to a file, or each item to its own
file in a folder. Its card on the canvas says where the value goes -- `→ GUI: Report`,
`→ file: output/report.md`, or `→ no block, no file` -- and a click on the block's name
opens the GUI tab on that block.

## 6. The GUI tab and its blocks

The GUI is built like a document. Type headings and text in place. Press `/` to insert a
block, or drag one from the left column onto the GUI. Drag a block by its grip, beside it while
the pointer is on it, to move it (Ctrl+Up and Ctrl+Down move the chosen block up or down in the GUI's order), and its corner to size it: the page is a grid of 16 columns, and a
block snaps to its cells, so two blocks stand side by side by being as wide as half of it each. A
selected block has a 🗑 beside it that deletes it (so does the Delete key). **Heading 1** and **Heading 2**
are the two sizes of heading, **Text** a paragraph and **Caption** small quiet text; the **H1 · H2 · Text · Caption**
buttons in the right column change a text block's style at any time. A block is as tall as what is in it
needs and at least its height in cells, so text is not cut. One that shows what a run hands back is a
single line, "Waiting for output…", until a run does; selected, it has its whole height. Below 640 px -- a phone -- the GUI is one column: every block takes the whole width, in the GUI's order. *Look & size* holds the tone, frame and
background. A new block has the look that suits it: fields, dropdowns, sliders and buttons have no box -- they draw
themselves -- and what a run shows (text, chart, table, image) is a raised box, so a GUI has one frame for each result and none for the rest.
Without a box, a block's edge is the edge of the boxes, and a heading and a rule stand in the middle of their row.
The description above the page -- the sentence under the tool's name, also in the header of the tool as it is delivered -- is
for the people who use the tool: **✨ Write it** has the AI write it from what the graph does, in their words.
With no block selected, the right column shows the GUI: *Colour scheme*
recolours the GUI -- **Night** (dark blue), **Graphite** (neutral dark), **Paper** (warm cream) or **White** (bright) -- and travels with
the tool, so a delivered tool looks as designed. The editor around it has its own choice: **⚙ Settings →
Appearance**, the same four, or *Automatic*, which follows your system's light or dark; it is kept in
your browser, and a light editor can sit around a dark GUI. Blocks are live while you build: a
button pressed here runs the graph.

| Block | Sends | Fires | Shows |
|---|---|---|---|
| File or folder | a file `{path, content}`, or a folder's file paths | when picked | |
| Text input / output / in & out | the text typed (input, in & out) | on Enter | what arrives, as text (output, in & out) |
| Dropdown | the choice | when chosen | |
| Slider | the number | when let go | |
| Button | | when pressed | |
| Chat | `{message, history}` | when a message is sent | the reply, added to the conversation |
| Chart, Table, Image | | | what arrives |
| Heading, Text, Caption, Divider, Gap | | | (the GUI's own design) |

A chat sends the whole conversation with every message, so it grows. Under the turns a small counter says about how many tokens the
next message sends, against the window of the model the tool runs on; it turns amber from 70 %. **Compact**, beside **Send**, has
the model write the oldest turns down shorter (one call, and it costs what a call costs): the turns stay on screen, and what the
model is sent is that summary and the last four turns. The summary can be read under the divider it leaves. **New chat** forgets all
of it. Nothing compacts by itself.

Where the window comes from is told in the counter's tooltip: Anthropic and Google say it of the model; for any other provider it is a
guess -- 8 000 tokens for a local server (`ollama`, `lmstudio`), 128 000 for another hosted one -- and the counter says "window assumed"
until `context_tokens` in `ai-settings.json` (or `TW_CONTEXT_TOKENS`) says the real one.

A block runs no code. A node shapes the data first. A chart draws a **figure**:

```json
{ "kind": "bars", "title": "Population", "points": [{ "label": "India", "value": 1450000000 }] }
```

`kind` is `bars`, `columns`, `line` or `donut`. The chart lays it out at the block's real
size and redraws on resize without a run. For anything else a node can hand it a finished
SVG string. A table shows a list of objects (keys become columns) or a list of lists. An
image shows a path, a URL or a data URL, or a list of them. Text, charts and tables offer
**⤓ Save** (`.txt`, `.svg`, `.csv`).

## 7. ▶ Run and the App tab

**▶ Run** runs the tool as its user will. With a GUI, the **App** tab opens and the graph
runs when the GUI is used. With a start point a call starts, the App tab shows a box for
each part the graph reads and a button per start point. Start points that start themselves
start, and their clocks tick. A graph with no start point runs once, whole. **■ Stop** ends
it; the delivered GUI has a Stop of its own while a run goes.

- While it runs, the cards show it: a ring turns on the node that works, and each node that is
  done gets its mark -- ✓ done, ! failed, – did not run -- as it finishes. The bar says how many
  nodes are done and which one is working.
- After a run every node's card shows what it made: a line of text, a row count, a
  small chart, a thumbnail, or the first line of an error. A node that took a second or more
  also says how long.
- **The run report.** The word that ends the run in the bar (*success*, *partial*, *error*, with
  **· Report**) opens it, as does the **Report** button on a failure's notice. It lists every node
  in the order it ran, says in plain words what to look at first -- the AI that cannot be reached,
  a key turned down, a file not found, code with a mistake -- and shows the error as the node gave it.
  **Open it** goes to that node. **Copy report** puts it all on the clipboard as text, to send to
  whoever can help; what went in and out of the nodes is in it only if you tick *Include what went in
  and out*, since it is your data.
- Everything the editor tells you -- saved, opened, failed, written, stopped -- is a card in the
  top right corner that does not move the page. What went well goes by itself after a few
  seconds; a warning or an error stays until you close it.
- *Last run* above the GUI says what began the last run, and, on hover, why any node
  did not run.
- *What using it keeps* lists what the session holds: what each start point was sent, what
  data nodes hold, what each block holds. **↺ Start over** forgets it. None of it changes
  the saved design.
- **State** (in the header of a delivered tool) saves what the tool keeps -- what its memory nodes hold and what its
  blocks hold and show -- under a name, and loads it again, also after the tool was started anew. A
  state is a plain file in `states/` beside the tool; what the steps made last is not in it, and a
  tool in use saves nothing of that by itself.
- A picker that has nothing chosen asks first, in a *Choose files for the run* window.
- **⧉ Open as a tool** opens the delivered GUI in a window of its own, on the same session.

## 8. Save the tool

**File → Open…** and **Save as…** open a file browser: pick a folder or file, or type a
path in its address box and press Enter. **Save as…** with a name without `.json` writes
the tool as a folder: `graph-flow.json` (a line per wire), `graph-nodes.json` (each node's kind,
heading, text, settings and ports), `graph-schedule.json` (the order they run in, and where they stand), `gui.json` (the blocks),
and a folder `nodes/<id>/` for each node that keeps code or text of its own. A name ending
in `.json` writes one file with everything inline. **Save as…** onto a tool or graph file
that is already there asks first (**Replace**). Anything that would drop unsaved changes (New, Open, Reload, a drop) asks
first too: **Save**, **Discard** or **Cancel**. **File → Copy / paste as JSON…** shows the graph as
one JSON text, to copy, or to paste another over and **Load graph** (it asks first, as above).

The editor watches the folder. Change a file in your own editor or with git, and the change
comes in; Undo does not bring the old text back. Where you have changed the same thing here and
not saved it, yours stays and a notice says so: **Save** writes over the file, **File → Reload from
disk** takes what is on disk and reopens everything.

## 9. Keep a run as a test

After a run that went as it should, **Keep as a test** on the App tab writes it to the
tool's `tests/` folder (the tool must be saved). From the command line, `--keep` does
the same:

```bash
node backend/cli/main.ts my_tool --event measure --value "paragraph=One two." --keep
```

The file holds what came from outside the graph (the start point's package, what the models
answered, what data nodes held) and what the end points handed back. `test` runs it
again with those handed in, asks no model, and fails when an end point hands back something
else. It also runs each code and AI node on its `input_example.js` example and holds the result to
`output.js`; `--offline` skips what needs a model:

```bash
node backend/cli/main.ts test --offline my_tool    # what CI runs for every example
node backend/cli/main.ts check my_tool             # what is wrong, without running
```

## 10. Deploy

**File → Deploy as zip** downloads a zip; `node backend/cli/main.ts my_tool --bundle ./out`
writes the same folder. The person who gets it unzips it and starts `run.cmd` or `./run.sh`.
They need nothing installed when you made the tool in the download for their system: that
download carries Node.js in `node/` with its licence, and Deploy puts the same `node/` into the
zip. (Made on another system, or from a checkout, the zip has none, and they need Node 24 or
newer.) With a GUI, the tool opens in a window of its own -- Edge or Chrome without tabs and
address bar, where one is installed, else a tab of the default browser (`TW_WINDOW=tab` asks for
the tab) -- on port 8000 or the next free one. Without a GUI or a call, it runs once and prints JSON. The bar
above the delivered GUI shows the tool's name and its description -- write that for the people who
use it (**✨ Write it**, on the GUI tab) -- and **⚙ AI Settings** only when the tool calls a model.

The bundle carries the tool's folder, the code that ran it, the built gui, the files the
graph starts on (one from outside the tool goes to `data/`; a file or folder over 50 MB, or
one that is missing, stops Deploy) and the licence. It leaves out the editor, the tests,
each node's `history.md` and `state.json`. A tool that asks a model reads
`ai-settings.json` beside `run.sh`, or the `TW_AI_*` variables. A tool can also bring a
gui of its own in `frontend/index.html`, which meets the tool at its connection points -- the
"GUI port" in `docs/architecture.md`; every tool serves a small client for it at `/tw/port.js` (see
`examples/nested_statistics/frontend/` for a page that calls the routes directly).

## 11. The MCP server

Tell & Wire **serves** an MCP server for graphs; the tools an AI node *uses* are in section 4
(both are told in the README, [Tools for an AI node, and Tell & Wire as a tool](../README.md#tools-for-an-ai-node-and-tell--wire-as-a-tool)). An
assistant such as Claude Code can design, check, save and run graphs in one folder:

```bash
claude mcp add tell-and-wire -- node <repo>/backend/cli/main.ts --mcp --mcp-root <tools folder>
```

Its tools are `graph_guide`, `generate_graph`, `validate_graph`, `save_graph`,
`run_graph`, `graph_interface`, `run_node`, `test_graph` and `list_graphs`. Every path stays
inside `--mcp-root`; it never opens `ai-settings.json` and filters keys out of what it
returns. A graph it runs runs for real, so point the root at a folder of tools, not at your
home folder.

## 12. The notebook

The notebook is started by its own file, `start-notebook.cmd` (`.ps1`, `.sh`), and opens a page of its own, beside the editor or without it: a document you write -- headings, text, bullets, gaps, as in
any editor of pages -- with windows standing in it to be used. Set the AI up once with **⚙ Settings** (top bar): a provider, a
model, and its key or its server's address -- one for running the tool and, if you want another, one for building it. Type what the tool should do and press **Build the tool**, or
start with an empty page. **Write**, **Markdown** (the page as text) and **As app** (the page as its users see it) are in the
bar on top. Under the page, **List** shows what the window you are in asks (Ask), does (Do) and shows (Show), a card each, a
sentence in each; in a sentence `@Name` takes an input or an earlier result, and a click on its chip writes it. **Under the
hood** shows the flow of every window at once, and a click on a box opens its card; **Debug** lists every round. **Save as…** writes the project
folder this guide describes, and the graph editor opens it; the other way round, a project made in the graph editor does not
open in the notebook. Details in [notebook.md](notebook.md).

## When something does not work

- **A run failed.** Press the word that ends it in the bar -- *error* or *partial*, with **· Report** --
  for the run report: where to look first, in plain words, and a button that copies it to send on.
- **A run stopped and the GUI shows nothing.** The App tab says where: *The run stopped at "…"* with the reason, and **Show it** opens that node. The nodes after it only had nothing to do because of it.
- **A node shows an error, or is skipped.** Open it and press **▶ Try**. A failing example
  says whether `input_example.js` or `output.js` is wrong. **✨ Fix** repairs the body.
- **Auto generate does nothing or fails.** The bar under the canvas and **⚙ Settings** say what is in the way
  before anything is asked: a local server that is not running, a model it has not pulled, a key
  not yet pasted. Settings has two AIs, *that runs the nodes* and *that writes* (Auto generate, the bar; the
  nodes' until you set it apart), each says *Now: provider / model* and, under the provider chosen,
  where to get it and what it needs: the address of its server, or its key. A wrong key, a model name nobody knows and a free tier's
  limit come back with what to do. A small local model may be too small to write a whole graph:
  it says so, and a larger one in Settings (Gemini has a free tier) writes it.
- **A code node says "Access to this API has been restricted".** It reads the working directory
  only (not the settings), writes its own folder only and starts no program. Tick **Read the file
  at this path** on an input to hand it a file from elsewhere, and write a result through an end
  point's **Also write it to**. A code node that calls `node.llm` more than 25 times in one run
  stops with an error that names `TW_MAX_LLM_CALLS`, which raises the limit.
- **Using the GUI starts nothing.** No block fires the start point: switch **Starts a run**
  on for the block that should. `check` names this too.
- **The GUI stays empty.** The block shows an end point nothing is wired into, or a wire
  is on the wrong dot. The end point's card says which blocks show it.
- **A model's answer is empty or ends short.** A model that thinks spends the same token
  budget on thinking, and an answer cut off by it is an error that names `TW_MAX_TOKENS`
  (default 4096): raise it, ask for a shorter answer, or use a model that does not think.
