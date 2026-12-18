<div align="center">

# Tell & Wire

**Small tools you build and use yourself: tell each step what it should do, wire the steps together,
give the tool a small page -- or write it as a notebook, a page with windows to use.**
**Software is modules with specifications, and AI can fill them in: as code it writes -- or
you do -- or as a model that turns loose input into a defined output. What you build is a folder
of plain files that runs wherever Node runs: offline, with a local model, if you like.**

### ⬇ [Windows](https://github.com/Archimedes79/Tell-and-Wire/releases/latest/download/tell-and-wire-windows.zip) · [Linux](https://github.com/Archimedes79/Tell-and-Wire/releases/latest/download/tell-and-wire-linux.zip)

Notebook only, a smaller download: [Windows](https://github.com/Archimedes79/Tell-and-Wire/releases/latest/download/tell-and-wire-notebook-windows.zip) · [Linux](https://github.com/Archimedes79/Tell-and-Wire/releases/latest/download/tell-and-wire-notebook-linux.zip)

<img src="docs/images/hero.png" alt="The Tell & Wire editor with a node opened in place of the canvas: its text on the left, the files AI wrote from it on the right -- and the same graph delivered as a tool that draws a bar chart" width="100%">

</div>

## The idea

Complex software is modules with specifications: each module says what goes in, what comes
out and what it is for, and the whole is how they are wired. That has not changed. What
changes is how a module gets filled:

- **AI writes the code.** You say what the module should do; a model writes it as plain
  files that you can read, change and diff.
- **A model is the module.** Where the input is loose -- a manuscript, a mail, a table nobody
  cleaned -- a model turns it into the output the next module expects, in the shape its
  contract names, on every run.

Both fill the same slot: a node with a contract. Tell & Wire is the editor for software built
that way. You **tell** a node in a sentence what it does; you **wire** the nodes into a graph,
and the graph is the architecture, drawn where everyone can see it.

<img src="docs/images/graph.png" alt="The Tell & Wire editor with the Paper review panel example: a start point, a code node that reads a manuscript, five AI reviewers side by side, a judge that merges their findings into one piece of advice, and a code node that builds the report one end point shows on the GUI and writes to a file" width="100%">

<sub>The Paper review panel example: one code node reads a manuscript, five AI reviewers read it
side by side, a judge merges their findings into one ranked list, and one report holds it all:
shown on the GUI and written to a file.</sub>

## The way there

1. **Tell.** Add a node, give it a heading and a sentence: "Merges the five reviews into one
   ranked list and a recommendation."
2. **Specify.** **Auto generate** (it reads **Rewrite all** once its files hold something, and then
   replaces them) turns the sentence into the contract: `input_example.js` and
   `output.js`, what goes in and what comes out, each with an example. That is the
   specification, and the example is its test. You can read it without reading any code.
3. **Fill.** It then writes the body: `code.js` where the step is exact, `prompt.md` where a
   model has to judge. You choose by the job; the contract is the same.
4. **Wire.** Connect outputs to inputs. Fan out to run five reviewers side by side, fan in to a
   judge, fold a part into a subgraph. Give the tool a GUI -- a picker, a button, a chart, a
   chat -- whose blocks start the graph and show what it hands back.
5. **Run, keep, hand on.** ▶ Run shows the tool as its user will see it. Keep a run that went
   well as an offline test. **File → Deploy as zip** writes a folder that anyone with Node can
   unzip and start.

A tool grows along the same path. Start with a model doing a loose job, because that is the
quickest way to something that works. When you know what good output looks like, keep the
runs that show it, and replace the model's guess with code wherever code can do the job
exactly. The contract between nodes stays, so the rest of the graph does not notice. And since
every node is a contract and a body in plain text, an assistant can take part: see
[Tools for an AI node, and Tell & Wire as a tool](#tools-for-an-ai-node-and-tell--wire-as-a-tool).

## What it is

Tell & Wire builds small software: a chart from a CSV, a summary of every file in a folder, a table of key
figures, a counter, a chat, a panel of AI reviewers -- anything you can draw as steps that hand data to each other.
It is meant for the small workflows you want to program on your own, with a small page to start them from, not
for large systems. You say what a step does in plain words, and a model writes it -- or you write it yourself.

**New here?** Open an example that needs no model: `counter` or `population_plotter` in the editor, `tip_calculator`
in the notebook (**File → Open…** in the editor, **Open…** in the notebook; see [Examples](#examples)).

### Two ways to build

Both write the same project files, and what one made the other opens.

| | **The editor** | **The notebook** |
|---|---|---|
| You build | a graph of steps, and the GUI a person uses it through | a page, like any web page, with windows standing in it |
| A step is | a node: a heading and a few plain words, then its files | a cell: one sentence -- *Summarize @Text in @Length* -- done by a model or by code |
| You see | the graph, a schedule of which step runs when, the GUI | the page, the open window's cells, the window as the graph it is, a debug view of every round |
| Starts on | <http://127.0.0.1:8000> | <http://127.0.0.1:8100> |
| Docs | [docs/user-guide.md](docs/user-guide.md) | [docs/notebook.md](docs/notebook.md) |

**The editor** has two tabs to build in, and each ends up as plain files:

- **The graph** (Graph tab). Software as **nodes** wired together. A run begins at a **start
  point**, passes through **code nodes**, **AI nodes**, **data nodes** (a struct the tool
  remembers) and **subgraphs**, and ends at **end points**. Each node says what goes in and
  what comes out, with an example each way. A schedule table says in which step each node runs
  -- and which may run side by side.
- **The GUI** (GUI tab). The page a person uses the tool through, in the browser: text, a file
  or folder picker, a dropdown, a slider, a button, a chart, a table, a picture, a chat. A block starts the graph at a
  start point and shows what an end point hands back -- by name, nothing is wired to the GUI, so
  either half can be redesigned without touching the other. A node fed by a folder picker can run once
  per file in it (**Run once per item**). A chat shows how full the model's window is and, when a conversation grows long, lets
  you have the model shorten it (**Compact**). A GUI block can show what a data node holds without
  starting a round. The page is drawn in one of four colour schemes (Night, Paper, White, Graphite),
  the notebook's windows the same.

**The notebook** is a page you write, with windows standing in it to be used. A window takes what
goes in -- text, a number, a choice, a file, a folder --, has a button, and shows what comes out: a table, text, a chart,
a picture or a chat, at a size that never grows. What a window does is a few cells; the `@` names in them are the wires.
The page can be written as Markdown and shown light or dark. Each product has a button that opens the project in the
other: **Open in editor** shows the notebook's page as a graph, and a tool made in the notebook is handed on by opening it
in the editor and deploying it. A graph is not always a page, so the notebook opens only what it made.

### Work the way you like

**No code: tell it.** A node is a heading and a few plain words about what it should do.
**Auto generate** has a model write the node's files from them -- what goes in and out, then
the code or the prompt -- and a chat for each file changes it as you say. A whole graph can be
drawn from one description, too -- and in the notebook a page of windows. A local model will do,
or an API of your choice.

**Code first: it is all files.** Every node is a folder of plain text: `input_example.js` and
`output.js`, and `code.js` or `prompt.md`. Open any of them in your own editor, change it, diff it in
git; the editor follows the folder. Nothing the AI wrote is out of reach, and nothing hides in a
format: a node's example is its test (▶ Try), and a run that went well can be kept as an offline test.

**Then hand it on.** ▶ Run shows the tool in the App tab, as its user will see it. **File →
Deploy as zip** writes a folder that anyone with Node can unzip and start: the GUI in a browser,
the graph behind it, offline.

The editor and every deployed tool listen on `127.0.0.1` unless you start one with another
`--host` yourself, and there is no telemetry. A code node's JavaScript runs in a process of its
own: it reads the working directory (not `ai-settings.json`), writes only its own folder, starts
no program and holds no key. The network stays open to it.

## Download and start

Download [tell-and-wire-windows.zip](https://github.com/Archimedes79/Tell-and-Wire/releases/latest/download/tell-and-wire-windows.zip)
or [tell-and-wire-linux.zip](https://github.com/Archimedes79/Tell-and-Wire/releases/latest/download/tell-and-wire-linux.zip)
(x64, Node.js included), unzip it and start `run.cmd` (Windows) or `./run.sh` (Linux). The
editor opens in your browser on <http://127.0.0.1:8000>, or on the next free port. The notebook is in it too:
`run-notebook.cmd` or `./run-notebook.sh` starts it on <http://127.0.0.1:8100>, and **Notebook** in the editor opens
the project in it. Older versions are on the [releases page](https://github.com/Archimedes79/Tell-and-Wire/releases).

**Notebook only.** [tell-and-wire-notebook-windows.zip](https://github.com/Archimedes79/Tell-and-Wire/releases/latest/download/tell-and-wire-notebook-windows.zip) or
[tell-and-wire-notebook-linux.zip](https://github.com/Archimedes79/Tell-and-Wire/releases/latest/download/tell-and-wire-notebook-linux.zip) is the smaller download: the
notebook and its examples, without the graph editor and the tool servers. Unzip it and start `run.cmd` or `./run.sh`;
the notebook opens on <http://127.0.0.1:8100>, or on the next free port. Open the examples with **Open…**
(`notebook-examples/`). Both can run side by side.

### Run from source

Node 24 or newer, on Windows, macOS or Linux:

```bash
git clone https://github.com/Archimedes79/Tell-and-Wire.git
cd Tell-and-Wire
./start.sh        # macOS, Linux
.\start.ps1       # Windows PowerShell (a bare `start` is a PowerShell command)
start.cmd         # Windows cmd, or double-click it
```

The launcher installs when the lockfile is newer than what is installed, builds the page when its sources changed, restarts an
editor already on the port and opens the browser; `stop.*` stops it. By hand it is
`npm ci`, `npm run build`, then `npm start` (`node backend/cli/main.ts --editor frontend/dist`).
`npm run dev` serves the page with live reload on <http://127.0.0.1:3000>. Keep a checkout
out of folders a file-sync service keeps in step: they lock files during `npm ci` and the build.

The notebook starts the same way with `start-notebook.sh`, `start-notebook.ps1` or `start-notebook.cmd` (on
<http://127.0.0.1:8100>; `stop-notebook.*` stops it), and `npm run package:notebook` writes its small zip.

### Run a tool without the editor

A graph also runs on the command line. Paths inside a graph resolve against the working
directory, so run the examples from the repository root:

```bash
node backend/cli/main.ts examples/population_plotter          # run once, print the result as JSON; exit code 1 if a node failed
node backend/cli/main.ts check examples/population_plotter    # what is wrong, without running
node backend/cli/main.ts test --offline examples/nested_statistics   # node examples and kept runs
```

The commands and options (a package has no `check`, `test`, `run-node`, `--keep`, `--bundle` or `--mcp`):

| | |
|---|---|
| `check <tool>…` | What is wrong, without running; exit code 1 if anything is |
| `test <tool>… [--offline] [--node ID]` | Each code and AI node on the example in its `input_example.js`, held to its `output.js`, and the kept runs again; `--offline` asks no model, `--node` tests that node only |
| `run-node <tool> <node> ['{"port": value}']` | One node by itself, printed as JSON: on the inputs given, or on its `input_example.js` example |
| `--event NAME`, `--value name=text` | Run the round that start point starts, sent a value (`file.content` reaches inside `file`) |
| `--every 5m`, `--limit N` | Run again after each run (`30s`, `5m`, `2h`, `1d`), at most N times |
| `--keep` | Keep the round, once it ran through, as a test in the project's `tests/` |
| `--serve`, `--port N`, `--host ADDRESS` | Serve the tool's GUI, on the first free port from 8000 or on N, on `127.0.0.1` or on ADDRESS |
| `--bundle FOLDER` | Write a folder to hand on |
| `--editor FOLDER` | Serve the editor built in FOLDER (`npm start`) |
| `--mcp`, `--mcp-root FOLDER` | An MCP server on stdio, for graphs in FOLDER |
| `--help` | What the tool takes, as its start point declares it (**Add parameter**, in the [user guide](docs/user-guide.md)) |

## Set up a model

**Auto generate** asks a model to write a node's files, and an AI node asks one each time it runs.

Open **⚙ Settings**, fill in what you need, press **Save**. Both products have it and share what it saves; the notebook
calls the two AIs **AI that runs the tool** and **AI that builds the tool**. In the graph editor:

- **AI that runs the nodes** and **AI that writes**: a provider and a model each. The first
  serves every AI node that does not name its own model, a code node's `node.llm`, ▶ Try and
  every run, also in a delivered tool. The second serves Auto generate (a node's code and prompt, a whole
  graph, the bar under the canvas) and is the first one until you set it apart -- a larger
  model may be worth it for writing, a small one enough for the nodes, or the other way round.
- Under the provider you choose, what it needs: **the address of its server** (a local model
  server, or any server of the `openai_compatible` kind -- on this computer or another one the editor can
  reach, for example `http://192.168.1.20:11434`) or **an API key**. Keys are write-only: saved
  on this machine, never shown again. *All keys and server addresses* lists every one.

**Help** (top right) has *Getting started* and the whole user guide.

Settings are saved in `ai-settings.json`. It is looked for in the working directory, then in the
folder that holds `graph/` (beside `run.sh` in a download or a bundle), then as
`~/.tell-and-wire/settings.json`; `TW_SETTINGS` names one file instead. The file is
gitignored; `ai-settings.example.json` shows its shape. Environment variables win over the
file: `TW_AI_PROVIDER`, `TW_AI_MODEL` (the nodes), `TW_WRITING_PROVIDER`, `TW_WRITING_MODEL`
(writing), `TW_CONTEXT_TOKENS` (how much the nodes' model takes in at once, for a chat block's counter), and the key and address variables below.

| Provider (id) | Cost | Key or address |
|---|---|---|
| `ollama` | free, local | `OLLAMA_BASE_URL` (default `http://localhost:11434`) |
| `lmstudio` | free, local | `LMSTUDIO_BASE_URL` (default `http://localhost:1234/v1`) |
| `google` | free tier | `GOOGLE_API_KEY`, from [aistudio.google.com/apikey](https://aistudio.google.com/apikey); the address: `GOOGLE_BASE_URL` |
| `github_copilot` | free tier | `GITHUB_TOKEN` with the `models:read` scope; the address: `GITHUB_MODELS_BASE_URL` |
| `openai` | paid | `OPENAI_API_KEY` |
| `anthropic` | paid | `ANTHROPIC_API_KEY` |
| `openai_compatible` | depends | `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_API_KEY` |

In the download, `PORT` makes `run.cmd`, `./run.sh` and `run-notebook.*` start the editor or the notebook on that port instead of the first free one, and
`TW_WINDOW=tab` opens a delivered tool in a browser tab instead of a window of its own. The other
variables are in [docs/architecture.md](docs/architecture.md) ("Environment variables"), and each tool
server's own in its README ([web](mcp/web/README.md), [documents](mcp/documents/README.md)).

With nothing set, Tell & Wire uses a local model server that is running (`ollama` or
`lmstudio`), else `ollama`, and the editor
says at once if that is not running. For `google`, use the `-latest` model names; dated names are retired.
`ollama` is asked for a context window as large as the request (4096 to 32768 tokens), since it cuts a longer
prompt silently at its own default; a prompt beyond 32768 is refused, with the way out in the message (run the
node once per item, or choose another AI), rather than cut.

A small local model slips now and then: an empty answer, broken JSON, a key left out. `ollama` and
`lmstudio` are handed the shape a JSON answer is to have (that of `output.js`) and hold the model to
it; and Tell & Wire asks again before a node fails (`TW_AI_ATTEMPTS`, `TW_AI_REPAIRS`; see
[docs/architecture.md](docs/architecture.md)).

### Tools for an AI node, and Tell & Wire as a tool

Tell & Wire is an editor for building tools. It is not an MCP server you add to an assistant for
general abilities; it meets the [Model Context Protocol](https://modelcontextprotocol.io) in two
specific ways.

**It uses them**, in AI nodes. An AI node can call tools from MCP servers. In *the node's settings →
Tools the model may use*, **+ Add MCP server** offers the ones that come with Tell & Wire -- a web reader
and a reader of .docx and PDF files (`mcp/`), each with the settings it needs -- and takes any other, by a name that the
machine's own settings file (`TW_SETTINGS`, else `~/.tell-and-wire/settings.json`) defines:

```json
{ "mcp_servers": {
    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "C:/data"] },
    "internal":   { "url": "https://mcp.example.com/mcp", "headers": { "Authorization": "Bearer …" } } } }
```

A graph can name a server but never the command or the address of one, so a graph someone
hands you cannot start a program of its choosing or post its data to a stranger's server. A
`.docx` file is read by the `documents` server, not by the nodes. A server started by `command` does not
inherit variables named like keys, tokens, secrets or passwords from the environment: give
it what it needs in its own `env`. A tool call gets two minutes
(`TW_MCP_TIMEOUT_MS`, `0` for none), and the model at most eight turns of calls per answer.

**It serves one**, for graphs. `node backend/cli/main.ts --mcp --mcp-root <folder>` starts an MCP
server on stdio with nine tools -- the graph guide, have this machine's model write a graph,
validate, save, run, what a graph offers by name (`graph_interface`), run one node, test, list -- so an AI
assistant can design and test Tell & Wire graphs in that folder.

## How it is built

<img src="docs/images/overview.svg" alt="Two products design a project: the editor (a GUI editor and a graph editor, one editor backend) and the notebook (a page and its cells, one notebook backend), both resting on common code that an AI that writes the code uses. The project is one folder of plain files that both write: the GUI, the graph with its schedule, and a folder of files per node. A deployment runs it: a browser shows the GUI, a session host keeps state and starts rounds, and a language-specific execution engine runs the nodes and may ask a model or a tool server." width="100%">

The picture is the architecture the software is cut by: every box is a folder or a few, and
[docs/architecture.md](docs/architecture.md) takes it apart box by box. [The same picture with each box's
folders and key files](docs/images/overview-detail.svg) is made from that document ("The files" there says how).

- **Design, files and execution are apart.** The editor and the notebook only design; what they make is a folder;
  a deployment runs the folder. That is why a tool can be saved, versioned, handed on and run
  without the editor.
- **Two products, one project format.** They have their own pages, servers (ports 8000 and 8100) and
  downloads, and import nothing of each other; what both need is common code underneath.
- **Built for more than one language.** Nodes, wires, schedule and the definitions of what goes
  in and out are language-neutral files, and the engine that executes them is a part of its own,
  spoken to through a documented core protocol. JavaScript is the language that ships today; the design is
  made for language extensions, so the same graph can one day run in another.

## Examples

[`examples/`](examples/) holds nine tools, each a folder; open one with **File → Open…**. The
simplest are population_plotter (choose a CSV, see a chart; no model), folder_summaries
(a summary of each file in a folder) and chat (a chat block and an AI node). counter
remembers in a data node: a button counts up, no model, and the wire back to the node that adds one
reads the count as it was when the round began. net_pay is a code node of three files:
code.js loads the tax rule in tax.js and the bonus in rates.json that stand beside it.
file_summarizer starts one run from a picker, a dropdown and a button. nested_statistics
shows a subgraph, a hand-written gui and a kept test. paper_review_panel (the picture under
*The idea*) and portfolio_review are teams of AI reviewers.

[`notebook-examples/`](notebook-examples/) holds five notebook pages, each a project the notebook opens with **Open…**:
sales_report (a CSV into a table of key figures and a chart), text_toolbox (numbers from code, a summary from a model),
badge_maker (a picture a code cell draws for the room it has), picture_sheet (a folder of pictures side by side, each
described by a model) and tip_calculator (a bill split, no model).

## Documentation

- [docs/user-guide.md](docs/user-guide.md): how to build a tool, step by step.
- [docs/notebook.md](docs/notebook.md): the notebook, a tool said as a page of windows.
- [docs/architecture.md](docs/architecture.md): the overview picture taken apart box by box with
  its folders, the rules between them, the tool's folder format, the host's APIs and the core
  protocol, what a package carries, and how to extend Tell & Wire.
- [mcp/](mcp/README.md): the tool servers that come with Tell & Wire -- they let an AI node read web
  pages and `.docx` and PDF files -- and how a server brings its own settings.

## Licence

Source-available under [PolyForm Noncommercial 1.0.0](LICENSE), not open source:
noncommercial use is free, commercial use needs a separate licence (open an issue), and
what you build is yours.

## Trademarks

Node.js, and every other product or company name that is part of a provider id, a variable
or a command in this document, belongs to its owner. Tell & Wire is not affiliated with or
endorsed by them; the names only say what it can connect to or run on.
