import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MacroConfig from '../MacroConfig';
import { useSceneStore } from '@state/sceneStore';
import { elementPropertyTarget, nodePropertyTarget } from '@automation/types';

const macroActions = vi.hoisted(() => ({
    create: vi.fn(),
    updateValue: vi.fn(),
    rename: vi.fn(),
    reorder: vi.fn(),
    delete: vi.fn(),
    get: vi.fn(),
    assignListener: vi.fn(() => () => undefined),
}));
const macros = vi.hoisted(() => [
    { name: 'first', type: 'number' as const, value: 1, options: {} },
    { name: 'second', type: 'number' as const, value: 2, options: {} },
]);
const assignments = vi.hoisted(() => [] as Array<{ macroId: string; target: any }>);

vi.mock('@context/MacroContext', () => ({
    useMacros: () => ({
        macros,
        refresh: vi.fn(),
        ...macroActions,
    }),
}));

vi.mock('@state/scene', () => ({
    useMacroAssignments: () => assignments,
}));

describe('MacroConfig macro name editing', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        macros.splice(2);
        assignments.length = 0;
        vi.spyOn(window, 'alert').mockImplementation(() => undefined);
        macroActions.rename.mockReturnValueOnce(false).mockReturnValueOnce(true);
    });

    it('shows inherited numeric limits in the macro editor', () => {
        macros.push({ name: 'Opacity', type: 'number', value: 0.5, options: {} } as any);
        assignments.push({ macroId: 'Opacity', target: elementPropertyTarget('first', 'opacity') });
        useSceneStore.setState({ elements: { first: { id: 'first', type: 'textOverlay' } } as any });

        render(<MacroConfig />);

        const input = screen.getByDisplayValue('0.5');
        expect(input).toHaveAttribute('min', '0');
        expect(input).toHaveAttribute('max', '1');
        expect(input).toHaveAttribute('step', '0.01');
    });

    it('displays node rotation macros in degrees and commits radians', () => {
        macros.push({ name: 'Rotation', type: 'number', value: Math.PI / 2, options: { min: 0, max: Math.PI } });
        assignments.push(
            { macroId: 'Rotation', target: nodePropertyTarget('one', 'rotation') },
            { macroId: 'Rotation', target: nodePropertyTarget('two', 'rotation') }
        );
        macroActions.updateValue.mockReturnValue(true);
        render(<MacroConfig />);

        const input = screen.getByRole('spinbutton', { name: 'Rotation (degrees)' });
        expect(input).toHaveValue(90);
        expect(input).toHaveAttribute('min', '0');
        expect(input).toHaveAttribute('max', '180');
        expect(input).toHaveAttribute('step', '1');
        fireEvent.change(input, { target: { value: '45' } });
        expect(macroActions.updateValue).toHaveBeenCalledWith('Rotation', Math.PI / 4);
        fireEvent.change(input, { target: { value: '200' } });
        expect(macroActions.updateValue).toHaveBeenCalledTimes(1);
    });

    it('labels a mixed rotation assignment and preserves its shared raw value', () => {
        assignments.push(
            { macroId: 'first', target: nodePropertyTarget('one', 'rotation') },
            { macroId: 'first', target: nodePropertyTarget('two', 'scaleX') }
        );
        render(<MacroConfig />);

        const input = screen.getByRole('spinbutton', { name: 'first (raw value)' });
        expect(input).toHaveValue(1);
        fireEvent.change(input, { target: { value: '2' } });
        expect(macroActions.updateValue).toHaveBeenCalledWith('first', 2);
    });

    it('expands and collapses the full assignment list for a macro', () => {
        for (let index = 1; index <= 6; index++) {
            assignments.push({ macroId: 'first', target: nodePropertyTarget(`node-${index}`, 'rotation') });
        }
        render(<MacroConfig />);

        const more = screen.getByRole('button', { name: '+3 more' });
        const list = document.getElementById(more.getAttribute('aria-controls')!)!;
        expect(more).toHaveAttribute('aria-expanded', 'false');
        expect(list).toHaveTextContent('6 assignments');
        expect(list).not.toHaveTextContent('node-6');

        fireEvent.click(more);
        const less = screen.getByRole('button', { name: 'Less' });
        expect(less).toHaveAttribute('aria-expanded', 'true');
        expect(within(list).getAllByRole('listitem')).toHaveLength(6);
        expect(list).toHaveTextContent('node-6');

        fireEvent.click(less);
        expect(list).not.toHaveTextContent('node-6');
        expect(screen.getByRole('button', { name: '+3 more' })).toHaveAttribute('aria-expanded', 'false');
    });

    it('keeps the rename input editable after a duplicate name is rejected', () => {
        render(<MacroConfig />);

        fireEvent.click(screen.getAllByRole('button', { name: 'Edit macro name' })[1]);
        const input = screen.getByRole('textbox', { name: 'Macro name' });
        fireEvent.change(input, { target: { value: 'first' } });
        fireEvent.blur(input);

        expect(macroActions.rename).toHaveBeenCalledWith('second', 'first');
        expect(window.alert).toHaveBeenCalledWith('Failed to rename macro. Name might already exist.');
        expect(input).toHaveValue('first');

        fireEvent.change(input, { target: { value: 'renamed-second' } });
        expect(input).toHaveValue('renamed-second');
        fireEvent.blur(input);

        expect(macroActions.rename).toHaveBeenLastCalledWith('second', 'renamed-second');
        expect(screen.queryByRole('textbox', { name: 'Macro name' })).not.toBeInTheDocument();
    });

    it('marks the tutorial MIDI track selector for highlighting', () => {
        macros.push({ name: 'MIDI Track', type: 'timelineTrackRef', value: null, options: {} } as any);
        render(<MacroConfig />);

        expect(screen.getByRole('combobox').closest('.macro-item')).toHaveAttribute(
            'data-tutorial-target',
            'connect-midi'
        );
    });

    it('keeps the highlighted song title input outside the drag surface', () => {
        macros.push({ name: 'Song Title', type: 'string', value: 'Song Title', options: {} } as any);
        macroActions.updateValue.mockImplementation((name, value) => {
            const macro = macros.find((candidate) => candidate.name === name);
            if (macro) macro.value = value;
            return true;
        });
        const { rerender } = render(<MacroConfig />);

        const input = screen.getByRole('textbox', { name: 'Song Title' });
        expect(input).toHaveAttribute('data-tutorial-target', 'edit-title');
        expect(input.closest('[draggable="true"]')).toBeNull();
        expect(input.closest('.macro-item')?.querySelector('[title="Drag to reorder"]')).toHaveAttribute(
            'draggable',
            'true'
        );
        input.focus();
        expect(input).toHaveFocus();
        fireEvent.change(input, { target: { value: 'My Song' } });
        rerender(<MacroConfig />);
        expect(input).toHaveFocus();
        expect(input).toHaveValue('My Song');
        expect(macroActions.updateValue).toHaveBeenCalledWith('Song Title', 'My Song');
    });
});
