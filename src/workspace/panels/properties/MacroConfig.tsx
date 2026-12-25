import React, { useState, useEffect, useCallback, useMemo, useRef, useId } from 'react';
import { FaLink, FaTrash, FaPlus, FaPen, FaGripVertical, FaFolderOpen } from 'react-icons/fa';
import { useMacros } from '@context/MacroContext';
import FontInput from '@workspace/forms/inputs/FontInput';
import TimelineTrackSelect from '@workspace/forms/inputs/TimelineTrackSelect';
import { useNumberDrag } from '@workspace/forms/inputs/useNumberDrag';
import { ColorField } from '@workspace/forms/inputs/ColorField';
import AssetSelect from '@workspace/forms/inputs/AssetSelect';
import { Button } from '@workspace/components/Button';
import { TUTORIAL_MIDI_TRACK_MACRO, TUTORIAL_TITLE_MACRO } from '@workspace/onboarding/tutorialMacros';
import { MACRO_CREATE_FAILED, MACRO_NAME_REQUIRED, MACRO_RENAME_FAILED } from '@workspace/userMessages';
import { useMacroAssignments } from '@state/scene';
import type { MacroOptions } from '@state/scene/macros';
import { useSceneStore } from '@state/sceneStore';
import { resolveMacroInput, type MacroInputConfig } from './macroInputOptions';
import { parseNumberInput } from '@workspace/forms/inputs/numberInput';
import type { PropertyTarget } from '@automation/types';

interface MacroConfigProps {
    visualizer?: any; // Add visualizer prop to trigger rerenders
    showAddButton?: boolean;
}

interface Macro {
    name: string;
    type:
        | 'number'
        | 'string'
        | 'boolean'
        | 'color'
        | 'colorAlpha'
        | 'select'
        | 'file'
        | 'file-midi'
        | 'file-image'
        | 'font'
        | 'timelineTrackRef'
        | 'assetRef';
    value: any;
    options: {
        min?: number;
        max?: number;
        step?: number;
        selectOptions?: { value: any; label: string }[];
        accept?: string;
        [key: string]: any;
    };
}

interface MacroAssignment {
    ownerLabel: string;
    target: PropertyTarget;
}

const ASSIGNMENT_PREVIEW_LIMIT = 3;

function formatAssignment({ ownerLabel, target }: MacroAssignment): string {
    return `${ownerLabel} · ${target.propertyPath}`;
}

function MacroAssignmentList({ assignments }: { assignments: MacroAssignment[] }) {
    const [expanded, setExpanded] = useState(false);
    const listId = useId();
    const remaining = assignments.length - ASSIGNMENT_PREVIEW_LIMIT;
    if (!assignments.length) return <div className="macro-assignments">No assignments</div>;

    const showAll = remaining > 0 && expanded;
    const count = `${assignments.length} ${assignments.length === 1 ? 'assignment' : 'assignments'}`;
    return (
        <div className="macro-assignments flex items-start justify-between gap-2">
            <div id={listId} className="min-w-0">
                {showAll ? (
                    <>
                        <div>{count}</div>
                        <ul className="[overflow-wrap:anywhere]">
                            {assignments.map((assignment) => (
                                <li key={JSON.stringify(assignment.target)}>{formatAssignment(assignment)}</li>
                            ))}
                        </ul>
                    </>
                ) : (
                    <div className={remaining > 0 ? 'truncate' : '[overflow-wrap:anywhere]'}>
                        {count}
                        {': '}
                        {assignments.slice(0, ASSIGNMENT_PREVIEW_LIMIT).map(formatAssignment).join(', ')}
                    </div>
                )}
            </div>
            {remaining > 0 && (
                <Button
                    variant="quiet"
                    size="full"
                    className="shrink-0 underline"
                    aria-controls={listId}
                    aria-expanded={showAll}
                    onClick={() => setExpanded((previous) => !previous)}
                >
                    {showAll ? 'Less' : `+${remaining} more`}
                </Button>
            )}
        </div>
    );
}

