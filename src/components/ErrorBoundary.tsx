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
      <div className="min-h-screen w-full flex items-center justify-center p-4 bg-[#F8F8F8] dark:bg-black text-[#141414] dark:text-white">
        <div className="w-full max-w-md rounded-[20px] border border-[#E5E5E7] dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] p-6 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-[#141414] dark:bg-white text-white dark:text-black font-bold text-xl flex items-center justify-center">
            M
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-[#141414] dark:text-white">Something interrupted the screen</h1>
            <p className="text-sm text-[#7A7A7E] dark:text-[#B4B4BA]">
              Your cached household and shop records remain safe on this device.
            </p>
            {this.state.message && (
              <p className="text-xs text-[#BE123C] dark:text-[#FDA4AF] bg-[#FFE4E6] dark:bg-[#4C0519] border border-[#FECDD3] dark:border-[#881337] rounded-xl px-3 py-2 break-words">
                {this.state.message}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={this.handleReload}
            className="w-full rounded-xl bg-[#141414] dark:bg-white hover:opacity-90 text-white dark:text-black font-semibold py-2.5 px-4 text-sm transition-opacity cursor-pointer"
          >
            Reload Maze
          </button>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
