import { SceneGroupViewMenu } from '@workspace/components/SceneGroupViewMenu';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
    FaChevronDown,
    FaChevronRight,
    FaClone,
    FaEye,
    FaEyeSlash,
    FaFolder,
    FaLock,
    FaObjectGroup,
    FaObjectUngroup,
    FaShapes,
    FaTrash,
    FaUnlock,
} from 'react-icons/fa';
import { useSceneTreeActions } from '@context/SceneSelectionContext';
import { dispatchSceneCommand } from '@state/scene';
import { useSceneStore } from '@state/sceneStore';
import { sceneElementRegistry } from '@core/scene/registry';
import { getSceneElementIcon } from './icons/elementIcon';
import { useSelectionStore } from '@state/selectionStore';
import { useWorkspacePanelsStore } from '@state/workspacePanelsStore';
import {
    isNodeAncestor,
    isNodeEffectivelyLocked,
    normalizeNodeSelection,
    type SceneGraphState,
    type SceneNode,
} from '@state/scene-graph';
import { executeCommand } from '@context/commands/commandRegistry';
import { SCENE_COMMANDS } from '@context/commands/sceneCommands';
import { activateCommandSurface } from '@context/commands/commandContext';
import { isTextEditingTarget } from '@context/shortcuts/shortcutRegistry';
import { useTimelineStore } from '@state/timelineStore';
import { hasAnimatedReparentHierarchy, type ReparentMode } from '@state/scene/reparenting';
import { CommandContextMenu } from '@workspace/components/CommandContextMenu';

const sceneMenuEntries = [
    { commandId: SCENE_COMMANDS.copy },
    { commandId: SCENE_COMMANDS.paste },
    { commandId: SCENE_COMMANDS.pasteWithoutAutomation },
    { separator: true },
    { commandId: SCENE_COMMANDS.duplicate },
    { commandId: SCENE_COMMANDS.duplicateWithoutAutomation },
    { separator: true },
    { commandId: SCENE_COMMANDS.group },
    { commandId: SCENE_COMMANDS.ungroup },
    { commandId: SCENE_COMMANDS.delete, danger: true },
];

function activatePropertiesForNode(nodeId: string) {
    if (useSelectionStore.getState().selectedNodeIds.includes(nodeId)) {
        useWorkspacePanelsStore.getState().activateIfAvailable('properties', 'elements');
    }
}

export type DropPosition = 'before' | 'inside' | 'after';

export function resolveTreeDropTarget(
    node: SceneNode,
    siblingIds: readonly string[],
    position: DropPosition
): { parentId: string; targetIndex: number } | null {
    if (position === 'inside' && node.kind === 'group') {
        return { parentId: node.id, targetIndex: node.children.length };
    }
    if (!node.parentId) return null;
    const canonicalIndex = siblingIds.indexOf(node.id);
    if (canonicalIndex < 0) return null;
    return { parentId: node.parentId, targetIndex: canonicalIndex + (position === 'before' ? 1 : 0) };
}

interface FlatTreeRow {
    nodeId: string;
    node: SceneNode;
    siblingIds: string[];
    depth: number;
}

const TREE_ROW_HEIGHT = 28;
const TREE_OVERSCAN_ROWS = 8;

function flattenVisibleRows(graph: SceneGraphState, expanded: Record<string, boolean>): FlatTreeRow[] {
    const root = graph.nodesById[graph.rootId];
    if (!root || !('children' in root)) return [];
    const result: FlatTreeRow[] = [];
    const walk = (ids: string[], depth: number) => {
        for (let index = ids.length - 1; index >= 0; index -= 1) {
            const id = ids[index];
            const node = graph.nodesById[id];
            if (!node) continue;
            result.push({ nodeId: id, node, siblingIds: ids, depth });
            if (node.kind === 'group' && expanded[id] !== false) walk(node.children, depth + 1);
        }
    };
    walk(root.children, 0);
    return result;
}

