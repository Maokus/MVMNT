import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFlatSceneGraph } from '@state/scene-graph';
import { useSceneStore } from '@state/sceneStore';
import { useSelectionStore } from '@state/selectionStore';
import { SceneNodeTree } from '../SceneNodeTree';

const actions = vi.hoisted(() => ({
    selectNode: vi.fn(),
    reparentSelectedNodes: vi.fn(() => null),
    updateElementId: vi.fn(() => true),
}));
vi.mock('@context/SceneSelectionContext', () => ({
    useSceneSelection: () => actions,
    useSceneTreeActions: () => actions,
}));

afterEach(() => cleanup());

describe('SceneNodeTree virtualization', () => {
    it('mounts only the visible slice of a large tree', () => {
        const ids = Array.from({ length: 979 }, (_, index) => `element-${index}`);
        useSceneStore.setState({ graph: createFlatSceneGraph(ids) });
        useSelectionStore.setState({ selectedNodeIds: [], activeNodeId: null, expandedNodeIds: {} });

        const { container } = render(<SceneNodeTree />);
        const renderedRows = container.querySelectorAll('.scene-node-row').length;
        expect(renderedRows).toBeGreaterThan(0);
        expect(renderedRows).toBeLessThan(100);
    });
});
