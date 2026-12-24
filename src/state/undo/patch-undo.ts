import { dispatchSceneCommand, registerSceneCommandCommitListener, type SceneCommandPatch } from '@state/scene';
import type { SceneCommandTelemetryEvent } from '@state/scene';
import {
    registerTimelineCommandCommitListener,
    type TimelineCommandTelemetryEvent,
} from '@state/timeline/timelineTelemetry';
import type { TimelineCommandPatch } from '@state/timeline/patches';
import { applyTimelinePatchActions } from '@state/timeline/patches';
import { useTimelineStore } from '@state/timelineStore';
import { createSceneSnapshot, useSceneStore } from '@state/sceneStore';
import { markDocumentChanged, runWithoutDocumentRevision } from '@state/documentRevisionStore';
import {
    createTimelineStoreSnapshot,
    restoreTimelineStoreSnapshot,
    type TimelineStoreSnapshot,
} from '@state/timeline/persistenceAdapter';
import { useSceneMetadataStore } from '@state/sceneMetadataStore';
import { useVisualAssetRegistryStore } from '@state/visualAssetRegistryStore';

export interface UndoController {
    canUndo(): boolean;
    canRedo(): boolean;
    undo(): void;
    redo(): void;
    reset(): void;
}

export interface CreatePatchUndoOptions {
    maxDepth?: number;
    onAvailabilityChange?: (canUndo: boolean, canRedo: boolean) => void;
}

interface UndoStackEntry {
    scene?: SceneCommandPatch;
    timeline?: TimelineCommandPatch;
    source?: string;
    timestamp: number;
    mergeKey?: string;
    transient: boolean;
    event?: SceneCommandTelemetryEvent;
    timelineEvent?: TimelineCommandTelemetryEvent;
}

class PatchUndoController implements UndoController {
    private stack: UndoStackEntry[] = [];
    private index: number = -1;
    private readonly maxDepth: number;
    private readonly onAvailabilityChange?: CreatePatchUndoOptions['onAvailabilityChange'];
    private restoring = false;
    private unsubscribeScene?: () => void;
    private unsubscribeTimeline?: () => void;

    constructor(options: CreatePatchUndoOptions = {}) {
        this.maxDepth = Math.max(1, Math.min(options.maxDepth ?? 100, 200));
        this.onAvailabilityChange = options.onAvailabilityChange;
        this.unsubscribeScene = registerSceneCommandCommitListener((event) => this.onSceneCommand(event));
        this.unsubscribeTimeline = registerTimelineCommandCommitListener((event) => this.onTimelineCommand(event));
        this.exposeGlobals();
    }

    private onSceneCommand(event: SceneCommandTelemetryEvent) {
        if (this.restoring) return;
        if (!event.success) return;
        const undo = event.patch?.undo;
        const redo = event.patch?.redo;
        const hasScenePatch = Array.isArray(undo) && Array.isArray(redo) && undo.length > 0 && redo.length > 0;

        if (!hasScenePatch) {
            if (event.mergeKey) {
                this.updateExistingEntry(event);
            }
            return;
        }

        const entry: UndoStackEntry = {
            scene: { undo, redo },
            source: event.source,
            timestamp: Date.now(),
            mergeKey: event.mergeKey,
            transient: event.transient ?? false,
            event,
        };
        this.pushEntry(entry);
    }

    private onTimelineCommand(event: TimelineCommandTelemetryEvent) {
        if (this.restoring) return;
        if (!event.success) return;
        const patch = event.patch;
        if (!patch || !Array.isArray(patch.undo) || !Array.isArray(patch.redo)) {
            return;
        }
        if (!patch.undo.length && !patch.redo.length) {
            return;
        }
        const entry: UndoStackEntry = {
            timeline: patch,
            source: event.source,
            timestamp: Date.now(),
            mergeKey: event.mergeKey,
            transient: event.transient ?? false,
            timelineEvent: event,
        };
        this.pushEntry(entry);
    }