function groupAndDescendantIds(graph: SceneGraphState, groupId: string): string[] {
    const ids: string[] = [];
    const stack = [groupId];
    while (stack.length) {
        const node = graph.nodesById[stack.pop()!];
        if (node?.kind !== 'group') continue;
        ids.push(node.id);
        stack.push(...node.children);
    }
    return ids;
}

interface NodeRowProps {
    graph: SceneGraphState;
    node: SceneNode;
    siblingIds: string[];
    depth: number;
    onSelectionFeedback?: (message: string | null) => void;
    /** Flat virtualized lists render descendants separately. */
    renderChildren?: boolean;
}

function NodeRowImpl({ graph, node, siblingIds, depth, onSelectionFeedback, renderChildren = true }: NodeRowProps) {
    const elementType = useSceneStore((state) =>
        node.kind === 'element' ? state.elements[node.elementId]?.type : undefined
    );
    const selected = useSelectionStore(useCallback((state) => state.selectedNodeIds.includes(node.id), [node.id]));
    const active = useSelectionStore(useCallback((state) => state.activeNodeId === node.id, [node.id]));
    const expandedNode = useSelectionStore(useCallback((state) => state.expandedNodeIds[node.id] !== false, [node.id]));
    const descendantSelected = useSelectionStore(
        useCallback(
            (state) =>
                node.kind === 'group' &&
                state.selectedNodeIds.some((selectedId) => isNodeAncestor(graph, node.id, selectedId)),
            [graph, node.id, node.kind]
        )
    );
    const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
    const [dropPosition, setDropPosition] = useState<DropPosition | null>(null);
    const [dropError, setDropError] = useState<string | null>(null);
    const [pendingReparent, setPendingReparent] = useState<{
        parentId: string;
        targetIndex: number;
        nodeIds: string[];
        atTick: number;
        graphRevision: number;
        position: { x: number; y: number };
    } | null>(null);
    const [renameValue, setRenameValue] = useState<string | null>(null);
    const rowRef = useRef<HTMLDivElement>(null);
    const renameRef = useRef<HTMLInputElement>(null);
    const expandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const { selectNode, reparentSelectedNodes, updateElementId } = useSceneTreeActions();
    const rowLabel = node.kind === 'element' ? node.elementId : node.name;
    const elementName =
        node.kind === 'element' && elementType
            ? (sceneElementRegistry.getElementTypeInfo().find((type) => type.type === elementType)?.name ?? elementType)
            : null;
    const elementIcon =
        node.kind === 'element' && elementType
            ? getSceneElementIcon(
                  elementType,
                  sceneElementRegistry.getSchema(elementType)?.category,
                  Boolean(sceneElementRegistry.getPluginId(elementType) || elementType.includes(':'))
              )
            : null;
    const expanded = node.kind === 'group' && expandedNode;
    const effectivelyLocked = isNodeEffectivelyLocked(graph, node.id);
    const inheritedLocked = effectivelyLocked && !node.localLocked;

    const isRenaming = renameValue !== null;
    useEffect(() => {
        if (isRenaming) {
            renameRef.current?.focus();
            renameRef.current?.select();
        }
    }, [isRenaming]);
    useEffect(() => {
        if (renameValue === null) return;
        const cancelOnOutsidePointerDown = (event: PointerEvent) => {
            if (!renameRef.current?.contains(event.target as Node)) setRenameValue(null);
        };
        document.addEventListener('pointerdown', cancelOnOutsidePointerDown, true);
        return () => document.removeEventListener('pointerdown', cancelOnOutsidePointerDown, true);
    }, [renameValue]);
    useEffect(
        () => () => {
            if (expandTimerRef.current) clearTimeout(expandTimerRef.current);
        },
        []
    );

    const endRename = () => {
        setRenameValue(null);
        rowRef.current?.focus();
    };
    const commitRename = () => {
        const name = renameValue?.trim();
        if (!name || name === rowLabel) {
            endRename();
            return;
        }
        if (node.kind === 'element') {
            updateElementId(node.elementId, name);
            // updateElementId may show a blocking validation alert. Finish the
            // controlled input update only after that callback has returned.
            endRename();
            return;
        }
        endRename();
        dispatchSceneCommand({ type: 'setNodeName', nodeId: node.id, name }, { source: 'SceneNodeTree.rename' });
    };
    const select = (event: React.MouseEvent) => {
        if (effectivelyLocked) {
            onSelectionFeedback?.(
                inheritedLocked
                    ? 'Locked by parent group'
                    : node.kind === 'group'
                      ? 'Group is locked'
                      : 'Element is locked'
            );
            return;
        }
        const skippedLocked = selectNode(node.id, {
            toggle: event.metaKey || event.ctrlKey,
            range: event.shiftKey,
            siblingIds: [...siblingIds].reverse(),
        });
        onSelectionFeedback?.(
            skippedLocked ? `Skipped ${skippedLocked} locked ${skippedLocked === 1 ? 'item' : 'items'}` : null
        );
        activatePropertiesForNode(node.id);
    };
    const command = (type: 'visible' | 'locked') => {
        dispatchSceneCommand(
            type === 'visible'
                ? { type: 'setNodeVisibility', nodeId: node.id, visible: !node.localVisible }
                : { type: 'setNodeLocked', nodeId: node.id, locked: !node.localLocked },
            { source: 'SceneNodeTree' }
        );
    };
    const updateDropPosition = (event: React.DragEvent) => {
        event.preventDefault();
        const selectedRoots = normalizeNodeSelection(graph, useSelectionStore.getState().selectedNodeIds);
        if (
            effectivelyLocked ||
            selectedRoots.includes(node.id) ||
            selectedRoots.some((id) => isNodeAncestor(graph, id, node.id))
        ) {
            event.dataTransfer.dropEffect = 'none';
            setDropPosition(null);
            return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        const ratio = (event.clientY - rect.top) / Math.max(rect.height, 1);
        setDropPosition(
            node.kind === 'group' && ratio > 0.25 && ratio < 0.75 ? 'inside' : ratio <= 0.5 ? 'before' : 'after'
        );
        const scroll = event.currentTarget.closest('.inspector-elements-scroll');
        if (scroll) {
            const scrollRect = scroll.getBoundingClientRect();
            if (event.clientY < scrollRect.top + 24) scroll.scrollTop -= 8;
            if (event.clientY > scrollRect.bottom - 24) scroll.scrollTop += 8;
        }
        if (node.kind === 'group' && !expanded && ratio > 0.25 && ratio < 0.75 && !expandTimerRef.current) {
            expandTimerRef.current = setTimeout(() => {
                useSelectionStore.getState().toggleNodeExpanded(node.id);
                expandTimerRef.current = null;
            }, 600);
        }
    };
    const drop = (event: React.DragEvent) => {
        event.preventDefault();
        event.stopPropagation();
        setDropError(null);
        const target = dropPosition ? resolveTreeDropTarget(node, siblingIds, dropPosition) : null;
        if (target) {
            const state = useSceneStore.getState();
            const nodeIds = normalizeNodeSelection(state.graph, useSelectionStore.getState().selectedNodeIds);
            const options = {
                nodeIds,
                atTick: useTimelineStore.getState().timeline.currentTick,
                graphRevision: state.graph.revision,
            };
            const sameParent = nodeIds.every((id) => state.graph.nodesById[id]?.parentId === target.parentId);
            if (!sameParent && hasAnimatedReparentHierarchy(state, nodeIds, target.parentId)) {
                setPendingReparent({
                    ...target,
                    ...options,
                    position: { x: event.clientX, y: event.clientY },
                });
            } else {
                setDropError(reparentSelectedNodes(target.parentId, target.targetIndex, options) ?? null);
            }
        }
        if (expandTimerRef.current) clearTimeout(expandTimerRef.current);
        expandTimerRef.current = null;
        setDropPosition(null);
    };
    return (
        <>
            <div
                className={`scene-node-row${selected ? ' is-selected' : ''}${active ? ' is-active' : ''}${effectivelyLocked ? ' is-locked' : ''}${descendantSelected ? ' has-selected-descendant' : ''}${dropPosition ? ` drop-${dropPosition}` : ''}`}
                ref={rowRef}
                style={{ paddingLeft: `${depth * 14 + 5}px` }}
                role="treeitem"
                tabIndex={active ? 0 : -1}
                aria-selected={selected}
                aria-expanded={node.kind === 'group' ? expanded : undefined}
                draggable={!effectivelyLocked && renameValue === null}
                onClick={select}
                onContextMenu={(event) => {
                    if (isTextEditingTarget(event.target)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    activateCommandSurface('scene-tree');
                    if (!selected) selectNode(node.id);
                    else {
                        const selection = useSelectionStore.getState();
                        if (selection.activeTarget !== 'elements')
                            selection.selectSceneNodes(selection.selectedNodeIds, selection.activeNodeId);
                    }
                    setMenuPosition({ x: event.clientX, y: event.clientY });
                }}
                onDoubleClick={(event) => {
                    if ((event.target as Element).closest('button')) return;
                    setRenameValue(rowLabel);
                }}
                onDragStart={(event) => {
                    if (!selected) selectNode(node.id);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('application/x-mvmnt-scene-nodes', node.id);
                }}
                onDragOver={updateDropPosition}
                onDragLeave={() => {
                    setDropPosition(null);
                    if (expandTimerRef.current) clearTimeout(expandTimerRef.current);
                    expandTimerRef.current = null;
                }}
                onDrop={drop}
            >
                {node.kind === 'group' && (
                    <button
                        className="scene-node-disclosure"
                        aria-label={expanded ? 'Collapse group' : 'Expand group'}
                        title="Ctrl/Cmd-click to expand or collapse this group and all descendants"
                        onClick={(event) => {
                            event.stopPropagation();
                            const selection = useSelectionStore.getState();
                            if (event.metaKey || event.ctrlKey)
                                selection.setNodesExpanded(groupAndDescendantIds(graph, node.id), !expanded);
                            else selection.toggleNodeExpanded(node.id);
                        }}
                    >
                        {expanded ? <FaChevronDown /> : <FaChevronRight />}
                    </button>
                )}
                <span className="scene-node-kind" title={elementName ?? undefined} aria-hidden="true">
                    {node.kind === 'group' ? (
                        <FaFolder />
                    ) : elementIcon ? (
                        <img className="scene-node-element-icon" src={elementIcon} alt="" />
                    ) : (
                        <FaShapes />
                    )}
                </span>
                {renameValue !== null ? (
                    <input
                        ref={renameRef}
                        className="scene-node-rename"
                        value={renameValue}
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => setRenameValue(event.target.value)}
                        onBlur={() => setRenameValue(null)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                commitRename();
                            }
                            if (event.key === 'Escape') {
                                endRename();
                                event.stopPropagation();
                            }
                        }}
                    />
                ) : (
                    <span className="scene-node-name" title={rowLabel}>
                        {rowLabel}
                    </span>
                )}
                <span className="scene-node-type">{node.kind === 'group' ? 'Group' : 'Element'}</span>
                <button
                    className={`scene-node-action${node.localVisible ? ' is-on' : ''}`}
                    aria-label={node.localVisible ? `Hide ${node.name}` : `Show ${node.name}`}
                    title={node.localVisible ? 'Hide' : 'Show'}
                    onClick={(event) => {
                        event.stopPropagation();
                        command('visible');
                    }}
                >
                    {node.localVisible ? <FaEye /> : <FaEyeSlash />}
                </button>
                {inheritedLocked ? (
                    <span className="scene-node-lock-indicator" title="Locked by parent group">
                        <FaLock role="img" aria-label="Locked by parent group" />
                    </span>
                ) : (
                    <button
                        className={`scene-node-action${node.localLocked ? ' is-on' : ''}`}
                        aria-label={node.localLocked ? `Unlock ${node.name}` : `Lock ${node.name}`}
                        title={node.localLocked ? 'Unlock' : 'Lock'}
                        onClick={(event) => {
                            event.stopPropagation();
                            command('locked');
                        }}
                    >
                        {node.localLocked ? <FaLock /> : <FaUnlock />}
                    </button>
                )}
            </div>
            {renderChildren && node.kind === 'group' && expanded
                ? [...node.children]
                      .reverse()
                      .map((childId) => (
                          <NodeRow
                              key={childId}
                              graph={graph}
                              node={graph.nodesById[childId]}
                              siblingIds={node.children}
                              depth={depth + 1}
                              onSelectionFeedback={onSelectionFeedback}
                          />
                      ))
                : null}
            {dropError ? (
                <div className="px-2 py-1 text-xs text-red-400" role="alert">
                    {dropError}
                </div>
            ) : null}
            {menuPosition ? (
                <CommandContextMenu
                    position={menuPosition}
                    entries={sceneMenuEntries}
                    ariaLabel="Scene actions"
                    onClose={() => setMenuPosition(null)}
                />
            ) : null}
            {pendingReparent ? (
                <CommandContextMenu
                    position={pendingReparent.position}
                    ariaLabel="Reparent transform mode"
                    onClose={() => setPendingReparent(null)}
                    entries={(
                        [
                            ['keepTransform', 'Keep transform at playhead'],
                            ['keepLocal', 'Keep local animation'],
                        ] as const
                    ).map(([mode, label]) => ({
                        label,
                        onSelect: () =>
                            setDropError(
                                reparentSelectedNodes(pendingReparent.parentId, pendingReparent.targetIndex, {
                                    nodeIds: pendingReparent.nodeIds,
                                    mode: mode as ReparentMode,
                                    atTick: pendingReparent.atTick,
                                    graphRevision: pendingReparent.graphRevision,
                                }) ?? null
                            ),
                    }))}
                />
            ) : null}
        </>
    );
}

