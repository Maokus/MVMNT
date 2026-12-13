import { describe, expect, it, vi } from 'vitest';
import {
    analyzeAudioBufferFeatures,
    deserializeAudioFeatureCache,
    serializeAudioFeatureCache,
} from '@audio/features/audioFeatureAnalysis';
import { buildFeatureTrackKey, DEFAULT_ANALYSIS_PROFILE_ID } from '@audio/features/featureTrackIdentity';
import { readFeatureTrackValue } from '@audio/features/featureValueCodec';
import { sharedAudioFeatureAnalysisScheduler } from '@audio/features/audioFeatureScheduler';
import {
    audioFeatureCalculatorRegistry,
    onAudioFeatureCalculatorRegistered,
    resetAudioFeatureCalculators,
} from '@audio/features/audioFeatureRegistry';
import { createTempoMapper } from '@core/timing';
import { getSharedTimingManager } from '@state/timelineStore';

function createSineBuffer(durationSeconds: number, sampleRate = 44100): AudioBuffer {
    const frameCount = Math.max(1, Math.floor(durationSeconds * sampleRate));
    const frequency = 440;
    if (typeof AudioBuffer === 'function') {
        try {
            const buffer = new AudioBuffer({ length: frameCount, numberOfChannels: 1, sampleRate });
            const channel = buffer.getChannelData(0);
            for (let i = 0; i < frameCount; i++) {
                channel[i] = Math.sin((2 * Math.PI * frequency * i) / sampleRate);
            }
            return buffer;
        } catch {}
    }
    const data = new Float32Array(frameCount);
    for (let i = 0; i < frameCount; i++) {
        data[i] = Math.sin((2 * Math.PI * frequency * i) / sampleRate);
    }
    return {
        length: frameCount,
        duration: durationSeconds,
        sampleRate,
        numberOfChannels: 1,
        copyFromChannel: () => {},
        copyToChannel: () => {},
        getChannelData: () => data,
    } as unknown as AudioBuffer;
}

