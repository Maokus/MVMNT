import { useTimelineStore, type TimelineState } from '@state/timelineStore';
import { BoundSceneElement, asNumber, type PropertyTransform } from '@core/scene/runtime/bound-scene-element';
import { Rectangle, Text, Line, type RenderObject } from '@core/render/render-objects';
import type { EnhancedConfigSchema, SceneElementInterface } from '@core/scene/runtime/schema';
import { applyOpacity } from '@utils/color';
import { prop, insertElementConfig } from '@core/scene/runtime/schema-builders';
import { propGroup, tab } from '@core/scene/built-ins/schema-groups';
import { defineHostAdaptedBuiltIn, getEnginePrivateContext } from '@core/scene/built-ins/define-built-in';

function clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
}

function linearToDb(linear: number): number {
    if (linear <= 0) return -Infinity;
    return 20 * Math.log10(linear);
}

function dbToNormalized(db: number, minDb: number, maxDb: number): number {
    if (!Number.isFinite(db)) return 0;
    return clamp((db - minDb) / Math.max(1e-6, maxDb - minDb), 0, 1);
}

const DEFAULT_METER_COLOR = '#F472B6';
const DEFAULT_BACKGROUND_COLOR = '#0F172A';
const DEFAULT_PEAK_HOLD_COLOR = '#FFFFFF';
const REF_LINE_COLOR = 'rgba(255,255,255,0.15)';
const REF_LABEL_COLOR = '#64748b';
const REF_LINE_COLOR_CLIP = 'rgba(255,80,80,0.4)';

// Standard reference dB levels shown on the scale
const REFERENCE_DB_LEVELS = [0, -3, -6, -12, -18, -24, -36, -48, -60] as const;

// Peak hold falls at 12 dB/s after the hold period
const PEAK_FALL_RATE_DB_PER_SECOND = 12;

const STEREO_GAP = 3;

interface PeakHistoryCache {
    signature: string;
    track: TimelineState['tracks'][string] | undefined;
    audioCache: WeakRef<TimelineState['audioCache']>;
    tempoMap: TimelineState['timeline']['masterTempoMap'];
    bpm: number;
    levels: Map<number, number[]>;
}

function getChannelValue(readings: Float32Array | null, channelIndex: number): number {
    if (!readings || readings.length === 0) return 0;
    return readings[Math.min(channelIndex, readings.length - 1)] ?? 0;
}

function getMonoValue(readings: Float32Array | null): number {
    if (!readings || readings.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < readings.length; i++) sum += readings[i] ?? 0;
    return sum / readings.length;
}

function findMaxAbs(samples: Float32Array): number {
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
        const abs = Math.abs(samples[i] ?? 0);
        if (abs > peak) peak = abs;
    }
    return peak;
}

const clampSmoothing: PropertyTransform<number, SceneElementInterface> = (value, element) => {
    const numeric = asNumber(value, element);
    if (numeric === undefined) return undefined;
    return clamp(numeric, 0, 64);
};

export class AudioVolumeMeterElement extends BoundSceneElement {
    private peakHistoryCache: PeakHistoryCache | null = null;

    constructor(id: string = 'audioVolumeMeter', config: Record<string, unknown> = {}) {
        super('audioVolumeMeter', id, config);
    }

