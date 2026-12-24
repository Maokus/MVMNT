import React from 'react';
import { LuHouse } from 'react-icons/lu';

interface AppErrorBoundaryState {
    error: Error | null;
}

export class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, AppErrorBoundaryState> {
    state: AppErrorBoundaryState = { error: null };

    static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
        return { error };
    }

    componentDidCatch(error: Error, info: React.ErrorInfo): void {
        console.error('[App] unexpected render error', error, info);
    }

    render() {
        if (!this.state.error) return this.props.children;
        return (
            <main className="flex min-h-screen flex-col items-center justify-center bg-neutral-950 px-6 text-neutral-100">
                <div className="w-full max-w-xl rounded-lg border border-red-900 bg-neutral-900 p-6">
                    <h1 className="m-0 text-xl font-semibold">MVMNT hit an unexpected error</h1>
                    <p className="mt-3 text-sm text-neutral-300">
                        The editor stopped before it could finish loading. Your last saved project is still on disk.
                    </p>
                    <pre className="mt-4 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-neutral-950 p-3 text-xs text-red-200">
                        {this.state.error.message}
                    </pre>
                    <div className="mt-5 flex flex-wrap gap-3">
                        <button
                            type="button"
                            className="rounded bg-neutral-700 px-4 py-2 text-sm hover:bg-neutral-600"
                            onClick={() => window.location.reload()}
                        >
                            Reload
                        </button>
                        <a
                            className="inline-flex items-center gap-2 rounded bg-neutral-800 px-4 py-2 text-sm no-underline hover:bg-neutral-700"
                            href="/"
                        >
                            <LuHouse size={16} aria-hidden="true" />
                            Back to home
                        </a>
                    </div>
                </div>
            </main>
        );
    }
}
