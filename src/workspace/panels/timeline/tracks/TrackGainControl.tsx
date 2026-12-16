import { useLayoutEffect, useRef, useState } from 'react';
import type { AudioTrack } from '@audio/audioTypes';
import { clamp } from '@math/transforms/numeric';
import { useTimelineStore } from '@state/timelineStore';
import { parseNumberInput } from '@workspace/forms/inputs/numberInput';
import { useNumberDrag } from '@workspace/forms/inputs/useNumberDrag';

const MIN_DB = -60;
const MAX_DB = 6;
const GAIN_SENSITIVITY = { normal: 0.2, shift: 0.02 };

export function TrackGainControl({ track, height, fontSize }: { track: AudioTrack; height: number; fontSize: number }) {
    const setTrackGain = useTimelineStore((state) => state.setTrackGain);
    const inputRef = useRef<HTMLInputElement>(null);
    const [draft, setDraft] = useState<string | null>(null);
    const editing = draft !== null;
    const gain = track.gain ?? 1;
    const db = gain > 0 ? 20 * Math.log10(gain) : -Infinity;
    const display = Number.isFinite(db) ? db.toFixed(1) : '-inf';
    const exact = Number(db.toFixed(6));
    const editValue = Number.isFinite(exact) && exact !== Number(display) ? String(exact) : display;

    const writeDb = (value: number, mergeKey?: string) => {
        void setTrackGain(track.id, 10 ** (clamp(value, MIN_DB, MAX_DB) / 20), mergeKey);
    };
    const drag = useNumberDrag({
        disabled: editing,
        step: 0.1,
        min: MIN_DB,
        max: MAX_DB,
        sensitivity: GAIN_SENSITIVITY,
        getCurrentValue: () => clamp(db, MIN_DB, MAX_DB),
        onChange: (value, meta) => {
            // Each update reaches the audio engine immediately. The merge key groups this gesture in undo history.
            if (!meta?.finalize) writeDb(value, meta?.sessionId);
        },
    });

    useLayoutEffect(() => {
        if (!editing) return;
        inputRef.current?.focus();
        inputRef.current?.select();
    }, [editing]);

    const commit = () => {
        if (draft === null) return;
        setDraft(null);
        const raw = draft.trim().toLowerCase();
        if (raw === editValue) return;
        const value = ['-inf', 'inf', '−inf'].includes(raw) ? MIN_DB : parseNumberInput(raw);
        if (value !== null) writeDb(value);
    };

    return (
        <div
            className="timeline-track-editor-row__gain"
            data-preserve-selection="true"
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <span className="opacity-70" style={{ fontSize }}>
                dB
            </span>
            <input
                ref={inputRef}
                aria-label="Track gain (dB)"
                title="Drag up or down to adjust volume. Hold Shift for fine adjustment. Double-click or press Enter to type a value. Ctrl/Cmd-click to reset to 0 dB."
                className={`w-8 rounded border border-neutral-800 bg-neutral-800 px-0.5 tabular-nums text-neutral-200 focus:border-blue-400 focus:outline-none ${editing ? 'cursor-text' : 'cursor-ns-resize select-none touch-none'}`}
                type="text"
                inputMode="decimal"
                style={{ height, minHeight: height, fontSize }}
                value={draft ?? display}
                readOnly={!editing}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={commit}
                onDoubleClick={(event) => {
                    if (!editing && !event.ctrlKey && !event.metaKey) setDraft(editValue);
                }}
                onClick={(event) => {
                    if (!editing && (event.ctrlKey || event.metaKey)) writeDb(0);
                }}
                onContextMenu={(event) => {
                    // macOS can deliver Control-click as a context-menu action.
                    if (!editing && event.ctrlKey) {
                        event.preventDefault();
                        writeDb(0);
                    }
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        if (editing) commit();
                        else setDraft(editValue);
                    } else if (editing && event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        setDraft(null);
                    }
                }}
                onPointerDown={(event) => {
                    if (editing || event.button !== 0) return;
                    event.preventDefault();
                    if (event.ctrlKey || event.metaKey) return;
                    event.currentTarget.setPointerCapture?.(event.pointerId);
                    drag.onPointerDown(event);
                }}
                onPointerMove={drag.onPointerMove}
                onPointerUp={drag.onPointerUp}
                onPointerCancel={drag.onPointerCancel}
                onLostPointerCapture={drag.onPointerCancel}
            />
        </div>
    );
}
