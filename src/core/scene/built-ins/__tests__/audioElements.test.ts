import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { AudioVolumeMeterElement } from '@core/scene/built-ins/audio-displays/audio-volume-meter';
import { AudioLockedOscilloscopeElement } from '@core/scene/built-ins/audio-displays/audio-locked-oscilloscope';
import { AudioPeaksElement } from '@core/scene/built-ins/audio-displays/audio-peaks';
import { AudioVectorscopeElement } from '@core/scene/built-ins/audio-displays/audio-vectorscope';
import { AudioWaveformElement } from '@core/scene/built-ins/audio-displays/audio-waveform';
import { ClipLayer, Line, Poly, Rectangle, Text } from '@core/render/render-objects';
import * as timelineStore from '@state/timelineStore';
import * as analysisIntents from '@audio/features/analysisIntents';
import * as builtInDefinition from '@core/scene/built-ins/define-built-in';

function makeCapabilityContext(
    overrides: {
        sampleFeatureAtTime?: (args: unknown) => unknown;
        sampleFeatureRange?: (args: unknown) => unknown[];
        getRawSamples?: (args: unknown) => Float32Array | null;
        getRmsInWindow?: (args: unknown) => Float32Array | null;
        getSampleRate?: (args: unknown) => number | null;
        secondsToTicks?: (s: number) => number | null;
        secondsToBeats?: (s: number) => number | null;
        beatsToSeconds?: (beats: number) => number | null;
        getStateSnapshot?: () => unknown;
    } = {}
) {
    const ok = <T>(value: T) => ({ ok: true as const, value });
    const unavailable = () => ({
        ok: false as const,
        error: { code: 'RESOURCE_UNAVAILABLE' as const, message: 'Unavailable' },
    });
    const toFeatureFrame = (entry: any, timeSeconds: number) => ({
        timeSeconds,
        value: entry?.values ?? 0,
        channelValues: entry?.metadata?.frame?.channelValues,
        sampleRate: entry?.metadata?.frame?.sampleRate,
    });
    return {
        audio: {
            sampleFeature: (args: any) => {
                const entry = overrides.sampleFeatureAtTime?.({ ...args, time: args.timeSeconds });
                return entry == null ? unavailable() : ok(toFeatureFrame(entry, args.timeSeconds));
            },
            sampleFeatureRange: (args: any) => {
                const legacyArgs = {
                    ...args,
                    startTime: args.startSeconds,
                    endTime: args.endSeconds,
                    stepSec: args.stepSeconds,
                };
                const entries = overrides.sampleFeatureRange?.(legacyArgs) ?? [];
                return ok(
                    entries.map((entry: any, index: number) => {
                        const result = entry && typeof entry === 'object' && 'result' in entry ? entry.result : entry;
                        return toFeatureFrame(result, args.startSeconds + index * args.stepSeconds);
                    })
                );
            },
            getRawSamples: (args: unknown) => {
                const value = overrides.getRawSamples?.(args);
                return value == null ? unavailable() : ok(value);
            },
            getRms: (args: unknown) => {
                const value = overrides.getRmsInWindow?.(args);
                return value == null ? unavailable() : ok(value);
            },
            getChannelMetadata: () =>
                ok({
                    sampleRate: overrides.getSampleRate?.({}) ?? 44100,
                    channelCount: 2,
                    durationSeconds: 60,
                    channelLabels: ['left', 'right'],
                }),
            requireFeatures: () => ok({ dispose() {} }),
        },
        timing: {
            secondsToTicks: (value: number) => ok(overrides.secondsToTicks?.(value) ?? 0),
            ticksToSeconds: (value: number) => ok(value / 480),
            secondsToBeats: (value: number) => ok(overrides.secondsToBeats?.(value) ?? 0),
            beatsToSeconds: (value: number) => ok(overrides.beatsToSeconds?.(value) ?? 0),
            beatsToTicks: (value: number) => ok(value * 480),
            ticksToBeats: (value: number) => ok(value / 480),
            getTimeSignature: () => ok({ numerator: 4, denominator: 4 }),
        },
        timeline: {
            getMetadata: () =>
                ok({
                    durationSeconds: 60,
                    playbackStartSeconds: 0,
                    playbackEndSeconds: 60,
                    tempoBpm: 120,
                    timeSignature: { numerator: 4, denominator: 4 },
                }),
        },
        assets: {},
        diagnostics: { report() {} },
        signal: new AbortController().signal,
    } as any;
}

