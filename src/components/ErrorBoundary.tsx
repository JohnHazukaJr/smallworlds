import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logAppError } from '../errors';
import { Button, toast } from '../ui/kit';

interface Props {
  /** Changing this clears the error, e.g. when the screen changes. */
  resetKey: string;
  onHome: () => void;
  /** Shown in place of the message, for a part of a page that has something else to show. */
  fallback?: ReactNode;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * A screen that crashes shows a way out instead of a blank page. Nothing is deleted. The technical
 * message is not shown; it can be copied for a bug report.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logAppError(error, `render ${info.componentStack?.split('\n')[1]?.trim() ?? ''}`);
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  private copyDetails = () => {
    const e = this.state.error;
    const text = e ? `${e.name}: ${e.message}\n${e.stack ?? ''}` : '';
    void navigator.clipboard?.writeText(text).then(() => toast('Details copied.'), () => toast('Could not copy the details.'));
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <div role="alert" className="flex flex-col gap-4 max-w-lg px-6 py-12">
        <h1 className="m-0 font-display font-normal text-2xl text-fg">Something went wrong on this page.</h1>
        <p className="m-0 text-base text-fg-muted">Your worlds are saved; nothing was lost. Go back to your worlds, or reload the app.</p>
        <div className="flex flex-wrap gap-3">
          <Button variant="primary" onClick={() => { this.setState({ error: null }); this.props.onHome(); }}>Back to your worlds</Button>
          <Button onClick={() => window.location.reload()}>Reload</Button>
          <Button variant="quiet" onClick={this.copyDetails}>Copy details for a bug report</Button>
        </div>
      </div>
    );
  }
}
