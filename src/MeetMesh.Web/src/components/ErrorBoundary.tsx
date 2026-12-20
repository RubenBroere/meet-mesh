import { Component, type ErrorInfo, type ReactNode } from 'react';
import { SectionCard } from './ui/SectionCard';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, errorMessage: null };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected UI error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('MeetMesh UI ErrorBoundary caught an error:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="flex min-h-screen items-center justify-center bg-canvas p-6 text-ink-primary"
        >
          <SectionCard
            topAccent="danger"
            className="w-full max-w-[400px]"
            bodyClassName="space-y-3 p-6 text-center"
          >
            <h1 className="text-[15px] leading-[22px] font-bold text-ink-primary">
              Something went wrong
            </h1>
            <p className="text-[13px] text-conflict-ink">{this.state.errorMessage}</p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="btn btn-primary"
              >
                Reload MeetMesh
              </button>
            </div>
          </SectionCard>
        </div>
      );
    }

    return this.props.children;
  }
}
