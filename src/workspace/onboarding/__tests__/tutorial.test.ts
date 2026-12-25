import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseScenePackage } from '@persistence/scene-package';
import { parseMIDIFileToData } from '@core/midi/midi-library';
import { TUTORIAL_MIDI_TRACK_MACRO, TUTORIAL_TITLE_MACRO } from '../tutorialMacros';

// The tutorial relies on these capabilities of the shipped example. Keep this
// contract checked when the template is edited or replaced.
describe('bundled tutorial project', () => {
    it('contains a bound title, connected playable MIDI tracks, and embedded audio', async () => {
        const tutorial = parseScenePackage(new Uint8Array(readFileSync(resolve('src/templates/kashiwadelike.mvt'))));
        const { scene, timeline } = tutorial.envelope;
        const macros = scene.macros.macros;
        const title = macros[TUTORIAL_TITLE_MACRO];
        expect(title).toMatchObject({ type: 'string', value: expect.stringMatching(/\S/) });
        const bindings = Object.values(scene.elements).flatMap((element: any) => Object.values(element.properties));
        expect(bindings).toContainEqual(expect.objectContaining({ type: 'macro', macroId: TUTORIAL_TITLE_MACRO }));
        const midiTrack = macros[TUTORIAL_MIDI_TRACK_MACRO];
        expect(midiTrack).toMatchObject({ type: 'timelineTrackRef', value: expect.any(String) });
        const midiTrackId = midiTrack.value;
        expect(timeline.tracks[midiTrackId]).toMatchObject({ type: 'midi', enabled: true, mute: false });
        expect(bindings).toContainEqual(expect.objectContaining({ type: 'macro', macroId: TUTORIAL_MIDI_TRACK_MACRO }));
        const bytes = tutorial.midiPayloads.get(midiTrackId)!;
        expect(bytes?.length).toBeGreaterThan(0);
        const file = new File([Uint8Array.from(bytes)], 'tutorial.mid', { type: 'audio/midi' });
        file.arrayBuffer = async () => Uint8Array.from(bytes).buffer;
        const midi = await parseMIDIFileToData(file);
        expect(midi.events.some((event) => event.type === 'noteOn' && (event.velocity ?? 0) > 0)).toBe(true);
        expect(Object.values(timeline.tracks)).toContainEqual(
            expect.objectContaining({ type: 'audio', enabled: true, mute: false })
        );
        expect(tutorial.audioPayloads.size).toBeGreaterThan(0);
    });
});
