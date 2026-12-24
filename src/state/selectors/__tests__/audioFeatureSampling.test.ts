import { beforeEach, describe, expect, it } from 'vitest';
import { useTimelineStore } from '@state/timelineStore';
import { selectAudioFeatureFrame, sampleAudioFeatureRange } from '@state/selectors/audioFeatureSelectors';
import type { AudioFeatureCache } from '@audio/features/audioFeatureTypes';
import { getTempoAlignedFrame } from '@audio/features/tempoAlignedViewAdapter';
import { buildFeatureTrackKey, DEFAULT_ANALYSIS_PROFILE_ID } from '@audio/features/featureTrackIdentity';
import { sampleFeatureFrame } from '@audio/audioFeatureUtils';

function createCache(trackId: string): AudioFeatureCache {
    const frameCount = 6;
    const hopTicks = 120;
    const hopSeconds = hopTicks / 1920;
    const data = Float32Array.from({ length: frameCount }, (_, index) => index / frameCount);
    const analysisProfile = {
        id: 'default',
        windowSize: 256,
        hopSize: 128,
        overlap: 2,
        sampleRate: 48000,
        smoothing: null,
        fftSize: null,
        minDecibels: null,
        maxDecibels: null,
        window: null,
    } as const;
    const defaultProfile = DEFAULT_ANALYSIS_PROFILE_ID;
    const rmsKey = buildFeatureTrackKey('rms', defaultProfile);
    return {
        version: 3,
        audioSourceId: trackId,
        hopSeconds,
        hopTicks,
        startTimeSeconds: 0,
        tempoProjection: { hopTicks, startTick: 0 },
        frameCount,
        analysisParams: {
            windowSize: 256,
            hopSize: 128,
            overlap: 2,
            sampleRate: 48000,
            calculatorVersions: { 'mvmnt.rms': 1 },
        },
        featureTracks: {
            [rmsKey]: {
                key: rmsKey,
                calculatorId: 'mvmnt.rms',
                version: 1,
                frameCount,
                channels: 1,
                hopTicks,
                hopSeconds,
                startTimeSeconds: 0,
                tempoProjection: { hopTicks, startTick: 0 },
                format: 'float32',
                data,
                analysisProfileId: defaultProfile,
                channelLayout: null,
            },
        },
        analysisProfiles: { default: analysisProfile },
        defaultAnalysisProfileId: defaultProfile,
        channelLayout: undefined,
    };
}

beforeEach(() => {
    useTimelineStore.getState().resetTimeline();
    useTimelineStore.setState((state) => ({
        ...state,
        tracks: {
            audioTrack: {
                id: 'audioTrack',
                name: 'Track',
                type: 'audio',
                enabled: true,
                mute: false,
                solo: false,
                clips: [{ id: 'audioClip', type: 'audio', sourceId: 'audioTrack', offsetTicks: 0 }],
                gain: 1,
            },
        },
        tracksOrder: ['audioTrack'],
        audioCache: {
            audioTrack: { sampleRate: 48_000, channels: 1, durationSeconds: 1, durationSamples: 48_000 },
        },
    }));
    const cache = createCache('audioTrack');
    useTimelineStore.getState().ingestAudioFeatureCache('audioTrack', cache);
});

