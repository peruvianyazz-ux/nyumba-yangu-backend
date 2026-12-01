import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering issue occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Maze UI ErrorBoundary caught error:', error, info.componentStack);
  }

  handleReload = (): void => {
    this.setState({ hasError: false, message: '' });
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen w-full flex items-center justify-center p-4 bg-gradient-to-br from-amber-100 via-slate-50 to-sky-100 text-slate-900">
        <div className="w-full max-w-md rounded-2xl border border-white/70 bg-white/90 backdrop-blur-xl shadow-xl p-6 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-500 to-emerald-600 text-white font-bold text-xl flex items-center justify-center shadow-md">
            M
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-slate-900">Something interrupted the screen</h1>
            <p className="text-sm text-slate-600">
              Your cached household and shop records remain safe on this device.
            </p>
            {this.state.message && (
              <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 break-words">
                {this.state.message}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={this.handleReload}
            className="w-full rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold py-2.5 px-4 text-sm transition-colors cursor-pointer"
          >
            Reload Maze
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
