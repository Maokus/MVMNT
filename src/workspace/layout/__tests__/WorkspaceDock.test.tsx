import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { useWorkspacePanelsStore, type DockSections } from '@state/workspacePanelsStore';
import WorkspaceDock from '../WorkspaceDock';

if (typeof window !== 'undefined' && !('PointerEvent' in window)) {
    (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = MouseEvent;
}

vi.mock('@context/VisualizerContext', () => ({
    useVisualizer: () => ({
        exportSettings: { width: 1920, height: 1080 },
        debugSettings: {},
        exportSequence: () => {},
        exportStatus: 'idle',
        visualizer: null,
        setExportSettings: () => {},
        setDebugSettings: () => {},
        canvasRef: { current: null },
    }),
}));

vi.mock('@context/SceneSelectionContext', () => ({
    useSceneSelection: () => ({
        selectedElementId: null,
        selectedElement: null,
        selectedElementSchema: null,
        propertyPanelRefresh: 0,
        clearSelection: () => {},
        updateElementConfig: () => {},
        addElement: () => {},
    }),
}));

vi.mock('@workspace/panels/scene-element', () => ({
    SceneElementPanel: () => null,
    ElementDropdown: () => null,
}));

vi.mock('@workspace/panels/properties', () => ({ PropertiesPanel: () => null }));
vi.mock('@workspace/panels/asset-manager/AssetManagerPanel', () => ({ default: () => null }));
vi.mock('@workspace/panels/properties/MacroConfig', () => ({ default: () => null }));

const sections = (): DockSections => ({
    left: [{ tabs: ['assets'], active: 'assets' }],
    right: [{ tabs: ['elements', 'properties', 'macros'], active: 'elements' }],
    top: [],
    bottom: [],
});

const reset = () =>
    useWorkspacePanelsStore.setState({
        sections: sections(),
        hidden: { assets: false, elements: false, properties: false, macros: true },
        widths: { left: 220, right: 320 },
        heights: { top: 200, bottom: 200 },
        sectionWeights: { left: [1], right: [1] },
        dragging: null,
    });

interface Rect {
    left: number;
    top: number;
    width: number;
    height: number;
}

const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, width, height });

const stub = (el: Element | null | undefined, r: Rect) => {
    if (!el) return;
    el.getBoundingClientRect = () =>
        ({ ...r, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top }) as unknown as DOMRect;
};

const DOCK: Record<'left' | 'right', Rect> = { left: rect(0, 48, 220, 570), right: rect(700, 48, 320, 570) };

const layoutDock = (container: HTMLElement, side: 'left' | 'right') => {
    const dock = container.querySelector(`[data-dock-side="${side}"]`);
    stub(dock, DOCK[side]);
    const sectionEls = Array.from(dock?.querySelectorAll('[data-dock-section]') ?? []);
    const body = { top: DOCK[side].top + 22, height: DOCK[side].height - 22 };
    sectionEls.forEach((sectionEl, index) => {
        const top = body.top + (body.height / sectionEls.length) * index;
        const height = body.height / sectionEls.length;
        stub(sectionEl, rect(DOCK[side].left, top, DOCK[side].width, height));
        stub(sectionEl.querySelector('[data-dock-strip]'), rect(DOCK[side].left, top, DOCK[side].width, 26));
        sectionEl.querySelectorAll('[data-panel-id]').forEach((tab, tabIndex) => {
            stub(tab, rect(DOCK[side].left + 4 + 64 * tabIndex, top + 3, 60, 20));
        });
    });
    return dock;
};