function MacroNumberInput({
    macro,
    config,
    onCommit,
}: {
    macro: Macro;
    config: MacroInputConfig;
    onCommit: (value: number) => void;
}) {
    const { options, anglePresentation, unit } = config;
    const [draft, setDraft] = useState<string | null>(null);
    useEffect(() => setDraft(null), [macro.value, anglePresentation]);

    const toDisplay = (raw: number) =>
        anglePresentation ? Number(Number(anglePresentation.toDisplay(raw)).toPrecision(15)) : raw;
    const min = typeof options.min === 'number' ? toDisplay(options.min) : undefined;
    const max = typeof options.max === 'number' ? toDisplay(options.max) : undefined;
    const step =
        typeof options.step === 'number' && Number.isFinite(options.step) && options.step > 0
            ? toDisplay(options.step)
            : undefined;
    const display = toDisplay(typeof macro.value === 'number' ? macro.value : 0);
    const displayValue = anglePresentation ? Number(display.toFixed(4)) : display;
    const value = draft ?? String(displayValue);

    const commitDisplay = (next: number) => {
        if ((min !== undefined && next < min) || (max !== undefined && next > max)) return;
        const canonical =
            next === min
                ? options.min
                : next === max
                  ? options.max
                  : anglePresentation
                    ? anglePresentation.fromDisplay(next)
                    : next;
        if (typeof canonical === 'number' && Number.isFinite(canonical)) onCommit(canonical);
    };
    const { onPointerDown, onPointerMove, onPointerUp, onPointerCancel } = useNumberDrag({
        step,
        min,
        max,
        getCurrentValue: () => parseNumberInput(value) ?? displayValue,
        onChange: commitDisplay,
    });

    return (
        <div className="macro-number-field">
            <input
                type="number"
                aria-label={unit ? `${macro.name} (${unit === '°' ? 'degrees' : 'raw value'})` : macro.name}
                title={
                    unit === 'raw'
                        ? 'Mixed assignments share a raw value. Node rotation and element skew read it in radians.'
                        : undefined
                }
                value={value}
                min={min}
                max={max}
                step={step ?? 'any'}
                onChange={(event) => {
                    const text = event.target.value;
                    setDraft(text);
                    const next = parseNumberInput(text);
                    if (next !== null) commitDisplay(next);
                }}
                onBlur={() => setDraft(null)}
                onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
            />
            {unit && <span aria-hidden="true">{unit}</span>}
        </div>
    );
}

