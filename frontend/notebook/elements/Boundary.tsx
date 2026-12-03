import { Component, type ReactNode } from 'react';

/**
 * A part of the notebook that cannot take the rest down with it: a render that throws would otherwise leave a white page, and what was typed
 * and not yet saved gone with it. Round what a step made (a code step may hand on anything), round the page and round what is under it, so the
 * bar on top stays, with Undo and Save. It says `what` failed in the place of the part, and draws again when the value changes.
 */
export default class Boundary extends Component<{ children?: ReactNode; value?: unknown; what?: string }, { failed: string | null; seen: unknown }> {
  state = { failed: null as string | null, seen: this.props.value };

  static getDerivedStateFromError(error: unknown): { failed: string } {
    return { failed: error instanceof Error ? error.message : String(error) };
  }

  static getDerivedStateFromProps(props: { value?: unknown }, state: { failed: string | null; seen: unknown }): { failed: string | null; seen: unknown } | null {
    return props.value === state.seen ? null : { failed: null, seen: props.value };
  }

  render(): ReactNode {
    return this.state.failed === null
      ? this.props.children
      : <div className="nb-out msg failed" role="alert" style={{ minHeight: 0 }}>{this.props.what ?? 'This result could not be shown'}: {this.state.failed}</div>;
  }
}
