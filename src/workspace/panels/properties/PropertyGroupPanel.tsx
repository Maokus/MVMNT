import React, { useMemo, useState, useRef, useEffect } from 'react';
import type {
    ElementPropertyDefinition as PropertyDefinition,
    ElementPropertyGroup as PropertyGroup,
} from '@mvmnt-app/plugin-sdk';
import FormInput, { type FormInputChange } from '@workspace/forms/inputs/FormInput';
// @ts-ignore
import { useMacros } from '@context/MacroContext';
import { FaLink, FaMusic, FaExclamationTriangle } from 'react-icons/fa';
import KeyframeControl, { isAutomatableType } from './KeyframeControl';
import { hoveredPropertyRef } from './hoveredPropertyRef';
import { PropertyLayoutRenderer } from './PropertyLayoutRenderer';
import { PropertyControlRow } from './PropertyControlRow';
import { elementPropertyPresentation } from '@state/scene/propertyCatalog';

const propertyPassesVisibility = (property: PropertyDefinition, values: Record<string, unknown>) =>
    !property.visibleWhen?.length ||
    property.visibleWhen.every((rule) =>
        'equals' in rule
            ? values[rule.key] === rule.equals
            : 'notEquals' in rule
              ? values[rule.key] !== rule.notEquals
              : 'truthy' in rule
                ? Boolean(values[rule.key])
                : !values[rule.key]
    );

type SupportedFormInputType =
    | 'text'
    | 'longString'
    | 'number'
    | 'boolean'
    | 'color'
    | 'colorAlpha'
    | 'select'
    | 'file'
    | 'font'
    | 'timelineTrackRef'
    | 'audioAnalysisProfile'
    | 'assetRef';

function resolveFormInputType(property: PropertyDefinition): SupportedFormInputType | null {
    const rawType = typeof property.type === 'string' ? property.type : undefined;
    if (rawType === 'string') {
        return 'text';
    }
    if (rawType === 'longString') {
        return 'longString';
    }
    if (
        rawType === 'number' ||
        rawType === 'boolean' ||
        rawType === 'color' ||
        rawType === 'colorAlpha' ||
        rawType === 'select' ||
        rawType === 'font' ||
        rawType === 'timelineTrackRef' ||
        rawType === 'audioAnalysisProfile' ||
        rawType === 'assetRef'
    ) {
        return rawType as SupportedFormInputType;
    }
    if (rawType === 'file' || rawType === 'file-midi' || rawType === 'file-image') {
        return 'file';
    }
    return null;
}

interface PropertyGroupPanelProps {
    group: PropertyGroup;
    properties: readonly PropertyDefinition[];
    values: { [key: string]: any };
    macroAssignments: { [key: string]: string };
    elementId: string;
    delinkedKeys?: Set<string>;
    onValueChange: (key: string, value: any, meta?: FormInputChange['meta']) => void;
    onValuesChange?: (patch: Record<string, any>, meta?: FormInputChange['meta']) => void;
    onMacroAssignment: (propertyKey: string, macroName: string) => void;
    onCollapseToggle: (groupId: string, recursive?: boolean) => void;
    recursiveCollapse?: { collapsed: boolean; revision: number };
    useLayout?: boolean;
}

