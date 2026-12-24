import { beforeEach, describe, expect, it } from 'vitest';
import {
    useWorkspacePanelsStore,
    dragSectionWeight,
    isPanelVisible,
    normalizeSectionWeights,
    panelSide,
    sectionsFromStored,
    DOCK_SIDES,
    WORKSPACE_PANEL_IDS,
    type DockSections,
} from '../workspacePanelsStore';

const initialSections = useWorkspacePanelsStore.getState().sections;

const baseSections = (): DockSections => ({
    left: [{ tabs: ['assets'], active: 'assets' }],
    right: [{ tabs: ['elements', 'properties', 'macros'], active: 'elements' }],
    top: [],
    bottom: [],
});

const defaultSections: DockSections = {
    ...baseSections(),
    right: [
        { tabs: ['elements'], active: 'elements' },
        { tabs: ['properties', 'macros'], active: 'properties' },
    ],
};

describe('conditional panel activation', () => {
    beforeEach(reset);

    it('leaves a shared tab group in place when the selection came from Elements', () => {
        const before = useWorkspacePanelsStore.getState();
        before.activateIfAvailable('properties', 'elements');
        expect(useWorkspacePanelsStore.getState()).toBe(before);
    });

    it.each(DOCK_SIDES)('activates Properties in a different section of the %s dock', (side) => {
        const store = useWorkspacePanelsStore.getState();
        store.moveTab('elements', { side, sectionIndex: 0, tabIndex: 0, split: true });
        store.moveTab('properties', { side, sectionIndex: 1, tabIndex: 0, split: true });
        const sectionIndex = useWorkspacePanelsStore
            .getState()
            .sections[side].findIndex((section) => section.tabs.includes('properties'));
        store.moveTab('assets', { side, sectionIndex, tabIndex: 1, split: false });
        const before = useWorkspacePanelsStore.getState();

        before.activateIfAvailable('properties', 'elements');

        const after = useWorkspacePanelsStore.getState();
        const target = after.sections[side].find((section) => section.tabs.includes('properties'));
        expect(target?.active).toBe('properties');
        expect(after.sections[side].find((section) => section.tabs.includes('elements'))?.active).toBe('elements');
        for (const edge of DOCK_SIDES) {
            expect(after.sections[edge].map((section) => section.tabs)).toEqual(
                before.sections[edge].map((section) => section.tabs)
            );
        }
        expect(after.hidden).toBe(before.hidden);
        expect(after.widths).toBe(before.widths);
        expect(after.heights).toBe(before.heights);
        expect(after.sectionWeights).toBe(before.sectionWeights);
    });

    it('leaves an already active panel untouched', () => {
        useWorkspacePanelsStore.getState().activate('properties');
        const before = useWorkspacePanelsStore.getState();
        before.activateIfAvailable('properties');
        expect(useWorkspacePanelsStore.getState()).toBe(before);
    });

    it('leaves a hidden panel closed and still lets explicit activation reopen it', () => {
        useWorkspacePanelsStore.getState().toggle('properties');
        const before = useWorkspacePanelsStore.getState();
        before.activateIfAvailable('properties');
        expect(useWorkspacePanelsStore.getState()).toBe(before);

        before.activate('properties');
        const after = useWorkspacePanelsStore.getState();
        expect(after.hidden.properties).toBe(false);
        expect(after.sections.right[0].active).toBe('properties');
    });

    it('does not create a missing panel or switch tabs during a dock drag', () => {
        useWorkspacePanelsStore.getState().setDragging('elements');
        const dragging = useWorkspacePanelsStore.getState();
        dragging.activateIfAvailable('properties');
        expect(useWorkspacePanelsStore.getState()).toBe(dragging);

        useWorkspacePanelsStore.setState({
            dragging: null,
            sections: { ...baseSections(), right: [{ tabs: ['elements'], active: 'elements' }] },
        });
        const missing = useWorkspacePanelsStore.getState();
        missing.activateIfAvailable('properties');
        expect(useWorkspacePanelsStore.getState()).toBe(missing);
    });
});

const reset = () =>
    useWorkspacePanelsStore.setState({
        sections: baseSections(),
        hidden: { assets: false, elements: false, properties: false, macros: true },
        widths: { left: 220, right: 320 },
        heights: { top: 200, bottom: 200 },
        sectionWeights: { left: [1], right: [1] },
        dragging: null,
    });

