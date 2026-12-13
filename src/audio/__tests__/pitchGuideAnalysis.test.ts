import { describe, expect, it } from 'vitest';
import { analyzeAudioBufferFeatures } from '@audio/features/audioFeatureAnalysis';

function sineBuffer(frequency: number, seconds: number, sampleRate = 44100): AudioBuffer {
    const length = Math.floor(sampleRate * seconds);
    const data = new Float32Array(length);
    for (let index = 0; index < length; index += 1) {
        data[index] = Math.sin((2 * Math.PI * frequency * index) / sampleRate) * 0.5;
    }
    return {
        length,
        numberOfChannels: 1,
        sampleRate,
        duration: seconds,
        getChannelData: () => data,
    } as unknown as AudioBuffer;
}

async function pitchTrack(buffer: AudioBuffer): Promise<Float32Array> {
    const { cache } = await analyzeAudioBufferFeatures({
        audioSourceId: 'pitch-test',
        audioBuffer: buffer,
        globalBpm: 120,
        beatsPerBar: 4,
        calculators: ['mvmnt.pitchGuide'],
    });
    const track = Object.values(cache.featureTracks).find((entry) => entry.calculatorId === 'mvmnt.pitchGuide');
    if (!track) throw new Error('pitch guide track missing');
    return track.data as Float32Array;
}

describe('pitch guide analysis', () => {
    it('detects a 440 Hz tone through the autocorrelation YIN path', async () => {
        const data = await pitchTrack(sineBuffer(440, 0.5));
        const detected: number[] = [];
        for (let frame = 2; frame < data.length / 5 - 2; frame += 1) {
            const value = data[frame * 5];
            if (value > 0) detected.push(value);
        }
        detected.sort((a, b) => a - b);
        const median = detected[Math.floor(detected.length / 2)];
        expect(median).toBeGreaterThan(435);
        expect(median).toBeLessThan(445);
    });

    it('leaves silent input unvoiced', async () => {
        const data = await pitchTrack(sineBuffer(0, 0.25));
        for (let frame = 0; frame < data.length / 5; frame += 1) {
            expect(data[frame * 5]).toBe(0);
        }
    });
});