describe('simplified audio scene elements', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(analysisIntents, 'publishAnalysisIntent').mockImplementation(() => undefined);
        vi.spyOn(analysisIntents, 'clearAnalysisIntent').mockImplementation(() => undefined);
        vi.spyOn(timelineStore, 'getSharedTimingManager').mockReturnValue({
            secondsToTicks: (seconds: number) => seconds * 480,
            ticksToSeconds: (ticks: number) => ticks / 480,
            ticksPerQuarter: 480,
        } as any);
        vi.spyOn(timelineStore.useTimelineStore, 'getState').mockReturnValue({
            tracks: {
                'track-1': {
                    id: 'track-1',
                    name: 'Track 1',
                    type: 'audio',
                    enabled: true,
                    mute: false,
                    solo: false,
                    offsetTicks: 0,
                },
            },
            audioCache: {},
            timeline: { globalBpm: 120 },
            audioFeatureCaches: {},
            audioFeatureCacheStatus: {},
        } as any);
    });

    afterEach(() => {
        analysisIntents.resetAnalysisIntentStateForTests();
        vi.restoreAllMocks();
    });

    it('scales the volume meter fill with the sampled RMS value', () => {
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext')
            .mockReturnValueOnce(makeCapabilityContext({ getRmsInWindow: () => new Float32Array([0.25]) }))
            .mockReturnValueOnce(makeCapabilityContext({ getRmsInWindow: () => new Float32Array([0.75]) }));

        const element = new AudioVolumeMeterElement('meter', {
            audioTrackId: 'track-1',
            width: 40,
            height: 200,
            minDb: -60,
            maxDb: 0,
            channelMode: 'left',
            showValue: false,
        });

        const [first] = element.buildRenderObjects({}, 1);
        const firstRects = (first as any).children.filter(
            (child: unknown) => child instanceof Rectangle
        ) as Rectangle[];
        // rectangles[0] = background, rectangles[1] = fill bar
        const firstFill = firstRects[1];
        // rms=0.25 → -12.04 dBFS → normalized ≈ 0.799 → fillH ≈ 159.9
        expect(firstFill.height).toBeCloseTo(160, 0);

        const [second] = element.buildRenderObjects({}, 1.5);
        const secondRects = (second as any).children.filter(
            (child: unknown) => child instanceof Rectangle
        ) as Rectangle[];
        const secondFill = secondRects[1];
        expect(secondFill.height).toBeGreaterThan(firstFill.height);
    });

    it('respects channel mode for the volume meter', () => {
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({
                getRmsInWindow: () => new Float32Array([0.1, 0.9]),
            })
        );

        const element = new AudioVolumeMeterElement('meter', {
            audioTrackId: 'track-1',
            width: 20,
            height: 100,
            minDb: -60,
            maxDb: 0,
            showValue: false,
            channelMode: 'right',
        });

        const [container] = element.buildRenderObjects({}, 0);
        const rectangles = (container as any).children.filter(
            (child: unknown) => child instanceof Rectangle
        ) as Rectangle[];
        // rectangles[0] = background, rectangles[1] = fill bar
        const fill = rectangles[1];
        // right channel rms=0.9 → -0.915 dBFS → normalized ≈ 0.985 → fillH ≈ 98.5
        expect(fill.height).toBeCloseTo(98.5, 0);
    });

    it('builds a waveform polyline from sampled range data', () => {
        const waveformSamples = [-1, -0.5, 0.5, 1].map((v) => ({
            values: [v],
            metadata: {
                channels: 1,
                frame: { channels: 1, channelValues: [[v]], format: 'float32' as const },
            },
        }));

        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({
                secondsToTicks: (s: number) => s * 480,
                sampleFeatureRange: () => waveformSamples,
            })
        );

        const element = new AudioWaveformElement('osc', {
            audioTrackId: 'track-1',
            width: 120,
            height: 60,
            windowSeconds: 0.05,
        });

        const [container] = element.buildRenderObjects({}, 2);
        const waveform = (container as any).children.find((child: unknown) => child instanceof Poly) as
            Poly | undefined;

        expect(waveform).toBeInstanceOf(Poly);
    });

    it('queries and maps the waveform using the same sample-derived temporal window', () => {
        const requests: any[] = [];
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({
                getSampleRate: () => 48_000,
                getRawSamples: (args) => {
                    requests.push(args);
                    return new Float32Array([0, 0.5, -0.5, 0]);
                },
            })
        );

        const element = new AudioWaveformElement('waveform', {
            audioTrackId: 'track-1',
            width: 200,
            height: 100,
            sampleCount: 4_800,
            startOffset: 0.75,
            showPlayhead: true,
        });

        const [container] = element.buildRenderObjects({}, 2);

        expect(requests).toEqual([
            { trackId: 'track-1', startSeconds: 1.925, endSeconds: 2.025, channel: 'left' },
            { trackId: 'track-1', startSeconds: 1.925, endSeconds: 2.025, channel: 'right' },
        ]);
        const polylines = (container as any).children.filter((child: unknown) => child instanceof Poly) as Poly[];
        const playhead = polylines.at(-1)!;
        expect(playhead.points).toEqual([
            { x: 150, y: 0 },
            { x: 150, y: 100 },
        ]);
    });

    it('clips vectorscope trace overflow to the element bounds', () => {
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({ getRawSamples: () => new Float32Array([0, 0.75]) })
        );

        const element = new AudioVectorscopeElement('vectorscope', {
            audioTrackId: 'track-1',
            width: 200,
            height: 200,
            scale: 0.5,
        });

        const [container] = element.buildRenderObjects({}, 1);
        const traceLayer = (container as any).children.find((child: unknown) => child instanceof ClipLayer) as
            ClipLayer | undefined;

        expect(traceLayer).toMatchObject({ clipWidth: 200, clipHeight: 200 });
        const trace = traceLayer?.getChildren().find((child) => child instanceof Poly) as Poly | undefined;
        expect(trace?.points.some((point) => point.y < 0)).toBe(true);
    });

    it('uses the selected blend mode and stronger opacity for RGB vectorscope dots', () => {
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({ getRawSamples: () => new Float32Array([0, 0.75]) })
        );

        const element = new AudioVectorscopeElement('vectorscope', {
            audioTrackId: 'track-1',
            traceMode: 'points',
            colorMode: 'rgb-meter',
            blendMode: 'multiply',
            showLabels: false,
        });

        const [container] = element.buildRenderObjects({}, 1);
        const traceLayer = (container as any).children.find(
            (child: unknown) => child instanceof ClipLayer
        ) as ClipLayer;
        const dot = traceLayer.getChildren().find((child) => child instanceof Rectangle) as Rectangle;

        expect(dot.blendMode).toBe('multiply');
        expect(dot.fillColor).toBe('#0000006B');
    });

    it('exposes vectorscope visual presets and label typography without legacy controls', () => {
        const schema = AudioVectorscopeElement.getConfigSchema();
        const propertyKeys = schema.tabs.flatMap((tab) =>
            tab.groups.flatMap((group) => group.properties.map((prop) => prop.key))
        );

        expect(propertyKeys).toContain('labelFontFamily');
        expect(propertyKeys).toContain('labelFontSize');
        expect(propertyKeys).toContain('labelColor');
        expect(propertyKeys).not.toContain('gain');
        expect(propertyKeys).not.toContain('showGrid');
        expect(schema.presets?.map((preset) => preset.id)).toEqual(['no-frills', 'just-trace']);
    });

    it('applies vectorscope label typography to axis and scale labels', () => {
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({ getRawSamples: () => new Float32Array([0, 0.5]) })
        );

        const element = new AudioVectorscopeElement('vectorscope', {
            audioTrackId: 'track-1',
            labelFontSize: 18,
            labelColor: '#FF0000',
            labelLetterSpacing: 2,
        });

        const [container] = element.buildRenderObjects({}, 1);
        const label = (container as any).children.find((child: unknown) => child instanceof Text) as Text;

        expect(label.font).toContain('18px');
        expect(label.color).toBe('#FF000080');
        expect(label.letterSpacing).toBe(2);
    });

    it('samples peak envelopes from discrete analysis windows', () => {
        const peakSamples = [
            { min: -0.8, max: 0.4 },
            { min: -0.2, max: 0.9 },
        ].map(({ min, max }) => ({
            values: [min, max],
            metadata: {
                channels: 1,
                frame: { channels: 1, channelValues: [[min, max]], format: 'waveform-minmax' as const },
            },
        }));
        const sampleFeatureRange = vi.fn((args: any) => {
            const count = Math.round((args.endTime - args.startTime) / args.stepSec) + 1;
            return Array.from({ length: count }, (_, index) => peakSamples[index % peakSamples.length]);
        });
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({ sampleFeatureRange })
        );

        const element = new AudioPeaksElement('peaks', {
            audioTrackId: 'track-1',
            width: 120,
            height: 60,
            windowSeconds: 0.05,
        });

        const [container] = element.buildRenderObjects({}, 2);

        expect((container as any).children.some((child: unknown) => child instanceof Poly)).toBe(true);
        expect(sampleFeatureRange).toHaveBeenCalledWith(
            expect.objectContaining({
                trackId: 'track-1',
                feature: 'peaks',
                startSeconds: expect.any(Number),
                endSeconds: expect.any(Number),
                stepSeconds: expect.any(Number),
            })
        );

        element.buildRenderObjects({}, 2.001);
        expect(sampleFeatureRange).toHaveBeenCalledTimes(2);
        const [initialRequest] = sampleFeatureRange.mock.calls[0] as [any];
        const [nextRequest] = sampleFeatureRange.mock.calls[1] as [any];
        expect(nextRequest.startTime / nextRequest.stepSec).toBeCloseTo(
            Math.round(nextRequest.startTime / nextRequest.stepSec)
        );
        expect(nextRequest.startTime).toBeLessThan(initialRequest.endTime);
    });

    it('refreshes peaks when source content changes under the same track ID', () => {
        let amplitude = 0.2;
        const sampleFeatureRange = (args: any) =>
            Array.from({ length: Math.round((args.endTime - args.startTime) / args.stepSec) + 1 }, () => ({
                values: [-amplitude, amplitude],
            }));
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({ sampleFeatureRange })
        );
        const config = { audioTrackId: 'track-1', width: 120, height: 60, windowSeconds: 0.05 };
        const element = new AudioPeaksElement('peaks', config);
        const snapshot = (value: AudioPeaksElement, time: number) => {
            const [container] = value.buildRenderObjects({}, time);
            return JSON.stringify(container.children.filter((child) => child instanceof Poly));
        };
        const before = snapshot(element, 2);
        amplitude = 0.8;
        const after = snapshot(element, 2);
        expect(after).not.toEqual(before);
        expect(after).toEqual(snapshot(new AudioPeaksElement('fresh', config), 2));
        for (const time of [5, 0, 2, 1, 2]) {
            expect(snapshot(element, time)).toEqual(snapshot(new AudioPeaksElement('fresh', config), time));
        }
    });

    it.each(['stereo', 'left', 'right', 'mono'])(
        'derives %s peak hold independently of render order',
        (channelMode) => {
            vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
                makeCapabilityContext({
                    getRmsInWindow: (args: any) => {
                        const time = (args.startSeconds + args.endSeconds) / 2;
                        return new Float32Array(time >= 1 && time <= 1.2 ? [1, 0.5] : [0.01, 0.02]);
                    },
                })
            );
            const config = {
                audioTrackId: 'track-1',
                channelMode,
                peakHoldSec: 1,
                showValue: false,
                showReferenceLines: false,
            };
            const element = new AudioVolumeMeterElement('meter', config);
            const snapshot = (value: AudioVolumeMeterElement, time: number) => {
                const [container] = value.buildRenderObjects({}, time);
                return JSON.stringify(container.children);
            };
            for (const time of [1, 2, 5, 0, 2, 2, 1.1, 2]) {
                expect(snapshot(element, time)).toEqual(snapshot(new AudioVolumeMeterElement('fresh', config), time));
            }
            expect(snapshot(element, 2)).not.toEqual(snapshot(element, 5));
            element.updateConfig({ peakHoldSec: 0, channelMode: 'left' });
            expect(snapshot(element, 2)).toEqual(
                snapshot(new AudioVolumeMeterElement('fresh', { ...config, peakHoldSec: 0, channelMode: 'left' }), 2)
            );
        }
    );

    it('reuses peak-hold history while playback advances', () => {
        let reads = 0;
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({
                getRmsInWindow: () => {
                    reads += 1;
                    return new Float32Array([0.5, 0.5]);
                },
            })
        );
        const element = new AudioVolumeMeterElement('meter', {
            audioTrackId: 'track-1',
            channelMode: 'stereo',
            peakHoldSec: 2,
        });
        element.buildRenderObjects({}, 2);
        const firstFrameReads = reads;
        element.buildRenderObjects({}, 2 + 1 / 60);
        expect(firstFrameReads).toBeGreaterThan(100);
        expect(reads - firstFrameReads).toBeLessThan(10);
    });

    it('recomputes peak history after the same audio track is edited', () => {
        const state = timelineStore.useTimelineStore.getState();
        const clip = { id: 'clip-1', type: 'audio' as const, sourceId: 'source-1', offsetTicks: 0 };
        const track = {
            id: 'track-1',
            name: 'Track 1',
            type: 'audio' as const,
            enabled: true,
            mute: false,
            solo: false,
            gain: 1,
            clips: [clip],
        };
        const setClipOffset = (offsetTicks: number) => {
            vi.mocked(timelineStore.useTimelineStore.getState).mockReturnValue({
                ...state,
                tracks: { ...state.tracks, 'track-1': { ...track, clips: [{ ...clip, offsetTicks }] } },
            });
        };
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({
                getRmsInWindow: () => {
                    const currentTrack = timelineStore.useTimelineStore.getState().tracks['track-1'];
                    const beforeEdit = currentTrack.type === 'audio' && currentTrack.clips[0].offsetTicks === 0;
                    return new Float32Array([beforeEdit ? 1 : 0]);
                },
            })
        );
        const config = { audioTrackId: 'track-1', channelMode: 'left', peakHoldSec: 2 };
        const meter = new AudioVolumeMeterElement('meter', config);
        const peak = (element: AudioVolumeMeterElement) =>
            element
                .buildRenderObjects({}, 2)[0]
                .getChildren()
                .find((child) => child instanceof Line && child.color === '#FFFFFF')
                ?.getVisualBounds();

        setClipOffset(0);
        const before = peak(meter);
        setClipOffset(3840);

        const fresh = peak(new AudioVolumeMeterElement('fresh', config));
        expect(fresh).toBeDefined();
        expect(fresh).not.toEqual(before);
        expect(peak(meter)).toEqual(fresh);
    });

    it('reduces neighboring peak windows to one min/max envelope bucket', () => {
        const sampleFeatureRange = vi.fn((args: any) => {
            const count = Math.round((args.endTime - args.startTime) / args.stepSec) + 1;
            return Array.from({ length: count }, (_, index) => {
                const isHigh = index % 2 === 1;
                return {
                    values: [isHigh ? -0.9 : -0.2, isHigh ? 0.8 : 0.1],
                    metadata: {
                        channels: 1,
                        frame: {
                            channels: 1,
                            channelValues: [[isHigh ? -0.9 : -0.2, isHigh ? 0.8 : 0.1]],
                            format: 'waveform-minmax' as const,
                        },
                    },
                };
            });
        });
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({ sampleFeatureRange })
        );

        const element = new AudioPeaksElement('peaks', {
            audioTrackId: 'track-1',
            width: 120,
            height: 60,
            windowSeconds: 1,
            startOffset: 0,
            secondaryChannel: 'left',
        });
        const [container] = element.buildRenderObjects({}, 0);
        const envelope = (container as any).children.find((child: unknown) => child instanceof Poly) as Poly;

        expect(envelope.points.some((point) => point.y === 6)).toBe(true);
        expect(envelope.points.some((point) => point.y === 57)).toBe(true);
    });

    it('keeps the pre-audio portion silent instead of repeating the first peak frame', () => {
        const sampleFeatureRange = vi.fn((args: any) => {
            const count = Math.round((args.endTime - args.startTime) / args.stepSec) + 1;
            return Array.from({ length: count }, () => ({
                values: [-1, 1],
                metadata: {
                    channels: 1,
                    frame: { channels: 1, channelValues: [[-1, 1]], format: 'waveform-minmax' as const },
                },
            }));
        });
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({ sampleFeatureRange })
        );

        const element = new AudioPeaksElement('peaks', {
            audioTrackId: 'track-1',
            width: 120,
            height: 60,
            windowSeconds: 1,
            startOffset: 0.5,
            secondaryChannel: 'left',
        });
        const [container] = element.buildRenderObjects({}, 0);
        const envelope = (container as any).children.find((child: unknown) => child instanceof Poly) as Poly;

        expect(envelope.points.filter((point) => point.x < 60).every((point) => point.y === 30)).toBe(true);
        expect(sampleFeatureRange.mock.calls.every(([args]) => args.startTime >= 0)).toBe(true);
    });

    it('draws one guide at each beat when beat and bar lines are both enabled', () => {
        const sampleFeatureRange = vi.fn((args: any) => {
            const count = Math.round((args.endTime - args.startTime) / args.stepSec) + 1;
            return Array.from({ length: count }, () => ({
                values: [0, 0],
                metadata: {
                    channels: 1,
                    frame: { channels: 1, channelValues: [[0, 0]], format: 'waveform-minmax' as const },
                },
            }));
        });
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({
                sampleFeatureRange,
                secondsToBeats: (seconds) => seconds,
                beatsToSeconds: (beats) => beats,
                getStateSnapshot: () => ({ timeline: { beatsPerBar: 4 } }),
            })
        );

        const element = new AudioPeaksElement('peaks', {
            audioTrackId: 'track-1',
            width: 400,
            height: 60,
            windowSeconds: 4,
            startOffset: 0,
            showBeatLines: true,
            showBarLines: true,
            barLineColor: '#ff0000',
            barLineLength: 60,
            beatLineColor: '#00ff00',
            beatLineLength: 20,
        });
        const [container] = element.buildRenderObjects({}, 0);
        const guides = (container as any).children.filter((child: unknown) => child instanceof Line) as Line[];

        expect(guides.map((line) => line.x)).toEqual([0, 100, 200, 300, 400]);
        expect(guides[0]).toMatchObject({ color: '#FF000073', y: 0, deltaY: 60 });
        expect(guides[1]).toMatchObject({ color: '#00FF0073', y: 20, deltaY: 20 });
    });

    it('renders a locked oscilloscope polyline using detected period length', () => {
        // Provide pitch guide data so the element uses the pitch-locked rendering path
        const sineAtPeriod45 = new Float32Array(200);
        for (let i = 0; i < 200; i++) sineAtPeriod45[i] = Math.sin((2 * Math.PI * i) / 45);

        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({
                // Return a pitch guide frame: [f0=440, confidence=0.9, _, anchorSec=2.5, candidateF0=0]
                sampleFeatureAtTime: () => ({
                    values: [440],
                    metadata: { frame: { channelValues: [[440], [0.9], [0], [2.5], [0]] } },
                }),
                getRawSamples: () => sineAtPeriod45,
            })
        );

        const element = new AudioLockedOscilloscopeElement('locked', {
            audioTrackId: 'track-1',
            width: 100,
            height: 40,
            lineColor: '#ff00ff',
        });

        const [container] = element.buildRenderObjects({}, 2.5);
        const waveform = (container as any).children.find((child: unknown) => child instanceof Poly) as
            Poly | undefined;

        expect(waveform).toBeInstanceOf(Poly);
        expect((waveform as Poly).strokeColor).toBe('#FF00FFFF');
    });

    it('applies gain to the locked oscilloscope waveform', () => {
        vi.spyOn(builtInDefinition, 'getEnginePrivateContext').mockReturnValue(
            makeCapabilityContext({
                sampleFeatureAtTime: () => null,
                getRawSamples: () => new Float32Array([0, 0.25, 0, -0.25]),
            })
        );

        const element = new AudioLockedOscilloscopeElement('locked', {
            audioTrackId: 'track-1',
            width: 4,
            height: 40,
            gain: 2,
        });

        const [container] = element.buildRenderObjects({}, 2.5);
        const waveform = (container as any).children.find((child: unknown) => child instanceof Poly) as Poly;

        // 0.25 × gain 2 = 0.5, so the second point is 10px above the 20px center line.
        expect(waveform.points[1]?.y).toBeCloseTo(10);
    });
});