describe('workspace panels store', () => {
    beforeEach(reset);

    it('starts with Elements above the Properties and Macros group', () => {
        expect(initialSections).toEqual(defaultSections);
    });

    it('shows a hidden panel and activates it in its section', () => {
        useWorkspacePanelsStore.getState().toggle('macros');
        const state = useWorkspacePanelsStore.getState();
        expect(state.hidden.macros).toBe(false);
        expect(state.sections.right[0].active).toBe('macros');
    });

    it('hides the active panel and falls back to another visible tab in that section', () => {
        useWorkspacePanelsStore.getState().toggle('elements');
        const state = useWorkspacePanelsStore.getState();
        expect(state.hidden.elements).toBe(true);
        expect(state.sections.right[0].active).toBe('properties');
        expect(state.sections.left).toEqual([{ tabs: ['assets'], active: 'assets' }]);
    });

    it('re-docks a single tab without moving the rest of the dock', () => {
        useWorkspacePanelsStore.getState().moveTab('properties', {
            side: 'left',
            sectionIndex: 0,
            tabIndex: 1,
            split: false,
        });
        const state = useWorkspacePanelsStore.getState();
        expect(state.sections.left).toEqual([{ tabs: ['assets', 'properties'], active: 'properties' }]);
        expect(state.sections.right).toEqual([{ tabs: ['elements', 'macros'], active: 'elements' }]);
    });

    it('reorders within a section without changing its active tab', () => {
        useWorkspacePanelsStore.getState().moveTab('macros', {
            side: 'right',
            sectionIndex: 0,
            tabIndex: 0,
            split: false,
        });
        const state = useWorkspacePanelsStore.getState();
        expect(state.sections.right[0].tabs).toEqual(['macros', 'elements', 'properties']);
        expect(state.sections.right[0].active).toBe('elements');
    });

    it('inserts a rightward-reordered tab before its target, not after', () => {
        // dropTargetFor reports the slot from the strip before the dragged tab is removed.
        useWorkspacePanelsStore.getState().moveTab('elements', {
            side: 'right',
            sectionIndex: 0,
            tabIndex: 2,
            split: false,
        });
        expect(useWorkspacePanelsStore.getState().sections.right[0].tabs).toEqual(['properties', 'elements', 'macros']);
    });

    it('leaves the previous sections untouched', () => {
        const before = useWorkspacePanelsStore.getState().sections;
        const beforeTabs = [...before.right[0].tabs];
        useWorkspacePanelsStore.getState().moveTab('assets', {
            side: 'right',
            sectionIndex: 0,
            tabIndex: 0,
            split: false,
        });
        expect(before.right[0].tabs).toEqual(beforeTabs);
        expect(before.left).toEqual([{ tabs: ['assets'], active: 'assets' }]);
    });

    it('splits a dock into two stacked sections when a tab is dropped on its body', () => {
        useWorkspacePanelsStore.getState().moveTab('properties', {
            side: 'right',
            sectionIndex: 1,
            tabIndex: 0,
            split: true,
        });
        const state = useWorkspacePanelsStore.getState();
        expect(state.sections.right).toEqual([
            { tabs: ['elements', 'macros'], active: 'elements' },
            { tabs: ['properties'], active: 'properties' },
        ]);
    });

    it('merges into the intended section after removing an earlier singleton section', () => {
        useWorkspacePanelsStore.setState({
            sections: {
                ...baseSections(),
                right: [
                    { tabs: ['elements'], active: 'elements' },
                    { tabs: ['properties', 'macros'], active: 'properties' },
                ],
            },
        });
        useWorkspacePanelsStore.getState().moveTab('elements', {
            side: 'right',
            sectionIndex: 1,
            tabIndex: 1,
            split: false,
        });
        expect(useWorkspacePanelsStore.getState().sections.right).toEqual([
            { tabs: ['properties', 'elements', 'macros'], active: 'elements' },
        ]);
    });

    it('splits before the intended lower section after removing an earlier singleton', () => {
        useWorkspacePanelsStore.setState({
            sections: {
                ...baseSections(),
                right: [
                    { tabs: ['elements'], active: 'elements' },
                    { tabs: ['properties'], active: 'properties' },
                    { tabs: ['macros'], active: 'macros' },
                ],
            },
        });
        useWorkspacePanelsStore.getState().moveTab('elements', {
            side: 'right',
            sectionIndex: 2,
            tabIndex: 0,
            split: true,
        });
        expect(useWorkspacePanelsStore.getState().sections.right.map((section) => section.tabs)).toEqual([
            ['properties'],
            ['elements'],
            ['macros'],
        ]);
    });

    it('keeps the active tab when reordering it within its own strip', () => {
        useWorkspacePanelsStore.getState().moveTab('elements', {
            side: 'right',
            sectionIndex: 0,
            tabIndex: 2,
            split: false,
        });
        expect(useWorkspacePanelsStore.getState().sections.right[0].active).toBe('elements');
    });

    it('keeps a singleton in its own section when dropped back on its tab strip', () => {
        useWorkspacePanelsStore.setState({
            sections: {
                ...baseSections(),
                right: [
                    { tabs: ['elements'], active: 'elements' },
                    { tabs: ['properties', 'macros'], active: 'properties' },
                ],
            },
        });
        const before = useWorkspacePanelsStore.getState().sections;
        useWorkspacePanelsStore.getState().moveTab('elements', {
            side: 'right',
            sectionIndex: 0,
            tabIndex: 1,
            split: false,
        });
        expect(useWorkspacePanelsStore.getState().sections).toEqual(before);
    });

    it('splits above the section the pointer was over', () => {
        useWorkspacePanelsStore.getState().moveTab('assets', {
            side: 'right',
            sectionIndex: 0,
            tabIndex: 0,
            split: true,
        });
        const state = useWorkspacePanelsStore.getState();
        expect(state.sections.right.map((section) => section.tabs)).toEqual([
            ['assets'],
            ['elements', 'properties', 'macros'],
        ]);
        expect(state.sections.left).toEqual([]);
    });

    it('drop section collapse: empty sections are pruned when their last tab leaves', () => {
        useWorkspacePanelsStore.setState({
            sections: {
                ...baseSections(),
                right: [
                    { tabs: ['elements'], active: 'elements' },
                    { tabs: ['properties'], active: 'properties' },
                ],
            },
        });
        useWorkspacePanelsStore.getState().moveTab('properties', {
            side: 'left',
            sectionIndex: 0,
            tabIndex: 1,
            split: false,
        });
        const state = useWorkspacePanelsStore.getState();
        expect(state.sections.right).toEqual([{ tabs: ['elements'], active: 'elements' }]);
    });

    it('moves a tab into a top dock that has no section yet', () => {
        useWorkspacePanelsStore.getState().moveTab('properties', {
            side: 'top',
            sectionIndex: 0,
            tabIndex: 0,
            split: false,
        });
        const state = useWorkspacePanelsStore.getState();
        expect(state.sections.top).toEqual([{ tabs: ['properties'], active: 'properties' }]);
        expect(state.sections.right).toEqual([{ tabs: ['elements', 'macros'], active: 'elements' }]);
    });

    it('merges a tab into the end of another dock', () => {
        useWorkspacePanelsStore.getState().moveTab('assets', {
            side: 'right',
            sectionIndex: 0,
            tabIndex: 3,
            split: false,
        });
        const state = useWorkspacePanelsStore.getState();
        expect(state.sections.right).toEqual([
            { tabs: ['elements', 'properties', 'macros', 'assets'], active: 'assets' },
        ]);
        expect(state.sections.left).toEqual([]);
    });

    it('finds a panel in any of the four docks', () => {
        useWorkspacePanelsStore.setState({
            sections: {
                left: [{ tabs: ['assets'], active: 'assets' }],
                right: [{ tabs: ['elements', 'properties'], active: 'elements' }],
                top: [{ tabs: ['macros'], active: 'macros' }],
                bottom: [],
            },
        });
        expect(panelSide(useWorkspacePanelsStore.getState().sections, 'macros')).toBe('top');
    });

    it('stores dock heights independently of widths', () => {
        useWorkspacePanelsStore.getState().setHeight('bottom', 260);
        const state = useWorkspacePanelsStore.getState();
        expect(state.heights).toEqual({ top: 200, bottom: 260 });
        expect(state.widths).toEqual({ left: 220, right: 320 });
    });

    it('resets the layout to the factory docks', () => {
        useWorkspacePanelsStore.getState().moveTab('assets', {
            side: 'bottom',
            sectionIndex: 0,
            tabIndex: 0,
            split: false,
        });
        useWorkspacePanelsStore.getState().setHeight('bottom', 300);
        useWorkspacePanelsStore.getState().setDragging('assets');

        useWorkspacePanelsStore.getState().reset();

        const state = useWorkspacePanelsStore.getState();
        expect(state.sections).toEqual(defaultSections);
        expect(state.hidden).toEqual({ assets: false, elements: false, properties: false, macros: false });
        expect(state.widths).toEqual({ left: 220, right: 320 });
        expect(state.heights).toEqual({ top: 200, bottom: 200 });
    });
});

