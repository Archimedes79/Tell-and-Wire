import { useCallback, useEffect, useRef, useState } from 'react';
import Notices from './Notices';
import { projectAsked, switchTab } from './notebookLink';
import { say as notice } from '../document/store/noticeBoard';
import { slugOf } from '../document/model/ids';
import { ReactFlowProvider } from 'reactflow';

import Toolbar from './Toolbar';
import Sidebar from './Sidebar';
import GraphCanvas from '../graph/canvas/GraphCanvas';
import { ShowBlock } from '../graph/views/BlockNames';
import DesignerTab from '../gui/DesignerTab';
import ApplicationView from '../gui/ApplicationView';
import TopGraphOnly from '../gui/TopGraphOnly';
import type { EditorView } from './ViewTabs';
import NodeView from '../graph/node/NodeView';
import ChangeBar from './ChangeBar';

import SettingsDialog from './SettingsDialog';
import HelpDialog from './HelpDialog';
import RunReportDialog from './RunReportDialog';
import JsonDialog, { parseGraphJson } from './JsonDialog';
import { DiskChanges } from './diskChanges';
import { droppedProject, landedInCodeField } from './windowDrops';
import { browseStart, folderOf } from './browseStart';
import FileBrowserDialog from '../../deployment/gui/kit/dialogs/FileBrowserDialog';
import { useDialogs } from '../dialogs/useDialogs';

import { useGraphStore } from '../document/store/graphStore';
import { flushPanels } from '../document/store/flushPanels';
import { placement } from '../document/model/placement';
import { ApiError, call } from '../api/client';
import { errorText } from '../../deployment/gui/kit/api/errorText';
import type { NodeType, Graph } from '../document/graph';
import { defaultMetadata } from '../../../graph/graph.ts';
import { SUNKEN } from '../../deployment/gui/kit/ui/theme';

const FOLDER_KEY = 'tell-and-wire.last-folder';

/** The folder a graph was last opened from or saved to, as this browser remembers it -- '' where it cannot. */
function rememberedFolder(): string {
  try {
    return localStorage.getItem(FOLDER_KEY) ?? '';
  } catch {
    return '';
  }
}

function rememberFolder(folder: string): void {
  try {
    localStorage.setItem(FOLDER_KEY, folder);
  } catch {
    // A browser that keeps nothing starts where the server was started.
  }
}

/**
 * What is said of saving, opening and reading from disk: one card (`document/store/noticeBoard.ts`) that the next of them takes the place of.
 * A problem stays until it is read; what went well goes by itself. The mark in front of the text sets which it is.
 */
const say = (text: string) => notice('file', text);

/** The page's own title, as it was loaded: what the tab says while the tool has no name of its own. */
const PAGE_TITLE = typeof document === 'undefined' ? '' : document.title;

