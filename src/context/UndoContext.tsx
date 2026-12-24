import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPatchUndoController } from '@persistence/index';
import { useTimelineStore } from '@state/timelineStore';
import { isTextEditingTarget, useGlobalShortcut } from './shortcuts/shortcutRegistry';

interface UndoContextValue {
    canUndo: boolean;
    canRedo: boolean;
    undo: () => void;
    redo: () => void;
    reset: () => void;
    enabled: boolean;
}

const UndoContext = createContext<UndoContextValue | undefined>(undefined);

export const UndoProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const controllerRef = useRef<ReturnType<typeof createPatchUndoController> | null>(null);
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);

    useEffect(() => {
        const controller = createPatchUndoController(useTimelineStore, {
            maxDepth: 50,
            onAvailabilityChange: (undoAvailable, redoAvailable) => {
                if (!controllerRef.current) return;
                setCanUndo(undoAvailable);
                setCanRedo(redoAvailable);
            },
        });
        controllerRef.current = controller;
        return () => {
            controllerRef.current = null;
            controller.dispose();
        };
    }, []);

    const applyHistory = useCallback((action: 'undo' | 'redo') => {
        const controller = controllerRef.current;
        if (!controller || (action === 'undo' ? !controller.canUndo() : !controller.canRedo())) return false;
        controller[action]();
        window.dispatchEvent(new CustomEvent('mvmnt-undo-applied'));
        return true;
    }, []);
    const reset = useCallback(() => controllerRef.current?.reset(), []);

    useGlobalShortcut({
        id: 'undo.history',
        domain: 'undo',
        matches: (event) =>
            (event.metaKey || event.ctrlKey) &&
            !isTextEditingTarget(event.target) &&
            ['z', 'y'].includes(event.key.toLowerCase()),
        handle: (event) => {
            const redo = event.key.toLowerCase() === 'y' || event.shiftKey;
            if (!applyHistory(redo ? 'redo' : 'undo')) return false;
            event.preventDefault();
            return true;
        },
    });

    const value: UndoContextValue = useMemo(
        () => ({
            canUndo,
            canRedo,
            undo: () => applyHistory('undo'),
            redo: () => applyHistory('redo'),
            reset,
            enabled: true,
        }),
        [applyHistory, canUndo, canRedo, reset]
    );

    return <UndoContext.Provider value={value}>{children}</UndoContext.Provider>;
};

export function useUndo() {
    const ctx = useContext(UndoContext);
    if (!ctx) throw new Error('useUndo must be used within UndoProvider');
    return ctx;
}
