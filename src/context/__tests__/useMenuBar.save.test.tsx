import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const exportScene = vi.fn();
const importScene = vi.fn();

vi.mock('@persistence/index', () => ({
    exportScene: (...args: unknown[]) => exportScene(...args),
    importScene: (...args: unknown[]) => importScene(...args),
}));
vi.mock('@persistence/local-file-store', () => ({
    LocalFileStore: { save: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock('@app/analytics', () => ({
    analytics: { capture: vi.fn().mockResolvedValue(undefined) },
}));

import { useMenuBar } from '../useMenuBar';
import { useDocumentSaveStatusStore } from '@state/documentSaveStatusStore';
import { analytics } from '@app/analytics';

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

function exported(byte = 1) {
    return {
        ok: true,
        mode: 'zip-package',
        envelope: {},
        zip: new Uint8Array([byte]),
        digest: `${byte}`,
        warnings: [],
    };
}

describe('useMenuBar document save queue', () => {
    beforeEach(() => {
        exportScene.mockReset();
        importScene.mockReset();
        vi.mocked(analytics.capture).mockClear();
        useDocumentSaveStatusStore.setState({ successfulSave: null });
        Object.defineProperty(window, 'mvmntDesktop', {
            configurable: true,
            value: {
                documents: {
                    getState: vi.fn().mockResolvedValue({ status: 'saved', displayName: 'Scene.mvt' }),
                    acceptOpen: vi.fn().mockResolvedValue(undefined),
                    chooseSaveAs: vi.fn().mockResolvedValue({
                        status: 'selected',
                        selectionId: 'selection',
                        displayName: 'Scene.mvt',
                    }),
                    beginSave: vi.fn().mockResolvedValue({ status: 'ready', sessionId: 'save-session' }),
                    writeSaveChunk: vi.fn().mockResolvedValue(undefined),
                    completeSave: vi.fn().mockResolvedValue({ status: 'saved' }),
                    abortSave: vi.fn().mockResolvedValue(undefined),
                },
            },
        });
    });

    it('coalesces repeat saves into one trailing snapshot and cleans only matching revisions', async () => {
        const first = deferred<ReturnType<typeof exported>>();
        exportScene.mockReturnValueOnce(first.promise).mockResolvedValueOnce(exported(2));
        let revision = 0;
        const markSaveCleanIfRevision = vi.fn((savedRevision: number) => savedRevision === revision);
        const { result } = renderHook(() =>
            useMenuBar({
                visualizer: null,
                sceneName: 'Scene',
                onSceneNameChange: vi.fn(),
                isDirty: true,
                markSaveClean: vi.fn(),
                captureSaveRevision: () => revision,
                markSaveCleanIfRevision,
                markDirty: vi.fn(),
                requestUnsavedChangesDecision: vi.fn(),
            })
        );

        let firstSave!: Promise<boolean>;
        let queuedSave!: Promise<boolean>;
        act(() => {
            firstSave = result.current.saveProject();
        });
        await waitFor(() => expect(exportScene).toHaveBeenCalledTimes(1));
        expect(useDocumentSaveStatusStore.getState().successfulSave).toBeNull();
        revision = 1;
        act(() => {
            queuedSave = result.current.saveProject();
        });
        first.resolve(exported());

        await expect(firstSave).resolves.toBe(true);
        await expect(queuedSave).resolves.toBe(true);
        expect(exportScene).toHaveBeenCalledTimes(2);
        expect(exportScene).toHaveBeenNthCalledWith(1, 'Scene', expect.objectContaining({ embedPlugins: true }));
        expect(exportScene).toHaveBeenNthCalledWith(2, 'Scene', expect.objectContaining({ embedPlugins: true }));
        expect(markSaveCleanIfRevision).toHaveBeenNthCalledWith(1, 0);
        expect(markSaveCleanIfRevision).toHaveBeenNthCalledWith(2, 1);
        expect(useDocumentSaveStatusStore.getState().successfulSave).toEqual({ revision: 1 });
    });

    it.each(['canceled', 'error'])('does not publish successful saves when the native write is %s', async (status) => {
        exportScene.mockResolvedValue(exported());
        vi.mocked(window.mvmntDesktop!.documents.completeSave).mockResolvedValue({ status } as never);
        const { result } = renderHook(() =>
            useMenuBar({
                visualizer: null,
                sceneName: 'Scene',
                onSceneNameChange: vi.fn(),
                isDirty: true,
                markSaveClean: vi.fn(),
                captureSaveRevision: () => 1,
                markSaveCleanIfRevision: vi.fn(),
                markDirty: vi.fn(),
                requestUnsavedChangesDecision: vi.fn(),
            })
        );
        await expect(result.current.saveProject()).resolves.toBe(false);
        expect(useDocumentSaveStatusStore.getState().successfulSave).toBeNull();
        if (status === 'canceled') expect(analytics.capture).not.toHaveBeenCalled();
        else
            expect(analytics.capture).toHaveBeenCalledWith('document_operation_failed', {
                operation: 'save',
                failure_category: 'save',
            });
    });

    it('reports Save As when a document has no saved native path', async () => {
        exportScene.mockResolvedValue(exported());
        vi.mocked(window.mvmntDesktop!.documents.getState).mockResolvedValue({ status: 'unsaved' } as never);
        const { result } = renderHook(() =>
            useMenuBar({
                visualizer: null,
                sceneName: 'Scene',
                onSceneNameChange: vi.fn(),
                isDirty: true,
                markSaveClean: vi.fn(),
                captureSaveRevision: () => 1,
                markSaveCleanIfRevision: vi.fn(() => true),
                markDirty: vi.fn(),
                requestUnsavedChangesDecision: vi.fn(),
            })
        );

        await expect(result.current.saveProject()).resolves.toBe(true);
        expect(exportScene).toHaveBeenCalledWith('Scene', expect.objectContaining({ embedPlugins: true }));
        expect(analytics.capture).toHaveBeenCalledWith('document_saved', { save_mode: 'save_as' });
    });

    it('preserves an explicit plugin opt-out when Save As is queued behind a save', async () => {
        const first = deferred<ReturnType<typeof exported>>();
        exportScene.mockReturnValueOnce(first.promise).mockResolvedValueOnce(exported(2));
        const { result } = renderHook(() =>
            useMenuBar({
                visualizer: null,
                sceneName: 'Scene',
                onSceneNameChange: vi.fn(),
                isDirty: true,
                markSaveClean: vi.fn(),
                captureSaveRevision: () => 1,
                markSaveCleanIfRevision: vi.fn(() => true),
                markDirty: vi.fn(),
                requestUnsavedChangesDecision: vi.fn(),
            })
        );

        const save = result.current.saveProject();
        const saveAs = result.current.saveProject(true, { embedPlugins: false });
        first.resolve(exported());

        await expect(Promise.all([save, saveAs])).resolves.toEqual([true, true]);
        expect(exportScene).toHaveBeenNthCalledWith(2, 'Scene', expect.objectContaining({ embedPlugins: false }));
    });

    it('labels an OS open by its actual source after import succeeds', async () => {
        importScene.mockResolvedValue({ ok: true });
        const { result } = renderHook(() =>
            useMenuBar({
                visualizer: null,
                sceneName: 'Scene',
                onSceneNameChange: vi.fn(),
                isDirty: false,
                markSaveClean: vi.fn(),
                captureSaveRevision: () => 1,
                markSaveCleanIfRevision: vi.fn(() => true),
                markDirty: vi.fn(),
                requestUnsavedChangesDecision: vi.fn(),
            })
        );

        await act(async () => {
            await result.current.openDesktopFile(
                { kind: 'project', bytes: new Uint8Array([1]), displayName: 'Scene.mvt', canceled: false } as never,
                'os_open'
            );
        });
        expect(analytics.capture).toHaveBeenCalledWith('document_opened', { source: 'os_open' });
    });
});