export default function App() {
  const addNode = useGraphStore((s) => s.addNode);
  // The tab says which tool it is: two editors, or the editor and the tool opened from it, are told apart.
  const toolName = useGraphStore((s) => s.metadata.name);
  useEffect(() => {
    document.title = toolName && toolName !== defaultMetadata().name ? `${toolName} – Tell & Wire` : PAGE_TITLE;
  }, [toolName]);
  // The node open in place of the canvas, while it is there.
  const openNodeId = useGraphStore((s) => (s.rfNodes.some((n) => n.id === s.editingNodeId) ? s.editingNodeId : null));
  const setEditingNode = useGraphStore((s) => s.setEditingNode);
  const closeNode = useCallback(() => setEditingNode(null), [setEditingNode]);
  const loadGraph = useGraphStore((s) => s.loadGraph);
  // Saving, exporting and running are about the whole document, whichever
  // level of it the canvas is showing.
  const rootGraph = useGraphStore((s) => s.rootGraph);
  const newGraph = useGraphStore((s) => s.newGraph);
  const currentFilePath = useGraphStore((s) => s.currentFilePath);
  const setCurrentFilePath = useGraphStore((s) => s.setCurrentFilePath);
  const isDirty = useGraphStore((s) => s.isDirty);
  const save = useGraphStore((s) => s.save);
  const isProject = useGraphStore((s) => s.isProject);
  const insideSubgraph = useGraphStore((s) => s.subgraphStack.length > 0);
  const takeDiskChanges = useGraphStore((s) => s.takeDiskChanges);
  const dialogs = useDialogs();

  const [showSettings, setShowSettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [view, setView] = useState<EditorView>('graph');

  // The block chosen on the GUI tab. Kept here, so that a start or end point
  // that names a block -- on its card and in its own view -- is a way to it,
  // and so that the tab comes back as it was left. Another tool opened has none chosen.
  const [guiBlock, setGuiBlock] = useState<string | null>(null);
  const opened = useGraphStore((s) => s.opened);
  useEffect(() => setGuiBlock(null), [opened]);
  const showBlock = useCallback((blockId: string) => { setGuiBlock(blockId); setView('design'); }, []);
  const openReport = useCallback(() => { notice('run', ''); setShowReport(true); }, []);
  // A node the run stopped at: its own view, on the graph.
  const showNode = useCallback((nodeId: string) => { setView('graph'); useGraphStore.getState().setEditingNode(nodeId); }, []);

  // The folder the last graph was opened from or saved to -- '' before one
  // was: the folder the server was started in. Where the file browser starts
  // when the path box holds a bare name (`browseStart`). Kept in the browser,
  // so a restart of the server does not send the person back to the folder it
  // was started in.
  const [lastFolder, setLastFolder] = useState(rememberedFolder);
  useEffect(() => {
    if (!currentFilePath) return;
    const folder = folderOf(currentFilePath);
    setLastFolder(folder);
    rememberFolder(folder);
  }, [currentFilePath]);

  // A project folder by default: a name without .json. Typing .json saves one file instead.
  const suggestedName = () => slugOf(rootGraph().metadata.name) || 'my_tool';

  /**
   * Make *graph* the document and say how it went -- what it could not hold,
   * a wire to a node that is not there, included. *file*: where it came from.
   */
  const replaceWith = (graph: Graph, ok: string, file?: { path: string; project: boolean }) => {
    const { dropped } = loadGraph(graph);
    if (file) setCurrentFilePath(file.path, file.project);
    if (dropped.length) say(`⚠ Left out ${dropped.length === 1 ? 'a wire' : `${dropped.length} wires`} to nodes that are not there: ${dropped.join(', ')}`);
    else say(ok);
  };

  /** Open the tool at *path*; throws what the server refused. */
  const openPath = async (path: string, ok = `✅ Opened ${path}`) => {
    const result = await call('openGraph', { path });
    replaceWith(result.graph, ok, { path: result.path, project: result.project });
  };

  // A link from the notebook names a project (`notebookLink.ts`): opened once, and the name taken off the address so a reload does not do it again.
  useEffect(() => {
    const asked = projectAsked(window.location.search);
    if (!asked) return;
    window.history.replaceState(null, '', window.location.pathname);
    openPath(asked).catch((error: unknown) => say(`⚠ ${error instanceof Error ? error.message : String(error)}`));
    // Once, when the page starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Whether the notebook can be reached from here (running, or in this install to start): the button is shown only then.
  const [canSwitch, setCanSwitch] = useState(false);
  useEffect(() => {
    call('product').then((who) => { setCanSwitch(who.can_switch); }, () => undefined);
  }, []);

  /** Write the tool to *path* -- where it is, without one. False where a save is going already; throws what the server refused. */
  const saving = useRef(false);
  const write = async (path?: string, as?: { replace?: boolean; name?: string }): Promise<boolean> => {
    if (saving.current) return false;
    saving.current = true;
    say('Saving…');
    try {
      const saved = await save(path, as);
      say(`✅ Saved to ${saved.path}`);
      return true;
    } catch (error) {
      say('');
      throw error;
    } finally {
      saving.current = false;
    }
  };

  /**
   * Save to *path*, where the tool is not. A tool still untitled is called what
   * it is saved as -- reopened, it should not say "Untitled tool" above a
   * folder named word_stats -- and one already at *path* is replaced only when
   * the person says so, in a click.
   */
  const writeAs = async (path: string): Promise<boolean> => {
    const name = rootGraph().metadata.name === defaultMetadata().name
      ? (path.split(/[\\/]/).filter(Boolean).pop() ?? '').replace(/\.json$/i, '') || undefined
      : undefined;
    try {
      return await write(path, { name });
    } catch (error) {
      if (!(error instanceof ApiError && error.body.taken === true)) throw error;
      const replace = await dialogs.ask({
        title: 'Replace the tool?',
        text: `A tool is already at ${path}.`,
        answers: [{ value: true, label: 'Replace', variant: 'primary' }],
      });
      return replace ? write(path, { name, replace: true }) : false;
    }
  };

  // Open and Save as go straight to the file browser: choosing a file is what
  // they are for, and a path box first -- "/path/to/my_graph" -- asked the
  // one question a newcomer cannot answer. Typing a path in the browser's own
  // box does the same. Picking is the choice: it is opened, or saved to, at once.
  const browse = <T,>(mode: 'file' | 'save', title: string, onPick: (path: string, done: (result: T) => void) => Promise<void>, none: T): Promise<T> =>
    dialogs.show<T>((done) => (
      <FileBrowserDialog
        title={title}
        mode={mode}
        projects
        extensions=".json"
        {...browseStart(mode === 'file' ? 'load' : 'save', currentFilePath ?? '', lastFolder, suggestedName())}
        onPick={(path) => onPick(path, done)}
        onClose={() => done(none)}
      />
    ));

  /** Save as: the tool where the person chooses; whether it was saved. */
  const saveAs = () => browse<boolean>('save', 'Save the tool as', async (path, done) => { if (await writeAs(path)) done(true); }, false);

  /** Save to where the tool is -- or, at no file yet, as: whether it was saved. */
  const saveTool = async (): Promise<boolean> => {
    if (!useGraphStore.getState().currentFilePath) return saveAs();
    try {
      return await write();
    } catch (error) {
      say(`❌ ${errorText(error, 'Save failed')}`);
      return false;
    }
  };

  /**
   * Whether the document may be replaced: it is, when it holds nothing unsaved
   * -- or the person saves it, or lets it go. Everything that loads a graph
   * asks first: New, Open, Reload, a drop, and pasted JSON
   * destroy unsaved work otherwise.
   */
  const mayReplace = async (): Promise<boolean> => {
    // What a panel still holds counts: a file box keeps it until it is left.
    flushPanels();
    if (!isDirty()) return true;
    const answer = await dialogs.ask<'save' | 'discard'>({
      title: `Save changes to "${rootGraph().metadata.name}"?`,
      text: 'They are lost if you discard them.',
      answers: [{ value: 'discard', label: 'Discard', variant: 'danger' }, { value: 'save', label: 'Save', variant: 'primary' }],
    });
    return answer === 'discard' || (answer === 'save' && await saveTool());
  };

  /**
   * Load a graph JSON dropped anywhere on the window.
   *
   * Registered on the window rather than on the canvas for two reasons: a file
   * dropped just outside the canvas would otherwise make the BROWSER open it,
   * navigating away and taking the unsaved graph with it -- and having to hit
   * the canvas exactly is a poor way to load a file. Palette drags are
   * untouched: this only ever reacts to a real file.
   *
   * The browser does not reveal where a dropped file lives, so the loaded graph
   * has no file path and Save will ask for one, exactly as after Paste JSON.
   */
  const dropGraphFile = async (file: File) => {
    if (!/\.json$/i.test(file.name)) {
      say(`❌ ${file.name} is not a .json graph file.`);
      return;
    }
    // A project's graph-flow.json is its wiring only: the nodes are in files beside
    // it, which a browser does not hand over.
    if (file.name === 'graph-flow.json') {
      say('❌ This is a tool\'s graph-flow.json: its nodes are in files beside it, which a browser '
        + 'does not hand over. Drop the tool\'s folder, or open it with File → Open….');
      return;
    }
    let graph: Graph;
    try {
      graph = parseGraphJson(await file.text());
    } catch (error) {
      say(`❌ ${errorText(error, `Could not read ${file.name}`)}`);
      return;
    }
    if (await mayReplace()) replaceWith(graph, `✅ Loaded ${file.name}`);
  };

  /**
   * A dropped folder: a tool, most likely, opened when the editor's server
   * finds exactly one of that name (`droppedProject`).
   */
  const dropToolFolder = async (name: string) => {
    if (!(await mayReplace())) return;
    try {
      await openPath(await droppedProject(name));
    } catch (error) {
      say(`❌ ${errorText(error, `Could not open ${name}`)}`);
    }
  };

  // The handlers below are drawn anew with every render: the window's listeners are set once and ask the latest.
  const drops = useRef({ dropToolFolder, dropGraphFile });
  drops.current = { dropToolFolder, dropGraphFile };
  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (event: DragEvent) => {
      const file = event.dataTransfer?.files?.[0];
      // A palette drag is the canvas's. A file dropped on a node or on an
      // example field is theirs, and does not arrive here: they stop it.
      if (!file) return;
      event.preventDefault();
      // One dropped into a code box arrives, and its editor has typed it in.
      if (landedInCodeField(event.target)) return;
      // Only answerable while the event lasts: afterwards the item is gone.
      if (event.dataTransfer?.items?.[0]?.webkitGetAsEntry()?.isDirectory) void drops.current.dropToolFolder(file.name);
      else void drops.current.dropGraphFile(file);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  // Add a node from a palette click: beside what is already there, and chosen
  // -- a double-click opens it. The canvas brings it into sight (`viewDue`).
  const handleAddNode = useCallback(
    (nodeType: NodeType) => {
      const { table, rfNodes } = useGraphStore.getState();
      addNode(nodeType, placement(table, rfNodes));
    },
    [addNode]
  );

  const handleNewGraph = async () => {
    if (await mayReplace()) newGraph();
  };

  const handleOpen = async () => {
    if (await mayReplace()) await browse<void>('file', 'Open a tool', async (path, done) => { await openPath(path); done(); }, undefined);
  };

  /**
   * Open the tool again from disk: for the flow, or a node's settings or
   * ports, changing outside -- a git pull, a merge. Code and prompts need no
   * such thing: they are watched (below). It is Open, of the same path.
   */
  const handleReloadProject = async () => {
    if (!currentFilePath || !(await mayReplace())) return;
    say('Reloading…');
    try {
      await openPath(currentFilePath, '✅ Reloaded from disk');
    } catch (error) {
      say(`❌ ${errorText(error, 'Reload failed')}`);
    }
  };

  const disk = useRef(new DiskChanges());
  // A project's code and prompts are files, and files get edited elsewhere:
  // in VS Code, by git, by an assistant. The folder is asked every second and
  // a half what changed, and what did comes in without a reload or a button,
  // and nothing typed here is lost (see takeDiskChanges, and the
  // node's panel, which keeps what it has not written yet on top of a change from outside). Only while the page is
  // looked at: a hidden tab has nobody to show a change to.
  useEffect(() => {
    // Not while a node is open from the inside: a change down there arrives as
    // "that whole graph changed", which is the graph being edited right now.
    if (!isProject || !currentFilePath || insideSubgraph) return;
    let alive = true;
    const look = async () => {
      if (document.hidden) return;
      try {
        // Kept whatever happens to this look: the server reports a change once.
        // With unsaved work a graph a node holds is not looked at: it could not be taken in, and Save must refuse to write over it.
        disk.current.arrived(currentFilePath, (await call('projectChanges', { path: currentFilePath, unsaved: useGraphStore.getState().isDirty() })).changes);
        if (!alive) return;
        const changes = disk.current.due(currentFilePath);
        if (!changes.length) return;
        // Named: the nodes whose change was taken -- not one gone since, or one that held it already.
        const { taken, refused } = takeDiskChanges(changes);
        if (taken.length) say(`↻ From disk: ${taken.join(', ')}`);
        // What changed on disk where there is unsaved work too: taking it
        // would replace that work, so it stays on disk (`takeDiskChanges`).
        if (refused.length) {
          say(`⚠ Changed on disk, and unsaved here: ${refused.join(', ')}. What is here is kept: `
            + 'Save writes it over the file; File ▸ Reload from disk takes the file instead.');
        }
      } catch {
        // Half-written by the other editor, most likely: the next look gets it.
      }
    };
    const timer = window.setInterval(look, 1500);
    return () => { alive = false; window.clearInterval(timer); };
  }, [isProject, currentFilePath, insideSubgraph, takeDiskChanges]);

  // Ctrl/Cmd+S, because the only other way to save is a trip to the toolbar,
  // and Ctrl/Cmd+Z / Shift+Z / Y for undo and redo.
  const saveNow = useRef(saveTool);
  saveNow.current = saveTool;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();

      if (key === 's') {
        event.preventDefault();
        void saveNow.current();
        return;
      }

      // While the caret is in a field, Ctrl+Z belongs to that field's own text
      // history -- taking it would undo a graph change the user cannot see
      // instead of the word they just typed. A box ticked, a radio, a slider or
      // a colour has no text of its own: there it is the graph's.
      const target = event.target as HTMLElement | null;
      const typing = !!target && (target.isContentEditable
        || !!target.matches?.('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color])'));
      if (typing) return;
      // With a dialog open the keys are the dialog's: Ctrl+Z on its dropdown must not undo the graph behind it.
      if (document.querySelector('[role="dialog"]')) return;

      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        useGraphStore.getState().undo();
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        useGraphStore.getState().redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <ReactFlowProvider>
      {/* Clipped, not hidden: a box that hides its overflow can still be
          scrolled, and focus moving to a control past the right edge slid
          the whole page sideways. What does not fit scrolls where it is. */}
      <div className="flex flex-col h-screen overflow-clip" style={{ background: SUNKEN }}>
        <Toolbar
          onNewGraph={() => { void handleNewGraph(); }}
          onSave={() => { void saveTool(); }}
          onSaveAs={() => { void saveAs(); }}
          onReloadProject={() => { void handleReloadProject(); }}
          onLoad={() => { void handleOpen(); }}
          onInjectJson={() => {
            void dialogs.show<void>((done) => (
              <JsonDialog
                graph={rootGraph()}
                onLoad={async (graph) => {
                  if (!(await mayReplace())) return false;
                  replaceWith(graph, '✅ Loaded the pasted graph');
                  return true;
                }}
                onClose={done}
              />
            ));
          }}
          onOpenSettings={() => setShowSettings(true)}
          onOpenHelp={() => setShowHelp(true)}
          onOpenNotebook={isProject && currentFilePath && canSwitch ? () => { switchTab(async () => (await call('switchProduct', { path: currentFilePath })).url).catch((error: unknown) => say(`⚠ ${error instanceof Error ? error.message : String(error)}`)); } : undefined}
          onOpenReport={openReport}
          view={view}
          // The tab of the view one is already in is also the way out of a node that is open in it.
          onViewChange={(next) => { if (next === view && next === 'graph') closeNode(); setView(next); }}
        />

        {/* Both views stay mounted: the graph keeps its ReactFlow viewport, and
            switching back does not reset the canvas or lose a selection. A node
            opened takes the canvas's place, hidden and not unmounted for the
            same reason. */}
        <ShowBlock.Provider value={showBlock}>
        <div className="flex flex-1 min-h-0 overflow-hidden" style={{ display: view === 'graph' ? 'flex' : 'none' }}>
          <div className="flex flex-1 min-w-0 min-h-0" style={{ display: openNodeId ? 'none' : 'flex' }}>
            <Sidebar onAddNode={handleAddNode} />
            <div className="flex flex-col flex-1 min-w-0">
              <GraphCanvas active={view === 'graph' && !openNodeId} />
              <ChangeBar onOpenSettings={() => setShowSettings(true)} />
            </div>
          </div>
          {openNodeId && <NodeView key={openNodeId} nodeId={openNodeId} onClose={closeNode} />}
        </div>
        </ShowBlock.Provider>
        {/* The GUI is the top graph's: inside a node's graph there is none to
            build or try, and these would act on the graph in there. */}
        {view === 'design' && <TopGraphOnly><DesignerTab selectedId={guiBlock} onSelect={setGuiBlock} /></TopGraphOnly>}
        {view === 'app' && <TopGraphOnly><ApplicationView onShowNode={showNode} /></TopGraphOnly>}

        {showSettings && <SettingsDialog onClose={() => setShowSettings(false)} />}
        {showHelp && <HelpDialog onClose={() => setShowHelp(false)} />}
        {showReport && <RunReportDialog onClose={() => setShowReport(false)} onShowNode={showNode} />}
        {dialogs.dialogs}
        <Notices low={view === 'app'} />
      </div>
    </ReactFlowProvider>
  );
}