describe('isPanelVisible', () => {
    beforeEach(reset);

    it('marks every open tab of a dock, not only its front tab', () => {
        const { sections, hidden } = useWorkspacePanelsStore.getState();
        expect(isPanelVisible(sections, hidden, 'assets')).toBe(true);
        expect(isPanelVisible(sections, hidden, 'elements')).toBe(true);
        expect(isPanelVisible(sections, hidden, 'properties')).toBe(true);
        expect(isPanelVisible(sections, hidden, 'macros')).toBe(false);
    });

    it('closes an open panel on one click and reopens it on the next', () => {
        const panels = () => {
            const { sections, hidden } = useWorkspacePanelsStore.getState();
            return WORKSPACE_PANEL_IDS.filter((id) => isPanelVisible(sections, hidden, id));
        };
        expect(panels()).toEqual(['assets', 'elements', 'properties']);

        useWorkspacePanelsStore.getState().toggle('properties');
        expect(panels()).toEqual(['assets', 'elements']);

        useWorkspacePanelsStore.getState().toggle('properties');
        expect(panels()).toEqual(['assets', 'elements', 'properties']);
    });

    it('closing a background tab keeps the section front tab', () => {
        useWorkspacePanelsStore.getState().toggle('properties');
        const { sections } = useWorkspacePanelsStore.getState();
        expect(sections.right[0].active).toBe('elements');
    });

    it('is false for a docked but hidden panel', () => {
        useWorkspacePanelsStore.setState({
            hidden: { assets: false, elements: true, properties: false, macros: true },
        });
        const { sections, hidden } = useWorkspacePanelsStore.getState();
        expect(isPanelVisible(sections, hidden, 'elements')).toBe(false);
    });

    it('follows a panel that was re-docked into another side', () => {
        useWorkspacePanelsStore.getState().moveTab('properties', {
            side: 'left',
            sectionIndex: 0,
            tabIndex: 1,
            split: false,
        });
        const { sections, hidden } = useWorkspacePanelsStore.getState();
        expect(isPanelVisible(sections, hidden, 'properties')).toBe(true);
        expect(isPanelVisible(sections, hidden, 'elements')).toBe(true);
    });
});

