import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioTrack } from '@audio/audioTypes';
import { useSelectionStore } from '@state/selectionStore';
import { timelineCommandGateway, useTimelineStore } from '@state/timelineStore';
import { createPatchUndoController } from '@state/undo/patch-undo';
import TrackEditorRow from '../tracks/TrackEditorRow';

const track: AudioTrack = {
    id: 'gain-track',
    name: 'Audio',
    type: 'audio',
    gain: 1,
    enabled: true,
    mute: false,
    solo: false,
    clips: [],
};

const { tracks, tracksOrder } = useTimelineStore.getState();
const { selectedTrackIds } = useSelectionStore.getState();
let undo: ReturnType<typeof createPatchUndoController>;

beforeEach(() => {
    useTimelineStore.setState({ tracks: { [track.id]: track }, tracksOrder: [track.id] });
    useSelectionStore.getState().selectTracks([]);
    undo = createPatchUndoController(useTimelineStore);
});

afterEach(() => {
    undo.dispose();
    useTimelineStore.setState({ tracks, tracksOrder });
    useSelectionStore.getState().selectTracks(selectedTrackIds);
});

function pointer(target: Element, type: string, clientY: number, shiftKey = false) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, clientY, shiftKey });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    fireEvent(target, event);
}

async function flushCommands() {
    await act(async () => {
        while (timelineCommandGateway.getQueueDepth() > 0) await Promise.resolve();
    });
}

const gain = () => (useTimelineStore.getState().tracks[track.id] as AudioTrack).gain;

describe('track gain control', () => {
    it('updates live, switches to fine adjustment without jumping, and undoes a drag in one step', async () => {
        render(<TrackEditorRow trackId={track.id} />);
        const input = screen.getByRole('textbox', { name: 'Track gain (dB)' });
        const capture = vi.fn();
        Object.assign(input, { setPointerCapture: capture, releasePointerCapture: vi.fn() });

        pointer(input, 'pointerdown', 100);
        expect(capture).toHaveBeenCalledWith(1);
        pointer(input, 'pointermove', 90);
        await flushCommands();
        expect(input).toHaveValue('2.0');
        expect(gain()).toBeCloseTo(10 ** (2 / 20));

        pointer(input, 'pointermove', 85, true);
        await flushCommands();
        expect(input).toHaveValue('2.1');
        pointer(input, 'pointerup', 85, true);
        fireEvent.click(input);
        expect(useSelectionStore.getState().selectedTrackIds).toEqual([]);
        expect(document.body.style.userSelect).toBe('');

        act(() => undo.undo());
        expect(input).toHaveValue('0.0');
        expect(undo.canUndo()).toBe(false);
        act(() => undo.redo());
        expect(input).toHaveValue('2.1');
    });

    it('selects the numeric value for editing, clamps commits, cancels drafts, and supports modifier reset', async () => {
        render(<TrackEditorRow trackId={track.id} />);
        const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Track gain (dB)' });

        fireEvent.doubleClick(input);
        expect(input).toHaveFocus();
        expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3]);
        fireEvent.change(input, { target: { value: '-21.4' } });
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(input).toHaveValue('0.0');
        expect(undo.canUndo()).toBe(false);

        fireEvent.keyDown(input, { key: 'Enter' });
        fireEvent.change(input, { target: { value: '-21.45' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        await flushCommands();
        expect(gain()).toBeCloseTo(10 ** (-21.45 / 20));

        fireEvent.doubleClick(input);
        expect(input).toHaveValue('-21.45');
        fireEvent.change(input, { target: { value: '-100' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        await flushCommands();
        expect(input).toHaveValue('-60.0');

        fireEvent.doubleClick(input);
        fireEvent.change(input, { target: { value: '12' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        await flushCommands();
        expect(input).toHaveValue('6.0');

        fireEvent.click(input, { metaKey: true });
        await flushCommands();
        expect(input).toHaveValue('0.0');
        expect(gain()).toBe(1);
    });
});
