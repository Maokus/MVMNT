import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useExportJobStore } from '@export/jobs';
import ExportProgressOverlay from '../ExportProgressOverlay';

const activeJob = {
    id: 'export-1',
    kind: 'video',
    status: 'rendering',
    progress: 42,
    text: 'Rendering frame 42',
    snapshot: { sceneName: 'Test scene', settings: {}, createdAt: '', sceneElementCount: 0, trackCount: 0 },
    logs: [],
} as any;

afterEach(() => {
    act(() => useExportJobStore.setState({ jobs: [] }));
});

describe('ExportProgressOverlay', () => {
    it('collapses active exports instead of closing them and can expand again', () => {
        act(() => useExportJobStore.setState({ jobs: [activeJob] }));
        const onClose = vi.fn();
        const onCancel = vi.fn();

        render(
            <ExportProgressOverlay
                progress={42}
                text="Rendering frame 42"
                kind="video"
                onClose={onClose}
                onCancel={onCancel}
            />
        );

        fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));

        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Expand' })).toHaveAttribute('aria-expanded', 'false');
        expect(screen.getByRole('progressbar', { name: 'Export progress' })).toHaveAttribute('aria-valuenow', '42');
        expect(screen.getByText('Rendering frame 42')).not.toBeVisible();
        expect(screen.getByText('Test scene')).not.toBeVisible();
        expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Close export progress' })).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Expand' }));

        expect(screen.getByRole('button', { name: 'Collapse' })).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByText('Rendering frame 42')).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onCancel).toHaveBeenCalledExactlyOnceWith(activeJob.id);
    });

    it('keeps completed exports dismissible when collapsed', () => {
        const onClose = vi.fn();
        render(<ExportProgressOverlay progress={100} text="Export complete" kind="video" onClose={onClose} />);

        expect(screen.getByRole('button', { name: 'Close export progress' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Collapse' }));

        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Expand' })).toBeVisible();

        fireEvent.click(screen.getByRole('button', { name: 'Close export progress' }));

        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('targets the current render even when newer jobs fill the visible list', () => {
        const onCancel = vi.fn();
        const finishedJobs = Array.from({ length: 4 }, (_, index) => ({
            ...activeJob,
            id: `completed-${index}`,
            status: 'completed',
        }));
        act(() => useExportJobStore.setState({ jobs: [...finishedJobs, activeJob] }));
        render(<ExportProgressOverlay progress={42} text="Rendering" onClose={vi.fn()} onCancel={onCancel} />);

        expect(screen.queryByRole('button', { name: 'Close export progress' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onCancel).toHaveBeenCalledExactlyOnceWith(activeJob.id);
    });

    it('shows the recorded failure reason for a failed job', () => {
        act(() =>
            useExportJobStore.setState({
                jobs: [{ ...activeJob, status: 'failed', error: 'Video encoder is unavailable.' }],
            })
        );

        render(<ExportProgressOverlay progress={0} text="Export failed" onClose={vi.fn()} />);

        expect(screen.getByText('Video encoder is unavailable.')).toBeInTheDocument();
    });
});
