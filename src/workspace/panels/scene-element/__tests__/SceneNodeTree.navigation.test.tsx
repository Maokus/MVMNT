import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createFlatSceneGraph, groupSceneNodes } from '@state/scene-graph';
import { useSceneStore } from '@state/sceneStore';
import { useSelectionStore } from '@state/selectionStore';
import { SceneNodeTree } from '../SceneNodeTree';

const sceneActions = vi.hoisted(() => ({
    selectNode: vi.fn(),
    reparentSelectedNodes: vi.fn(() => null),
    updateElementId: vi.fn(() => true),
}));

vi.mock('@context/SceneSelectionContext', () => ({
    useSceneSelection: () => sceneActions,
    useSceneTreeActions: () => sceneActions,
}));

describe('SceneNodeTree keyboard navigation', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useSceneStore.setState({ graph: createFlatSceneGraph(['back', 'front']) });
        useSelectionStore.setState({
            selectedNodeIds: [],
            activeNodeId: null,
            expandedNodeIds: {},
            activeTarget: 'none',
        });
    });

    it('shows disclosures only on groups and omits the Front header', () => {
        const graph = groupSceneNodes(
            createFlatSceneGraph(['child', 'standalone']),
            ['element:child'],
            'group:test',
            'Group'
        );
        useSceneStore.setState({ graph });
        render(<SceneNodeTree />);

        expect(screen.queryByText('Front', { exact: true })).not.toBeInTheDocument();
        const standalone = screen.getByRole('treeitem', { name: /standalone/i });
        expect(standalone.querySelector('.scene-node-disclosure')).toBeNull();

        const group = within(screen.getByText('Group', { selector: '.scene-node-name' }).closest('[role="treeitem"]')!);
        fireEvent.click(group.getByRole('button', { name: 'Collapse group' }));
        expect(screen.queryByText('child')).not.toBeInTheDocument();
        fireEvent.click(group.getByRole('button', { name: 'Expand group' }));
        expect(screen.getByText('child')).toBeInTheDocument();
    });

    it('shows the empty-scene message without a redundant selection status', () => {
        render(<SceneNodeTree />);
        expect(screen.getByText('No selection')).toBeVisible();

        act(() => useSceneStore.setState({ graph: createFlatSceneGraph([]) }));
        expect(screen.getByText('No elements in scene')).toBeVisible();
        expect(screen.queryByText('No selection')).not.toBeInTheDocument();
    });

    it('moves the active row down with ArrowDown', () => {
        useSelectionStore.setState({
            activeNodeId: 'element:front',
            selectedNodeIds: ['element:front'],
            activeTarget: 'elements',
        });
        render(<SceneNodeTree />);

        fireEvent.keyDown(screen.getByRole('tree'), { key: 'ArrowDown' });

        expect(sceneActions.selectNode).toHaveBeenCalledWith('element:back');
    });

    it('selects the front row on ArrowDown when nothing is active yet', () => {
        render(<SceneNodeTree />);

        fireEvent.keyDown(screen.getByRole('tree'), { key: 'ArrowDown' });

        expect(sceneActions.selectNode).toHaveBeenCalledWith('element:front');
    });

    it('keeps row focus after committing a rename so navigation keeps working', () => {
        useSelectionStore.setState({
            activeNodeId: 'element:front',
            selectedNodeIds: ['element:front'],
            activeTarget: 'elements',
        });
        render(<SceneNodeTree />);

        const row = screen.getByText('front').closest<HTMLElement>('.scene-node-row')!;
        fireEvent.doubleClick(row);
        const input = row.querySelector<HTMLInputElement>('input.scene-node-rename')!;
        fireEvent.change(input, { target: { value: 'renamed' } });
        fireEvent.keyDown(input, { key: 'Enter' });

        expect(document.activeElement).toBe(row);
        fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
        expect(sceneActions.selectNode).toHaveBeenCalledWith('element:back');
    });

    it('leaves Space to the transport shortcut', () => {
        useSelectionStore.setState({
            activeNodeId: 'element:front',
            selectedNodeIds: ['element:front'],
            activeTarget: 'elements',
        });
        render(<SceneNodeTree />);

        fireEvent.keyDown(screen.getByRole('tree'), { key: ' ' });

        expect(sceneActions.selectNode).not.toHaveBeenCalled();
    });
});