    static override getConfigSchema(): EnhancedConfigSchema {
        return insertElementConfig(
            super.getConfigSchema(),
            {
                name: 'Audio Volume Meter',
                description: 'dBFS meter with peak hold and reference lines.',
                category: 'Audio Displays',
            },
            [
                tab.content([
                    propGroup.audioSource(),
                    {
                        id: 'volumeMeter',
                        label: 'Volume Meter',
                        collapsed: false,
                        properties: [
                            prop.select('channelMode', 'Channel', 'stereo', [
                                { label: 'Stereo (L+R)', value: 'stereo' },
                                { label: 'Left', value: 'left' },
                                { label: 'Right', value: 'right' },
                                { label: 'Mono (mix)', value: 'mono' },
                            ]),
                            prop.select('meterMode', 'Meter Mode', 'rms', [
                                { label: 'RMS', value: 'rms' },
                                { label: 'Peak (fast)', value: 'peak' },
                            ]),
                            prop.select('orientation', 'Orientation', 'vertical', [
                                { label: 'Vertical', value: 'vertical' },
                                { label: 'Horizontal', value: 'horizontal' },
                            ]),
                            prop.number('width', 'Width (px)', 80, { step: 1 }),
                            prop.number('height', 'Height (px)', 400, { step: 1 }),
                            prop.number('minDb', 'Min dBFS', -60, { step: 1 }),
                            prop.number('maxDb', 'Max dBFS', 0, { step: 1 }),
                            prop.boolean('showPeakHold', 'Show Peak Hold', true),
                            prop.number('peakHoldSec', 'Peak Hold (sec)', 2, { step: 0.1 }),
                            prop.boolean('showReferenceLines', 'Reference Lines', true),
                            prop.boolean('showValue', 'Show Value Label', true),
                            {
                                key: 'smoothing',
                                type: 'number',
                                label: 'Smoothing',
                                default: 0,
                                step: 1,
                                runtime: { transform: clampSmoothing, defaultValue: 0 },
                            },
                        ],
                    },
                ]),
                tab.appearance([
                    propGroup.appearance(),
                    {
                        id: 'background',
                        label: 'Background',
                        collapsed: true,
                        properties: [
                            prop.color('backgroundColor', 'Background Color', DEFAULT_BACKGROUND_COLOR),
                            prop.number('backgroundOpacity', 'Background Opacity', 0, { min: 0, max: 1, step: 0.01 }),
                        ],
                        layout: [
                            { kind: 'control', control: 'slider', bindings: { value: 'backgroundOpacity' } },
                            { kind: 'property', propertyKey: 'backgroundOpacity' },
                        ],
                    },
                ]),
            ]
        );
    }