    private pushEntry(entry: UndoStackEntry) {
        if (this.index < this.stack.length - 1) {
            this.stack.splice(this.index + 1);
        }
        const last = this.stack[this.stack.length - 1];
        if (last && this.canEntriesMerge(last, entry)) {
            this.stack[this.stack.length - 1] = this.mergeEntries(last, entry);
            this.index = this.stack.length - 1;
            this.notifyAvailability();
            return;
        }
        this.stack.push(entry);
        if (this.stack.length > this.maxDepth) {
            this.stack.shift();
        }
        this.index = this.stack.length - 1;
        this.notifyAvailability();
    }

    private canEntriesMerge(existing: UndoStackEntry, incoming: UndoStackEntry): boolean {
        if (!existing.mergeKey || !incoming.mergeKey) return false;
        if (existing.mergeKey !== incoming.mergeKey) return false;
        const existingEvent = existing.event;
        const incomingEvent = incoming.event;
        if (incomingEvent?.canMergeWith && existingEvent && !incomingEvent.canMergeWith(existingEvent)) {
            return false;
        }
        if (existingEvent?.canMergeWith && incomingEvent && !existingEvent.canMergeWith(incomingEvent)) {
            return false;
        }
        return true;
    }

    private mergeEntries(existing: UndoStackEntry, incoming: UndoStackEntry): UndoStackEntry {
        const mergedScene = this.mergeScenes(existing.scene, incoming.scene);
        const mergedTimeline = this.mergeTimelines(existing.timeline, incoming.timeline);
        return {
            ...existing,
            ...incoming,
            scene: mergedScene,
            timeline: mergedTimeline,
            source: incoming.source ?? existing.source,
            mergeKey: incoming.mergeKey ?? existing.mergeKey,
            transient: incoming.transient,
            event: incoming.event ?? existing.event,
            timelineEvent: incoming.timelineEvent ?? existing.timelineEvent,
        };
    }

    private mergeScenes(existing: UndoStackEntry['scene'], incoming: UndoStackEntry['scene']): UndoStackEntry['scene'] {
        if (!existing) return incoming;
        if (!incoming) return existing;
        return {
            undo: [...incoming.undo, ...existing.undo],
            redo: [...existing.redo, ...incoming.redo],
        };
    }

    private mergeTimelines(
        existing: UndoStackEntry['timeline'],
        incoming: UndoStackEntry['timeline']
    ): UndoStackEntry['timeline'] {
        if (!existing) return incoming;
        if (!incoming) return existing;
        return {
            undo: [...incoming.undo, ...existing.undo],
            redo: [...existing.redo, ...incoming.redo],
        };
    }

    private updateExistingEntry(event: SceneCommandTelemetryEvent): void {
        if (!this.stack.length) return;
        const last = this.stack[this.stack.length - 1];
        if (!last || !last.mergeKey || last.mergeKey !== event.mergeKey) return;
        const lastEvent = last.event;
        if (event.canMergeWith && lastEvent && !event.canMergeWith(lastEvent)) return;
        if (lastEvent?.canMergeWith && !lastEvent.canMergeWith(event)) return;
        last.transient = event.transient ?? last.transient;
        last.source = event.source ?? last.source;
        last.timestamp = Date.now();
        last.event = event;
        this.index = this.stack.length - 1;
        this.notifyAvailability();
    }

    private applySceneCommands(commands: SceneCommandPatch['undo']): void {
        for (const command of commands) {
            const result = dispatchSceneCommand(command, { source: 'undo' });
            if (!result.success) {
                throw result.error ?? new Error('Failed to apply scene command during undo/redo');
            }
        }
    }

    private applyTimelineCommands(patch: TimelineCommandPatch['undo']): void {
        if (!patch.length) return;
        applyTimelinePatchActions(
            {
                getState: () => useTimelineStore.getState(),
                setState: (updater) => useTimelineStore.setState(updater as any),
            },
            patch
        );
    }

    private exposeGlobals() {
        if (typeof window === 'undefined') return;
        try {
            const win = window as typeof window & {
                __mvmntUndo?: PatchUndoController;
                getUndoStack?: () => ReturnType<PatchUndoController['debugStack']> | undefined;
                dumpUndo?: (index?: number) => ReturnType<PatchUndoController['dump']> | undefined;
            };
            win.__mvmntUndo = this;
            win.getUndoStack ??= () => win.__mvmntUndo?.debugStack();
            win.dumpUndo ??= (index) => win.__mvmntUndo?.dump(index);
        } catch {
            /* non-fatal */
        }
    }

