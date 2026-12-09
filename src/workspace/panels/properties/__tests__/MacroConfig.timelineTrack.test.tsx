import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MacroProvider } from '@context/MacroContext';
import { useSceneStore } from '@state/sceneStore';
import { useTimelineStore } from '@state/timelineStore';
import MacroConfig from '../MacroConfig';

vi.mock('@context/VisualizerContext', () => ({ useVisualizer: () => ({ visualizer: null }) }));

describe('MacroConfig timeline track creation', () => {
    beforeEach(() => {
        useTimelineStore.setState({
            tracks: {
                aud_1: {
                    id: 'aud_1',
                    name: 'Soundtrack',
                    type: 'audio',
                    enabled: true,
                    mute: false,
                    solo: false,
                    gain: 1,
                    clips: [],
                },
                trk_1: {
                    id: 'trk_1',
                    name: 'Notes',
                    type: 'midi',
                    enabled: true,
                    mute: false,
                    solo: false,
                    offsetTicks: 0,
                },
            },
            tracksOrder: ['trk_1', 'aud_1'],
        });
    });

    afterEach(() => {
        useSceneStore.getState().clearScene();
        useTimelineStore.getState().resetTimeline();
    });

    function openTrackMacroDialog() {
        render(
            <MacroProvider>
                <MacroConfig />
            </MacroProvider>
        );
        fireEvent.click(screen.getByRole('button', { name: 'Add Macro' }));
        fireEvent.change(screen.getByLabelText('Macro Name:'), { target: { value: 'Source' } });
        fireEvent.change(screen.getByLabelText('Type:', { exact: true }), { target: { value: 'timelineTrackRef' } });
    }

    it('filters by track type and saves the selected audio track as the default', () => {
        openTrackMacroDialog();
        const trackType = screen.getByLabelText('Track Type:');
        const defaultTrack = screen.getByLabelText('Default Value:');
        expect(trackType).toHaveValue('midi');
        expect(within(defaultTrack).getByRole('option', { name: 'MIDI · Notes' })).toBeInTheDocument();
        fireEvent.change(defaultTrack, { target: { value: 'trk_1' } });

        fireEvent.change(trackType, { target: { value: 'audio' } });
        expect(defaultTrack).toHaveValue('');
        expect(within(defaultTrack).queryByRole('option', { name: 'MIDI · Notes' })).toBeNull();
        expect(within(defaultTrack).getByRole('option', { name: 'Audio · Soundtrack' })).toBeInTheDocument();
        fireEvent.change(defaultTrack, { target: { value: 'aud_1' } });
        fireEvent.click(screen.getByRole('button', { name: 'Create' }));

        expect(useSceneStore.getState().macros.byId.Source).toMatchObject({
            value: 'aud_1',
            defaultValue: 'aud_1',
            options: { allowedTrackTypes: ['audio'] },
        });
        expect(screen.getByRole('combobox')).toHaveValue('aud_1');
    });

    it('can select an audio track after creating an audio macro with no default', () => {
        openTrackMacroDialog();
        fireEvent.change(screen.getByLabelText('Track Type:'), { target: { value: 'audio' } });
        fireEvent.click(screen.getByRole('button', { name: 'Create' }));

        const trackPicker = screen.getByRole('combobox');
        expect(trackPicker).toHaveValue('');
        expect(within(trackPicker).getByRole('option', { name: 'Audio · Soundtrack' })).toBeInTheDocument();
        fireEvent.change(trackPicker, { target: { value: 'aud_1' } });

        expect(useSceneStore.getState().macros.byId.Source).toMatchObject({
            value: 'aud_1',
            defaultValue: null,
            options: { allowedTrackTypes: ['audio'] },
        });
    });
});
