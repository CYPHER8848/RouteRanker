import {Component, type ReactNode} from 'react';
import {RefreshCw, TriangleAlert} from 'lucide-react';

/** Recover from an unexpected render error or an expired application asset. */
export default class WorkspaceBoundary extends Component<{children: ReactNode}, {failed: boolean}> {
  state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="workspace-recovery" role="alert">
      <TriangleAlert size={28} aria-hidden="true"/>
      <h1>This workspace could not open</h1>
      <p>Reload to get the latest application files. Saved planning records are retained.</p>
      <p className="caption">Unsaved changes may need to be entered again.</p>
      <button type="button" onClick={() => window.location.reload()}>
        <RefreshCw size={16} aria-hidden="true"/> Reload workspace
      </button>
    </main>;
  }
}
