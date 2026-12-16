import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clamp } from '@math/transforms/numeric';
import {
    DOCK_SIDES,
    useWorkspacePanelsStore,
    normalizeSectionWeights,
    dragSectionWeight,
    WORKSPACE_PANEL_LABELS,
    type DockSide,
    type TabDrop,
    type VerticalDockSide,
    type WorkspacePanelId,
} from '@state/workspacePanelsStore';
import { describeTabDrop, DockGuide } from './DockGuide';
import { WorkspacePanelBody } from './WorkspacePanelBody';
import { resolveDockZone } from './dockZone';

const MIN_WIDTH = 180;
const MAX_WIDTH = 640;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 480;
const MIN_SECTION_HEIGHT = 96;
const RESIZER_THICKNESS = 6;
const MENUBAR_HEIGHT = 48;

interface DockRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

const isInsideRect = (x: number, y: number, rect: DockRect): boolean =>
    x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height;

const dockElement = (side: DockSide): HTMLElement | null =>
    document.querySelector<HTMLElement>(`[data-dock-side="${side}"]`);

const centerColumnRect = (): DockRect | null => {
    const el = document.querySelector<HTMLElement>('[data-center-column]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { left: r.left, top: r.top, width: r.width, height: r.height };
};

interface WorkspaceDockProps {
    side: DockSide;
}

const WorkspaceDock: React.FC<WorkspaceDockProps> = ({ side }) => {
    const sections = useWorkspacePanelsStore((state) => state.sections);
    const hidden = useWorkspacePanelsStore((state) => state.hidden);
    const size = useWorkspacePanelsStore((state) =>
        side === 'top'
            ? state.heights.top
            : side === 'bottom'
              ? state.heights.bottom
              : side === 'left'
                ? state.widths.left
                : state.widths.right
    );
    const dragging = useWorkspacePanelsStore((state) => state.dragging);
    const activate = useWorkspacePanelsStore((state) => state.activate);
    const moveTab = useWorkspacePanelsStore((state) => state.moveTab);
    const setWidth = useWorkspacePanelsStore((state) => state.setWidth);
    const setHeight = useWorkspacePanelsStore((state) => state.setHeight);
    const sectionWeights = useWorkspacePanelsStore((state) => state.sectionWeights);
    const setSectionWeights = useWorkspacePanelsStore((state) => state.setSectionWeights);
    const setDragging = useWorkspacePanelsStore((state) => state.setDragging);

    const isHorizontal = side === 'top' || side === 'bottom';
    const verticalSide: VerticalDockSide | null = side === 'left' || side === 'right' ? side : null;
    const dockRef = useRef<HTMLDivElement>(null);
    const suppressTabClickRef = useRef(false);
    const dragRef = useRef<null | {
        id: WorkspacePanelId;
        startX: number;
        startY: number;
        pointerId: number;
        moved: boolean;
    }>(null);
    const [dragPreview, setDragPreview] = useState<{
        id: WorkspacePanelId;
        point: { x: number; y: number };
        preview: ReturnType<typeof describeTabDrop> | null;
    } | null>(null);
    const resizeRef = useRef<null | { startX: number; startY: number; startSize: number }>(null);

    const dockSections = useMemo(
        () =>
            sections[side]
                .map((section, index) => ({
                    index,
                    active: section.active,
                    tabs: section.tabs.filter((id) => !hidden[id]),
                }))
                .filter((section) => section.tabs.length > 0),
        [sections, side, hidden]
    );
    const hasVisiblePanel = dockSections.some((section) => section.active != null);
    const sectionWeight = useMemo(
        () => normalizeSectionWeights(verticalSide ? sectionWeights[verticalSide] : undefined, dockSections.length),
        [sectionWeights, verticalSide, dockSections.length]
    );

    const focusPanelBody = useCallback((id: WorkspacePanelId) => {
        requestAnimationFrame(() => {
            document.querySelector<HTMLElement>(`[data-panel-body="${id}"] [data-panel-autofocus]`)?.focus();
        });
    }, []);

    const handleResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
        resizeRef.current = { startX: e.clientX, startY: e.clientY, startSize: size };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        e.preventDefault();
    };
    const handleResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
        const state = resizeRef.current;
        if (!state) return;
        if (side === 'top' || side === 'bottom') {
            const delta = (e.clientY - state.startY) * (side === 'bottom' ? -1 : 1);
            setHeight(side, clamp(state.startSize + delta, MIN_HEIGHT, MAX_HEIGHT));
            return;
        }
        const delta = (e.clientX - state.startX) * (side === 'right' ? -1 : 1);
        setWidth(side, clamp(state.startSize + delta, MIN_WIDTH, MAX_WIDTH));
    };
    const handleResizeUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (!resizeRef.current) return;
        resizeRef.current = null;
        try {
            (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        } catch {}
    };

    const sectionResizeRef = useRef<null | { boundary: number; startY: number; height: number; weights: number[] }>(
        null
    );

    const handleSectionResizeDown = (boundary: number) => (e: React.PointerEvent<HTMLDivElement>) => {
        const height = dockRef.current?.getBoundingClientRect().height ?? 0;
        if (!verticalSide || height <= 0) return;
        sectionResizeRef.current = { boundary, startY: e.clientY, height, weights: sectionWeight };
        try {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {}
        e.preventDefault();
    };
    const handleSectionResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
        const resize = sectionResizeRef.current;
        if (!resize || !verticalSide) return;
        const total = resize.weights.reduce((sum, weight) => sum + weight, 0);
        if (!(total > 0)) return;
        const perPixel = total / resize.height;
        const delta = (e.clientY - resize.startY) * perPixel;
        setSectionWeights(
            verticalSide,
            dragSectionWeight(resize.weights, resize.boundary, delta, MIN_SECTION_HEIGHT * perPixel)
        );
    };
    const handleSectionResizeUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (!sectionResizeRef.current) return;
        sectionResizeRef.current = null;
        try {
            (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        } catch {}
    };

    const dockRegionRect = useCallback((target: DockSide): DockRect => {
        const el = dockElement(target);
        if (el) {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) return { left: r.left, top: r.top, width: r.width, height: r.height };
        }
        const state = useWorkspacePanelsStore.getState();
        const center = centerColumnRect();
        const vw = window.innerWidth;
        if (target === 'top' || target === 'bottom') {
            const height = state.heights[target];
            const left = center?.left ?? 0;
            const width = center?.width ?? vw;
            const top = center?.top ?? MENUBAR_HEIGHT;
            const full = center?.height ?? window.innerHeight - MENUBAR_HEIGHT;
            return target === 'top' ? { left, top, width, height } : { left, top: top + full - height, width, height };
        }
        const own = dockRef.current?.getBoundingClientRect();
        const top = center?.top ?? (own && own.height > 0 ? own.top : MENUBAR_HEIGHT);
        const height = center?.height ?? (own && own.height > 0 ? own.height : window.innerHeight - MENUBAR_HEIGHT);
        const preferred = state.widths[target];
        const width = clamp(preferred || Math.round(vw * 0.25), MIN_WIDTH, MAX_WIDTH);
        return target === 'left' ? { left: 0, top, width, height } : { left: vw - width, top, width, height };
    }, []);

    const nearestDockSide = useCallback(
        (x: number, y: number): DockSide => {
            const onScreen = DOCK_SIDES.filter((candidate) => dockElement(candidate));
            const pool = onScreen.length > 0 ? onScreen : DOCK_SIDES;
            let best = pool[0];
            let bestDistance = Infinity;
            for (const candidate of pool) {
                const rect = dockRegionRect(candidate);
                const dx = x - (rect.left + rect.width / 2);
                const dy = y - (rect.top + rect.height / 2);
                const distance = dx * dx + dy * dy;
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = candidate;
                }
            }
            return best;
        },
        [dockRegionRect]
    );

    const dropTargetFor = useCallback(
        (x: number, y: number): TabDrop | null => {
            const state = useWorkspacePanelsStore.getState();
            const appendTarget = (target: DockSide): TabDrop => {
                const sections = state.sections[target];
                const sectionIndex = Math.max(0, sections.length - 1);
                return { side: target, sectionIndex, tabIndex: sections[sectionIndex]?.tabs.length ?? 0, split: false };
            };
            const overDock = DOCK_SIDES.find((which) => {
                const el = dockElement(which);
                if (!el) return false;
                const rect = el.getBoundingClientRect();
                return rect.width > 0 && rect.height > 0 && isInsideRect(x, y, rect);
            });
            if (!overDock) {
                const center = centerColumnRect();
                if (center && isInsideRect(x, y, center)) {
                    const zone = resolveDockZone(center, x, y);
                    return appendTarget(zone === 'center' ? nearestDockSide(x, y) : zone);
                }
                const empty = DOCK_SIDES.find(
                    (which) => !dockElement(which) && isInsideRect(x, y, dockRegionRect(which))
                );
                return empty ? appendTarget(empty) : null;
            }

            const root = dockElement(overDock)!;
            const sectionEls = Array.from(root.querySelectorAll<HTMLElement>('[data-dock-section]'));
            for (const sectionEl of sectionEls) {
                const strip = sectionEl.querySelector<HTMLElement>('[data-dock-strip]');
                if (!strip) continue;
                const stripRect = strip.getBoundingClientRect();
                if (y < stripRect.top || y > stripRect.bottom) continue;
                const sectionIndex = Number(sectionEl.dataset.dockSection);
                const sectionTabs = state.sections[overDock][sectionIndex]?.tabs ?? [];
                const tabEls = Array.from(strip.querySelectorAll<HTMLElement>('[data-panel-id]'));
                const next = tabEls.find((el) => {
                    const rect = el.getBoundingClientRect();
                    return x < rect.left + rect.width / 2;
                });
                return {
                    side: overDock,
                    sectionIndex,
                    tabIndex: next ? sectionTabs.indexOf(next.dataset.panelId as WorkspacePanelId) : sectionTabs.length,
                    split: false,
                };
            }

            for (const sectionEl of sectionEls) {
                const rect = sectionEl.getBoundingClientRect();
                if (y < rect.top || y > rect.bottom) continue;
                if (overDock === 'top' || overDock === 'bottom') return appendTarget(overDock);
                const above = y < rect.top + rect.height / 2;
                return {
                    side: overDock,
                    sectionIndex: Number(sectionEl.dataset.dockSection) + (above ? 0 : 1),
                    tabIndex: 0,
                    split: true,
                };
            }
            return null;
        },
        [dockRegionRect, nearestDockSide]
    );

    const handleTabPointerDown = (id: WorkspacePanelId) => (e: React.PointerEvent<HTMLButtonElement>) => {
        if (e.button !== 0 || e.isPrimary === false || dragRef.current || useWorkspacePanelsStore.getState().dragging) {
            return;
        }
        suppressTabClickRef.current = false;
        dragRef.current = {
            id,
            startX: e.clientX,
            startY: e.clientY,
            pointerId: e.pointerId,
            moved: false,
        };
    };

    useEffect(() => {
        const onMove = (e: PointerEvent) => {
            const session = dragRef.current;
            if (!session || e.pointerId !== session.pointerId) return;
            if (!session.moved) {
                if (Math.hypot(e.clientX - session.startX, e.clientY - session.startY) < 4) return;
                session.moved = true;
                suppressTabClickRef.current = true;
                setDragging(session.id);
            }
            const target = dropTargetFor(e.clientX, e.clientY);
            const preview = target
                ? describeTabDrop(
                      useWorkspacePanelsStore.getState(),
                      session.id,
                      target,
                      dockElement(target.side),
                      dockRegionRect(target.side)
                  )
                : null;
            setDragPreview({ id: session.id, point: { x: e.clientX, y: e.clientY }, preview });
        };

        const finish = (e: PointerEvent) => {
            const session = dragRef.current;
            if (!session || e.pointerId !== session.pointerId) return;
            dragRef.current = null;
            if (!session.moved) return;

            if (e.type === 'pointerup') {
                const target = dropTargetFor(e.clientX, e.clientY);
                if (target) moveTab(session.id, target);
            }
            setDragging(null);
            setDragPreview(null);
        };

        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', finish, true);
        window.addEventListener('pointercancel', finish, true);
        return () => {
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', finish, true);
            window.removeEventListener('pointercancel', finish, true);
            if (dragRef.current?.moved) setDragging(null);
            dragRef.current = null;
        };
    }, [moveTab, setDragging, dropTargetFor, dockRegionRect]);

    const resizer = (
        <div
            className={`relative shrink-0 bg-neutral-900 border-neutral-800 transition-colors hover:bg-neutral-800 ${
                isHorizontal
                    ? 'w-full cursor-row-resize border-t border-b'
                    : 'h-full cursor-col-resize border-l border-r'
            }`}
            style={isHorizontal ? { height: RESIZER_THICKNESS } : { width: RESIZER_THICKNESS }}
            onPointerDown={handleResizeDown}
            onPointerMove={handleResizeMove}
            onPointerUp={handleResizeUp}
            onPointerCancel={handleResizeUp}
            role="separator"
            aria-orientation={isHorizontal ? 'horizontal' : 'vertical'}
            aria-label="Resize panels"
        >
            <div
                className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded bg-neutral-500/80 ${
                    isHorizontal ? 'h-[2px] w-16' : 'w-[2px] h-12'
                }`}
            />
        </div>
    );

    const panel = (
        <div
            ref={dockRef}
            data-dock-side={side}
            className={`relative flex min-h-0 min-w-0 shrink-0 flex-col bg-panel border-border ${isHorizontal ? 'w-full' : ''}`}
            style={isHorizontal ? { height: size } : { width: size }}
        >
            {dockSections.map((section, position) => (
                <div
                    key={section.index}
                    data-dock-section={section.index}
                    className="flex min-h-0 min-w-0 flex-col"
                    style={{ flexGrow: sectionWeight[position] ?? 1, flexBasis: 0 }}
                >
                    {position > 0 && !isHorizontal ? (
                        <div
                            data-section-resizer={position}
                            className="relative h-1.5 shrink-0 cursor-row-resize border-y border-neutral-800 bg-neutral-900 transition-colors hover:bg-neutral-800"
                            role="separator"
                            aria-orientation="horizontal"
                            aria-label="Resize stacked panels"
                            onPointerDown={handleSectionResizeDown(position - 1)}
                            onPointerMove={handleSectionResizeMove}
                            onPointerUp={handleSectionResizeUp}
                            onPointerCancel={handleSectionResizeUp}
                        >
                            <div className="absolute top-1/2 left-1/2 h-[2px] w-16 -translate-x-1/2 -translate-y-1/2 rounded bg-neutral-500/80" />
                        </div>
                    ) : null}
                    <div
                        data-dock-strip={section.index}
                        className="flex items-center gap-1 border-b border-neutral-800 px-1.5 py-1 shrink-0"
                        role="tablist"
                        aria-label="Workspace panels"
                    >
                        {section.tabs.map((id) => (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                data-panel-id={id}
                                aria-selected={section.active === id}
                                onPointerDown={handleTabPointerDown(id)}
                                onClick={() => {
                                    if (suppressTabClickRef.current) {
                                        suppressTabClickRef.current = false;
                                        return;
                                    }
                                    activate(id);
                                    focusPanelBody(id);
                                }}
                                className={`cursor-grab touch-none rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                                    section.active === id
                                        ? 'bg-neutral-800 text-white'
                                        : 'text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
                                } ${dragging === id ? 'cursor-grabbing opacity-50' : ''}`}
                            >
                                {WORKSPACE_PANEL_LABELS[id]}
                            </button>
                        ))}
                    </div>
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-panel-body={section.active ?? undefined}>
                        {section.active != null ? (
                            <WorkspacePanelBody key={section.active} id={section.active} />
                        ) : null}
                    </div>
                </div>
            ))}
        </div>
    );

    return (
        <>
            {hasVisiblePanel ? (
                <>
                    {side === 'left' || side === 'top' ? panel : resizer}
                    {side === 'left' || side === 'top' ? resizer : panel}
                </>
            ) : null}
            {dragPreview && <DockGuide {...dragPreview} />}
        </>
    );
};

export default WorkspaceDock;
