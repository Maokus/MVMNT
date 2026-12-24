import React from 'react';
import type { DebugSettings } from '@context/visualizer/types';
import { getTransportCoordinator } from '@audio/transport-coordinator';
import { registerSceneCommandListener } from '@state/scene';
import { registerTimelineCommandListener } from '@state/timeline/timelineTelemetry';
import { AudioDiagnosticsSection, AudioMemoryDiagnosticsSection } from './AudioDiagnosticsSection';
import { TelemetrySection, type TelemetryEvent, type TelemetryMetrics } from './TelemetrySection';
import { TransportSection } from './TransportSection';
import { UndoSection } from './UndoSection';
import { PerformanceSection } from './PerformanceSection';
import { PerspectiveDiagnosticsSection } from './PerspectiveDiagnosticsSection';
import { useGlobalShortcut } from '@context/shortcuts/shortcutRegistry';
import { isDeveloperOverlayShortcut } from '@context/shortcuts/overlayShortcuts';
import { BUILD_INFO, shouldEnableDevelopmentTools } from '@app/build-info';

const tabs = ['Transport', 'Performance', 'Scene', 'Timeline', 'Audio', 'Memory', 'Undo', 'Perspective'] as const;

type DeveloperTab = (typeof tabs)[number];

const MAX_RECENT_COMMANDS = 5;

const initialMetrics: TelemetryMetrics = {
    totalCommands: 0,
    totalDurationMs: 0,
    errorCount: 0,
    recent: [],
};

type MetricsAction = { type: 'record'; event: TelemetryEvent };

type MetricsReducer = (state: TelemetryMetrics, action: MetricsAction) => TelemetryMetrics;

const metricsReducer: MetricsReducer = (state, action) => {
    switch (action.type) {
        case 'record': {
            const totalCommands = state.totalCommands + 1;
            const totalDurationMs = state.totalDurationMs + action.event.durationMs;
            const errorCount = state.errorCount + (action.event.success ? 0 : 1);
            const recent = [action.event, ...state.recent].slice(0, MAX_RECENT_COMMANDS);
            return {
                totalCommands,
                totalDurationMs,
                errorCount,
                lastEvent: action.event,
                recent,
            };
        }
        default:
            return state;
    }
};

