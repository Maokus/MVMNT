import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LocalSaveService } from '@persistence/local-save-service';
import { useDocumentRevisionStore } from '@state/documentRevisionStore';
import { useTimelineStore } from '@state/timelineStore';
import { useDesktopRecovery } from '../useDesktopRecovery';

vi.mock('@persistence/local-save-service', () => ({
    LocalSaveService: { saveCurrentFile: vi.fn().mockResolvedValue({ ok: true }) },
}));

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    localStorage.removeItem('mvmnt.desktop.recovery-state');
    useDocumentRevisionStore.getState().reset();
    useTimelineStore.setState((state) => ({ transport: { ...state.transport, isPlaying: false } }));
});

it('saves during playback, keeps a fixed schedule across edits, and catches up on pause', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('mvmntDesktop', {});
    useDocumentRevisionStore.getState().markDirty();
    const setPlaying = (isPlaying: boolean) =>
        useTimelineStore.setState((state) => ({ transport: { ...state.transport, isPlaying } }));
    setPlaying(true);
    const { rerender, unmount } = renderHook(() => {
        const revision = useDocumentRevisionStore((state) => state.revision);
        useDesktopRecovery(revision > 0, 'Project');
    });
    const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const edit = () =>
        act(() => {
            useDocumentRevisionStore.getState().markDirty();
        });

    await advance(4000);
    edit();
    rerender();
    await advance(1000);
    expect(LocalSaveService.saveCurrentFile).toHaveBeenCalledTimes(1);

    edit();
    await advance(25_000);
    expect(LocalSaveService.saveCurrentFile).toHaveBeenCalledTimes(2);

    edit();
    await act(async () => setPlaying(false));
    expect(LocalSaveService.saveCurrentFile).toHaveBeenCalledTimes(3);
    expect(LocalSaveService.saveCurrentFile).toHaveBeenLastCalledWith('Project');

    unmount();
    await advance(60_000);
    expect(LocalSaveService.saveCurrentFile).toHaveBeenCalledTimes(3);
});