export const NodeRow = React.memo(NodeRowImpl);

export function resolveTreeRowTarget(
    visible: readonly string[],
    activeNodeId: string | null,
    key: string
): string | undefined {
    const index = activeNodeId ? visible.indexOf(activeNodeId) : -1;
    if (index < 0) {
        if (key === 'ArrowDown' || key === 'Home') return visible[0];
        if (key === 'ArrowUp' || key === 'End') return visible.at(-1);
        return undefined;
    }
    if (key === 'ArrowDown') return visible[index + 1];
    if (key === 'ArrowUp') return visible[index - 1];
    if (key === 'Home') return visible[0];
    if (key === 'End') return visible.at(-1);
    return undefined;
}

export function SceneNodeTree() {
    const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
    const [selectionFeedback, setSelectionFeedback] = useState<{ message: string } | null>(null);
    const reportSelectionFeedback = useCallback((message: string | null) => {
        setSelectionFeedback(message ? { message } : null);
    }, []);
    useEffect(() => {
        if (!selectionFeedback) return;
        const timeout = setTimeout(() => setSelectionFeedback(null), 3500);
        return () => clearTimeout(timeout);
    }, [selectionFeedback]);
    const graph = useSceneStore((state) => state.graph);
    const selectedNodeIds = useSelectionStore((state) => state.selectedNodeIds);
    const activeNodeId = useSelectionStore((state) => state.activeNodeId);
    const expandedNodeIds = useSelectionStore((state) => state.expandedNodeIds);
    const { selectNode } = useSceneTreeActions();
    const treeRef = useRef<HTMLDivElement>(null);
    const feedbackRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const [range, setRange] = useState({ start: 0, end: 40 });
    const flatRows = useMemo(() => flattenVisibleRows(graph, expandedNodeIds), [graph, expandedNodeIds]);
    const visible = useMemo(() => flatRows.map((row) => row.nodeId), [flatRows]);
    const normalized = normalizeNodeSelection(graph, selectedNodeIds);
    const parents = new Set(normalized.map((id) => graph.nodesById[id]?.parentId));
    const canGroup =
        normalized.length >= 2 && parents.size === 1 && normalized.every((id) => !isNodeEffectivelyLocked(graph, id));
    const canUngroup =
        normalized.length === 1 &&
        graph.nodesById[normalized[0]]?.kind === 'group' &&
        !isNodeEffectivelyLocked(graph, normalized[0]);
    const canEdit = normalized.length > 0 && normalized.every((id) => !isNodeEffectivelyLocked(graph, id));

    useLayoutEffect(() => {
        const tree = treeRef.current;
        const list = listRef.current;
        if (!tree || !list) return;
        const scroll = tree.closest('.inspector-elements-scroll') as HTMLElement | null;
        const update = () => {
            const scrollTop = scroll?.scrollTop ?? 0;
            const viewportHeight = scroll?.clientHeight || 600;
            const listTopInScroll =
                list.getBoundingClientRect().top - (scroll ? scroll.getBoundingClientRect().top : 0) + scrollTop;
            const listHeight = flatRows.length * TREE_ROW_HEIGHT;
            if (scroll) {
                // Collapsing groups can leave the scroll container past the new
                // content end. Clamp it before deriving the visible slice.
                const maxScrollTop = Math.max(0, listTopInScroll + listHeight - viewportHeight);
                if (scroll.scrollTop > maxScrollTop) scroll.scrollTop = maxScrollTop;
            }
            const effectiveScrollTop = scroll?.scrollTop ?? scrollTop;
            const visibleTop = Math.max(0, effectiveScrollTop - listTopInScroll);
            const maxStart = Math.max(0, flatRows.length - 1);
            const start = Math.min(
                maxStart,
                Math.max(0, Math.floor(visibleTop / TREE_ROW_HEIGHT) - TREE_OVERSCAN_ROWS)
            );
            const end = Math.min(
                flatRows.length,
                Math.max(start + 1, Math.ceil((visibleTop + viewportHeight) / TREE_ROW_HEIGHT) + TREE_OVERSCAN_ROWS)
            );
            setRange((previous) => (previous.start === start && previous.end === end ? previous : { start, end }));
        };
        update();
        scroll?.addEventListener('scroll', update, { passive: true });
        window.addEventListener('resize', update);
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
        observer?.observe(scroll ?? tree);
        if (feedbackRef.current) observer?.observe(feedbackRef.current);
        return () => {
            scroll?.removeEventListener('scroll', update);
            window.removeEventListener('resize', update);
            observer?.disconnect();
        };
    }, [flatRows.length]);

    const scrollToRow = useCallback(
        (nodeId: string) => {
            const tree = treeRef.current;
            const list = listRef.current;
            if (!tree || !list) return;
            const scroll = tree.closest('.inspector-elements-scroll') as HTMLElement | null;
            if (!scroll) return;
            const index = flatRows.findIndex((row) => row.nodeId === nodeId);
            if (index < 0) return;
            const listTop = list.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
            const rowTop = listTop + index * TREE_ROW_HEIGHT;
            if (rowTop < scroll.scrollTop) {
                scroll.scrollTop = rowTop;
            } else if (rowTop + TREE_ROW_HEIGHT > scroll.scrollTop + scroll.clientHeight) {
                scroll.scrollTop = rowTop + TREE_ROW_HEIGHT - scroll.clientHeight;
            }
        },
        [flatRows]
    );

    const focusActive = useCallback(() => {
        let attempts = 0;
        const attempt = () => {
            const element = document.querySelector<HTMLElement>('.scene-node-row.is-active');
            if (element) {
                element.focus();
                return;
            }
            if (attempts++ < 2) requestAnimationFrame(attempt);
        };
        requestAnimationFrame(attempt);
    }, []);

    const navigate = (event: React.KeyboardEvent) => {
        if (isTextEditingTarget(event.target)) return;
        const active = activeNodeId ? graph.nodesById[activeNodeId] : undefined;
        let target = resolveTreeRowTarget(visible, activeNodeId, event.key);
        if (event.key === 'ArrowRight' && active?.kind === 'group') {
            if (expandedNodeIds[active.id] === false) useSelectionStore.getState().toggleNodeExpanded(active.id);
            else target = [...active.children].reverse()[0];
        }
        if (event.key === 'ArrowLeft' && active) {
            if (active.kind === 'group' && expandedNodeIds[active.id] !== false) {
                useSelectionStore.getState().toggleNodeExpanded(active.id);
                event.preventDefault();
                return;
            }
            if (active.parentId && active.parentId !== graph.rootId) target = active.parentId;
        }
        if (event.key === 'F2' && activeNodeId) {
            event.preventDefault();
            scrollToRow(activeNodeId);
            requestAnimationFrame(() =>
                requestAnimationFrame(() =>
                    document
                        .querySelector<HTMLElement>(`.scene-node-row.is-active`)
                        ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
                )
            );
            return;
        }
        if (target) {
            event.preventDefault();
            selectNode(target);
            scrollToRow(target);
            activatePropertiesForNode(target);
            focusActive();
        }
    };

    return (
        <div
            ref={treeRef}
            className="scene-node-tree"
            role="tree"
            aria-label="Scene hierarchy"
            data-command-surface="scene-tree"
            data-panel-autofocus
            tabIndex={-1}
            onPointerDownCapture={() => activateCommandSurface('scene-tree')}
            onFocusCapture={() => activateCommandSurface('scene-tree')}
            onKeyDown={navigate}
            onContextMenu={(event) => {
                if (isTextEditingTarget(event.target)) return;
                event.preventDefault();
                activateCommandSurface('scene-tree');
                useSelectionStore.getState().selectSceneNodes([], null);
                setMenuPosition({ x: event.clientX, y: event.clientY });
            }}
        >
            <div className="scene-node-toolbar" role="toolbar" aria-label="Scene hierarchy actions">
                <span className="scene-node-selection-count">
                    {selectedNodeIds.length
                        ? `${selectedNodeIds.length} selected`
                        : flatRows.length > 0 && 'No selection'}
                </span>
                <button
                    disabled={!canGroup}
                    onClick={() => executeCommand(SCENE_COMMANDS.group)}
                    title={canGroup ? 'Group selected siblings (Ctrl/Cmd+G)' : 'Select two or more unlocked siblings'}
                    aria-label="Group selected nodes"
                >
                    <FaObjectGroup />
                </button>
                <button
                    disabled={!canUngroup}
                    onClick={() => executeCommand(SCENE_COMMANDS.ungroup)}
                    title="Ungroup selected group (Ctrl/Cmd+Shift+G)"
                    aria-label="Ungroup selected group"
                >
                    <FaObjectUngroup />
                </button>
                <button
                    disabled={!canEdit}
                    onClick={() => executeCommand(SCENE_COMMANDS.duplicate)}
                    title="Duplicate"
                    aria-label="Duplicate"
                >
                    <FaClone />
                </button>
                <button
                    className="is-danger"
                    disabled={!canEdit}
                    onClick={() => executeCommand(SCENE_COMMANDS.delete)}
                    title="Delete"
                    aria-label="Delete"
                >
                    <FaTrash />
                </button>
                <SceneGroupViewMenu />
            </div>
            <div
                ref={feedbackRef}
                className={selectionFeedback ? 'scene-node-selection-feedback' : 'sr-only'}
                role="status"
            >
                {selectionFeedback?.message}
            </div>
            {menuPosition ? (
                <CommandContextMenu
                    position={menuPosition}
                    entries={sceneMenuEntries}
                    ariaLabel="Scene actions"
                    onClose={() => setMenuPosition(null)}
                />
            ) : null}
            {flatRows.length === 0 && (
                <p className="px-3 py-4 text-center text-xs text-neutral-400">No elements in scene</p>
            )}
            <div
                ref={listRef}
                className="scene-node-virtual-list"
                style={{ position: 'relative', height: flatRows.length * TREE_ROW_HEIGHT }}
            >
                {flatRows.slice(range.start, range.end).map((row, offset) => {
                    const index = range.start + offset;
                    return (
                        <div
                            key={row.nodeId}
                            style={{
                                position: 'absolute',
                                top: index * TREE_ROW_HEIGHT,
                                left: 0,
                                right: 0,
                                height: TREE_ROW_HEIGHT,
                            }}
                        >
                            <NodeRow
                                graph={graph}
                                node={row.node}
                                siblingIds={row.siblingIds}
                                depth={row.depth}
                                onSelectionFeedback={reportSelectionFeedback}
                                renderChildren={false}
                            />
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