    protected override _buildRenderObjects(_config: unknown, _targetTime: number): RenderObject[] {
        const props = this.getSchemaProps();

        const width = props.width ?? 80;
        const height = props.height ?? 400;
        const minDb = props.minDb ?? -60;
        const maxDb = props.maxDb ?? 0;
        const isVertical = (props.orientation ?? 'vertical') === 'vertical';
        const channelMode = (props.channelMode ?? 'stereo') as 'stereo' | 'left' | 'right' | 'mono';
        const isStereo = channelMode === 'stereo';

        const objects: RenderObject[] = [];

        objects.push(
            new Rectangle(0, 0, width, height, {
                fillColor: applyOpacity(
                    props.backgroundColor ?? DEFAULT_BACKGROUND_COLOR,
                    props.backgroundOpacity ?? 0
                ),
            })
        );

        if (!props.audioTrackId) {
            objects.push(
                new Text(8, height / 2, 'Select an audio track', '12px Inter, sans-serif', {
                    color: '#94a3b8',
                    baseline: 'middle',
                }).setLayoutParticipation('exclude')
            );
            return objects;
        }

        const audio = getEnginePrivateContext(this).audio;
        const meterMode = (props.meterMode ?? 'rms') as 'rms' | 'peak';
        const smoothing = props.smoothing ?? 0;
        // Window size: 25ms base + 10ms per smoothing unit (0→25ms, 64→665ms)
        const windowSec = meterMode === 'peak' ? 0.01 : Math.max(0.025, smoothing * 0.01);
        const halfWindow = windowSec / 2;

        const readAt = (seconds: number): Float32Array | null => {
            let readings: Float32Array | null = null;
            if (!audio) return readings;
            const trackId = props.audioTrackId as string;
            const startSec = seconds - halfWindow;
            const endSec = seconds + halfWindow;
            if (meterMode === 'rms') {
                const result = audio.getRms({ trackId, startSeconds: startSec, endSeconds: endSec });
                readings = result.ok ? result.value : null;
            } else {
                // Peak mode: get raw samples per channel and find max abs amplitude
                const left = audio.getRawSamples({
                    trackId,
                    startSeconds: startSec,
                    endSeconds: endSec,
                    channel: 'left',
                });
                const right = audio.getRawSamples({
                    trackId,
                    startSeconds: startSec,
                    endSeconds: endSec,
                    channel: 'right',
                });
                const leftSamples = left.ok ? left.value : null;
                const rightSamples = right.ok ? right.value : null;
                if (leftSamples || rightSamples) {
                    readings = new Float32Array(2);
                    readings[0] = leftSamples ? findMaxAbs(leftSamples) : 0;
                    readings[1] = rightSamples ? findMaxAbs(rightSamples) : readings[0];
                }
            }
            return readings;
        };
        const readings = readAt(_targetTime);

        const meterColor = applyOpacity(props.color ?? DEFAULT_METER_COLOR, props.opacity ?? 1);

        const levels = (values: Float32Array | null) =>
            isStereo
                ? [getChannelValue(values, 0), getChannelValue(values, 1)]
                : [
                      channelMode === 'left'
                          ? getChannelValue(values, 0)
                          : channelMode === 'right'
                            ? getChannelValue(values, 1)
                            : getMonoValue(values),
                  ];
        const peaks = levels(readings).map((value) => Math.min(maxDb, linearToDb(value)));
        if (audio && props.showPeakHold !== false) {
            const hold = Number.isFinite(props.peakHoldSec) ? Math.max(0, props.peakHoldSec) : 2;
            const history = hold + Math.max(0, maxDb - minDb) / PEAK_FALL_RATE_DB_PER_SECOND;
            // Sample an absolute grid, up to 60 Hz with at most 600 historical reads.
            // Clipping each candidate to the meter ceiling gives a finite visible decay horizon.
            const step = Math.max(1 / 60, history / 600);
            const first = Math.max(0, Math.ceil((_targetTime - history) / step));
            const last = Math.floor(_targetTime / step);
            const { tracks, audioCache, timeline } = useTimelineStore.getState();
            const track = tracks[props.audioTrackId as string];
            const { masterTempoMap: tempoMap, globalBpm: bpm } = timeline;
            const signature = [
                props.audioTrackId,
                channelMode,
                meterMode,
                smoothing,
                hold,
                minDb,
                maxDb,
                PEAK_FALL_RATE_DB_PER_SECOND,
            ].join('|');
            let cached = this.peakHistoryCache;
            if (
                !cached ||
                cached.signature !== signature ||
                cached.track !== track ||
                cached.audioCache.deref() !== audioCache ||
                cached.tempoMap !== tempoMap ||
                cached.bpm !== bpm
            ) {
                cached = {
                    signature,
                    track,
                    audioCache: new WeakRef(audioCache),
                    tempoMap,
                    bpm,
                    levels: new Map(),
                };
                this.peakHistoryCache = cached;
            }
            const cachedLevels = cached.levels;
            // the grid is stable while time advances, so only new points need an audio read.
            for (const index of cachedLevels.keys()) {
                if (index < first || index > last) cachedLevels.delete(index);
            }
            for (let index = first; index <= last && index < first + 600; index++) {
                const seconds = index * step;
                const decay = Math.max(0, _targetTime - seconds - hold) * PEAK_FALL_RATE_DB_PER_SECOND;
                let values = cachedLevels.get(index);
                if (!values) {
                    values = levels(readAt(seconds));
                    cachedLevels.set(index, values);
                }
                values.forEach((value, channel) => {
                    peaks[channel] = Math.max(peaks[channel], Math.min(maxDb, linearToDb(value)) - decay);
                });
            }
        }

        if (isStereo) {
            this._buildStereoMeter(objects, {
                readings,
                width,
                height,
                minDb,
                maxDb,
                isVertical,
                meterColor,
                peaks,
                props,
            });
        } else {
            const rawLinear =
                channelMode === 'left'
                    ? getChannelValue(readings, 0)
                    : channelMode === 'right'
                      ? getChannelValue(readings, 1)
                      : getMonoValue(readings);
            const rawDb = linearToDb(rawLinear);
            const clampedDb = clamp(Number.isFinite(rawDb) ? rawDb : minDb, minDb, maxDb);
            const normalized = dbToNormalized(clampedDb, minDb, maxDb);
            const peakDb = peaks[0];

            this._buildRefLines(objects, { width, height, minDb, maxDb, isVertical, props });
            this._buildBar(objects, { x: 0, y: 0, w: width, h: height, normalized, isVertical, meterColor });
            if (props.showPeakHold !== false) {
                this._buildPeakLine(objects, { x: 0, y: 0, w: width, h: height, peakDb, minDb, maxDb, isVertical });
            }
            if (props.showValue) {
                const dbLabel = Number.isFinite(rawDb) ? `${clampedDb.toFixed(1)} dB` : '-∞ dB';
                const labelY = height + 16;
                objects.push(
                    new Text(0, labelY, dbLabel, '12px Inter, sans-serif', {
                        color: '#e2e8f0',
                        baseline: 'middle',
                    }).setLayoutParticipation('exclude')
                );
            }
        }

        return objects;
    }

