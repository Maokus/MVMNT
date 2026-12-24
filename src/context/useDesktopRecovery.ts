import { useEffect, useRef } from 'react';
import { LocalSaveService } from '@persistence/local-save-service';
import { useDocumentRevisionStore } from '@state/documentRevisionStore';
import { flushProjectTime } from '@state/projectTimeTracker';
import { useTimelineStore } from '@state/timelineStore';

export function useDesktopRecovery(isDirty: boolean, sceneName: string): void {
    const recovery = useRef({ saving: false, savedRevision: -1 });
    useEffect(() => {
        if (!window.mvmntDesktop || !isDirty) return;
        localStorage.setItem('mvmnt.desktop.recovery-state', 'dirty');
        const state = recovery.current;
        let disposed = false;
        let followUp: number | undefined;
        const saveRecovery = async () => {
            const document = useDocumentRevisionStore.getState();
            const revision = document.captureRevision();
            if (disposed || state.saving || revision === state.savedRevision || revision === document.cleanRevision)
                return;
            state.saving = true;
            try {
                flushProjectTime();
                const result = await LocalSaveService.saveCurrentFile(sceneName);
                if (result.ok) state.savedRevision = revision;
            } catch (error) {
                console.warn('[Desktop recovery] Could not save the current project', error);
            } finally {
                state.saving = false;
                if (!disposed && useDocumentRevisionStore.getState().captureRevision() !== revision) {
                    window.clearTimeout(followUp);
                    followUp = window.setTimeout(() => void saveRecovery(), 0);
                }
            }
        };
        const initial = window.setTimeout(() => void saveRecovery(), 5_000);
        const recurring = window.setInterval(() => void saveRecovery(), 30_000);
        const unsubscribe = useTimelineStore.subscribe((next, previous) => {
            if (previous.transport.isPlaying && !next.transport.isPlaying) void saveRecovery();
        });
        return () => {
            disposed = true;
            window.clearTimeout(initial);
            window.clearTimeout(followUp);
            window.clearInterval(recurring);
            unsubscribe();
        };
    }, [isDirty, sceneName]);
}
