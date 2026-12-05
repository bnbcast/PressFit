import { Component, type ErrorInfo, type ReactNode } from 'react';
import { deleteAllLocalBrowserData } from '../utils/sessionStorage';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('PressDocumentFit ErrorBoundary caught:', error, info);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleResetAndReload = async () => {
    await deleteAllLocalBrowserData();
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F7F8FA] p-6 text-[#111827]">
          <div className="w-full max-w-md rounded-xl border border-[#E4E7EC] bg-white p-6 shadow-xs">
            <h1 className="font-display text-lg font-bold text-[#111827]">
              Something interrupted the workspace
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-[#4B5563]">
              {this.state.message}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={this.handleReload}
                className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
              >
                Reload App
              </button>
              <button
                type="button"
                onClick={() => void this.handleResetAndReload()}
                className="rounded-lg border border-[#E4E7EC] bg-white px-4 py-2 text-xs font-medium text-[#374151] hover:bg-[#F7F8FA]"
              >
                Reset Local Session &amp; Reload
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