    private _buildStereoMeter(
        objects: RenderObject[],
        ctx: {
            readings: Float32Array | null;
            width: number;
            height: number;
            minDb: number;
            maxDb: number;
            isVertical: boolean;
            meterColor: string;
            peaks: number[];
            props: Record<string, unknown>;
        }
    ) {
        const { readings, width, height, minDb, maxDb, isVertical, meterColor, peaks, props } = ctx;

        const rawLinearL = getChannelValue(readings, 0);
        const rawLinearR = getChannelValue(readings, 1);
        const rawDbL = linearToDb(rawLinearL);
        const rawDbR = linearToDb(rawLinearR);
        const clampedDbL = clamp(Number.isFinite(rawDbL) ? rawDbL : minDb, minDb, maxDb);
        const clampedDbR = clamp(Number.isFinite(rawDbR) ? rawDbR : minDb, minDb, maxDb);
        const normL = dbToNormalized(clampedDbL, minDb, maxDb);
        const normR = dbToNormalized(clampedDbR, minDb, maxDb);
        const [peakDbL, peakDbR] = peaks;

        if (isVertical) {
            const barW = (width - STEREO_GAP) / 2;
            const xL = 0;
            const xR = barW + STEREO_GAP;

            // Reference lines spanning full width
            this._buildRefLines(objects, { width, height, minDb, maxDb, isVertical, props });

            this._buildBar(objects, { x: xL, y: 0, w: barW, h: height, normalized: normL, isVertical, meterColor });
            this._buildBar(objects, { x: xR, y: 0, w: barW, h: height, normalized: normR, isVertical, meterColor });

            if (props.showPeakHold !== false) {
                this._buildPeakLine(objects, {
                    x: xL,
                    y: 0,
                    w: barW,
                    h: height,
                    peakDb: peakDbL,
                    minDb,
                    maxDb,
                    isVertical,
                });
                this._buildPeakLine(objects, {
                    x: xR,
                    y: 0,
                    w: barW,
                    h: height,
                    peakDb: peakDbR,
                    minDb,
                    maxDb,
                    isVertical,
                });
            }

            // L / R channel labels inside bars
            const labelFont = '10px Inter, sans-serif';
            objects.push(
                new Text(xL + barW / 2, 8, 'L', labelFont, {
                    color: 'rgba(255,255,255,0.5)',
                    align: 'center',
                }).setLayoutParticipation('exclude')
            );
            objects.push(
                new Text(xR + barW / 2, 8, 'R', labelFont, {
                    color: 'rgba(255,255,255,0.5)',
                    align: 'center',
                }).setLayoutParticipation('exclude')
            );

            if (props.showValue) {
                const labelY = height + 16;
                const labelFont2 = '11px Inter, sans-serif';
                const labelL = Number.isFinite(rawDbL) ? `L: ${clampedDbL.toFixed(1)}` : 'L: -∞';
                const labelR = Number.isFinite(rawDbR) ? `R: ${clampedDbR.toFixed(1)}` : 'R: -∞';
                objects.push(
                    new Text(xL, labelY, labelL, labelFont2, {
                        color: '#e2e8f0',
                        baseline: 'middle',
                    }).setLayoutParticipation('exclude')
                );
                objects.push(
                    new Text(xR + barW, labelY, labelR, labelFont2, {
                        color: '#e2e8f0',
                        align: 'right',
                        baseline: 'middle',
                    }).setLayoutParticipation('exclude')
                );
            }
        } else {
            // Horizontal stereo: two rows stacked
            const barH = (height - STEREO_GAP) / 2;
            const yL = 0;
            const yR = barH + STEREO_GAP;

            this._buildRefLinesHorizontalRow(objects, { x: 0, y: yL, w: width, h: barH, minDb, maxDb, props });
            this._buildRefLinesHorizontalRow(objects, { x: 0, y: yR, w: width, h: barH, minDb, maxDb, props });

            this._buildBar(objects, { x: 0, y: yL, w: width, h: barH, normalized: normL, isVertical, meterColor });
            this._buildBar(objects, { x: 0, y: yR, w: width, h: barH, normalized: normR, isVertical, meterColor });

            if (props.showPeakHold !== false) {
                this._buildPeakLine(objects, {
                    x: 0,
                    y: yL,
                    w: width,
                    h: barH,
                    peakDb: peakDbL,
                    minDb,
                    maxDb,
                    isVertical,
                });
                this._buildPeakLine(objects, {
                    x: 0,
                    y: yR,
                    w: width,
                    h: barH,
                    peakDb: peakDbR,
                    minDb,
                    maxDb,
                    isVertical,
                });
            }

            const labelFont = '10px Inter, sans-serif';
            objects.push(
                new Text(4, yL + barH / 2, 'L', labelFont, {
                    color: 'rgba(255,255,255,0.5)',
                    baseline: 'middle',
                }).setLayoutParticipation('exclude')
            );
            objects.push(
                new Text(4, yR + barH / 2, 'R', labelFont, {
                    color: 'rgba(255,255,255,0.5)',
                    baseline: 'middle',
                }).setLayoutParticipation('exclude')
            );

            if (props.showValue) {
                const labelFont2 = '11px Inter, sans-serif';
                const labelL = Number.isFinite(rawDbL) ? `${clampedDbL.toFixed(1)} dB` : '-∞ dB';
                const labelR = Number.isFinite(rawDbR) ? `${clampedDbR.toFixed(1)} dB` : '-∞ dB';
                objects.push(
                    new Text(width + 4, yL + barH / 2, labelL, labelFont2, {
                        color: '#e2e8f0',
                        baseline: 'middle',
                    }).setLayoutParticipation('exclude')
                );
                objects.push(
                    new Text(width + 4, yR + barH / 2, labelR, labelFont2, {
                        color: '#e2e8f0',
                        baseline: 'middle',
                    }).setLayoutParticipation('exclude')
                );
            }
        }
    }