const PropertyGroupPanel: React.FC<PropertyGroupPanelProps> = ({
    group,
    properties,
    values,
    macroAssignments,
    elementId,
    delinkedKeys,
    onValueChange,
    onValuesChange,
    onMacroAssignment,
    onCollapseToggle,
    recursiveCollapse,
    useLayout = true,
}) => {
    const { macros: macroList, create: createMacro } = useMacros();
    const macrosSource = useMemo(() => macroList as any[], [macroList]);
    const macroLookup = useMemo(
        () => new Map((macrosSource as any[]).map((macro: any) => [macro.name, macro])),
        [macrosSource]
    );
    const reportedUnsupportedTypesRef = useRef<Set<string>>(new Set());

    const canAssignMacro = (propertyType: string) => {
        return [
            'number',
            'string',
            'longString',
            'boolean',
            'color',
            'colorAlpha',
            'select',
            'file',
            'font',
            'timelineTrackRef',
            'assetRef',
        ].includes(propertyType);
    };

    const getMacroOptions = (propertyType: string, propertySchema: PropertyDefinition) => {
        let macroType = propertyType;
        if (macroType === 'file') {
            const accept = propertySchema?.accept;
            let targetFileType = 'file';
            if (accept) {
                if (accept.includes('.mid') || accept.includes('.midi')) {
                    targetFileType = 'file-midi';
                } else if (accept.includes('image')) {
                    targetFileType = 'file-image';
                }
            }
            return (macrosSource as any[]).filter(
                (macro: any) => macro.type === targetFileType || macro.type === 'file'
            );
        }
        if (macroType === 'font') {
            return (macrosSource as any[]).filter((macro: any) => macro.type === 'font');
        }
        if (macroType === 'colorAlpha') {
            return (macrosSource as any[]).filter(
                (macro: any) => macro.type === 'colorAlpha' || macro.type === 'color'
            );
        }
        if (macroType === 'assetRef') {
            return (macrosSource as any[]).filter((macro: any) => macro.type === 'assetRef');
        }
        return (macrosSource as any[]).filter((macro: any) => macro.type === macroType);
    };

    const mapPropertyToMacroType = (
        prop: PropertyDefinition,
        currentValue: any
    ): { type: string; options: any; value: any } => {
        let macroType: string = prop.type;
        if (macroType === 'file') {
            if (prop.accept) {
                if (/(\.mid|\.midi)/i.test(prop.accept)) macroType = 'file-midi';
                else if (/image/i.test(prop.accept)) macroType = 'file-image';
            }
        }
        let value = currentValue;
        if (value === undefined) value = prop.default;
        const options: any = {};
        switch (macroType) {
            case 'number':
                if (typeof value !== 'number') value = typeof value === 'string' ? parseFloat(value) || 0 : 0;
                break;
            case 'select':
                if (prop.options) options.selectOptions = prop.options;
                break;
            case 'file':
            case 'file-midi':
            case 'file-image':
                if (prop.accept) options.accept = prop.accept;
                if (value && typeof value !== 'object') value = null;
                break;
            case 'boolean':
                value = !!value;
                break;
            case 'colorAlpha':
                if (typeof value !== 'string') {
                    value = typeof prop.default === 'string' ? prop.default : '#000000FF';
                }
                break;
            case 'font':
                if (typeof value !== 'string' || !value) value = 'Arial|400';
                break;
            case 'timelineTrackRef':
                if (prop.allowMultiple !== undefined) options.allowMultiple = prop.allowMultiple;
                if (Array.isArray(prop.allowedTrackTypes) && prop.allowedTrackTypes.length > 0) {
                    options.allowedTrackTypes = [...prop.allowedTrackTypes];
                } else {
                    options.allowedTrackTypes = ['midi'];
                }
                if (value == null) value = null;
                break;
            case 'assetRef':
                if (Array.isArray(prop.allowedAssetTypes) && prop.allowedAssetTypes.length > 0) {
                    options.allowedAssetTypes = [...prop.allowedAssetTypes];
                }
                if (typeof value !== 'string' || !value) value = null;
                break;
            default:
                if (value == null) value = '';
        }
        return { type: macroType, options, value };
    };

    const MacroAssignmentControl: React.FC<{
        propertyKey: string;
        property: PropertyDefinition;
        currentValue: any;
        assignedMacro?: string;
        isAssigned: boolean;
        macros: any[];
        onAssign: (macroName: string) => void;
    }> = ({ propertyKey, property, currentValue, assignedMacro, isAssigned, macros, onAssign }) => {
        const [isOpen, setIsOpen] = useState(false);
        const triggerRef = useRef<HTMLButtonElement | null>(null);
        const menuRef = useRef<HTMLDivElement | null>(null);

        useEffect(() => {
            if (!isOpen) return;

            const handleClickOutside = (event: MouseEvent) => {
                if (
                    menuRef.current &&
                    !menuRef.current.contains(event.target as Node) &&
                    triggerRef.current &&
                    !triggerRef.current.contains(event.target as Node)
                ) {
                    setIsOpen(false);
                }
            };

            const handleKeyDown = (event: KeyboardEvent) => {
                if (event.key === 'Escape') {
                    setIsOpen(false);
                }
            };

            document.addEventListener('mousedown', handleClickOutside);
            document.addEventListener('keydown', handleKeyDown);

            return () => {
                document.removeEventListener('mousedown', handleClickOutside);
                document.removeEventListener('keydown', handleKeyDown);
            };
        }, [isOpen]);

        const handleAssign = (macroName: string) => {
            onAssign(macroName);
            setIsOpen(false);
        };

        const assignedMacroExists = isAssigned && assignedMacro ? true : false;
        const displayLabel = (() => {
            if (assignedMacroExists && assignedMacro) {
                return (
                    <span className="inline-flex items-center gap-1">
                        <FaMusic size={12} aria-hidden="true" /> {assignedMacro}
                    </span>
                );
            }
            if (assignedMacro && !assignedMacroExists) {
                return (
                    <span className="inline-flex items-center gap-1">
                        <FaExclamationTriangle size={12} aria-hidden="true" /> {assignedMacro}
                    </span>
                );
            }
            return (
                <span className="inline-flex items-center gap-1">
                    <FaLink size={12} aria-hidden="true" /> Assign Macro
                </span>
            );
        })();

        const hasMacros = macros.length > 0;
        const canRemove = !!assignedMacro;

        const generateMacroName = () => {
            const baseSource = property.label || property.key || 'Macro';
            const base =
                baseSource
                    .replace(/[^a-zA-Z0-9]+/g, ' ')
                    .trim()
                    .split(/\s+/)
                    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                    .join('') || 'Macro';
            let candidate = base;
            let i = 1;
            while (macroLookup.has(candidate)) {
                candidate = base + i;
                i++;
            }
            return candidate;
        };

        const createAndAssignNewMacro = () => {
            const name = generateMacroName();
            const { type, options, value } = mapPropertyToMacroType(property, currentValue);
            const success = createMacro(name, type as any, value, options);
            if (success) {
                onAssign(name);
            } else {
                console.warn('[PropertyGroupPanel] Failed to auto-create macro', { name, type, value });
            }
        };

        return (
            <div className="ae-macro-assignment">
                <button
                    ref={triggerRef}
                    type="button"
                    className={`ae-macro-trigger ${assignedMacroExists ? 'assigned' : ''}`}
                    onClick={(event) => {
                        event.stopPropagation();
                        if (!hasMacros && !assignedMacro) {
                            createAndAssignNewMacro();
                        } else {
                            setIsOpen((prev) => !prev);
                        }
                    }}
                    title="assign to macro"
                >
                    <span className="ae-macro-label-text">{assignedMacro ? displayLabel : <FaLink />}</span>
                    {(hasMacros || assignedMacro) && <span className="ae-macro-caret">▼</span>}
                </button>
                {isOpen && (
                    <div ref={menuRef} className="ae-macro-menu">
                        <div className="ae-macro-options">
                            {hasMacros && <div className="ae-macro-divider" />}
                            {hasMacros ? (
                                macros.map((macro: any) => (
                                    <button
                                        key={`${propertyKey}-${macro.name}`}
                                        type="button"
                                        className="ae-macro-option"
                                        onClick={() => handleAssign(macro.name)}
                                    >
                                        {macro.name}
                                    </button>
                                ))
                            ) : (
                                <div className="ae-macro-empty">No macros available</div>
                            )}
                            {canRemove && (
                                <>
                                    <div className="ae-macro-divider" />
                                    <button
                                        type="button"
                                        className="ae-macro-option danger"
                                        onClick={() => handleAssign('')}
                                    >
                                        Remove Macro
                                    </button>
                                </>
                            )}
                            <button
                                type="button"
                                className="ae-macro-option"
                                onClick={() => {
                                    createAndAssignNewMacro();
                                    setIsOpen(false);
                                }}
                            >
                                + Assign to New Macro
                            </button>
                        </div>
                    </div>
                )}
            </div>
        );
    };

    const renderPropertyRow = (property: PropertyDefinition, { nested = false } = {}) => {
        const value = values[property.key];
        const assignedMacro = macroAssignments[property.key];
        const macroExists = assignedMacro ? macroLookup.has(assignedMacro) : false;
        const isAssignedToMacro = !!assignedMacro && macroExists;
        const presentation = elementPropertyPresentation(property.key);
        const canonicalValue = isAssignedToMacro ? macroLookup.get(assignedMacro).value : value;
        const display = presentation.toDisplay(canonicalValue);
        const displayValue =
            presentation.unit === '°' && typeof display === 'number' ? Number(display.toFixed(4)) : display;

        const handleInputChange = (payload: any) => {
            if (payload && typeof payload === 'object' && 'value' in payload) {
                const change = payload as FormInputChange;
                onValueChange(property.key, presentation.fromDisplay(change.value), change.meta);
            } else {
                onValueChange(property.key, presentation.fromDisplay(payload));
            }
        };

        const resolvedInputType = resolveFormInputType(property);
        if (!resolvedInputType) {
            if (!reportedUnsupportedTypesRef.current.has(property.type)) {
                reportedUnsupportedTypesRef.current.add(property.type);
                console.error('[PropertyGroupPanel] Unsupported property type encountered', {
                    key: property.key,
                    type: property.type,
                });
            }

            return (
                <div
                    key={property.key}
                    className={`ae-property-row ae-property-row-error${nested ? ' ae-property-row-nested' : ''}`}
                >
                    <div className="ae-property-label">
                        <span className="ae-property-animation-slot" aria-hidden="true" />
                        <span className="ae-property-name" title={property.description}>
                            {property.label ?? property.key}
                        </span>
                    </div>
                    <div className="ae-property-controls">
                        <div className="ae-property-error" role="alert">
                            <strong>Unsupported property</strong>
                            <span>
                                “{property.label ?? property.key}” uses the retired “{property.type}” input. Update the
                                element schema or saved scene to remove this control.
                            </span>
                        </div>
                    </div>
                </div>
            );
        }

        const schemaForInput = (() => {
            if (property.type === 'audioAnalysisProfile') {
                const trackRef = property.trackPropertyKey
                    ? (values[property.trackPropertyKey] ?? null)
                    : (values.audioTrackId ?? null);
                return {
                    ...property,
                    trackId: trackRef,
                };
            }
            return property;
        })();

        const commonProps = {
            id: `config-${property.key}`,
            value: displayValue,
            schema: schemaForInput,
            disabled: isAssignedToMacro,
            title: property.description,
            onChange: handleInputChange,
        };

        const inputType = resolvedInputType;
        const hasAnimationIcon = canAssignMacro(property.type);
        const isDelinked = delinkedKeys?.has(property.key) ?? false;

        return (
            <PropertyControlRow
                key={`${elementId}:${property.key}`}
                label={property.label}
                description={property.description}
                nested={nested}
                delinked={isDelinked}
                onMouseEnter={
                    isAutomatableType(property.type)
                        ? () => {
                              hoveredPropertyRef.current = {
                                  owner: { kind: 'element', id: elementId },
                                  propertyKey: property.key,
                                  propertyType: property.type,
                              };
                          }
                        : undefined
                }
                onMouseLeave={
                    isAutomatableType(property.type)
                        ? () => {
                              if (
                                  hoveredPropertyRef.current?.owner.kind === 'element' &&
                                  hoveredPropertyRef.current.owner.id === elementId &&
                                  hoveredPropertyRef.current.propertyKey === property.key
                              ) {
                                  hoveredPropertyRef.current = null;
                              }
                          }
                        : undefined
                }
                animationControl={
                    isAutomatableType(property.type) ? (
                        <KeyframeControl
                            elementId={elementId}
                            propertyKey={property.key}
                            propertyType={property.type}
                            currentValue={values[property.key]}
                            isDelinked={isDelinked}
                        />
                    ) : null
                }
                macroControl={
                    canAssignMacro(property.type) ? (
                        <MacroAssignmentControl
                            propertyKey={property.key}
                            property={property}
                            currentValue={values[property.key]}
                            assignedMacro={macroAssignments[property.key]}
                            isAssigned={!!macroAssignments[property.key]}
                            macros={getMacroOptions(property.type, property)}
                            onAssign={(macroName) => onMacroAssignment(property.key, macroName)}
                        />
                    ) : null
                }
            >
                <FormInput
                    id={commonProps.id}
                    type={inputType}
                    value={commonProps.value}
                    schema={commonProps.schema}
                    disabled={commonProps.disabled}
                    title={commonProps.title}
                    onChange={commonProps.onChange}
                />
            </PropertyControlRow>
        );
    };

    const groupDescription = group.description?.trim() ?? '';

    const propertyRows: React.ReactNode =
        useLayout && group.layout && onValuesChange ? (
            <PropertyLayoutRenderer
                nodes={group.layout}
                properties={properties}
                values={values}
                renderProperty={(property, nested) => renderPropertyRow(property, { nested })}
                isDisabled={(propertyKey) => {
                    const assigned = macroAssignments[propertyKey];
                    return Boolean(assigned && macroLookup.has(assigned));
                }}
                onPatch={(patch, gesture) => onValuesChange(patch, gesture ? { mergeSession: gesture } : undefined)}
                recursiveCollapse={recursiveCollapse}
            />
        ) : (
            properties
                .filter((property) => propertyPassesVisibility(property, values))
                .map((property) => renderPropertyRow(property))
        );

    return (
        <div className="ae-property-group">
            <button
                type="button"
                className="ae-group-header"
                onClick={(event) => onCollapseToggle(group.id, event.metaKey || event.ctrlKey)}
                aria-expanded={!group.collapsed}
                aria-label={`${group.collapsed ? 'Expand' : 'Collapse'} ${group.label} group`}
            >
                <span
                    className={`ae-collapse-trigger ${group.collapsed ? 'collapsed' : 'expanded'}`}
                    aria-hidden="true"
                >
                    <span className={`ae-collapse-icon ${group.collapsed ? 'collapsed' : 'expanded'}`}>▼</span>
                </span>
                <div className="ae-group-meta">
                    <div className="ae-group-title-row">
                        <span className="ae-group-label" title={groupDescription || undefined}>
                            {group.label}
                        </span>
                    </div>
                </div>
            </button>

            {!group.collapsed &&
                (properties.length === 0 ? (
                    <div className="ae-property-list ae-property-list-empty">
                        <span className="ae-property-empty">No properties to display.</span>
                    </div>
                ) : (
                    <div className="ae-property-list">{propertyRows}</div>
                ))}
        </div>
    );
};

export default PropertyGroupPanel;
