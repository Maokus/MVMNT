import { act, renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { PropsWithChildren } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTimelineStore } from '@state/timelineStore';
import { beginProjectLoadDiagnostics } from '@utils/projectLoadDiagnostics';
import { useWorkspacePerformanceAnalytics } from '../analytics/workspace-performance';

const analytics = vi.hoisted(() => ({
    initialize: vi.fn().mockResolvedValue(true),
    getConsent: vi.fn(),
    capture: vi.fn(),
    captureMilestone: vi.fn(),
}));

vi.mock('../analytics', () => ({ analytics }));
vi.mock('../useAnalyticsConsent', () => ({ useAnalyticsConsent: analytics.getConsent }));

function Workspace({ children }: PropsWithChildren) {
    return <MemoryRouter initialEntries={['/workspace']}>{children}</MemoryRouter>;
}

afterEach(() => {
    useTimelineStore.getState().pause();
    vi.useRealTimers();
    vi.clearAllMocks();
});

it('sends only new successful opens and one uninterrupted playback sample after consent', async () => {
    vi.useFakeTimers({
        toFake: [
            'requestAnimationFrame',
            'cancelAnimationFrame',
            'setTimeout',
            'clearTimeout',
            'setInterval',
            'clearInterval',
            'performance',
        ],
    });
    analytics.getConsent.mockReturnValue('denied');
    const hook = renderHook(() => useWorkspacePerformanceAnalytics(), { wrapper: Workspace });

    const earlierLoad = beginProjectLoadDiagnostics(() => ({}));
    vi.advanceTimersByTime(150);
    earlierLoad.finish(true);
    expect(analytics.capture).not.toHaveBeenCalled();
    expect(analytics.initialize).not.toHaveBeenCalled();

    analytics.getConsent.mockReturnValue('granted');
    hook.rerender();
    await act(async () => {});
    expect(analytics.capture).not.toHaveBeenCalled();

    const failedLoad = beginProjectLoadDiagnostics(() => ({}));
    failedLoad.finish(false);
    const successfulLoad = beginProjectLoadDiagnostics(() => ({}));
    vi.advanceTimersByTime(237);
    successfulLoad.finish(true);
    successfulLoad.stop();
    expect(analytics.capture).toHaveBeenCalledExactlyOnceWith('project_open_performance', { editor_ready_ms: 250 });

    const setPlaying = (isPlaying: boolean) =>
        act(() => {
            useTimelineStore.setState((timeline) => ({ transport: { ...timeline.transport, isPlaying } }));
        });
    setPlaying(true);
    act(() => vi.advanceTimersByTime(3000));
    setPlaying(false);
    expect(analytics.captureMilestone).not.toHaveBeenCalled();

    setPlaying(true);
    act(() => vi.advanceTimersByTime(5100));
    expect(analytics.captureMilestone).toHaveBeenCalledExactlyOnceWith('playback_performance', {
        ui_fps: 63,
        frame_interval_p95_ms: 16,
    });
    setPlaying(false);
    setPlaying(true);
    act(() => vi.advanceTimersByTime(5100));
    expect(analytics.captureMilestone).toHaveBeenCalledOnce();
    hook.unmount();
});