    private _buildRefLines(
        objects: RenderObject[],
        {
            width,
            height,
            minDb,
            maxDb,
            isVertical,
            props,
        }: {
            width: number;
            height: number;
            minDb: number;
            maxDb: number;
            isVertical: boolean;
            props: Record<string, unknown>;
        }
    ) {
        if (props.showReferenceLines === false) return;
        const labelFont = '10px Inter, sans-serif';
        for (const refDb of REFERENCE_DB_LEVELS) {
            if (refDb < minDb || refDb > maxDb) continue;
            const refNorm = dbToNormalized(refDb, minDb, maxDb);
            const lineColor = refDb >= -3 ? REF_LINE_COLOR_CLIP : REF_LINE_COLOR;
            const label = refDb === 0 ? '0' : `${refDb}`;

            if (isVertical) {
                const lineY = height - refNorm * height;
                objects.push(
                    new Line(0, lineY, width, lineY, { color: lineColor, lineWidth: 1 }).setLayoutParticipation(
                        'exclude'
                    )
                );
                objects.push(
                    new Text(width + 4, lineY, label, labelFont, {
                        color: REF_LABEL_COLOR,
                        baseline: 'middle',
                    }).setLayoutParticipation('exclude')
                );
            } else {
                const lineX = refNorm * width;
                objects.push(
                    new Line(lineX, 0, lineX, height, { color: lineColor, lineWidth: 1 }).setLayoutParticipation(
                        'exclude'
                    )
                );
                objects.push(
                    new Text(lineX, height + 4, label, labelFont, {
                        color: REF_LABEL_COLOR,
                        align: 'center',
                    }).setLayoutParticipation('exclude')
                );
            }
        }
    }