describe('WorkspaceDock tab dragging', () => {
    beforeEach(reset);

    it('renders one strip per section, so a split dock shows both panels at once', () => {
        useWorkspacePanelsStore.setState({
            sections: {
                ...sections(),
                right: [
                    { tabs: ['elements'], active: 'elements' },
                    { tabs: ['properties'], active: 'properties' },
                ],
            },
        });
        const { container } = render(<WorkspaceDock side="right" />);

        expect(container.querySelectorAll('[data-dock-section]')).toHaveLength(2);
        expect(container.querySelectorAll('[role="tablist"]')).toHaveLength(2);
        const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map((tab) => tab.textContent);
        expect(tabs).toEqual(['Elements', 'Properties']);
    });

    it('has no divider when a dock holds a single section', () => {
        const { container } = render(<WorkspaceDock side="right" />);
        expect(container.querySelector('[data-section-resizer]')).toBeNull();
    });

    it('resizes two stacked sections by dragging the divider between them', () => {
        useWorkspacePanelsStore.setState({
            sections: {
                ...sections(),
                right: [
                    { tabs: ['elements'], active: 'elements' },
                    { tabs: ['properties'], active: 'properties' },
                ],
            },
        });
        const { container } = render(<WorkspaceDock side="right" />);
        layoutDock(container, 'right');

        const divider = container.querySelector('[data-section-resizer="1"]') as HTMLElement;
        expect(divider).not.toBeNull();
        expect(divider.getAttribute('role')).toBe('separator');

        fireEvent.pointerDown(divider, { pointerId: 1, clientY: 300 });
        fireEvent.pointerMove(divider, { pointerId: 1, clientY: 460 });
        fireEvent.pointerUp(divider, { pointerId: 1, clientY: 460 });

        const [top, bottom] = useWorkspacePanelsStore.getState().sectionWeights.right;
        expect(top).toBeGreaterThan(1);
        expect(bottom).toBeLessThan(1);
        expect(top + bottom).toBeCloseTo(2, 5);
    });

    it('marks the bottom boundary when inserting a section below another panel', async () => {
        const { container, getByRole } = render(
            <>
                <WorkspaceDock side="left" />
                <WorkspaceDock side="right" />
            </>
        );
        layoutDock(container, 'left');
        layoutDock(container, 'right');
        const tab = getByRole('tab', { name: 'Properties' });

        fireEvent.pointerDown(tab, { button: 0, clientX: 900, clientY: 80 });
        fireEvent.pointerMove(window, { clientX: 100, clientY: 400 });

        const zone = (await waitFor(() => {
            const el = container.querySelector('[data-dock-target="left"]');
            if (!el) throw new Error('drop highlight missing');
            return el;
        })) as HTMLElement;
        expect(zone.style.left).toBe('0px');
        expect(zone).toHaveAttribute('data-drop-kind', 'section');
        expect(zone.style.top).toBe('70px');
        expect(zone.style.width).toBe('220px');
        expect(zone.querySelector('[data-drop-line="horizontal"]')).toHaveStyle({ top: '548px' });
        expect(container.querySelector('[data-drop-description]')).toHaveTextContent('New section below Assets');

        fireEvent.pointerUp(window, { clientX: 100, clientY: 400 });

        await waitFor(() =>
            expect(useWorkspacePanelsStore.getState().sections.left.map((section) => section.tabs)).toEqual([
                ['assets'],
                ['properties'],
            ])
        );
        expect(useWorkspacePanelsStore.getState().sections.right).toEqual([
            { tabs: ['elements', 'macros'], active: 'elements' },
        ]);
    });

    it('splits its own dock so the dragged panel and the existing one are both visible', async () => {
        const { container, getByRole } = render(<WorkspaceDock side="right" />);
        layoutDock(container, 'right');
        const tab = getByRole('tab', { name: 'Elements' });

        fireEvent.pointerDown(tab, { button: 0, clientX: 900, clientY: 80 });
        fireEvent.pointerMove(window, { clientX: 900, clientY: 500 });
        fireEvent.pointerUp(window, { clientX: 900, clientY: 500 });

        await waitFor(() =>
            expect(useWorkspacePanelsStore.getState().sections.right).toEqual([
                { tabs: ['properties', 'macros'], active: 'properties' },
                { tabs: ['elements'], active: 'elements' },
            ])
        );
    });

    it('drops a tab between the tabs of another strip, not at the end', async () => {
        const { container, getByRole } = render(
            <>
                <WorkspaceDock side="left" />
                <WorkspaceDock side="right" />
            </>
        );
        layoutDock(container, 'left');
        layoutDock(container, 'right');
        const tab = getByRole('tab', { name: 'Assets' });

        fireEvent.pointerDown(tab, { button: 0, clientX: 100, clientY: 80 });
        fireEvent.pointerMove(window, { clientX: 760, clientY: 80 });
        const target = container.querySelector('[data-dock-target="right"]');
        expect(target).toHaveAttribute('data-drop-kind', 'tabs');
        expect(target).toHaveStyle({ top: '70px', height: '26px' });
        expect(target?.querySelector('[data-drop-line="vertical"]')).toHaveStyle({ left: '66px' });
        expect(container.querySelector('[data-drop-description]')).toHaveTextContent('Before Properties');
        fireEvent.pointerUp(window, { clientX: 760, clientY: 80 });

        await waitFor(() =>
            expect(useWorkspacePanelsStore.getState().sections.right).toEqual([
                { tabs: ['elements', 'assets', 'properties', 'macros'], active: 'assets' },
            ])
        );
        expect(useWorkspacePanelsStore.getState().sections.left).toEqual([]);
    });

    it('shows the visible order before and after a same-strip reorder around a hidden tab', () => {
        useWorkspacePanelsStore.setState({
            sections: {
                ...sections(),
                right: [{ tabs: ['elements', 'macros', 'properties'], active: 'elements' }],
            },
        });
        const { container, getByRole } = render(<WorkspaceDock side="right" />);
        layoutDock(container, 'right');
        const tab = getByRole('tab', { name: 'Elements' });

        fireEvent.pointerDown(tab, { button: 0, clientX: 730, clientY: 80 });
        fireEvent.pointerMove(window, { clientX: 750, clientY: 80 });
        expect(container.querySelector('[data-dock-target]')).toBeNull();
        expect(container.querySelector('[data-drop-description]')).toHaveTextContent('Stays in place');

        fireEvent.pointerMove(window, { clientX: 830, clientY: 80 });
        expect(container.querySelector('[data-drop-description]')).toHaveTextContent('After Properties');
        expect(container.querySelector('[data-drop-line="vertical"]')).toHaveStyle({ left: '128px' });
        expect(useWorkspacePanelsStore.getState().sections.right[0].tabs).toEqual(['elements', 'macros', 'properties']);

        fireEvent.pointerUp(window, { clientX: 830, clientY: 80 });
        expect(useWorkspacePanelsStore.getState().sections.right[0].tabs).toEqual(['macros', 'properties', 'elements']);
        expect(container.querySelector('[data-drag-chip]')).toBeNull();
    });

    it('anchors a split to the remaining section when its source section disappears', () => {
        useWorkspacePanelsStore.setState({
            sections: {
                ...sections(),
                right: [
                    { tabs: ['properties'], active: 'properties' },
                    { tabs: ['elements', 'macros'], active: 'elements' },
                ],
            },
        });
        const { container, getByRole } = render(<WorkspaceDock side="right" />);
        layoutDock(container, 'right');
        const tab = getByRole('tab', { name: 'Properties' });

        fireEvent.pointerDown(tab, { button: 0, clientX: 730, clientY: 80 });
        fireEvent.pointerMove(window, { clientX: 730, clientY: 200 });
        expect(container.querySelector('[data-drop-description]')).toHaveTextContent('Stays in place');

        fireEvent.pointerMove(window, { clientX: 730, clientY: 550 });
        expect(container.querySelector('[data-drop-description]')).toHaveTextContent('New section below Elements');
        expect(container.querySelector('[data-dock-target]')).toHaveStyle({ top: '344px', height: '274px' });
        expect(container.querySelector('[data-drop-line="horizontal"]')).toHaveStyle({ top: '274px' });

        fireEvent.pointerUp(window, { clientX: 730, clientY: 550 });
        expect(useWorkspacePanelsStore.getState().sections.right.map(({ tabs }) => tabs)).toEqual([
            ['elements', 'macros'],
            ['properties'],
        ]);
    });

    it.each(['cancel', 'release outside'] as const)(
        'clears a valid drop preview on %s without moving the tab',
        (finish) => {
            const { container, getByRole } = render(<WorkspaceDock side="right" />);
            layoutDock(container, 'right');
            const tab = getByRole('tab', { name: 'Properties' });
            const before = useWorkspacePanelsStore.getState().sections;

            fireEvent.pointerDown(tab, { button: 0, clientX: 790, clientY: 80 });
            fireEvent.pointerMove(window, { clientX: 790, clientY: 200 });
            expect(container.querySelector('[data-drop-description]')).toHaveTextContent('New section above Elements');

            if (finish === 'cancel') {
                fireEvent.pointerCancel(window, { clientX: 790, clientY: 200 });
            } else {
                fireEvent.pointerUp(window, { clientX: 790, clientY: 20 });
            }
            expect(container.querySelector('[data-drag-chip]')).toBeNull();
            expect(useWorkspacePanelsStore.getState().dragging).toBeNull();
            expect(useWorkspacePanelsStore.getState().sections).toBe(before);
        }
    );

    it('replaces the destination marker with a no-target label outside the drop regions', () => {
        const { container, getByRole } = render(<WorkspaceDock side="right" />);
        layoutDock(container, 'right');
        fireEvent.pointerDown(getByRole('tab', { name: 'Properties' }), { button: 0, clientX: 790, clientY: 80 });
        fireEvent.pointerMove(window, { clientX: 790, clientY: 200 });
        expect(container.querySelector('[data-dock-target]')).not.toBeNull();

        fireEvent.pointerMove(window, { clientX: 790, clientY: 20 });
        expect(container.querySelector('[data-drop-description]')).toHaveTextContent('No drop target');
        expect(container.querySelector('[data-dock-target]')).toBeNull();
        fireEvent.pointerUp(window, { clientX: 790, clientY: 20 });
    });

    it('leaves the tab order alone and activates on a plain click', async () => {
        const { container, getByRole } = render(<WorkspaceDock side="right" />);
        layoutDock(container, 'right');
        const tab = getByRole('tab', { name: 'Properties' });

        fireEvent.pointerDown(tab, { button: 0, clientX: 900, clientY: 80 });
        fireEvent.pointerUp(window);
        fireEvent.click(tab);

        await waitFor(() => expect(useWorkspacePanelsStore.getState().sections.right[0].active).toBe('properties'));
        expect(useWorkspacePanelsStore.getState().sections.right[0].tabs).toEqual(['elements', 'properties', 'macros']);
    });

    it.each([
        { side: 'left', x: 235, y: 333, source: 'right', top: 48, width: 220, height: 570, label: 'Dock left' },
        { side: 'right', x: 685, y: 333, source: 'left', top: 48, width: 320, height: 570, label: 'Dock right' },
        { side: 'top', x: 460, y: 80, source: 'right', top: 48, width: 480, height: 200, label: 'Dock top' },
        { side: 'bottom', x: 460, y: 595, source: 'right', top: 418, width: 480, height: 200, label: 'Dock bottom' },
    ] as const)('outlines the new $side dock before it opens', ({ side, x, y, source, top, width, height, label }) => {
        useWorkspacePanelsStore.setState({
            sections: {
                left: [],
                right: [],
                top: [],
                bottom: [],
                [source]: [{ tabs: ['properties'], active: 'properties' }],
            },
        });
        const { container, getByRole } = render(
            <>
                <WorkspaceDock side="left" />
                <div data-center-column="true" />
                <WorkspaceDock side="right" />
                <WorkspaceDock side="top" />
                <WorkspaceDock side="bottom" />
            </>
        );
        layoutDock(container, source);
        stub(container.querySelector('[data-center-column]'), rect(220, 48, 480, 570));

        const tab = getByRole('tab', { name: 'Properties' });
        fireEvent.pointerDown(tab, { button: 0, clientX: DOCK[source].left + 32, clientY: 80 });
        fireEvent.pointerMove(window, { clientX: x, clientY: y });

        expect(container.querySelector('[data-drop-description]')).toHaveTextContent(label);
        const target = container.querySelector(`[data-dock-target="${side}"]`);
        expect(target).toHaveAttribute('data-drop-kind', 'dock');
        expect(target).toHaveStyle({ top: `${top}px`, width: `${width}px`, height: `${height}px` });

        fireEvent.pointerUp(window, { clientX: x, clientY: y });
        expect(useWorkspacePanelsStore.getState().sections[side]).toEqual([
            { tabs: ['properties'], active: 'properties' },
        ]);
        expect(useWorkspacePanelsStore.getState().sections[source]).toEqual([]);
    });

    it('merges a tab into the nearest dock when dropped in the middle of the centre column', async () => {
        const { container, getByRole } = render(
            <>
                <WorkspaceDock side="left" />
                <div data-center-column="true" />
                <WorkspaceDock side="right" />
            </>
        );
        layoutDock(container, 'left');
        layoutDock(container, 'right');
        stub(container.querySelector('[data-center-column]'), rect(220, 48, 480, 570));

        const tab = getByRole('tab', { name: 'Assets' });
        fireEvent.pointerDown(tab, { button: 0, clientX: 100, clientY: 80 });
        fireEvent.pointerMove(window, { clientX: 500, clientY: 330 });

        expect(container.querySelector('[data-drop-description]')).toHaveTextContent('After Properties');
        expect(container.querySelector('[data-dock-target="right"]')).toHaveAttribute('data-drop-kind', 'tabs');

        fireEvent.pointerUp(window, { clientX: 500, clientY: 330 });

        await waitFor(() =>
            expect(useWorkspacePanelsStore.getState().sections.right).toEqual([
                { tabs: ['elements', 'properties', 'macros', 'assets'], active: 'assets' },
            ])
        );
        expect(useWorkspacePanelsStore.getState().sections.left).toEqual([]);
    });

    it('keeps a top dock to a single strip when a tab is dropped on its body', async () => {
        useWorkspacePanelsStore.setState({
            sections: {
                ...sections(),
                top: [{ tabs: ['macros'], active: 'macros' }],
            },
            hidden: { assets: false, elements: false, properties: false, macros: false },
        });
        const { container, getByRole } = render(
            <>
                <WorkspaceDock side="right" />
                <WorkspaceDock side="top" />
            </>
        );
        const topDock = container.querySelector('[data-dock-side="top"]');
        stub(topDock, rect(220, 48, 480, 200));
        stub(topDock?.querySelector('[data-dock-section]'), rect(220, 48, 480, 200));
        stub(topDock?.querySelector('[data-dock-strip]'), rect(220, 48, 480, 26));
        stub(topDock?.querySelector('[data-panel-id="macros"]'), rect(224, 51, 60, 20));

        const tab = getByRole('tab', { name: 'Properties' });
        fireEvent.pointerDown(tab, { button: 0, clientX: 900, clientY: 80 });
        fireEvent.pointerMove(window, { clientX: 460, clientY: 150 });
        expect(container.querySelector('[data-dock-target="top"]')).toHaveAttribute('data-drop-kind', 'tabs');
        expect(container.querySelector('[data-drop-description]')).toHaveTextContent('After Macros');
        fireEvent.pointerUp(window, { clientX: 460, clientY: 150 });

        await waitFor(() =>
            expect(useWorkspacePanelsStore.getState().sections.top).toEqual([
                { tabs: ['macros', 'properties'], active: 'properties' },
            ])
        );
    });
});
