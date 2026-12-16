import React from 'react';
import {
    panelSide,
    projectTabDrop,
    WORKSPACE_PANEL_LABELS,
    type DockSide,
    type TabDrop,
    type WorkspacePanelId,
} from '@state/workspacePanelsStore';
import type { GuideRect } from './dockZone';

type Destination = {
    side: DockSide;
    rect: GuideRect;
} & ({ kind: 'tabs' | 'section'; line: number } | { kind: 'dock' });

interface DropPreview {
    label: string;
    destination?: Destination;
}

type DockLayout = Parameters<typeof projectTabDrop>[0];

const DOCK_LABELS: Record<DockSide, string> = {
    left: 'Dock left',
    right: 'Dock right',
    top: 'Dock top',
    bottom: 'Dock bottom',
};

const DOCK_DIVIDER: Record<DockSide, string> = {
    left: 'border-r',
    right: 'border-l',
    top: 'border-b',
    bottom: 'border-t',
};

function visibleSections(layout: DockLayout, side: DockSide) {
    return layout.sections[side]
        .map(({ tabs, active }) => ({ tabs: tabs.filter((id) => !layout.hidden[id]), active }))
        .filter(({ tabs }) => tabs.length > 0);
}

export function describeTabDrop(
    layout: DockLayout,
    id: WorkspacePanelId,
    drop: TabDrop,
    dock: HTMLElement | null,
    dockRect: GuideRect
): DropPreview {
    const { side } = drop;
    const sections = visibleSections(projectTabDrop(layout, id, drop), side);
    const previous = visibleSections(layout, side);
    if (
        panelSide(layout.sections, id) === side &&
        sections.length === previous.length &&
        sections.every(({ tabs }, index) => tabs.join() === previous[index].tabs.join())
    ) {
        return { label: 'Stays in place' };
    }

    const sectionIndex = sections.findIndex(({ tabs }) => tabs.includes(id));
    const { tabs } = sections[sectionIndex];
    const tabElement = (tab: WorkspacePanelId) => dock?.querySelector<HTMLElement>(`[data-panel-id="${tab}"]`);
    if (tabs.length > 1) {
        const index = tabs.indexOf(id);
        const next = tabs[index + 1];
        const previous = tabs[index - 1];
        const label = next ? `Before ${WORKSPACE_PANEL_LABELS[next]}` : `After ${WORKSPACE_PANEL_LABELS[previous]}`;
        const anchor = tabElement(next ?? previous);
        const strip = anchor?.closest<HTMLElement>('[data-dock-strip]');
        if (!anchor || !strip) return { label };

        const rect = strip.getBoundingClientRect();
        const nextEdge = next ? tabElement(next)?.getBoundingClientRect().left : undefined;
        const previousEdge = previous ? tabElement(previous)?.getBoundingClientRect().right : undefined;
        const line =
            nextEdge != null && previousEdge != null ? (nextEdge + previousEdge) / 2 : (nextEdge ?? previousEdge);
        return {
            label,
            destination: {
                side,
                kind: 'tabs',
                rect,
                line: Math.min(rect.right - 2, Math.max(rect.left + 2, line ?? rect.left)),
            },
        };
    }

    const next = sections[sectionIndex + 1];
    const neighbor = next ?? sections[sectionIndex - 1];
    if (!neighbor) return { label: DOCK_LABELS[side], destination: { side, kind: 'dock', rect: dockRect } };

    const panel = neighbor.active && neighbor.tabs.includes(neighbor.active) ? neighbor.active : neighbor.tabs[0];
    const label = `New section ${next ? 'above' : 'below'} ${WORKSPACE_PANEL_LABELS[panel]}`;
    const rect = tabElement(panel)?.closest<HTMLElement>('[data-dock-section]')?.getBoundingClientRect();
    return {
        label,
        destination: rect ? { side, kind: 'section', rect, line: next ? rect.top : rect.bottom } : undefined,
    };
}

interface DockGuideProps {
    id: WorkspacePanelId;
    point: { x: number; y: number };
    preview: DropPreview | null;
}

const INSERTION_COLOR = 'color-mix(in srgb, var(--twc-accent) 65%, white)';
const VIEWPORT_PADDING = 8;
const POINTER_OFFSET = 14;

export function DockGuide({ id, point, preview }: DockGuideProps) {
    const destination = preview?.destination;
    const rightSpace = window.innerWidth - point.x;
    const opensLeft = rightSpace < 220 + POINTER_OFFSET + VIEWPORT_PADDING && point.x > rightSpace;
    const chipWidth = Math.min(220, Math.max(opensLeft ? point.x : rightSpace, 0) - POINTER_OFFSET - VIEWPORT_PADDING);
    const chipTop = Math.max(32, Math.min(window.innerHeight - 32, point.y));

    return (
        <>
            {destination && (
                <div
                    data-dock-target={destination.side}
                    data-drop-kind={destination.kind}
                    className="pointer-events-none fixed z-[1090]"
                    style={{
                        left: destination.rect.left,
                        top: destination.rect.top,
                        width: destination.rect.width,
                        height: destination.rect.height,
                    }}
                    aria-hidden
                >
                    {destination.kind === 'dock' && (
                        <div
                            className={`absolute inset-0 border-control2 bg-panel/80 ${DOCK_DIVIDER[destination.side]}`}
                        />
                    )}
                    {destination.kind === 'tabs' && (
                        <>
                            <div className="absolute inset-0 bg-white/5" />
                            <div
                                data-drop-line="vertical"
                                className="absolute inset-y-1 w-0.5 -translate-x-1/2 rounded-sm"
                                style={{
                                    left: destination.line - destination.rect.left,
                                    backgroundColor: INSERTION_COLOR,
                                }}
                            />
                        </>
                    )}
                    {destination.kind === 'section' && (
                        <div
                            data-drop-line="horizontal"
                            className="absolute inset-x-1 h-0.5 -translate-y-1/2 rounded-sm"
                            style={{ top: destination.line - destination.rect.top, backgroundColor: INSERTION_COLOR }}
                        />
                    )}
                </div>
            )}
            <div
                data-drag-chip="true"
                className={`pointer-events-none fixed z-[1200] w-max -translate-y-1/2 rounded-sm border border-border bg-panel px-2 py-1 text-[11px] leading-4 text-neutral-200 shadow-md [overflow-wrap:anywhere] ${opensLeft ? '-translate-x-full' : ''}`}
                style={{
                    left: point.x + (opensLeft ? -POINTER_OFFSET : POINTER_OFFSET),
                    top: chipTop,
                    maxWidth: chipWidth,
                }}
                aria-hidden
            >
                <div className="font-semibold">{WORKSPACE_PANEL_LABELS[id]}</div>
                <div data-drop-description className="text-neutral-400">
                    {preview?.label ?? 'No drop target'}
                </div>
            </div>
        </>
    );
}