    private _buildRefLinesHorizontalRow(
        objects: RenderObject[],
        {
            x,
            y,
            w,
            h,
            minDb,
            maxDb,
            props,
        }: {
            x: number;
            y: number;
            w: number;
            h: number;
            minDb: number;
            maxDb: number;
            props: Record<string, unknown>;
        }
    ) {
        if (props.showReferenceLines === false) return;
        for (const refDb of REFERENCE_DB_LEVELS) {
            if (refDb < minDb || refDb > maxDb) continue;
            const refNorm = dbToNormalized(refDb, minDb, maxDb);
            const lineColor = refDb >= -3 ? REF_LINE_COLOR_CLIP : REF_LINE_COLOR;
            const lineX = x + refNorm * w;
            objects.push(
                new Line(lineX, y, lineX, y + h, { color: lineColor, lineWidth: 1 }).setLayoutParticipation('exclude')
            );
        }
    }

    private _buildBar(
        objects: RenderObject[],
        {
            x,
            y,
            w,
            h,
            normalized,
            isVertical,
            meterColor,
        }: {
            x: number;
            y: number;
            w: number;
            h: number;
            normalized: number;
            isVertical: boolean;
            meterColor: string;
        }
    ) {
        if (isVertical) {
            const fillH = normalized * h;
            objects.push(
                new Rectangle(x, y + h - fillH, w, fillH, { fillColor: meterColor }).setLayoutParticipation('exclude')
            );
        } else {
            objects.push(
                new Rectangle(x, y, normalized * w, h, { fillColor: meterColor }).setLayoutParticipation('exclude')
            );
        }
    }

    private _buildPeakLine(
        objects: RenderObject[],
        {
            x,
            y,
            w,
            h,
            peakDb,
            minDb,
            maxDb,
            isVertical,
        }: {
            x: number;
            y: number;
            w: number;
            h: number;
            peakDb: number;
            minDb: number;
            maxDb: number;
            isVertical: boolean;
        }
    ) {
        const peakClamped = clamp(Number.isFinite(peakDb) ? peakDb : minDb, minDb, maxDb);
        const peakNorm = dbToNormalized(peakClamped, minDb, maxDb);
        if (isVertical) {
            const peakY = y + h - peakNorm * h;
            objects.push(
                new Line(x, peakY, x + w, peakY, {
                    color: DEFAULT_PEAK_HOLD_COLOR,
                    lineWidth: 2,
                }).setLayoutParticipation('exclude')
            );
        } else {
            const peakX = x + peakNorm * w;
            objects.push(
                new Line(peakX, y, peakX, y + h, {
                    color: DEFAULT_PEAK_HOLD_COLOR,
                    lineWidth: 2,
                }).setLayoutParticipation('exclude')
            );
        }
    }
}

export const audioVolumeMeter = defineHostAdaptedBuiltIn(
    {
        type: 'audioVolumeMeter',
        metadata: { name: 'Audio Volume Meter', description: 'Raw-audio level meter', category: 'Audio Displays' },
        capabilities: { required: ['audio.raw.read'], optional: [] },
    },
    AudioVolumeMeterElement
);