const MacroConfig: React.FC<MacroConfigProps> = ({ visualizer, showAddButton = true }) => {
    const {
        macros: contextMacros,
        create,
        updateValue,
        rename,
        reorder,
        delete: deleteMacro,
        assignListener,
    } = useMacros();
    const storeAssignments = useMacroAssignments();
    const sceneElements = useSceneStore((state) => state.elements);
    const assignmentMap = useMemo(() => {
        const map = new Map<string, MacroAssignment[]>();
        for (const entry of storeAssignments) {
            const list = map.get(entry.macroId) ?? [];
            list.push({
                ownerLabel:
                    entry.target.owner.kind === 'node' ? `Host node ${entry.target.owner.id}` : entry.target.owner.id,
                target: entry.target,
            });
            map.set(entry.macroId, list);
        }
        return map;
    }, [storeAssignments]);
    const [macros, setMacros] = useState<Macro[]>(contextMacros as any);
    const [showCreateDialog, setShowCreateDialog] = useState(false);
    const [editingMacroId, setEditingMacroId] = useState<string | null>(null);
    const [macroNameDraft, setMacroNameDraft] = useState('');
    const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
    const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
    const nameInputRef = useRef<HTMLInputElement | null>(null);
    const stringMacroComposingRef = useRef(false);
    const [newMacro, setNewMacro] = useState({
        name: '',
        type: 'number' as 'number' | 'string' | 'boolean' | 'color' | 'select' | 'file' | 'font' | 'timelineTrackRef',
        value: '',
        min: '',
        max: '',
        step: '',
        options: '',
        accept: '.mid,.midi',
        trackType: 'midi' as 'midi' | 'audio',
    });

    useEffect(() => {
        if (editingMacroId && nameInputRef.current) {
            nameInputRef.current.focus();
            nameInputRef.current.select();
        }
    }, [editingMacroId]);

    useEffect(() => {
        if (!editingMacroId) {
            return;
        }
        const exists = macros.some((macro) => macro.name === editingMacroId);
        if (!exists) {
            setEditingMacroId(null);
            setMacroNameDraft('');
        }
    }, [editingMacroId, macros]);

    // Update macros when the store-backed macro list changes
    const updateMacros = useCallback(() => {
        setMacros(contextMacros);
    }, [contextMacros]);

    const handleStartEditingName = useCallback((macroName: string) => {
        setEditingMacroId(macroName);
        setMacroNameDraft(macroName);
    }, []);

    const finishEditingName = useCallback(
        (macroName: string, save: boolean) => {
            if (!save) {
                setEditingMacroId(null);
                setMacroNameDraft('');
                return;
            }

            const trimmed = macroNameDraft.trim();
            if (!trimmed) {
                alert('Macro name cannot be empty.');
                setEditingMacroId(null);
                setMacroNameDraft('');
                return;
            }

            if (trimmed === macroName) {
                setEditingMacroId(null);
                setMacroNameDraft('');
                return;
            }

            const success = rename(macroName, trimmed);
            if (!success) {
                alert(MACRO_RENAME_FAILED);
                return;
            }

            setEditingMacroId(null);
            setMacroNameDraft('');
        },
        [macroNameDraft, rename]
    );

    const handleNameKeyDown = useCallback(
        (event: React.KeyboardEvent<HTMLInputElement>, macroName: string) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                finishEditingName(macroName, true);
            } else if (event.key === 'Escape') {
                event.preventDefault();
                finishEditingName(macroName, false);
            }
        },
        [finishEditingName]
    );

    useEffect(() => {
        // Setup macro manager listener for any macro changes (create/delete/update/import/clear)
        const listener = (_eventType: any, _data: any) => {
            updateMacros();
        };

        const unsubscribe = assignListener(listener);
        updateMacros();
        return () => unsubscribe();
    }, [updateMacros, assignListener]);

    const handleCreateMacro = () => {
        if (!newMacro.name.trim()) {
            alert(MACRO_NAME_REQUIRED);
            return;
        }

        let value: any = newMacro.value;

        // Parse value based on type
        switch (newMacro.type) {
            case 'number':
                value = parseFloat(newMacro.value) || 0;
                break;
            case 'boolean':
                value = newMacro.value === 'true';
                break;
            case 'file':
                value = null; // File macros start with no file selected
                break;
            case 'font':
                if (typeof value !== 'string' || value.trim() === '') value = 'Arial|400';
                break;
            case 'timelineTrackRef':
                value = newMacro.value || null;
                break;
        }

        // Prepare options
        const options: MacroOptions = {};
        if (newMacro.type === 'number') {
            if (newMacro.min) options.min = parseFloat(newMacro.min);
            if (newMacro.max) options.max = parseFloat(newMacro.max);
            if (newMacro.step) options.step = parseFloat(newMacro.step);
        } else if (newMacro.type === 'select') {
            options.selectOptions = newMacro.options
                .split('\n')
                .filter((line) => line.trim())
                .map((line) => {
                    const [value, label] = line.split('|');
                    return { value: value.trim(), label: (label || value).trim() };
                });
        } else if (newMacro.type === 'file') {
            if (newMacro.accept) options.accept = newMacro.accept;
        } else if (newMacro.type === 'timelineTrackRef') {
            options.allowedTrackTypes = [newMacro.trackType];
        }

        // Create the macro
        if (create(newMacro.name, newMacro.type, value, options)) {
            setShowCreateDialog(false);
            setNewMacro({
                name: '',
                type: 'number' as
                    'number' | 'string' | 'boolean' | 'color' | 'select' | 'file' | 'font' | 'timelineTrackRef',
                value: '',
                min: '',
                max: '',
                step: '',
                options: '',
                accept: '.mid,.midi',
                trackType: 'midi',
            });
        } else {
            alert(MACRO_CREATE_FAILED);
        }
    };

    const handleUpdateMacroValue = (name: string, value: any) => {
        console.log(`MacroConfig: Updating macro '${name}' to:`, value);
        const success = updateValue(name, value);
        if (!success) {
            console.warn(`MacroConfig: Failed to update macro '${name}' with value:`, value);
        } else {
            // Trigger visualizer rerender when macro changes
            if (visualizer && visualizer.invalidateRender) {
                visualizer.invalidateRender();
            }
        }
    };

    const handleFileInput = async (macroName: string, file: File | null) => {
        if (!file) return;

        try {
            // Store the actual File object for MIDI files
            updateValue(macroName, file);
            console.log(`File loaded for macro '${macroName}':`, file.name);
        } catch (error) {
            console.error('Error handling file input:', error);
            alert('Error loading file: ' + (error instanceof Error ? error.message : String(error)));
        }
    };

    const handleDeleteMacro = (name: string) => {
        deleteMacro(name);
        setMacros((prev) => prev.filter((m) => m.name !== name));
    };

    const handleDragEnd = () => {
        if (draggedIndex !== null && dragOverIndex !== null && draggedIndex !== dragOverIndex) {
            const newOrder = [...macros];
            const [removed] = newOrder.splice(draggedIndex, 1);
            newOrder.splice(dragOverIndex, 0, removed);
            reorder(newOrder.map((m) => m.name));
        }
        setDraggedIndex(null);
        setDragOverIndex(null);
    };

    const handleShowAssignmentDialog = (macroName: string) => {
        const assignments = assignmentMap.get(macroName) ?? [];
        if (assignments.length === 0) {
            alert(
                `Macro "${macroName}" has no assignments.\n\nTo assign this macro to element properties, you'll need to select an element and look for the macro assignment options in the property editor.`
            );
        } else {
            const assignmentsList = assignments.map((assignment) => `• ${formatAssignment(assignment)}`).join('\n');
            alert(`Macro "${macroName}" is assigned to:\n\n${assignmentsList}`);
        }
    };

    const handleMacroTypeChange = (type: string) => {
        setNewMacro((prev) => {
            const updated = {
                ...prev,
                type: type as
                    'number' | 'string' | 'boolean' | 'color' | 'select' | 'file' | 'font' | 'timelineTrackRef',
            };
            switch (type) {
                case 'number':
                    updated.value = '0';
                    break;
                case 'boolean':
                    updated.value = 'false';
                    break;
                case 'color':
                    updated.value = '#ffffff';
                    break;
                case 'file':
                    updated.value = '';
                    break;
                case 'font':
                    updated.value = 'Arial|400';
                    break;
                case 'timelineTrackRef':
                    updated.value = '';
                    break;
                default:
                    updated.value = '';
            }
            return updated;
        });
    };

    const shouldTreatStringMacroAsTimelineTrack = (macro: Macro) => {
        if (macro.type !== 'string') return false;
        const allowedTypes = macro.options?.allowedTrackTypes;
        if (Array.isArray(allowedTypes) && allowedTypes.length > 0) return true;
        if (typeof macro.options?.allowMultiple === 'boolean') return true;

        const normalizedName = (macro.name || '').replace(/[^a-z0-9]+/gi, '').toLowerCase();
        const trackSuffixes = ['track', 'trackid', 'trackref', 'miditrack', 'miditrackid', 'timelinetrack'];
        const nameSuggestsTrack = trackSuffixes.some((suffix) => normalizedName.endsWith(suffix));
        if (nameSuggestsTrack) return true;

        const valueCandidate = Array.isArray(macro.value) ? macro.value[0] : macro.value;
        if (typeof valueCandidate === 'string' && /(timeline|audio|midi)[-_]?track/i.test(valueCandidate)) {
            return true;
        }
        return false;
    };

    const renderTrackSelectControl = (macro: Macro) => {
        const allowMultiple = Boolean(macro.options?.allowMultiple) || Array.isArray(macro.value);
        const inferTrackTypeFromValue = () => {
            const candidate = Array.isArray(macro.value)
                ? macro.value.find((entry) => typeof entry === 'string')
                : macro.value;
            if (typeof candidate !== 'string') return undefined;
            if (/audio[-_]?track/i.test(candidate)) return ['audio'] as Array<'audio'>;
            if (/midi[-_]?track/i.test(candidate)) return ['midi'] as Array<'midi'>;
            return undefined;
        };
        const allowedTrackTypes =
            (macro.options?.allowedTrackTypes && macro.options.allowedTrackTypes.length > 0
                ? (macro.options.allowedTrackTypes as Array<'midi' | 'audio'>)
                : inferTrackTypeFromValue()) || undefined;

        let normalizedValue: string | string[] | null;
        if (allowMultiple) {
            if (Array.isArray(macro.value)) {
                normalizedValue = macro.value.filter(
                    (entry): entry is string => typeof entry === 'string' && entry.length > 0
                );
            } else if (typeof macro.value === 'string' && macro.value.length > 0) {
                normalizedValue = [macro.value];
            } else {
                normalizedValue = [];
            }
        } else {
            if (typeof macro.value === 'string' && macro.value.length > 0) {
                normalizedValue = macro.value;
            } else if (Array.isArray(macro.value)) {
                normalizedValue =
                    macro.value.find((entry): entry is string => typeof entry === 'string' && entry.length > 0) ?? null;
            } else if (macro.value == null) {
                normalizedValue = null;
            } else {
                normalizedValue = null;
            }
        }

        return (
            <TimelineTrackSelect
                id={`macro-track-${macro.name}`}
                value={normalizedValue as any}
                schema={{ allowMultiple, allowedTrackTypes }}
                onChange={(val: any) => handleUpdateMacroValue(macro.name, val)}
            />
        );
    };

    const renderMacroInput = (macro: Macro, config: MacroInputConfig) => {
        const macroType = (typeof macro.type === 'string' ? macro.type.trim() : macro.type) as Macro['type'];

        switch (macroType) {
            case 'number':
                return (
                    <MacroNumberInput
                        macro={macro}
                        config={config}
                        onCommit={(value) => handleUpdateMacroValue(macro.name, value)}
                    />
                );

            case 'boolean':
                return (
                    <input
                        type="checkbox"
                        aria-label={macro.name}
                        checked={macro.value}
                        onChange={(e) => handleUpdateMacroValue(macro.name, e.target.checked)}
                    />
                );

            case 'color':
            case 'colorAlpha':
                return (
                    <ColorField
                        id={`macro-${macro.name}-color`}
                        value={macro.value}
                        schema={{ default: macroType === 'colorAlpha' ? '#FFFFFFFF' : '#000000' }}
                        includeAlpha={macroType === 'colorAlpha'}
                        triggerLabel={macro.name}
                        onChange={(next) => handleUpdateMacroValue(macro.name, next)}
                    />
                );

            case 'select':
                const options = macro.options.selectOptions || [];
                return (
                    <select
                        aria-label={macro.name}
                        value={macro.value}
                        onChange={(e) => handleUpdateMacroValue(macro.name, e.target.value)}
                    >
                        {options.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                                {opt.label}
                            </option>
                        ))}
                    </select>
                );

            case 'file':
            case 'file-midi':
            case 'file-image':
                const fileName = macro.value && macro.value.name ? macro.value.name : 'No file selected';
                const accept = macro.options.accept || '*';
                return (
                    <div className="macro-file-field">
                        <input
                            type="file"
                            accept={accept}
                            onChange={(e) => handleFileInput(macro.name, e.target.files?.[0] || null)}
                            style={{ display: 'none' }}
                            id={`macro-file-${macro.name}`}
                        />
                        <Button
                            variant="panel"
                            size="full"
                            className="macro-file-trigger"
                            aria-label={`Choose file for ${macro.name}`}
                            onClick={() => document.getElementById(`macro-file-${macro.name}`)?.click()}
                        >
                            <FaFolderOpen size={12} aria-hidden="true" /> Choose File
                        </Button>
                        <span className="macro-file-name" title={fileName}>
                            {fileName}
                        </span>
                    </div>
                );

            case 'font':
                return (
                    <FontInput
                        id={`macro-font-${macro.name}`}
                        value={macro.value || 'Arial|400'}
                        schema={{ default: 'BuiltIn:inter|400' }}
                        onChange={(val: string) => handleUpdateMacroValue(macro.name, val)}
                    />
                );
            case 'timelineTrackRef': {
                return renderTrackSelectControl(macro);
            }
            case 'assetRef': {
                return (
                    <AssetSelect
                        id={`macro-asset-${macro.name}`}
                        value={typeof macro.value === 'string' ? macro.value : null}
                        schema={{ allowedAssetTypes: macro.options?.allowedAssetTypes }}
                        onChange={(val) => handleUpdateMacroValue(macro.name, val)}
                    />
                );
            }
            default: // string
                return (() => {
                    // Heuristic: legacy scenes may store track refs as strings
                    if (macro.type === 'string') {
                        if (shouldTreatStringMacroAsTimelineTrack(macro)) {
                            return renderTrackSelectControl(macro);
                        }
                        if (/track$/i.test(macro.name)) {
                            return (
                                <TimelineTrackSelect
                                    id={`macro-track-${macro.name}`}
                                    value={macro.value ?? null}
                                    schema={{ allowMultiple: false }}
                                    onChange={(val: any) => handleUpdateMacroValue(macro.name, val)}
                                />
                            );
                        }
                    }
                    return (
                        <input
                            id={`macro-value-${macro.name}`}
                            data-tutorial-target={macro.name === TUTORIAL_TITLE_MACRO ? 'edit-title' : undefined}
                            aria-label={macro.name}
                            type="text"
                            value={macro.value}
                            onChange={(e) => {
                                if (stringMacroComposingRef.current) return;
                                handleUpdateMacroValue(macro.name, e.target.value);
                            }}
                            onCompositionStart={() => {
                                stringMacroComposingRef.current = true;
                            }}
                            onCompositionEnd={(e) => {
                                stringMacroComposingRef.current = false;
                                handleUpdateMacroValue(macro.name, (e.target as HTMLInputElement).value);
                            }}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') event.currentTarget.blur();
                            }}
                        />
                    );
                })();
        }
    };

    const renderMacroItem = (macro: Macro, index: number) => {
        const assignments = assignmentMap.get(macro.name) ?? [];
        const config = resolveMacroInput(
            macro,
            assignments.map((assignment) => assignment.target),
            sceneElements
        );
        const isEditingName = editingMacroId === macro.name;

        return (
            <div
                key={macro.name}
                className="macro-item"
                data-macro={macro.name}
                data-tutorial-target={macro.name === TUTORIAL_MIDI_TRACK_MACRO ? 'connect-midi' : undefined}
            >
                <div className="macro-control">
                    <div className="macro-row-header">
                        <div
                            className="shrink-0 cursor-grab px-0.5 text-neutral-500 hover:text-neutral-300 active:cursor-grabbing"
                            title="Drag to reorder"
                            draggable
                            onDragStart={() => setDraggedIndex(index)}
                        >
                            <FaGripVertical size={10} aria-hidden="true" />
                        </div>
                        {isEditingName ? (
                            <input
                                ref={nameInputRef}
                                type="text"
                                value={macroNameDraft}
                                onChange={(event) => setMacroNameDraft(event.target.value)}
                                onBlur={() => finishEditingName(macro.name, true)}
                                onKeyDown={(event) => handleNameKeyDown(event, macro.name)}
                                className="macro-name-input"
                                aria-label="Macro name"
                            />
                        ) : (
                            <span
                                className="macro-name"
                                title={macro.name}
                                onDoubleClick={() => handleStartEditingName(macro.name)}
                            >
                                {macro.name}
                            </span>
                        )}
                        <div className="macro-actions">
                            <Button
                                variant="quiet"
                                size="full"
                                disabled={isEditingName}
                                onClick={() => handleStartEditingName(macro.name)}
                                title="Edit macro name"
                                aria-label="Edit macro name"
                            >
                                <FaPen size={12} aria-hidden="true" />
                            </Button>
                            <Button
                                variant="quiet"
                                size="full"
                                onClick={() => handleShowAssignmentDialog(macro.name)}
                                title="Manage Assignments"
                                aria-label="Manage Assignments"
                            >
                                <FaLink size={14} aria-hidden="true" />
                            </Button>
                            <Button
                                variant="quiet"
                                size="full"
                                onClick={() => handleDeleteMacro(macro.name)}
                                title="Delete Macro"
                                aria-label="Delete Macro"
                            >
                                <FaTrash size={13} aria-hidden="true" />
                            </Button>
                        </div>
                    </div>
                    <div className="macro-value">{renderMacroInput({ ...macro, options: config.options }, config)}</div>
                </div>
                <MacroAssignmentList assignments={assignments} />
            </div>
        );
    };

    useEffect(() => {
        if (!showAddButton) {
            setShowCreateDialog(false);
        }
    }, [showAddButton]);

    return (
        <div className="macro-config">
            <div className="macro-header">
                <h4 className="flex items-center gap-2">Macros</h4>
                {showAddButton && (
                    <Button
                        variant="primary"
                        size="sm"
                        onClick={() => setShowCreateDialog(true)}
                        className="inline-flex items-center gap-1"
                    >
                        <FaPlus size={14} /> <span>Add Macro</span>
                    </Button>
                )}
            </div>

            <div className="macro-list">
                {macros.length === 0 ? (
                    <div className="macro-empty">
                        No macros defined. Create a macro to control multiple properties at once.
                    </div>
                ) : (
                    macros.map((macro, index) => (
                        <div
                            key={macro.name}
                            onDragOver={(e) => {
                                e.preventDefault();
                                setDragOverIndex(index);
                            }}
                            onDragEnd={handleDragEnd}
                            style={{ opacity: draggedIndex === index ? 0.4 : 1 }}
                            className={
                                dragOverIndex === index && draggedIndex !== index ? 'border-t-2 border-t-blue-400' : ''
                            }
                        >
                            {renderMacroItem(macro, index)}
                        </div>
                    ))
                )}
            </div>

            {showCreateDialog && showAddButton && (
                <div className="macro-create-dialog">
                    <div className="dialog-content">
                        <h4>Create New Macro</h4>
                        <div className="form-group">
                            <label htmlFor="newMacroName">Macro Name:</label>
                            <input
                                type="text"
                                id="newMacroName"
                                placeholder="e.g., MainTempo, PrimaryColor"
                                value={newMacro.name}
                                onChange={(e) => setNewMacro((prev) => ({ ...prev, name: e.target.value }))}
                            />
                        </div>
                        <div className="form-group">
                            <label htmlFor="newMacroType">Type:</label>
                            <select
                                id="newMacroType"
                                value={newMacro.type}
                                onChange={(e) => handleMacroTypeChange(e.target.value)}
                            >
                                <option value="number">Number</option>
                                <option value="string">Text</option>
                                <option value="boolean">Boolean</option>
                                <option value="color">Color</option>
                                <option value="select">Select</option>
                                <option value="file">File</option>
                                <option value="font">Font</option>
                                <option value="timelineTrackRef">Timeline Track</option>
                            </select>
                        </div>
                        {newMacro.type === 'timelineTrackRef' && (
                            <>
                                <div className="form-group">
                                    <label htmlFor="newMacroTrackType">Track Type:</label>
                                    <select
                                        id="newMacroTrackType"
                                        value={newMacro.trackType}
                                        onChange={(e) => {
                                            const trackType = e.target.value === 'audio' ? 'audio' : 'midi';
                                            setNewMacro((prev) => ({ ...prev, trackType, value: '' }));
                                        }}
                                    >
                                        <option value="midi">MIDI</option>
                                        <option value="audio">Audio</option>
                                    </select>
                                </div>
                                <div className="form-group">
                                    <label htmlFor="newMacroValue">Default Value:</label>
                                    <TimelineTrackSelect
                                        id="newMacroValue"
                                        value={newMacro.value || null}
                                        schema={{ allowedTrackTypes: [newMacro.trackType] }}
                                        onChange={(value) =>
                                            setNewMacro((prev) => ({
                                                ...prev,
                                                value: typeof value === 'string' ? value : '',
                                            }))
                                        }
                                    />
                                </div>
                            </>
                        )}
                        {newMacro.type !== 'font' && newMacro.type !== 'timelineTrackRef' && (
                            <div className="form-group">
                                <label htmlFor="newMacroValue">Default Value:</label>
                                <input
                                    type={newMacro.type === 'number' ? 'number' : 'text'}
                                    id="newMacroValue"
                                    value={newMacro.value}
                                    onChange={(e) => setNewMacro((prev) => ({ ...prev, value: e.target.value }))}
                                    disabled={newMacro.type === 'file'}
                                    placeholder={newMacro.type === 'file' ? 'No file selected' : ''}
                                />
                            </div>
                        )}
                        {newMacro.type === 'font' && (
                            <div className="form-group">
                                <label>Default Font:</label>
                                <FontInput
                                    id="newMacroFont"
                                    value={newMacro.value || 'Arial|400'}
                                    schema={{ default: 'BuiltIn:inter|400' }}
                                    onChange={(val: string) => setNewMacro((prev) => ({ ...prev, value: val }))}
                                />
                            </div>
                        )}
                        {newMacro.type === 'number' && (
                            <div className="form-group" id="numberOptions">
                                <label>Number Range:</label>
                                <input
                                    type="number"
                                    placeholder="Min"
                                    style={{ width: '45%' }}
                                    value={newMacro.min}
                                    onChange={(e) => setNewMacro((prev) => ({ ...prev, min: e.target.value }))}
                                />
                                <input
                                    type="number"
                                    placeholder="Max"
                                    style={{ width: '45%' }}
                                    value={newMacro.max}
                                    onChange={(e) => setNewMacro((prev) => ({ ...prev, max: e.target.value }))}
                                />
                                <input
                                    type="number"
                                    placeholder="Step"
                                    style={{ width: '100%', marginTop: '5px' }}
                                    value={newMacro.step}
                                    onChange={(e) => setNewMacro((prev) => ({ ...prev, step: e.target.value }))}
                                />
                            </div>
                        )}
                        {newMacro.type === 'select' && (
                            <div className="form-group" id="selectOptions">
                                <label>Select Options (one per line, format: value|label):</label>
                                <textarea
                                    rows={4}
                                    placeholder="option1|Option 1&#10;option2|Option 2"
                                    value={newMacro.options}
                                    onChange={(e) => setNewMacro((prev) => ({ ...prev, options: e.target.value }))}
                                />
                            </div>
                        )}
                        {newMacro.type === 'file' && (
                            <div className="form-group" id="fileOptions">
                                <label htmlFor="newMacroAccept">Accepted File Types:</label>
                                <input
                                    type="text"
                                    id="newMacroAccept"
                                    placeholder=".mid,.midi"
                                    value={newMacro.accept}
                                    onChange={(e) => setNewMacro((prev) => ({ ...prev, accept: e.target.value }))}
                                />
                            </div>
                        )}
                        {newMacro.type === 'font' && (
                            <div className="form-group" id="fontInfo">
                                <small>Select a font family and weight. Stored as Family|Weight.</small>
                            </div>
                        )}
                        <div className="dialog-actions">
                            <Button variant="navy" size="full" onClick={handleCreateMacro}>
                                Create
                            </Button>
                            <Button variant="neutral" size="full" onClick={() => setShowCreateDialog(false)}>
                                Cancel
                            </Button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default MacroConfig;
