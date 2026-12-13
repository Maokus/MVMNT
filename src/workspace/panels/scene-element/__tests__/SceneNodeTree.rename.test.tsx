import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlatSceneGraph, groupSceneNodes } from '@state/scene-graph';
import { useSelectionStore } from '@state/selectionStore';
import { NodeRow } from '../SceneNodeTree';

const sceneActions = vi.hoisted(() => ({
    selectNode: vi.fn(),
    groupSelectedNodes: vi.fn(),
    ungroupSelectedNodes: vi.fn(),
    duplicateSelectedNodes: vi.fn(),
    deleteSelectedNodes: vi.fn(),
    reparentSelectedNodes: vi.fn(),
    updateElementId: vi.fn(() => true),
}));

vi.mock('@context/SceneSelectionContext', () => ({
    useSceneSelection: () => sceneActions,
    useSceneTreeActions: () => sceneActions,
}));

describe('SceneNodeTree element ID editing', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useSelectionStore.setState({
            selectedNodeIds: [],
            activeNodeId: null,
            expandedNodeIds: {},
        });
    });

    it('keeps the full draft while typing and commits the element ID on Enter', () => {
        const graph = createFlatSceneGraph(['old-id']);
        const root = graph.nodesById[graph.rootId];
        if (root.kind !== 'root') throw new Error('invalid fixture');

        render(<NodeRow graph={graph} node={graph.nodesById['element:old-id']} siblingIds={root.children} depth={0} />);

        fireEvent.doubleClick(screen.getByText('old-id'));
        const input = screen.getByDisplayValue('old-id');
        userEvent.type(input, 'long-element-id');

        expect(input).toHaveValue('long-element-id');
        fireEvent.keyDown(input, { key: 'Enter' });
        expect(sceneActions.updateElementId).toHaveBeenCalledWith('old-id', 'long-element-id');
    });

    it('cancels the rename on Escape without saving', () => {
        const graph = createFlatSceneGraph(['old-id']);
        const root = graph.nodesById[graph.rootId];
        if (root.kind !== 'root') throw new Error('invalid fixture');

        render(<NodeRow graph={graph} node={graph.nodesById['element:old-id']} siblingIds={root.children} depth={0} />);

        fireEvent.doubleClick(screen.getByText('old-id'));
        const input = screen.getByDisplayValue('old-id');
        fireEvent.change(input, { target: { value: 'discarded' } });
        fireEvent.keyDown(input, { key: 'Escape' });

        expect(sceneActions.updateElementId).not.toHaveBeenCalled();
        expect(screen.queryByDisplayValue('discarded')).not.toBeInTheDocument();
        expect(screen.getByText('old-id')).toBeInTheDocument();
    });

    it('cancels the rename without saving when another row is clicked', () => {
        const graph = createFlatSceneGraph(['first', 'second']);
        const root = graph.nodesById[graph.rootId];
        if (root.kind !== 'root') throw new Error('invalid fixture');

        render(
            <>
                <NodeRow graph={graph} node={graph.nodesById['element:first']} siblingIds={root.children} depth={0} />
                <NodeRow graph={graph} node={graph.nodesById['element:second']} siblingIds={root.children} depth={0} />
            </>
        );

        fireEvent.doubleClick(screen.getByText('first'));
        const input = screen.getByDisplayValue('first');
        fireEvent.change(input, { target: { value: 'discarded' } });
        fireEvent.pointerDown(screen.getByText('second'));

        expect(sceneActions.updateElementId).not.toHaveBeenCalled();
        expect(screen.queryByDisplayValue('discarded')).not.toBeInTheDocument();
    });

    it('allows another element to be renamed after a duplicate ID is rejected', () => {
        const graph = createFlatSceneGraph(['first', 'second']);
        const root = graph.nodesById[graph.rootId];
        if (root.kind !== 'root') throw new Error('invalid fixture');
        sceneActions.updateElementId.mockReturnValueOnce(false).mockReturnValueOnce(true);

        render(
            <>
                <NodeRow graph={graph} node={graph.nodesById['element:first']} siblingIds={root.children} depth={0} />
                <NodeRow graph={graph} node={graph.nodesById['element:second']} siblingIds={root.children} depth={0} />
            </>
        );

        fireEvent.doubleClick(screen.getByText('second'));
        const duplicateInput = screen.getByDisplayValue('second');
        fireEvent.change(duplicateInput, { target: { value: 'first' } });
        fireEvent.keyDown(duplicateInput, { key: 'Enter' });

        expect(sceneActions.updateElementId).toHaveBeenCalledWith('second', 'first');
        expect(screen.queryByDisplayValue('first')).not.toBeInTheDocument();

        fireEvent.doubleClick(screen.getByText('second'));
        const retryInput = screen.getByDisplayValue('second');
        fireEvent.change(retryInput, { target: { value: 'renamed-second' } });

        expect(retryInput).toHaveValue('renamed-second');
        fireEvent.keyDown(retryInput, { key: 'Enter' });
        expect(sceneActions.updateElementId).toHaveBeenLastCalledWith('second', 'renamed-second');
    });

    it('keeps the native context menu while editing an element ID', () => {
        const graph = createFlatSceneGraph(['element']);
        const root = graph.nodesById[graph.rootId];
        if (root.kind !== 'root') throw new Error('invalid fixture');

        render(
            <NodeRow graph={graph} node={graph.nodesById['element:element']} siblingIds={root.children} depth={0} />
        );
        fireEvent.doubleClick(screen.getByText('element'));
        const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        screen.getByDisplayValue('element').dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
        expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('Meta-clicks a group disclosure to change that group and all nested groups', () => {
        let graph = groupSceneNodes(createFlatSceneGraph(['a', 'b']), ['element:a'], 'group:inner', 'Inner');
        graph = groupSceneNodes(graph, ['group:inner'], 'group:outer', 'Outer');
        const root = graph.nodesById[graph.rootId];
        if (root.kind !== 'root') throw new Error('invalid fixture');
        render(<NodeRow graph={graph} node={graph.nodesById['group:outer']} siblingIds={root.children} depth={0} />);

        const outerDisclosure = () => screen.getByText('Outer').closest('[role="treeitem"]')!.querySelector('button')!;
        fireEvent.click(outerDisclosure(), { metaKey: true });
        expect(useSelectionStore.getState().expandedNodeIds).toMatchObject({
            'group:outer': false,
            'group:inner': false,
        });
        expect(screen.queryByText('Inner')).not.toBeInTheDocument();
        expect(sceneActions.selectNode).not.toHaveBeenCalled();

        fireEvent.click(outerDisclosure(), { metaKey: true });
        expect(useSelectionStore.getState().expandedNodeIds).toMatchObject({
            'group:outer': true,
            'group:inner': true,
        });
        expect(screen.getByText('Inner')).toBeInTheDocument();

        fireEvent.click(outerDisclosure(), { ctrlKey: true });
        expect(useSelectionStore.getState().expandedNodeIds).toMatchObject({
            'group:outer': false,
            'group:inner': false,
        });
    });
});