describe('audio feature sampling selectors', () => {
    it('interpolates scalar frame values by tick', () => {
        const state = useTimelineStore.getState();
        const tick = 60; // halfway to first frame
        const sample = selectAudioFeatureFrame(state, 'audioTrack', 'rms', tick);
        expect(sample).toBeDefined();
        expect(sample?.frameIndex).toBe(0);
        expect(sample?.values[0]).toBeCloseTo(0.5 / 6, 5);
    });

    it('pads frame sampling with silence before the track start', () => {
        const state = useTimelineStore.getState();
        const tick = -120; // one frame before start
        const sample = selectAudioFeatureFrame(state, 'audioTrack', 'rms', tick);
        expect(sample).toBeDefined();
        expect(sample?.values[0]).toBe(0);
    });

    it('pads frame sampling with silence after the track end', () => {
        const state = useTimelineStore.getState();
        const tick = 840; // one frame after last sample
        const sample = selectAudioFeatureFrame(state, 'audioTrack', 'rms', tick);
        expect(sample).toBeDefined();
        expect(sample?.values[0]).toBe(0);
    });

    it('averages neighbours when smoothing is applied', () => {
        const state = useTimelineStore.getState();
        const tick = 120; // exactly frame 1
        const sample = selectAudioFeatureFrame(state, 'audioTrack', 'rms', tick, { smoothing: 1 });
        expect(sample).toBeDefined();
        expect(sample?.values[0]).toBeCloseTo((1 / 6 + 2 / 6 + 0 / 6) / 3, 5);
    });

    it('supports hold interpolation', () => {
        const state = useTimelineStore.getState();
        const tick = 60;
        const sample = selectAudioFeatureFrame(state, 'audioTrack', 'rms', tick, { interpolation: 'hold' });
        expect(sample).toBeDefined();
        expect(sample?.frameIndex).toBe(0);
        expect(sample?.values[0]).toBeCloseTo(0, 5);
    });

    it('does not reuse a source-time sample across tempo revisions', () => {
        const descriptor = { featureKey: 'rms', analysisProfileId: DEFAULT_ANALYSIS_PROFILE_ID };
        const at120 = sampleFeatureFrame('audioTrack', descriptor, 0.0625);

        useTimelineStore.getState().setGlobalBpm(60);
        const at60 = sampleFeatureFrame('audioTrack', descriptor, 0.125);

        expect(at120?.values[0]).toBeCloseTo(1 / 6, 5);
        expect(at60?.values[0]).toBeCloseTo(2 / 6, 5);
    });

    it('reuses a wide frame within the same tick across visualizers', () => {
        const cache = createCache('audioTrack');
        const spectrogramKey = buildFeatureTrackKey('spectrogram', DEFAULT_ANALYSIS_PROFILE_ID);
        const channels = 9;
        const hopTicks = 120;
        cache.featureTracks[spectrogramKey] = {
            key: spectrogramKey,
            calculatorId: 'mvmnt.spectrogram',
            version: 1,
            frameCount: cache.frameCount,
            channels,
            hopTicks,
            hopSeconds: hopTicks / 1920,
            startTimeSeconds: 0,
            tempoProjection: { hopTicks, startTick: 0 },
            format: 'float32',
            data: Float32Array.from({ length: cache.frameCount * channels }, (_, index) => index / 100),
            analysisProfileId: DEFAULT_ANALYSIS_PROFILE_ID,
            channelLayout: null,
        };
        useTimelineStore.getState().ingestAudioFeatureCache('audioTrack', cache);
        const descriptor = { featureKey: 'spectrogram', analysisProfileId: DEFAULT_ANALYSIS_PROFILE_ID };

        const first = sampleFeatureFrame('audioTrack', descriptor, 0.05, { smoothing: 0 });
        const second = sampleFeatureFrame('audioTrack', descriptor, 0.05, { smoothing: 0 });

        expect(first).toBeDefined();
        expect(second).toBe(first);
    });

    it('samples a range of frames for visualization', () => {
        const state = useTimelineStore.getState();
        const range = sampleAudioFeatureRange(state, 'audioTrack', 'rms', 0, 360);
        expect(range).toBeDefined();
        expect(range?.frameCount).toBeGreaterThan(0);
        expect(range?.channels).toBe(1);
        expect(range?.data.length).toBe(range?.frameCount ?? 0);
        expect(range?.frameTicks.length).toBe(range?.frameCount ?? 0);
        expect(range?.windowStartTick).toBeLessThan(range?.windowEndTick ?? 0);
        expect(range?.trackStartTick).toBe(0);
        expect(range?.trackEndTick).toBeGreaterThan(range?.trackStartTick ?? -1);
    });

    it('includes silence when sampling ranges beyond track bounds', () => {
        const state = useTimelineStore.getState();
        const range = sampleAudioFeatureRange(state, 'audioTrack', 'rms', 1920, 2160);
        expect(range).toBeDefined();
        expect(range?.frameCount).toBe(2);
        expect(Array.from(range?.data ?? [])).toEqual([0, 0]);
        expect(range?.frameTicks.length).toBe(range?.frameCount ?? 0);
        expect(range?.windowStartTick).toBeLessThanOrEqual(range?.windowEndTick ?? 0);
        expect(range?.windowEndTick).toBeGreaterThanOrEqual(range?.trackEndTick ?? 0);
    });

    it('computes spline interpolation values with diagnostics', () => {
        const customData = new Float32Array([0, 1, -1, 1, -1, 1]);
        const cache = createCache('altTrack');
        cache.audioSourceId = 'altTrack';
        const rmsKey = buildFeatureTrackKey('rms', cache.defaultAnalysisProfileId ?? DEFAULT_ANALYSIS_PROFILE_ID);
        cache.featureTracks[rmsKey].data = customData;
        cache.featureTracks[rmsKey].frameCount = customData.length;
        cache.frameCount = customData.length;
        useTimelineStore.setState((state) => ({
            ...state,
            tracks: {
                ...state.tracks,
                altTrack: {
                    id: 'altTrack',
                    name: 'Alt',
                    type: 'audio',
                    enabled: true,
                    mute: false,
                    solo: false,
                    clips: [{ id: 'altClip', type: 'audio', sourceId: 'altTrack', offsetTicks: 0 }],
                    gain: 1,
                },
            },
            tracksOrder: [...state.tracksOrder, 'altTrack'],
            audioCache: {
                ...state.audioCache,
                altTrack: { sampleRate: 48_000, channels: 1, durationSeconds: 1, durationSamples: 48_000 },
            },
        }));
        useTimelineStore.getState().ingestAudioFeatureCache('altTrack', cache);
        const state = useTimelineStore.getState();
        const tick = 300; // midway between frame 2 and 3
        const result = getTempoAlignedFrame(state, {
            trackId: 'altTrack',
            featureKey: 'rms',
            tick,
            options: { interpolation: 'spline' },
        });
        expect(result.sample).toBeDefined();
        const expected =
            0.5 *
            (2 * customData[2] +
                (-customData[1] + customData[3]) * 0.5 +
                (2 * customData[1] - 5 * customData[2] + 4 * customData[3] - customData[4]) * 0.25 +
                (-customData[1] + 3 * customData[2] - 3 * customData[3] + customData[4]) * 0.125);
        expect(result.sample?.values[0]).toBeCloseTo(expected, 5);
        expect(result.diagnostics.mapperDurationNs).toBeGreaterThan(0);
    });

    it('keeps clip-aware sampling when the retired adapter toggle is disabled', () => {
        const store = useTimelineStore.getState();
        store.setHybridCacheAdapterEnabled(false, 'test-disable');
        const nextState = useTimelineStore.getState();
        expect(nextState.hybridCacheRollout.adapterEnabled).toBe(false);
        const result = getTempoAlignedFrame(nextState, {
            trackId: 'audioTrack',
            featureKey: 'rms',
            tick: 120,
        });
        expect(result.sample).toBeDefined();
        expect(result.diagnostics.fallbackReason).toBeUndefined();
        expect(result.diagnostics.cacheHit).toBe(true);
    });
});
