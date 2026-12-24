import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTimelineStore } from '@state/timelineStore';
import { useTickScale } from '../hooks/useTickScale';
import { AUTOMATION_HEADER_HEIGHT } from '../constants';
import { useSnapTicks } from '../hooks/useSnapTicks';
import { CommandContextMenu } from '@workspace/components/CommandContextMenu';
import { Button } from '@workspace/components/Button';
import { useTempoRange } from '../context/tempoRangeContext';
import { isEditableTarget } from '../utils/timelineNavUtils';
import { isValueRangeWheel } from './valueRangeWheel';

const DIAMOND_SIZE = 7;
const PADDING_Y = 12;
const TICK_TOLERANCE = 1;

interface TempoAutomationLaneProps {
    width: number;
    height: number;
}

interface DragState {
    pointerId: number;
    target: SVGRectElement;
    tick: number;
    bpm: number;
    startX: number;
    startY: number;
    moved: boolean;
}

const isBasePoint = (tick: number) => Math.abs(tick) <= TICK_TOLERANCE;

/** A compact, step-only editor for the project's master tempo map. */
const TempoAutomationLane: React.FC<TempoAutomationLaneProps> = ({ width, height }) => {
    const tempoAutomation = useTimelineStore((s) => s.timeline.tempoAutomation);
    const addTempoKeyframe = useTimelineStore((s) => s.addTempoKeyframe);
    const removeTempoKeyframe = useTimelineStore((s) => s.removeTempoKeyframe);
    const updateTempoKeyframe = useTimelineStore((s) => s.updateTempoKeyframe);
    const { toX, toTick } = useTickScale();
    const snapTick = useSnapTicks();
    const keyframes = tempoAutomation?.keyframes ?? [];
    const chartHeight = Math.max(40, height - AUTOMATION_HEADER_HEIGHT);
    const { range: bpmRange, panByWheel } = useTempoRange();

    const [selectedTick, setSelectedTick] = useState<number | null>(null);
    const [drag, setDrag] = useState<DragState | null>(null);
    const [draft, setDraft] = useState<{ tick: number; bpm: number } | null>(null);
    const [menu, setMenu] = useState<{ tick: number; x: number; y: number } | null>(null);
    const [status, setStatus] = useState<string | null>(null);
    const svgRef = useRef<SVGSVGElement>(null);
    const laneRef = useRef<HTMLDivElement>(null);

    const selected = keyframes.find(
        (kf) => selectedTick !== null && Math.abs(kf.tick - selectedTick) <= TICK_TOLERANCE
    );

    useEffect(() => {
        const el = svgRef.current;
        if (!el) return;
        const onWheel = (event: WheelEvent) => {
            if (!isValueRangeWheel(event)) return;
            event.preventDefault();
            event.stopPropagation();
            panByWheel(event.deltaY);
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [panByWheel]);

    const range = Math.max(1, bpmRange.max - bpmRange.min);
    const bpmToY = useCallback(
        (bpm: number) => chartHeight - PADDING_Y - ((bpm - bpmRange.min) / range) * (chartHeight - PADDING_Y * 2),
        [bpmRange.min, chartHeight, range]
    );
    const yToBpm = useCallback(
        (y: number) => bpmRange.min + ((chartHeight - PADDING_Y - y) / (chartHeight - PADDING_Y * 2)) * range,
        [bpmRange.min, chartHeight, range]
    );

    const curvePath = useMemo(() => {
        if (!keyframes.length) return '';
        return keyframes
            .reduce<string[]>((segments, kf, index) => {
                const x = toX(kf.tick, width);
                const y = bpmToY(kf.bpm);
                if (index === 0) segments.push(`M 0 ${y} L ${x} ${y}`);
                if (index > 0) segments.push(`L ${x} ${bpmToY(keyframes[index - 1].bpm)} L ${x} ${y}`);
                segments.push(`L ${index < keyframes.length - 1 ? toX(keyframes[index + 1].tick, width) : width} ${y}`);
                return segments;
            }, [])
            .join(' ');
    }, [bpmToY, keyframes, toX, width]);

    const gridLines = useMemo(() => {
        const step = range > 160 ? 40 : range > 80 ? 20 : 10;
        const first = Math.ceil(bpmRange.min / step) * step;
        const lines: number[] = [];
        for (let bpm = first; bpm <= bpmRange.max; bpm += step) lines.push(bpm);
        return lines;
    }, [bpmRange.max, bpmRange.min, range]);

    const selectAtTick = useCallback((tick: number) => {
        setSelectedTick(tick);
        setMenu(null);
        laneRef.current?.focus({ preventScroll: true });
    }, []);

    const handleDoubleClick = useCallback(
        (event: React.MouseEvent) => {
            const rect = svgRef.current?.getBoundingClientRect();
            if (!rect) return;
            const tick = snapTick(toTick(event.clientX - rect.left, width), event.ctrlKey || event.metaKey);
            const existing = keyframes.find((kf) => Math.abs(kf.tick - tick) <= TICK_TOLERANCE);
            if (existing) return selectAtTick(existing.tick);
            const bpm = Math.round(Math.max(1, Math.min(999, yToBpm(event.clientY - rect.top))));
            addTempoKeyframe(tick, bpm);
            selectAtTick(tick);
        },
        [addTempoKeyframe, keyframes, selectAtTick, snapTick, toTick, width, yToBpm]
    );

    const handlePointerDown = useCallback(
        (event: React.PointerEvent<SVGRectElement>, tick: number, bpm: number) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            selectAtTick(tick);
            setDrag({
                pointerId: event.pointerId,
                target: event.currentTarget,
                tick,
                bpm,
                startX: event.clientX,
                startY: event.clientY,
                moved: false,
            });
            setDraft({ tick, bpm });
        },
        [selectAtTick]
    );

    const handlePointerMove = useCallback(
        (event: React.PointerEvent) => {
            if (!drag || drag.pointerId !== event.pointerId || !svgRef.current) return;
            const rect = svgRef.current.getBoundingClientRect();
            const dx = event.clientX - drag.startX;
            const dy = event.clientY - drag.startY;
            if (!drag.moved && Math.max(Math.abs(dx), Math.abs(dy)) < 3) return;
            if (!drag.moved) {
                // Capture on the point only after movement so a simple click is not sent to the background.
                drag.target.setPointerCapture?.(event.pointerId);
                setDrag((current) => (current ? { ...current, moved: true } : current));
            }
            const constrainHorizontal = event.shiftKey && Math.abs(dx) >= Math.abs(dy);
            const constrainVertical = event.shiftKey && Math.abs(dy) > Math.abs(dx);
            const tick =
                isBasePoint(drag.tick) || constrainVertical
                    ? drag.tick
                    : snapTick(toTick(event.clientX - rect.left, width), event.ctrlKey || event.metaKey);
            const bpm = constrainHorizontal
                ? drag.bpm
                : Math.round(Math.max(1, Math.min(999, yToBpm(event.clientY - rect.top))));
            setDraft({ tick, bpm });
        },
        [drag, snapTick, toTick, width, yToBpm]
    );

    const finishDrag = useCallback(() => {
        if (!drag || !draft) return;
        if (!drag.moved) {
            setDrag(null);
            setDraft(null);
            return;
        }
        const changed = drag.tick !== draft.tick || drag.bpm !== draft.bpm;
        if (changed && !updateTempoKeyframe(drag.tick, draft)) {
            setStatus('A tempo point already exists at that position.');
            window.setTimeout(() => setStatus(null), 2200);
        } else if (changed) {
            setSelectedTick(draft.tick);
        }
        setDrag(null);
        setDraft(null);
    }, [drag, draft, updateTempoKeyframe]);

    const deleteSelected = useCallback(() => {
        if (!selected || isBasePoint(selected.tick)) return;
        removeTempoKeyframe(selected.tick);
        setSelectedTick(null);
        setMenu(null);
    }, [removeTempoKeyframe, selected]);

    const updateSelected = useCallback(
        (next: Partial<{ tick: number; bpm: number }>) => {
            if (!selected) return;
            const tick = next.tick ?? selected.tick;
            const bpm = next.bpm ?? selected.bpm;
            if (!Number.isFinite(tick) || !Number.isFinite(bpm)) return;
            const result = updateTempoKeyframe(selected.tick, { tick, bpm });
            if (result && next.tick != null) setSelectedTick(tick);
        },
        [selected, updateTempoKeyframe]
    );

    useEffect(() => {
        if (!drag) return;
        const onPointerUp = (event: PointerEvent) => {
            if (event.pointerId === drag.pointerId) finishDrag();
        };
        const onPointerCancel = (event: PointerEvent) => {
            if (event.pointerId !== drag.pointerId) return;
            setDrag(null);
            setDraft(null);
        };
        window.addEventListener('pointerup', onPointerUp);
        window.addEventListener('pointercancel', onPointerCancel);
        return () => {
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('pointercancel', onPointerCancel);
        };
    }, [drag, finishDrag]);

    return (
        <div
            ref={laneRef}
            aria-label="Tempo automation lane"
            className="relative h-full w-full outline-none"
            tabIndex={0}
            onKeyDown={(event) => {
                if (
                    (event.key === 'Delete' || event.key === 'Backspace') &&
                    !isEditableTarget(event.target as Element | null) &&
                    selected &&
                    !isBasePoint(selected.tick)
                ) {
                    event.preventDefault();
                    deleteSelected();
                }
                if (event.key === 'Escape') {
                    setSelectedTick(null);
                    setMenu(null);
                }
            }}
        >
            <div
                className="flex items-center justify-end border-b border-neutral-800 px-2"
                style={{ height: AUTOMATION_HEADER_HEIGHT }}
            >
                {selected && (
                    <div
                        key={selected.tick}
                        className="flex h-5 items-center gap-1 rounded border border-neutral-800 bg-neutral-900 px-1.5 text-[9px]"
                        onPointerDown={(event) => event.stopPropagation()}
                    >
                        <span className="text-amber-300">
                            {isBasePoint(selected.tick) ? 'Bar 1 base' : `Tick ${selected.tick}`}
                        </span>
                        {!isBasePoint(selected.tick) && (
                            <input
                                aria-label="Tempo point tick"
                                type="number"
                                min={0}
                                step={1}
                                defaultValue={selected.tick}
                                className="w-14 rounded bg-neutral-800 px-1 text-white"
                                onBlur={(event) => updateSelected({ tick: Number(event.target.value) })}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter') event.currentTarget.blur();
                                }}
                            />
                        )}
                        <input
                            aria-label="Tempo point BPM"
                            type="number"
                            min={1}
                            max={999}
                            step={0.1}
                            defaultValue={selected.bpm}
                            className="w-12 rounded bg-neutral-800 px-1 text-white"
                            onBlur={(event) => updateSelected({ bpm: Number(event.target.value) })}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') event.currentTarget.blur();
                            }}
                        />
                        {!isBasePoint(selected.tick) && (
                            <Button
                                variant="ghost"
                                size="full"
                                onClick={deleteSelected}
                                className="text-[9px] hover:text-red-300"
                            >
                                Delete
                            </Button>
                        )}
                    </div>
                )}
            </div>
            <svg
                ref={svgRef}
                aria-label="Tempo BPM chart"
                width={width}
                height={chartHeight}
                className="block"
                onDoubleClick={handleDoubleClick}
                onPointerMove={handlePointerMove}
                onClick={(event) => {
                    if (event.target === event.currentTarget) {
                        setSelectedTick(null);
                        setMenu(null);
                    }
                }}
            >
                {gridLines.map((bpm) => (
                    <g key={bpm} className="pointer-events-none">
                        <line x1={0} x2={width} y1={bpmToY(bpm)} y2={bpmToY(bpm)} stroke="rgba(255,255,255,0.06)" />
                        <text x={4} y={bpmToY(bpm) - 2} className="fill-neutral-600 text-[8px] select-none">
                            {bpm}
                        </text>
                    </g>
                ))}
                {curvePath && (
                    <path
                        d={curvePath}
                        fill="none"
                        stroke="rgba(251,191,36,0.55)"
                        strokeWidth={1.5}
                        className="pointer-events-none"
                    />
                )}
                {curvePath && (
                    <path
                        d={`${curvePath} L ${width} ${chartHeight} L 0 ${chartHeight} Z`}
                        fill="rgba(251,191,36,0.06)"
                        className="pointer-events-none"
                    />
                )}
                {keyframes.map((kf) => {
                    const point = drag && draft && drag.tick === kf.tick ? draft : kf;
                    const x = toX(point.tick, width);
                    const y = bpmToY(point.bpm);
                    const active = selectedTick !== null && Math.abs(point.tick - selectedTick) <= TICK_TOLERANCE;
                    const base = isBasePoint(kf.tick);
                    return (
                        <g key={kf.tick}>
                            <rect
                                data-tempo-keyframe-tick={kf.tick}
                                x={x - 11}
                                y={y - 11}
                                width={22}
                                height={22}
                                fill="transparent"
                                className={base ? 'cursor-ns-resize' : 'cursor-grab'}
                                onPointerDown={(event) => handlePointerDown(event, kf.tick, kf.bpm)}
                                onContextMenu={(event) => {
                                    event.preventDefault();
                                    selectAtTick(kf.tick);
                                    if (!base) setMenu({ tick: kf.tick, x: event.clientX, y: event.clientY });
                                }}
                            />
                            <path
                                d={`M${x} ${y - DIAMOND_SIZE} L${x + DIAMOND_SIZE} ${y} L${x} ${y + DIAMOND_SIZE} L${x - DIAMOND_SIZE} ${y} Z`}
                                fill={active ? '#fbbf24' : 'rgba(251,191,36,0.65)'}
                                stroke={active ? '#f59e0b' : 'rgba(251,191,36,0.45)'}
                                strokeWidth={active ? 2 : 1}
                                className="pointer-events-none"
                            />
                            <text
                                x={x}
                                y={y - 12}
                                textAnchor="middle"
                                className={`text-[9px] select-none pointer-events-none ${active ? 'fill-white' : 'fill-neutral-400'}`}
                            >
                                {Math.round(point.bpm * 10) / 10}
                            </text>
                        </g>
                    );
                })}
                {keyframes.length === 0 && (
                    <text
                        x={width / 2}
                        y={chartHeight / 2}
                        textAnchor="middle"
                        className="pointer-events-none fill-neutral-500 text-[11px] select-none"
                    >
                        Double-click to add a tempo change
                    </text>
                )}
            </svg>

            {menu && (
                <CommandContextMenu
                    position={menu}
                    onClose={() => setMenu(null)}
                    ariaLabel="Tempo point actions"
                    entries={[{ label: 'Delete tempo change', danger: true, onSelect: deleteSelected }]}
                />
            )}
            {status && (
                <div className="absolute bottom-1 right-2 rounded bg-neutral-900 px-2 py-1 text-[9px] text-amber-200 shadow">
                    {status}
                </div>
            )}
        </div>
    );
};

export default TempoAutomationLane;