export const DeveloperOverlay: React.FC = () => {
    const defaultEnabled = shouldEnableDevelopmentTools(BUILD_INFO.channel, import.meta.env.DEV);
    const transportCoordinator = React.useMemo(() => getTransportCoordinator(), []);
    const [, forceRender] = React.useReducer((x) => x + 1, 0);
    const [enabled, setEnabled] = React.useState(defaultEnabled);
    const enabledRef = React.useRef(defaultEnabled);
    const [visible, setVisible] = React.useState(defaultEnabled);
    const [sceneMetrics, dispatchSceneMetrics] = React.useReducer(metricsReducer, initialMetrics);
    const [timelineMetrics, dispatchTimelineMetrics] = React.useReducer(metricsReducer, initialMetrics);
    const commandId = React.useRef(0);
    const [activeTab, setActiveTab] = React.useState<DeveloperTab>('Transport');
    const tabListRef = React.useRef<HTMLDivElement>(null);

    useGlobalShortcut({
        id: 'focused-control.developer-overlay-tabs',
        domain: 'focused-control',
        enabled: enabled && visible,
        matches: (event) =>
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey &&
            event.target instanceof Node &&
            !!tabListRef.current?.contains(event.target) &&
            ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key),
        handle: (event) => {
            const current = tabs.indexOf(activeTab);
            const next =
                event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? tabs.length - 1
                      : (current + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
            event.preventDefault();
            setActiveTab(tabs[next]);
            tabListRef.current?.querySelectorAll('button')[next]?.focus();
            return true;
        },
    });

    React.useEffect(() => {
        if (!enabled || !visible || activeTab !== 'Transport') return;
        const unsubscribe = transportCoordinator.subscribe(() => forceRender());
        return () => {
            unsubscribe();
        };
    }, [transportCoordinator, enabled, visible, activeTab]);

    React.useEffect(() => {
        if (!enabled) return;
        const unsubscribe = registerSceneCommandListener((event) => {
            commandId.current += 1;
            dispatchSceneMetrics({
                type: 'record',
                event: {
                    id: commandId.current,
                    label: event.command.type,
                    source: event.source,
                    durationMs: event.durationMs,
                    success: event.success,
                    details: event.mergeKey ? `merge:${event.mergeKey}` : undefined,
                },
            });
        });
        return () => {
            unsubscribe();
        };
    }, [enabled]);

    React.useEffect(() => {
        if (!enabled) return;
        const unsubscribe = registerTimelineCommandListener((event) => {
            commandId.current += 1;
            dispatchTimelineMetrics({
                type: 'record',
                event: {
                    id: commandId.current,
                    label: event.telemetryEvent || event.commandId,
                    source: event.source,
                    durationMs: event.durationMs,
                    success: event.success,
                    details: event.undoLabel,
                },
            });
        });
        return () => {
            unsubscribe();
        };
    }, [enabled]);

    useGlobalShortcut({
        id: 'focused-control.developer-overlay',
        domain: 'focused-control',
        enabled,
        matches: isDeveloperOverlayShortcut,
        handle: (event) => {
            event.preventDefault();
            setVisible((prev) => !prev);
            return true;
        },
    });

    React.useEffect(() => {
        if (typeof window === 'undefined') return;
        const win = window as typeof window & { __mvmntDebugSettings?: DebugSettings };
        const applySettings = (settings?: DebugSettings) => {
            if (!settings) return;
            const nextEnabled = !!settings.showDevelopmentOverlay;
            const wasEnabled = enabledRef.current;
            enabledRef.current = nextEnabled;
            setEnabled(nextEnabled);
            if (nextEnabled && !wasEnabled) {
                setVisible(true);
            } else if (!nextEnabled && wasEnabled) {
                setVisible(false);
            } else if (!nextEnabled) {
                setVisible(false);
            }
        };
        applySettings(win.__mvmntDebugSettings);
        const listener = (event: Event) => {
            const detail = (event as CustomEvent<DebugSettings>).detail;
            applySettings(detail);
        };
        window.addEventListener('mvmnt-debug-settings-changed', listener as EventListener);
        return () => {
            window.removeEventListener('mvmnt-debug-settings-changed', listener as EventListener);
        };
    }, []);

    if (!enabled || !visible || !transportCoordinator) {
        return null;
    }

    const panels: Record<DeveloperTab, React.ReactNode> = {
        Transport: <TransportSection transportState={transportCoordinator.getState()} />,
        Performance: <PerformanceSection />,
        Scene: (
            <TelemetrySection
                title="Scene Telemetry"
                metrics={sceneMetrics}
                subtitle={`${sceneMetrics.totalCommands} cmds`}
                emptyLabel="No scene commands yet."
                maxRecent={3}
            />
        ),
        Timeline: (
            <TelemetrySection
                title="Timeline Telemetry"
                metrics={timelineMetrics}
                subtitle={`${timelineMetrics.totalCommands} cmds`}
                emptyLabel="No timeline commands yet."
            />
        ),
        Audio: <AudioDiagnosticsSection />,
        Memory: <AudioMemoryDiagnosticsSection />,
        Undo: <UndoSection />,
        Perspective: <PerspectiveDiagnosticsSection />,
    };

    return (
        <aside
            aria-labelledby="developer-overlay-title"
            className="fixed bottom-4 right-4 z-[9999] flex max-h-[82dvh] w-[500px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded border border-neutral-700 bg-[var(--twc-panel)] text-xs text-neutral-200 shadow-xl"
        >
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-neutral-800 bg-neutral-800/60 px-3 py-2">
                <h2 id="developer-overlay-title" className="text-sm font-semibold text-white">
                    Development Overlay
                </h2>
                <kbd className="rounded border border-neutral-700 bg-neutral-800 px-1.5 py-0.5 font-mono text-[11px] text-neutral-200">
                    Ctrl + Shift + D
                </kbd>
            </div>

            <div className="ae-tab-strip node-inspector-tabs">
                <div ref={tabListRef} role="tablist" aria-label="Developer diagnostics" className="ae-tab-scroll">
                    {tabs.map((tab) => (
                        <button
                            key={tab}
                            type="button"
                            role="tab"
                            id={`developer-tab-${tab}`}
                            aria-controls={`developer-panel-${tab}`}
                            aria-selected={activeTab === tab}
                            tabIndex={activeTab === tab ? 0 : -1}
                            className={`ae-tab${activeTab === tab ? ' ae-tab--active' : ''}`}
                            onClick={() => setActiveTab(tab)}
                        >
                            {tab}
                        </button>
                    ))}
                </div>
            </div>
            {tabs.map((tab) => (
                <div
                    key={tab}
                    role="tabpanel"
                    id={`developer-panel-${tab}`}
                    aria-labelledby={`developer-tab-${tab}`}
                    hidden={activeTab !== tab}
                    tabIndex={0}
                    className="max-h-[min(48dvh,420px)] min-h-[min(12dvh,96px)] overflow-y-auto overscroll-contain outline-offset-[-2px]"
                >
                    {activeTab === tab ? panels[tab] : null}
                </div>
            ))}
        </aside>
    );
};