describe('stacked section weights', () => {
    beforeEach(reset);

    it('splits a stacked dock evenly by default', () => {
        expect(normalizeSectionWeights(useWorkspacePanelsStore.getState().sectionWeights.right, 3)).toEqual([1, 1, 1]);
    });

    it('pads missing weights and ignores extras so the count can change', () => {
        expect(normalizeSectionWeights([2, 1], 3)).toEqual([2, 1, 1]);
        expect(normalizeSectionWeights([2, 1, 3], 2)).toEqual([2, 1]);
    });

    it('moves the shared boundary when a divider is dragged', () => {
        const next = dragSectionWeight([1, 1], 0, 0.5, 0.1);
        expect(next[0]).toBeCloseTo(1.5, 5);
        expect(next[1]).toBeCloseTo(0.5, 5);
    });

    it('stops a divider before either stacked panel collapses', () => {
        expect(dragSectionWeight([1, 1], 0, 10, 0.25)).toEqual([1.75, 0.25]);
        expect(dragSectionWeight([1, 1], 0, -10, 0.25)).toEqual([0.25, 1.75]);
    });

    it('keeps divider weights per side and restores them on reset', () => {
        useWorkspacePanelsStore.getState().setSectionWeights('right', [2, 1]);
        expect(useWorkspacePanelsStore.getState().sectionWeights).toEqual({ left: [1], right: [2, 1] });

        useWorkspacePanelsStore.getState().reset();
        expect(useWorkspacePanelsStore.getState().sectionWeights).toEqual({ left: [1], right: [1, 1] });
    });
});

describe('sectionsFromStored', () => {
    it('falls back to the factory docks for an unreadable layout', () => {
        expect(sectionsFromStored(null)).toEqual(defaultSections);
    });

    it('preserves an existing saved tab group that differs from the default', () => {
        expect(sectionsFromStored(baseSections())).toEqual(baseSections());
    });

    it('re-docks a panel that the stored layout never mentions', () => {
        const sections = sectionsFromStored({
            left: [{ tabs: ['assets'], active: 'assets' }],
            right: [{ tabs: ['elements'], active: 'elements' }],
            top: [],
            bottom: [],
        });
        expect(sections.right[0].tabs).toEqual(['elements', 'properties', 'macros']);
        expect(sections.right[0].active).toBe('elements');
    });

    it('keeps only the first copy of a duplicated panel', () => {
        const sections = sectionsFromStored({
            left: [{ tabs: ['assets'], active: 'assets' }],
            right: [
                { tabs: ['elements', 'properties'], active: 'properties' },
                { tabs: ['elements'], active: 'elements' },
            ],
            top: [],
            bottom: [],
        });
        expect(sections.right.map((section) => section.tabs)).toEqual([['elements', 'properties', 'macros']]);
        expect(sections.right[0].active).toBe('properties');
    });
});