    canUndo(): boolean {
        return this.index >= 0 && this.index < this.stack.length;
    }

    canRedo(): boolean {
        return this.index < this.stack.length - 1;
    }

    private notifyAvailability(): void {
        this.onAvailabilityChange?.(this.canUndo(), this.canRedo());
    }

    undo(): void {
        if (!this.canUndo()) return;
        const entry = this.stack[this.index];
        const rollback = this.captureRollback();
        this.restoring = true;
        try {
            runWithoutDocumentRevision(() => {
                if (entry.scene) this.applySceneCommands(entry.scene.undo);
                if (entry.timeline) this.applyTimelineCommands(entry.timeline.undo);
            });
            this.index -= 1;
            markDocumentChanged('undo');
        } catch (error) {
            this.restoreRollback(rollback);
            console.error('[undo] Failed to undo history entry', error);
        } finally {
            this.restoring = false;
        }
        this.notifyAvailability();
    }

    redo(): void {
        if (!this.canRedo()) return;
        const entry = this.stack[this.index + 1];
        const rollback = this.captureRollback();
        this.restoring = true;
        try {
            runWithoutDocumentRevision(() => {
                if (entry.scene) this.applySceneCommands(entry.scene.redo);
                if (entry.timeline) this.applyTimelineCommands(entry.timeline.redo);
            });
            this.index += 1;
            markDocumentChanged('redo');
        } catch (error) {
            this.restoreRollback(rollback);
            console.error('[undo] Failed to redo history entry', error);
        } finally {
            this.restoring = false;
        }
        this.notifyAvailability();
    }

    reset(): void {
        this.stack = [];
        this.index = -1;
        this.notifyAvailability();
    }

    dispose(): void {
        this.reset();
        this.unsubscribeScene?.();
        this.unsubscribeScene = undefined;
        this.unsubscribeTimeline?.();
        this.unsubscribeTimeline = undefined;
        if (typeof window !== 'undefined') {
            try {
                if ((window as any).__mvmntUndo === this) {
                    delete (window as any).__mvmntUndo;
                }
            } catch {
                /* noop */
            }
        }
    }

    debugStack() {
        return {
            index: this.index,
            size: this.stack.length,
            entries: this.stack.map((entry, idx) => ({
                index: idx,
                hasScenePatch: !!entry.scene,
                hasTimelinePatch: !!entry.timeline,
                source: entry.source,
                ageMs: Date.now() - entry.timestamp,
                mergeKey: entry.mergeKey ?? null,
                transient: entry.transient,
            })),
        };
    }

    dump(index: number = this.index) {
        const entry = this.stack[index];
        if (!entry) return null;
        return { ...entry.scene };
    }

    markDirty(): void {
        // Patch-based undo applies changes eagerly; markDirty is retained for legacy integrations.
    }

    isRestoring(): boolean {
        return this.restoring;
    }

    private captureRollback() {
        return {
            scene: createSceneSnapshot(useSceneStore.getState()),
            timeline: createTimelineStoreSnapshot(useTimelineStore.getState()),
            metadata: { ...useSceneMetadataStore.getState().metadata },
            assets: {
                assets: { ...useVisualAssetRegistryStore.getState().assets },
                assetsOrder: [...useVisualAssetRegistryStore.getState().assetsOrder],
            },
        };
    }

    private restoreRollback(snapshot: ReturnType<PatchUndoController['captureRollback']>): void {
        useSceneStore.getState().importScene(snapshot.scene, { preserveSceneClipboard: true, preserveSceneView: true });
        restoreTimelineStoreSnapshot(
            (timelineSnapshot) => useTimelineStore.setState(timelineSnapshot),
            snapshot.timeline as TimelineStoreSnapshot
        );
        useSceneMetadataStore.getState().hydrate(snapshot.metadata);
        useVisualAssetRegistryStore.setState(snapshot.assets);
    }
}

export function createPatchUndoController(_store: unknown, options: CreatePatchUndoOptions = {}): PatchUndoController {
    return new PatchUndoController(options);
}
