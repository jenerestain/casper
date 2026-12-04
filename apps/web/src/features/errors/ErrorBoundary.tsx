import { Component, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { ERROR_CATALOG } from '../../lib/errorCatalog';
import { viewForError } from '../../lib/errorMap';
import { ErrorPage } from './ErrorScreen';

interface Props {
  children: ReactNode;
  /** which island crashed; shown in Details and logged */
  name?: string;
  onError?: (error: unknown, info: ErrorInfo) => void;
}

/** Catches render errors of an island and shows the shared error screen instead of a blank page. */
export class ErrorBoundary extends Component<Props, { error: unknown; failed: boolean; retries: number }> {
  state = { error: null as unknown, failed: false, retries: 0 };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('Unknown render error'), failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`[casper] ${this.props.name ?? 'app'} crashed`, error, info.componentStack);
    this.props.onError?.(error, info);
  }

  private reset = () => {
    // second failure: a full reload is the honest retry
    if (this.state.retries >= 1) location.reload();
    else this.setState((s) => ({ error: null, failed: false, retries: s.retries + 1 }));
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const base = viewForError(this.state.error);
    const view = { ...ERROR_CATALOG.unknown, ...base, details: [this.props.name && `screen: ${this.props.name}`, base.details].filter(Boolean).join('\n') };
    return <ErrorPage view={view} onRetry={this.reset} />;
  }
}

/** Wrap an island's default export so a crash shows the error screen, not a blank page. */
export function withErrorBoundary<P extends object>(name: string, Inner: ComponentType<P>) {
  return function Guarded(props: P) {
    return (
      <ErrorBoundary name={name}>
        <Inner {...(props as P & React.JSX.IntrinsicAttributes)} />
      </ErrorBoundary>
    );
  };
}
