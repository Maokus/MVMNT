import React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SceneSelectionProvider } from '@context/SceneSelectionContext';
import { resetGlobalShortcutsForTest } from '@context/shortcuts/shortcutRegistry';
import { dispatchSceneCommand } from '@state/scene';
import { useSceneStore } from '@state/sceneStore';
import { useSelectionStore } from '@state/selectionStore';
import { useWorkspacePanelsStore } from '@state/workspacePanelsStore';
import PreviewPanel from '@workspace/panels/preview/PreviewPanel';
import WorkspaceDock from '../WorkspaceDock';

const preview = vi.hoisted(() => ({
    canvasRef: { current: null as HTMLCanvasElement | null },
    visualizer: {
        _interactionState: {},
        setInteractionState(patch: object) {
            Object.assign(this._interactionState, patch);
        },
        getElementBoundsAtTime: () => [{ id: 'first', bounds: { x: 10, y: 10, width: 30, height: 30 } }],
        getResolvedSceneFrame: () => ({
            elements: [
                {
                    node: { id: 'element:first' },
                    elementId: 'first',
                    effectiveVisible: true,
                    artworkBounds: { x: 10, y: 10, width: 30, height: 30 },
                    paintIndex: 0,
                },
                {
                    node: { id: 'element:second' },
                    elementId: 'second',
                    effectiveVisible: true,
                    artworkBounds: { x: 50, y: 10, width: 30, height: 30 },
                    paintIndex: 1,
                },
            ],
        }),
        getSelectionHandlesAtTime: () => [],
    },
}));

vi.mock('@context/VisualizerContext', () => ({
    useVisualizer: () => ({ ...preview, exportSettings: { width: 200, height: 100 } }),
}));
vi.mock('@workspace/panels/properties', () => ({
    PropertiesPanel: ({ element }: { element?: { id: string } }) => <div>{element?.id ?? 'No element'}</div>,
}));
vi.mock('@workspace/panels/properties/MacroConfig', () => ({ default: () => null }));

function groupPropertiesWithElements() {
    const { moveTab, activate } = useWorkspacePanelsStore.getState();
    moveTab('properties', { side: 'right', sectionIndex: 0, tabIndex: 1, split: false });
    activate('elements');
}

const propertiesTab = () => screen.getByRole('tab', { name: 'Properties' });
const row = (name: string) =>
    within(screen.getByRole('tree')).getByText(name).closest<HTMLElement>('[role="treeitem"]')!;
const nodeId = (id: string) => useSceneStore.getState().nodeIdByElementId[id];

