import React, { useRef, useState } from 'react';
import { FaTrash, FaGripVertical, FaVolumeUp } from 'react-icons/fa';
import { useTimelineStore } from '@state/timelineStore';
import { useSelectionStore } from '@state/selectionStore';
import { computeTrackRowSizing } from './trackRowSizing';
import { TrackGainControl } from './TrackGainControl';

interface TrackEditorRowProps {
    trackId: string;
    isDragOver?: boolean;
    dragHandleProps?: React.HTMLAttributes<HTMLDivElement>;
}

const TrackEditorRow: React.FC<TrackEditorRowProps> = ({ trackId, isDragOver, dragHandleProps }) => {
    const track = useTimelineStore((s) => s.tracks[trackId]);
    const removeTrack = useTimelineStore((s) => s.removeTrack);
    const updateTrack = useTimelineStore((s) => s.updateTrack);
    const selected = useSelectionStore((s) => s.selectedTrackIds.includes(trackId));
    const selectTracks = useSelectionStore((s) => s.selectTracks);
    const setTrackMute = useTimelineStore((s) => s.setTrackMute);
    const setTrackSolo = useTimelineStore((s) => s.setTrackSolo);
    const midiPreviewEnabled = useTimelineStore((s) => Boolean(s.midiPreviewTrackIds[trackId]));
    const toggleMidiPreview = useTimelineStore((s) => s.toggleMidiPreview);
    const rowHeight = useTimelineStore((s) => s.rowHeight);
    const [editingName, setEditingName] = useState(false);
    const nameInputRef = useRef<HTMLInputElement>(null);

    if (!track) return null;

    const commitName = () => {
        const val = nameInputRef.current?.value?.trim();
        if (val && val !== track.name) {
            void updateTrack(trackId, { name: val });
        }
        setEditingName(false);
    };

    const { controlSize, pillHeight, baseFontSize, smallFontSize } = computeTrackRowSizing(rowHeight);

    return (
        <div
            className={`timeline-track-editor-row ${isDragOver ? 'is-drag-over' : ''} ${selected ? 'is-selected' : ''}`}
            onClick={() => selectTracks([trackId])}
            role="button"
            title={selected ? 'Selected' : 'Click to select'}
            style={{ height: rowHeight, minHeight: rowHeight, fontSize: baseFontSize }}
        >
            {/* Drag handle */}
            <div className="timeline-track-editor-row__drag-handle" title="Drag to reorder" {...dragHandleProps}>
                <FaGripVertical size={10} />
            </div>
            <div className="timeline-track-editor-row__name">
                {/* Name — double-click to edit */}
                {editingName ? (
                    <input
                        ref={nameInputRef}
                        aria-label="Track name"
                        className="truncate rounded border border-blue-400 bg-neutral-800 px-1 text-neutral-100 focus:outline-none"
                        style={{
                            fontSize: baseFontSize,
                            height: pillHeight,
                            minWidth: 0,
                            width: '100%',
                            maxWidth: 120,
                        }}
                        defaultValue={track.name}
                        autoFocus
                        onBlur={commitName}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                commitName();
                            } else if (e.key === 'Escape') {
                                setEditingName(false);
                            }
                        }}
                        onClick={(e) => e.stopPropagation()}
                    />
                ) : (
                    <div
                        className="truncate text-neutral-200 cursor-text"
                        title={`${track.name} (double-click to rename)`}
                        onDoubleClick={(e) => {
                            e.stopPropagation();
                            setEditingName(true);
                        }}
                    >
                        {track.name}
                    </div>
                )}
            </div>
            <div className="timeline-track-editor-row__controls">
                {track.type === 'midi' && (
                    <button
                        type="button"
                        aria-label={midiPreviewEnabled ? 'Disable MIDI test sound' : 'Enable MIDI test sound'}
                        className={`timeline-track-editor-row__button ${midiPreviewEnabled ? 'is-active is-previewing' : ''}`}
                        onClick={(e) => {
                            e.stopPropagation();
                            toggleMidiPreview(trackId);
                        }}
                        title={midiPreviewEnabled ? 'Test sound on (click to disable)' : 'Enable test sound'}
                        style={{ height: pillHeight, minHeight: pillHeight, fontSize: smallFontSize }}
                    >
                        <FaVolumeUp size={14} aria-hidden="true" />
                    </button>
                )}
                {/* Mute / Solo (audio only for now, easily extend) */}
                {track.type === 'audio' && (
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                            aria-label={track.mute ? 'Unmute track' : 'Mute track'}
                            className={`timeline-track-editor-row__button ${track.mute ? 'is-active is-muted' : ''}`}
                            onClick={() => {
                                void setTrackMute(trackId, !track.mute);
                            }}
                            title={track.mute ? 'Muted (click to unmute)' : 'Mute track'}
                            style={{ height: pillHeight, minHeight: pillHeight, fontSize: smallFontSize }}
                        >
                            M
                        </button>
                        <button
                            aria-label={track.solo ? 'Unsolo track' : 'Solo track'}
                            className={`timeline-track-editor-row__button ${track.solo ? 'is-active is-solo' : ''}`}
                            onClick={() => {
                                void setTrackSolo(trackId, !track.solo);
                            }}
                            title={track.solo ? 'Solo active (click to clear)' : 'Solo track'}
                            style={{ height: pillHeight, minHeight: pillHeight, fontSize: smallFontSize }}
                        >
                            S
                        </button>
                    </div>
                )}
                {track.type === 'audio' && (
                    <TrackGainControl track={track} height={pillHeight} fontSize={smallFontSize} />
                )}
            </div>
            {/* Delete */}
            <button
                className="timeline-track-editor-row__delete"
                title="Delete track"
                aria-label="Delete track"
                onClick={(e) => {
                    e.stopPropagation();
                    removeTrack(trackId);
                }}
                style={{ width: controlSize, height: pillHeight }}
            >
                <FaTrash size={14} />
            </button>
        </div>
    );
};

export default TrackEditorRow;
