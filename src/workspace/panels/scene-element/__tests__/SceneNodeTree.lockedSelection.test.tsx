import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SceneSelectionProvider } from '@context/SceneSelectionContext';
import { resetCommandsForTest } from '@context/commands/commandRegistry';
import { dispatchSceneCommand, type SceneCommand } from '@state/scene';
import { useSceneStore } from '@state/sceneStore';
import { useSelectionStore } from '@state/selectionStore';
import SceneElementPanel from '../SceneElementPanel';

vi.mock('@context/VisualizerContext', () => ({ useVisualizer: () => ({ visualizer: null }) }));

function command(value: SceneCommand) {
    const result = dispatchSceneCommand(value);
    expect(result.success, result.error?.message).toBe(true);
}

describe('selection feedback in the Elements panel', () => {
    beforeEach(() => {
        useSceneStore.getState().clearScene();
        useSelectionStore.getState().clearSelection();
        command({ type: 'addElement', elementType: 'textOverlay', elementId: 'child' });
        command({ type: 'addElement', elementType: 'textOverlay', elementId: 'standalone' });
        command({ type: 'groupNodes', nodeIds: ['element:child'], groupId: 'inner', name: 'Inner' });
        command({ type: 'groupNodes', nodeIds: ['inner'], groupId: 'outer', name: 'Outer' });
        render(
            <SceneSelectionProvider>
                <SceneElementPanel />
            </SceneSelectionProvider>
        );
    });

    afterEach(() => {
        cleanup();
        resetCommandsForTest();
        useSceneStore.getState().clearScene();
        useSelectionStore.getState().clearSelection();
    });

    it('explains an inherited lock, preserves selection, and allows selection after unlocking', () => {
        fireEvent.click(screen.getByRole('button', { name: 'Lock Outer' }));
        fireEvent.click(screen.getByText('standalone'));
        fireEvent.click(screen.getByText('child'));

        expect(screen.getByRole('status')).toHaveTextContent('Locked by parent group');
        expect(useSelectionStore.getState().selectedNodeIds).toEqual(['element:standalone']);

        fireEvent.click(screen.getByRole('button', { name: 'Unlock Outer' }));
        fireEvent.click(screen.getByText('child'));

        expect(screen.getByRole('status')).toBeEmptyDOMElement();
        expect(useSelectionStore.getState().selectedNodeIds).toEqual(['element:child']);
    });

    it('explains a lock set on the element itself', () => {
        fireEvent.click(screen.getByRole('button', { name: 'Lock child' }));
        fireEvent.click(screen.getByText('child'));

        expect(screen.getByRole('status')).toHaveTextContent('Element is locked');
        expect(useSelectionStore.getState().selectedNodeIds).toEqual([]);
    });

    it('skips locked rows in a shift-click range and includes them after unlocking', () => {
        act(() => {
            for (const elementId of ['first', 'middle', 'last']) {
                command({ type: 'addElement', elementType: 'textOverlay', elementId });
            }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Lock middle' }));
        fireEvent.click(screen.getByText('first'));
        fireEvent.click(screen.getByText('last'), { shiftKey: true });

        expect(screen.getByText('first').closest('[role="treeitem"]')).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('middle').closest('[role="treeitem"]')).toHaveAttribute('aria-selected', 'false');
        expect(screen.getByText('last').closest('[role="treeitem"]')).toHaveAttribute('aria-selected', 'true');
        expect(useSelectionStore.getState()).toMatchObject({
            selectedNodeIds: ['element:last', 'element:first'],
            activeNodeId: 'element:last',
            anchorNodeId: 'element:first',
        });
        expect(screen.getByText('2 selected')).toBeVisible();
        expect(screen.getByRole('status')).toHaveTextContent('Skipped 1 locked item');

        fireEvent.click(screen.getByRole('button', { name: 'Unlock middle' }));
        fireEvent.click(screen.getByText('last'), { shiftKey: true });

        expect(screen.getByText('middle').closest('[role="treeitem"]')).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByText('3 selected')).toBeVisible();
        expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });
});