describe('audio feature analysis', () => {
    it('produces spectrogram and peaks tracks with aligned metadata', async () => {
        const buffer = createSineBuffer(0.25);
        const { cache } = await analyzeAudioBufferFeatures({
            audioSourceId: 'analysis-test',
            audioBuffer: buffer,
            globalBpm: 120,
            beatsPerBar: 4,
        });
        const defaultProfile = cache.defaultAnalysisProfileId ?? DEFAULT_ANALYSIS_PROFILE_ID;
        const spectrogramKey = buildFeatureTrackKey('spectrogram', defaultProfile);
        const waveformKey = buildFeatureTrackKey('peaks', defaultProfile);
        expect(cache.featureTracks[spectrogramKey]).toBeDefined();
        expect(cache.featureTracks[waveformKey]).toBeDefined();
        expect(cache.analysisParams.calculatorVersions['mvmnt.spectrogram']).toBe(4);
        expect(cache.hopTicks).toBeGreaterThan(0);
        expect(cache.version).toBe(6);
        expect(cache.startTimeSeconds).toBe(0);
        expect(cache.tempoProjection?.hopTicks).toBe(cache.hopTicks);
        const roundTrip = deserializeAudioFeatureCache(serializeAudioFeatureCache(cache));
        expect(roundTrip.version).toBe(6);
        expect(roundTrip.featureTracks[spectrogramKey]?.channels).toBe(cache.featureTracks[spectrogramKey]?.channels);
        const spectrogramTrack = cache.featureTracks[spectrogramKey]!;
        expect(spectrogramTrack.metadata?.minDecibels).toBe(-80);
        expect(spectrogramTrack.metadata?.maxDecibels).toBe(0);
        expect(spectrogramTrack.startTimeSeconds).toBeCloseTo(2048 / (2 * buffer.sampleRate));
        expect(spectrogramTrack.format).toBe('uint8');
        const values = Array.from((spectrogramTrack.data as Uint8Array).slice(0, spectrogramTrack.channels)).map(
            (value) => readFeatureTrackValue(spectrogramTrack, value)
        );
        expect(values.every((value) => value >= -80 && value <= 0)).toBe(true);
    });

    it('restores legacy float spectrogram caches as compact uint8', () => {
        const profile = DEFAULT_ANALYSIS_PROFILE_ID;
        const trackKey = buildFeatureTrackKey('spectrogram', profile);
        const cache = {
            version: 5 as const,
            audioSourceId: 'legacy',
            hopSeconds: 0.01,
            startTimeSeconds: 0,
            frameCount: 1,
            analysisParams: {
                windowSize: 2048,
                hopSize: 512,
                overlap: 4,
                sampleRate: 48_000,
                calculatorVersions: { 'mvmnt.spectrogram': 4 },
            },
            featureTracks: {
                [trackKey]: {
                    key: trackKey,
                    calculatorId: 'mvmnt.spectrogram',
                    version: 4,
                    frameCount: 1,
                    channels: 3,
                    hopSeconds: 0.01,
                    startTimeSeconds: 0,
                    format: 'float32' as const,
                    data: new Float32Array([-80, -40, 0]),
                    metadata: { minDecibels: -80, maxDecibels: 0 },
                },
            },
        };
        const restored = deserializeAudioFeatureCache(serializeAudioFeatureCache(cache));
        const track = restored.featureTracks[trackKey]!;
        expect(track.format).toBe('uint8');
        expect(track.data).toBeInstanceOf(Uint8Array);
        const values = Array.from(track.data as Uint8Array).map((value) => readFeatureTrackValue(track, value));
        expect(values[0]).toBeCloseTo(-80, 0);
        expect(values[1]).toBeCloseTo(-40, 0);
        expect(values[2]).toBeCloseTo(0, 0);
    });

    it('aligns peaks hop ticks with hop seconds conversions', async () => {
        const buffer = createSineBuffer(0.3);
        const globalBpm = 128;
        const beatsPerBar = 4;
        const { cache } = await analyzeAudioBufferFeatures({
            audioSourceId: 'peaks-hop',
            audioBuffer: buffer,
            globalBpm,
            beatsPerBar,
        });
        const defaultProfile = cache.defaultAnalysisProfileId ?? DEFAULT_ANALYSIS_PROFILE_ID;
        const waveformKey = buildFeatureTrackKey('peaks', defaultProfile);
        const waveform = cache.featureTracks[waveformKey];
        expect(waveform).toBeDefined();
        if (!waveform) return;
        const tempoMapper = createTempoMapper({
            ticksPerQuarter: getSharedTimingManager().ticksPerQuarter,
            globalBpm,
            tempoMap: undefined,
        });
        const expectedTicks = Math.max(1, Math.round(tempoMapper.secondsToTicks(waveform.hopSeconds)));
        expect(waveform.hopTicks).toBe(expectedTicks);
        expect(waveform.tempoProjection?.hopTicks).toBe(expectedTicks);
    });

    it('propagates requested analysis profiles to feature tracks', async () => {
        const buffer = createSineBuffer(0.2);
        const requestedProfile = 'oddProfile';
        const { cache } = await analyzeAudioBufferFeatures({
            audioSourceId: 'profile-test',
            audioBuffer: buffer,
            globalBpm: 110,
            beatsPerBar: 4,
            analysisProfileId: requestedProfile,
        });
        const spectrogramKey = buildFeatureTrackKey('spectrogram', requestedProfile);
        const waveformKey = buildFeatureTrackKey('peaks', requestedProfile);
        const spectrogram = cache.featureTracks[spectrogramKey];
        const waveform = cache.featureTracks[waveformKey];
        expect(spectrogram?.analysisProfileId).toBe(requestedProfile);
        expect(waveform?.analysisProfileId).toBe(requestedProfile);
        expect(cache.defaultAnalysisProfileId).toBe(requestedProfile);
        expect(Object.keys(cache.analysisProfiles ?? {})).toContain(requestedProfile);
    });

    it('honors an explicit FFT size for spectrogram analysis', async () => {
        const { cache } = await analyzeAudioBufferFeatures({
            audioSourceId: 'fft-size-test',
            audioBuffer: createSineBuffer(0.2),
            globalBpm: 120,
            beatsPerBar: 4,
            windowSize: 1024,
            hopSize: 256,
            fftSize: 4096,
        });
        const spectrogram = cache.featureTracks[buildFeatureTrackKey('spectrogram', DEFAULT_ANALYSIS_PROFILE_ID)];
        expect(spectrogram?.metadata?.fftSize).toBe(4096);
        expect(spectrogram?.channels).toBe(2049);
        expect(cache.analysisParams.fftSize).toBe(4096);
    });

    it('scheduler resolves queued jobs and supports cancellation', async () => {
        const buffer = createSineBuffer(0.2);
        const progress: Array<{ value: number; label?: string }> = [];
        const handle = sharedAudioFeatureAnalysisScheduler.schedule({
            jobId: 'sched-test',
            audioSourceId: 'sched-test',
            audioBuffer: buffer,
            globalBpm: 120,
            beatsPerBar: 4,
            onProgress: (value, label) => progress.push({ value, label }),
        });
        const cache = await handle.promise;
        const waveformKey = buildFeatureTrackKey(
            'peaks',
            cache.defaultAnalysisProfileId ?? DEFAULT_ANALYSIS_PROFILE_ID
        );
        expect(cache.featureTracks[waveformKey]).toBeDefined();
        expect(progress.length).toBeGreaterThan(1);
        const cancelHandle = sharedAudioFeatureAnalysisScheduler.schedule({
            jobId: 'cancel-test',
            audioSourceId: 'cancel-test',
            audioBuffer: buffer,
            globalBpm: 120,
            beatsPerBar: 4,
        });
        cancelHandle.cancel();
        await expect(cancelHandle.promise).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('supports registering custom calculators that participate in the shared cache', async () => {
        resetAudioFeatureCalculators();
        const calculatorId = 'test.zero-cross';
        try {
            audioFeatureCalculatorRegistry.register({
                id: calculatorId,
                version: 2,
                featureKey: 'zeroCrossing',
                label: 'Zero Crossing Rate',
                calculate: (context) => {
                    const values = new Float32Array(context.frameCount);
                    for (let frame = 0; frame < context.frameCount; frame++) {
                        values[frame] = frame / Math.max(1, context.frameCount - 1);
                    }
                    return {
                        key: 'zeroCrossing',
                        calculatorId,
                        version: 2,
                        frameCount: context.frameCount,
                        channels: 1,
                        hopTicks: context.hopTicks,
                        hopSeconds: context.hopSeconds,
                        startTimeSeconds: 0,
                        format: 'float32',
                        data: values,
                    };
                },
            });
            const buffer = createSineBuffer(0.15);
            const { cache } = await analyzeAudioBufferFeatures({
                audioSourceId: 'custom-feature',
                audioBuffer: buffer,
                globalBpm: 100,
                beatsPerBar: 4,
                calculators: [calculatorId],
            });
            const defaultProfile = cache.defaultAnalysisProfileId ?? DEFAULT_ANALYSIS_PROFILE_ID;
            const zeroKey = buildFeatureTrackKey('zeroCrossing', defaultProfile);
            expect(cache.featureTracks[zeroKey]).toBeDefined();
            expect(cache.featureTracks[zeroKey]?.frameCount).toBe(cache.frameCount);
            expect(cache.featureTracks[zeroKey]?.hopTicks).toBe(cache.hopTicks);
        } finally {
            resetAudioFeatureCalculators();
        }
    });

    it('notifies cache owners when a calculator is registered', () => {
        const listener = vi.fn();
        const unsubscribe = onAudioFeatureCalculatorRegistered(listener);
        const calculator = {
            id: 'test.registration-notification',
            version: 1,
            featureKey: 'registrationNotification',
            label: 'Registration notification',
            calculate: vi.fn(),
        };

        try {
            audioFeatureCalculatorRegistry.register(calculator);
            expect(listener).toHaveBeenCalledWith(calculator);
        } finally {
            unsubscribe();
            audioFeatureCalculatorRegistry.unregister(calculator.id);
        }
    });
});