describe('Properties activation from scene interactions', () => {
    beforeEach(() => {
        useWorkspacePanelsStore.getState().reset();
        useWorkspacePanelsStore.getState().setDragging(null);
        useSceneStore.getState().clearScene();
        useSelectionStore.getState().clearSelection();
        for (const elementId of ['first', 'second']) {
            dispatchSceneCommand({ type: 'addElement', elementType: 'basicShapes', elementId });
        }
        preview.visualizer._interactionState = {};
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe() {}
                disconnect() {}
            }
        );
    });

    afterEach(() => {
        cleanup();
        resetGlobalShortcutsForTest();
        vi.unstubAllGlobals();
    });

    it('reveals a separate Properties section from a tree selection and preserves multi-selection and focus', () => {
        useWorkspacePanelsStore.getState().activate('macros');
        render(<WorkspaceDock side="right" />, { wrapper: SceneSelectionProvider });
        act(() => screen.getByRole('tree').focus());
        fireEvent.click(row('first'));
        expect(propertiesTab()).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tree')).toHaveFocus();
        expect(useSelectionStore.getState().selectedNodeIds).toEqual([nodeId('first')]);
        expect(document.querySelector('[data-panel-body="properties"]')).toHaveTextContent('first');

        fireEvent.click(row('second'), { ctrlKey: true });
        expect(useSelectionStore.getState().selectedNodeIds).toEqual([nodeId('first'), nodeId('second')]);
        expect(propertiesTab()).toHaveAttribute('aria-selected', 'true');

        fireEvent.click(row('first'), { ctrlKey: true });
        fireEvent.click(row('second'), { ctrlKey: true });
        expect(useSelectionStore.getState().selectedNodeIds).toEqual([]);
        expect(propertiesTab()).toHaveAttribute('aria-selected', 'true');
    });

    it('leaves Elements active in a shared section and keeps Properties inactive for programmatic selections', () => {
        groupPropertiesWithElements();
        render(<WorkspaceDock side="right" />, { wrapper: SceneSelectionProvider });
        fireEvent.click(row('first'));
        expect(propertiesTab()).toHaveAttribute('aria-selected', 'false');

        act(() => {
            useWorkspacePanelsStore.getState().reset();
            useWorkspacePanelsStore.getState().activate('macros');
        });
        act(() => useSelectionStore.getState().selectSceneNodes([nodeId('second')]));
        expect(propertiesTab()).toHaveAttribute('aria-selected', 'false');
        fireEvent.click(row('second'), { metaKey: true });
        expect(useSelectionStore.getState().selectedNodeIds).toEqual([]);
        expect(propertiesTab()).toHaveAttribute('aria-selected', 'false');

        fireEvent.dragStart(row('first'), { dataTransfer: { setData: vi.fn() } });
        expect(useSelectionStore.getState().selectedNodeIds).toEqual([nodeId('first')]);
        expect(propertiesTab()).toHaveAttribute('aria-selected', 'false');
    });

    it.each([false, true])('selects the newly created element with a split layout set to %s', (split) => {
        if (split) useWorkspacePanelsStore.getState().activate('macros');
        else groupPropertiesWithElements();
        render(<WorkspaceDock side="right" />, { wrapper: SceneSelectionProvider });
        fireEvent.click(screen.getByRole('button', { name: '+ Add' }));
        fireEvent.mouseEnter(screen.getByRole('button', { name: 'Misc' }));
        fireEvent.click(screen.getByRole('button', { name: 'Basic Shapes' }));

        const [created] = useSelectionStore.getState().getSelectedElementIds();
        expect(useSceneStore.getState().elements[created]?.type).toBe('basicShapes');
        expect(created).not.toMatch(/^(first|second)$/);
        expect(propertiesTab()).toHaveAttribute('aria-selected', String(split));
        expect(screen.getByRole('tab', { name: 'Elements' })).toHaveAttribute('aria-selected', 'true');
    });

    it('activates from the preview after pointer release and keeps the preview focused', () => {
        useWorkspacePanelsStore.getState().activate('macros');
        render(
            <>
                <PreviewPanel />
                <WorkspaceDock side="right" />
            </>,
            { wrapper: SceneSelectionProvider }
        );
        const canvas = preview.canvasRef.current!;
        vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 200,
            height: 100,
        } as DOMRect);
        fireEvent.pointerDown(canvas);
        fireEvent.mouseDown(canvas, { button: 0, clientX: 15, clientY: 15 });
        expect(useSelectionStore.getState().selectedNodeIds).toEqual([nodeId('first')]);
        expect(propertiesTab()).toHaveAttribute('aria-selected', 'false');

        fireEvent.mouseUp(window, { button: 0, clientX: 15, clientY: 15 });
        expect(propertiesTab()).toHaveAttribute('aria-selected', 'true');
        expect(canvas.closest('.preview-panel')).toHaveFocus();

        fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 80 });
        fireEvent.mouseUp(canvas, { button: 0, clientX: 100, clientY: 80 });
        expect(useSelectionStore.getState().selectedNodeIds).toEqual([]);
        expect(propertiesTab()).toHaveAttribute('aria-selected', 'true');
    });

    it('reveals Properties after a marquee completes its multi-selection', () => {
        useWorkspacePanelsStore.getState().activate('macros');
        render(<PreviewPanel />, { wrapper: SceneSelectionProvider });
        const canvas = preview.canvasRef.current!;
        vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
            left: 0,
            top: 0,
            width: 200,
            height: 100,
        } as DOMRect);
        const activeTab = () => useWorkspacePanelsStore.getState().sections.right[1].active;
        fireEvent.mouseDown(canvas, { button: 0, clientX: 2, clientY: 2 });
        fireEvent.mouseMove(window, { clientX: 90, clientY: 45 });
        expect(useSelectionStore.getState().selectedNodeIds).toEqual([nodeId('first'), nodeId('second')]);
        expect(activeTab()).toBe('macros');

        fireEvent.mouseUp(window, { button: 0, clientX: 90, clientY: 45 });
        expect(activeTab()).toBe('properties');
        expect(useSelectionStore.getState().selectedNodeIds).toEqual([nodeId('first'), nodeId('second')]);
    });
});
