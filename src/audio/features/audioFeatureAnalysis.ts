import { audioFeatureCalculatorRegistry } from './audioFeatureRegistry';
import {
    buildFeatureArtifactId,
    DEFAULT_ANALYSIS_PROFILE_ID,
    buildFeatureTrackKey,
    normalizeFeatureTrackEntry,
    normalizeFeatureTrackMap,
    parseFeatureTrackKey,
    sanitizeAnalysisProfileId,
} from './featureTrackIdentity';
import {
    type AudioFeatureAnalysisParams,
    type AudioFeatureAnalysisProfileDescriptor,
    type AudioFeatureCalculator,
    type AudioFeatureCalculatorContext,
    type AudioFeatureCache,
    type AudioFeatureCalculatorTiming,
    type AudioFeatureTempoProjection,
    type AudioFeatureTrack,
    type AudioFeatureTrackFormat,
    type ChannelLayoutMeta,
} from './audioFeatureTypes';
import { normalizeHopTicks, quantizeHopTicks } from './hopQuantization';
import { quantizeSpectrogramTrack } from './featureValueCodec';
import { createPitchGuideCalculator } from './calculators/pitchGuideCalculator';
import { createSpectrogramCalculator } from './calculators/spectrogramCalculator';
import { createPeaksCalculator } from './calculators/peaksCalculator';
import { createTempoMapper, type TempoMapper } from '@core/timing';
import { getSharedTimingManager } from '@state/timeline/timelineShared';
import type { TempoMapEntry } from '@state/timelineTypes';

type SerializedTypedArray = {
    type: 'float32' | 'uint8' | 'int16';
    values: number[] | Float32Array | Uint8Array | Int16Array;
};

type SerializedWaveform = {
    type: 'waveform-minmax';
    min: number[] | Float32Array;
    max: number[] | Float32Array;
};

export type SerializedAudioFeatureTrackDataRef =
    | {
          kind: 'typed-array';
          type: 'float32' | 'uint8' | 'int16';
          valueCount: number;
          filename: string;
      }
    | {
          kind: 'waveform-minmax';
          type: 'float32';
          minLength: number;
          maxLength: number;
          filename: string;
      };

type SerializedTempoProjection = {
    hopTicks?: number;
    startTick?: number;
    tempoMapHash?: string;
};

export type SerializedAudioFeatureTrack = {
    key: string;
    artifactId?: string;
    calculatorId: string;
    version: number;
    frameCount: number;
    channels: number;
    hopTicks?: number;
    hopSeconds: number;
    startTimeSeconds: number;
    tempoProjection?: SerializedTempoProjection;
    format: AudioFeatureTrackFormat;
    data?: SerializedTypedArray | SerializedWaveform;
    metadata?: Record<string, unknown>;
    analysisParams?: Record<string, unknown>;
    channelAliases?: string[] | null;
    channelLayout?: ChannelLayoutMeta | null;
    analysisProfileId?: string | null;
    dataRef?: SerializedAudioFeatureTrackDataRef;
    payloadByteLength?: number;
};

export interface SerializedAudioFeatureCache {
    version: 3 | 4 | 5 | 6;
    audioSourceId: string;
    hopSeconds: number;
    startTimeSeconds: number;
    frameCount: number;
    analysisParams: AudioFeatureAnalysisParams;
    featureTracks: Record<string, SerializedAudioFeatureTrack>;
    tempoProjection?: SerializedTempoProjection;
    analysisProfiles: Record<string, AudioFeatureAnalysisProfileDescriptor>;
    defaultAnalysisProfileId: string;
    channelAliases?: string[];
    channelLayout?: ChannelLayoutMeta | null;
}

const DEFAULT_WINDOW_SIZE = 2048;
const DEFAULT_HOP_SIZE = 512;

const ANALYSIS_YIELD_MIN_INTERVAL_MS = typeof document === 'undefined' ? 50 : 16;

type YieldCallback = () => Promise<void>;

function nowTimestamp(): number {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        return performance.now();
    }
    return Date.now();
}

function scheduleDeferred(resolve: () => void): void {
    const globalScope = globalThis as {
        requestAnimationFrame?: (callback: FrameRequestCallback) => number;
        requestIdleCallback?: (callback: () => void) => number;
    };
    if (typeof globalScope.requestAnimationFrame === 'function') {
        globalScope.requestAnimationFrame(() => resolve());
        return;
    }
    if (typeof globalScope.requestIdleCallback === 'function') {
        globalScope.requestIdleCallback(() => resolve());
        return;
    }
    setTimeout(resolve, 0);
}

function createAnalysisAbortError(): Error {
    const error = new Error('Audio feature analysis aborted');
    (error as Error).name = 'AbortError';
    return error;
}

function assertSignalNotAborted(signal?: AbortSignal): void {
    if (signal?.aborted) {
        throw createAnalysisAbortError();
    }
}

function createAnalysisYieldController(signal?: AbortSignal): YieldCallback {
    let lastYieldAt = nowTimestamp();
    return async () => {
        assertSignalNotAborted(signal);
        const now = nowTimestamp();
        if (now - lastYieldAt < ANALYSIS_YIELD_MIN_INTERVAL_MS) {
            return;
        }
        await new Promise<void>((resolve) => scheduleDeferred(resolve));
        lastYieldAt = nowTimestamp();
        assertSignalNotAborted(signal);
    };
}

function hannWindow(length: number): Float32Array {
    const window = new Float32Array(length);
    for (let i = 0; i < length; i++) {
        window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (length - 1)));
    }
    return window;
}

function computeTempoMapHash(map: TempoMapEntry[] | undefined): string | undefined {
    if (!map || !map.length) return undefined;
    const json = JSON.stringify(map);
    let hash = 0;
    for (let i = 0; i < json.length; i++) {
        hash = (hash * 31 + json.charCodeAt(i)) >>> 0;
    }
    return hash.toString(16);
}

async function mixBufferToMono(buffer: AudioBuffer, maybeYield?: YieldCallback): Promise<Float32Array> {
    const frameCount = buffer.length;
    const channelCount = buffer.numberOfChannels || 1;
    const mono = new Float32Array(frameCount);
    if (frameCount === 0) {
        return mono;
    }
    const chunkSize = Math.max(1024, Math.floor(frameCount / 24));
    for (let channel = 0; channel < channelCount; channel++) {
        const data = buffer.getChannelData(channel);
        for (let index = 0; index < frameCount; index += chunkSize) {
            const end = Math.min(frameCount, index + chunkSize);
            for (let i = index; i < end; i++) {
                mono[i] += data[i] ?? 0;
            }
            if (maybeYield) {
                await maybeYield();
            }
        }
    }
    const invChannels = 1 / Math.max(1, channelCount);
    for (let index = 0; index < frameCount; index += chunkSize) {
        const end = Math.min(frameCount, index + chunkSize);
        for (let i = index; i < end; i++) {
            mono[i] *= invChannels;
        }
        if (maybeYield) {
            await maybeYield();
        }
    }
    return mono;
}

function computeFrameCount(length: number, windowSize: number, hopSize: number): number {
    if (length <= windowSize) return 1;
    return Math.max(1, Math.floor((length - windowSize) / hopSize) + 1);
}

function createTimingSlice(
    globalBpm: number,
    beatsPerBar: number,
    tempoMap?: TempoMapEntry[]
): AudioFeatureCalculatorTiming {
    const ticksPerQuarter = getSharedTimingManager().ticksPerQuarter;
    return {
        globalBpm,
        beatsPerBar,
        tempoMap,
        ticksPerQuarter,
    };
}

function createAnalysisParams(
    sampleRate: number,
    tempoMap: TempoMapEntry[] | undefined,
    calculators: AudioFeatureCalculator[],
    windowSize: number,
    hopSize: number,
    fftSize?: number
): AudioFeatureAnalysisParams {
    const versions: Record<string, number> = {};
    for (const calc of calculators) {
        versions[calc.id] = calc.version;
    }
    return {
        windowSize,
        hopSize,
        overlap: windowSize > hopSize ? windowSize / hopSize : 1,
        sampleRate,
        tempoMapHash: computeTempoMapHash(tempoMap),
        calculatorVersions: versions,
        ...(typeof fftSize === 'number' && Number.isFinite(fftSize) ? { fftSize } : {}),
    };
}

function serializeTypedArray(array: Float32Array | Uint8Array | Int16Array): SerializedTypedArray {
    if (array instanceof Float32Array) {
        return { type: 'float32', values: array };
    }
    if (array instanceof Uint8Array) {
        return { type: 'uint8', values: array };
    }
    return { type: 'int16', values: array };
}

function deserializeTypedArray(
    serialized: SerializedTypedArray,
    takeOwnership = false
): Float32Array | Uint8Array | Int16Array {
    if (
        takeOwnership &&
        (serialized.values instanceof Float32Array ||
            serialized.values instanceof Uint8Array ||
            serialized.values instanceof Int16Array)
    )
        return serialized.values;
    const values = serialized.values as typeof serialized.values & (number[] | Float32Array | Uint8Array | Int16Array);
    const sliceView = (view: ArrayBufferView) => view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);

    if (serialized.type === 'float32') {
        if (Array.isArray(values)) return Float32Array.from(values);
        if (ArrayBuffer.isView(values)) {
            return new Float32Array(sliceView(values as ArrayBufferView));
        }
        return new Float32Array();
    }
    if (serialized.type === 'uint8') {
        if (Array.isArray(values)) return Uint8Array.from(values);
        if (ArrayBuffer.isView(values)) {
            return new Uint8Array(sliceView(values as ArrayBufferView));
        }
        return new Uint8Array();
    }
    if (Array.isArray(values)) return Int16Array.from(values);
    if (ArrayBuffer.isView(values)) {
        return new Int16Array(sliceView(values as ArrayBufferView));
    }
    return new Int16Array();
}

function toSerializedTempoProjection(
    projection: AudioFeatureTempoProjection | undefined
): SerializedTempoProjection | undefined {
    if (!projection) {
        return undefined;
    }
    return {
        hopTicks: projection.hopTicks,
        startTick: projection.startTick,
        tempoMapHash: projection.tempoMapHash,
    };
}

function fromSerializedTempoProjection(
    projection: SerializedTempoProjection | undefined
): AudioFeatureTempoProjection | undefined {
    if (!projection) {
        return undefined;
    }
    const hopTicks = Math.max(1, Math.round(projection.hopTicks ?? 1));
    return {
        hopTicks,
        startTick: projection.startTick ?? 0,
        tempoMapHash: projection.tempoMapHash,
    };
}

function resolveHopTicks(
    track: Pick<AudioFeatureTrack, 'hopTicks' | 'tempoProjection' | 'hopSeconds'>,
    fallbackProjection?: AudioFeatureTempoProjection,
    tempoMapper?: TempoMapper
): number {
    const direct = normalizeHopTicks(track.hopTicks);
    if (direct != null) {
        return direct;
    }
    const projectionCandidate =
        normalizeHopTicks(track.tempoProjection?.hopTicks) != null ? track.tempoProjection : fallbackProjection;
    if (tempoMapper) {
        return quantizeHopTicks({
            hopSeconds: track.hopSeconds,
            tempoMapper,
            tempoProjection: projectionCandidate,
        });
    }
    const projectionHop = normalizeHopTicks(projectionCandidate?.hopTicks);
    if (projectionHop != null) {
        return projectionHop;
    }
    const hopSeconds = track.hopSeconds;
    if (Number.isFinite(hopSeconds) && hopSeconds > 0) {
        const fallbackTicks = getSharedTimingManager().secondsToTicks(hopSeconds);
        const normalized = normalizeHopTicks(fallbackTicks);
        if (normalized != null) {
            return normalized;
        }
    }
    return 1;
}

function clonePlainObject<T>(value: T): T {
    if (value == null) {
        return value;
    }
    try {
        return JSON.parse(JSON.stringify(value)) as T;
    } catch {
        return value;
    }
}

function inferChannelAliases(channelCount: number): string[] {
    const count = Math.max(1, Math.round(channelCount || 1));
    if (count === 1) {
        return ['Mono'];
    }
    if (count === 2) {
        return ['Left', 'Right'];
    }
    if (count === 3) {
        return ['Left', 'Right', 'Center'];
    }
    if (count === 4) {
        return ['Front Left', 'Front Right', 'Rear Left', 'Rear Right'];
    }
    return Array.from({ length: count }, (_, index) => `Channel ${index + 1}`);
}

function buildDefaultProfile(
    params: AudioFeatureAnalysisParams,
    id: string = DEFAULT_ANALYSIS_PROFILE_ID
): Record<string, AudioFeatureAnalysisProfileDescriptor> {
    const descriptor: AudioFeatureAnalysisProfileDescriptor = {
        id,
        windowSize: params.windowSize,
        hopSize: params.hopSize,
        overlap: params.overlap,
        sampleRate: params.sampleRate,
        fftSize: params.fftSize,
        minDecibels: params.minDecibels,
        maxDecibels: params.maxDecibels,
        window: params.window,
    };
    return { [id]: descriptor };
}

function cloneTempoProjection(projection: AudioFeatureTempoProjection, hopTicks: number): AudioFeatureTempoProjection {
    return {
        hopTicks,
        startTick: projection.startTick,
        tempoMapHash: projection.tempoMapHash,
    };
}

function serializeTrack(track: AudioFeatureTrack): SerializedAudioFeatureTrack {
    let data: SerializedAudioFeatureTrack['data'];
    if (track.format === 'waveform-minmax') {
        const payload = track.data as { min: Float32Array; max: Float32Array };
        data = { type: 'waveform-minmax', min: Array.from(payload.min), max: Array.from(payload.max) };
    } else {
        data = serializeTypedArray(track.data as Float32Array | Uint8Array | Int16Array);
    }
    let channelLayout: ChannelLayoutMeta | null | undefined;
    if (track.channelLayout === undefined) {
        channelLayout = undefined;
    } else if (track.channelLayout === null) {
        channelLayout = null;
    } else {
        channelLayout = {
            aliases: Array.isArray(track.channelLayout.aliases)
                ? track.channelLayout.aliases.slice()
                : (track.channelLayout.aliases ?? null),
            semantics: track.channelLayout.semantics,
        };
    }
    return {
        key: track.key,
        artifactId:
            track.artifactId ??
            buildFeatureArtifactId(
                parseFeatureTrackKey(track.key).featureKey,
                track.calculatorId,
                track.analysisProfileId
            ),
        calculatorId: track.calculatorId,
        version: track.version,
        frameCount: track.frameCount,
        channels: track.channels,
        hopSeconds: track.hopSeconds,
        hopTicks: track.hopTicks,
        startTimeSeconds: track.startTimeSeconds ?? 0,
        tempoProjection: toSerializedTempoProjection(track.tempoProjection),
        format: track.format,
        metadata: track.metadata,
        analysisParams: track.analysisParams,
        channelLayout,
        analysisProfileId: track.analysisProfileId ?? undefined,
        data,
        dataRef: undefined,
    };
}

function deserializeTrack(track: SerializedAudioFeatureTrack, takeOwnership = false): AudioFeatureTrack {
    if (!track.data) {
        throw new Error(`Serialized audio feature track ${track.key} missing data payload`);
    }
    let payload: AudioFeatureTrack['data'];
    if (track.format === 'waveform-minmax') {
        const waveform = track.data as SerializedWaveform;
        const minValues = waveform.min;
        const maxValues = waveform.max;
        const toFloat32 = (values: typeof minValues) => {
            if (takeOwnership && values instanceof Float32Array) return values;
            if (Array.isArray(values)) {
                return Float32Array.from(values);
            }
            if (ArrayBuffer.isView(values)) {
                const view = values as ArrayBufferView;
                return new Float32Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
            }
            return new Float32Array();
        };
        payload = {
            min: toFloat32(minValues),
            max: toFloat32(maxValues),
        };
    } else {
        payload = deserializeTypedArray(track.data as SerializedTypedArray, takeOwnership);
    }
    const hopTicks = Math.max(1, Math.round(track.hopTicks ?? track.tempoProjection?.hopTicks ?? 1));
    const rawTrack: AudioFeatureTrack = {
        key: track.key,
        artifactId:
            track.artifactId ??
            buildFeatureArtifactId(
                parseFeatureTrackKey(track.key).featureKey,
                track.calculatorId,
                track.analysisProfileId
            ),
        calculatorId: track.calculatorId,
        version: track.version,
        frameCount: track.frameCount,
        channels: track.channels,
        hopSeconds: track.hopSeconds,
        hopTicks,
        startTimeSeconds: track.startTimeSeconds ?? 0,
        tempoProjection: fromSerializedTempoProjection(track.tempoProjection) ?? {
            hopTicks,
            startTick: 0,
            tempoMapHash: undefined,
        },
        format: track.format,
        metadata: track.metadata,
        analysisParams: track.analysisParams,
        channelLayout:
            track.channelLayout === undefined
                ? track.channelAliases
                    ? { aliases: track.channelAliases.slice() }
                    : undefined
                : (track.channelLayout ?? null),
        analysisProfileId: track.analysisProfileId ?? null,
        data: payload,
    };
    const { track: normalizedTrack } = normalizeFeatureTrackEntry(track.key, rawTrack, track.analysisProfileId ?? null);
    return normalizedTrack;
}

export function serializeAudioFeatureCache(cache: AudioFeatureCache): SerializedAudioFeatureCache {
    const normalizedTracks = normalizeFeatureTrackMap(cache.featureTracks, cache.defaultAnalysisProfileId);
    const featureTracks: Record<string, SerializedAudioFeatureTrack> = {};
    for (const [key, track] of Object.entries(normalizedTracks)) {
        featureTracks[key] = serializeTrack(track);
    }
    const normalizedProfiles =
        cache.analysisProfiles && Object.keys(cache.analysisProfiles).length > 0
            ? clonePlainObject(cache.analysisProfiles)
            : buildDefaultProfile(cache.analysisParams);
    const defaultProfileId =
        typeof cache.defaultAnalysisProfileId === 'string' && cache.defaultAnalysisProfileId.trim().length > 0
            ? cache.defaultAnalysisProfileId
            : DEFAULT_ANALYSIS_PROFILE_ID;
    const serialized: SerializedAudioFeatureCache = {
        version: 6,
        audioSourceId: cache.audioSourceId,
        hopSeconds: cache.hopSeconds,
        startTimeSeconds: cache.startTimeSeconds ?? 0,
        frameCount: cache.frameCount,
        analysisParams: cache.analysisParams,
        featureTracks,
        tempoProjection: toSerializedTempoProjection(cache.tempoProjection),
        analysisProfiles: normalizedProfiles,
        defaultAnalysisProfileId: defaultProfileId,
        channelLayout: cache.channelLayout ?? undefined,
    };
    return serialized;
}

export function deserializeAudioFeatureCache(
    serialized: SerializedAudioFeatureCache,
    takeOwnership = false
): AudioFeatureCache {
    if (!serialized || typeof serialized !== 'object') {
        throw new Error('Invalid audio feature cache payload');
    }
    const serializedVersion = Number(serialized.version);
    if (serializedVersion !== 3 && serializedVersion !== 4 && serializedVersion !== 5 && serializedVersion !== 6) {
        throw new Error(`Unsupported audio feature cache version: ${serialized.version}`);
    }
    const featureTracks: Record<string, AudioFeatureTrack> = {};
    for (const [key, track] of Object.entries(serialized.featureTracks || {})) {
        const deserialized = deserializeTrack(track, takeOwnership);
        const { key: compositeKey, track: normalizedTrack } = normalizeFeatureTrackEntry(
            key,
            deserialized,
            track.analysisProfileId ?? serialized.defaultAnalysisProfileId ?? null
        );
        featureTracks[compositeKey] = quantizeSpectrogramTrack(normalizedTrack);
    }
    const tempoProjection = fromSerializedTempoProjection(serialized.tempoProjection);
    const hopTicks = resolveHopTicks({
        hopTicks: serialized.tempoProjection?.hopTicks,
        tempoProjection,
        hopSeconds: serialized.hopSeconds,
    });
    return {
        version: 6,
        audioSourceId: serialized.audioSourceId,
        hopTicks,
        hopSeconds: serialized.hopSeconds,
        startTimeSeconds: serialized.startTimeSeconds ?? 0,
        tempoProjection,
        frameCount: serialized.frameCount,
        analysisParams: serialized.analysisParams,
        featureTracks,
        analysisProfiles:
            Object.keys(serialized.analysisProfiles || {}).length > 0
                ? clonePlainObject(serialized.analysisProfiles)
                : buildDefaultProfile(serialized.analysisParams),
        defaultAnalysisProfileId: serialized.defaultAnalysisProfileId || DEFAULT_ANALYSIS_PROFILE_ID,
        channelLayout:
            serialized.channelLayout ??
            (serialized.channelAliases ? { aliases: serialized.channelAliases.slice() } : undefined),
    };
}

const builtInCalculators = new WeakSet<AudioFeatureCalculator>();

export function canAnalyzeInWorker(ids?: string[]): boolean {
    const selected = ensureCalculatorsRegistered().filter((calculator) => !ids?.length || ids.includes(calculator.id));
    return selected.length > 0 && selected.every((calculator) => builtInCalculators.has(calculator));
}

function ensureCalculatorsRegistered(): AudioFeatureCalculator[] {
    const calculators = audioFeatureCalculatorRegistry.list();
    if (calculators.length) {
        return calculators;
    }
    const builtins: AudioFeatureCalculator[] = [
        createSpectrogramCalculator({
            createAnalysisYieldController,
            mixBufferToMono,
            hannWindow,
            cloneTempoProjection,
            serializeTrack,
            deserializeTrack,
        }),
        createPitchGuideCalculator({
            createAnalysisYieldController,
            mixBufferToMono,
            cloneTempoProjection,
            serializeTrack,
            deserializeTrack,
        }),
        createPeaksCalculator({
            createAnalysisYieldController,
            mixBufferToMono,
            cloneTempoProjection,
            serializeTrack,
            deserializeTrack,
            inferChannelAliases,
        }),
    ];
    for (const calc of builtins) {
        builtInCalculators.add(calc);
        audioFeatureCalculatorRegistry.register(calc);
    }
    return audioFeatureCalculatorRegistry.list();
}

export function registerBuiltInAudioFeatureCalculators(): void {
    ensureCalculatorsRegistered();
}

export interface AnalyzeAudioFeatureOptions {
    audioSourceId: string;
    audioBuffer: AudioBuffer;
    globalBpm: number;
    beatsPerBar: number;
    tempoMap?: TempoMapEntry[];
    windowSize?: number;
    hopSize?: number;
    fftSize?: number;
    calculators?: string[];
    onProgress?: (value: number, label?: string) => void;
    signal?: AbortSignal;
    analysisProfileId?: string | null;
}

export interface AnalyzeAudioFeatureResult {
    cache: AudioFeatureCache;
}

export async function analyzeAudioBufferFeatures(
    options: AnalyzeAudioFeatureOptions
): Promise<AnalyzeAudioFeatureResult> {
    const calculators = ensureCalculatorsRegistered().filter((calc) =>
        options.calculators?.length ? options.calculators.includes(calc.id) : true
    );
    if (!calculators.length) {
        throw new Error('No audio feature calculators registered');
    }
    const windowSize = options.windowSize ?? DEFAULT_WINDOW_SIZE;
    const hopSize = options.hopSize ?? DEFAULT_HOP_SIZE;
    const frameCount = computeFrameCount(options.audioBuffer.length, windowSize, hopSize);
    const timingSlice = createTimingSlice(options.globalBpm, options.beatsPerBar, options.tempoMap);
    const tempoMapper = createTempoMapper({
        ticksPerQuarter: timingSlice.ticksPerQuarter,
        globalBpm: timingSlice.globalBpm,
        tempoMap: options.tempoMap,
    });
    const hopSeconds = hopSize / options.audioBuffer.sampleRate;
    const analysisParams = createAnalysisParams(
        options.audioBuffer.sampleRate,
        options.tempoMap,
        calculators,
        windowSize,
        hopSize,
        options.fftSize
    );
    const requestedProfileId = sanitizeAnalysisProfileId(options.analysisProfileId) ?? DEFAULT_ANALYSIS_PROFILE_ID;
    const hopTicks = quantizeHopTicks({
        hopSeconds,
        tempoMapper,
    });
    const tempoProjection: AudioFeatureTempoProjection = {
        hopTicks,
        startTick: 0,
        tempoMapHash: analysisParams.tempoMapHash,
    };
    const featureTracks: Record<string, AudioFeatureTrack> = {};
    const progress = options.onProgress;
    const signal = options.signal;
    assertSignalNotAborted(signal);
    if (progress) {
        progress(0, 'start');
    }
    const totalCalculators = calculators.length;
    let completedCalculators = 0;
    const createCalculatorProgressReporter = (label: string) => {
        if (!progress || !totalCalculators) {
            return undefined;
        }
        let lastRatio = 0;
        let lastReportedAt = -Infinity;
        return (processed: number, total: number) => {
            if (!progress || total <= 0) {
                return;
            }
            const bounded = Math.max(0, Math.min(processed, total));
            const ratio = Math.max(0, Math.min(1, bounded / total));
            if (ratio < lastRatio) {
                return;
            }
            lastRatio = ratio;
            const normalized = (completedCalculators + ratio) / totalCalculators;
            const now = nowTimestamp();
            if (ratio < 1 && now - lastReportedAt < 100) return;
            lastReportedAt = now;
            progress(normalized, label);
        };
    };
    for (let i = 0; i < calculators.length; i++) {
        const calculator = calculators[i];
        assertSignalNotAborted(signal);
        const prepared = calculator.prepare ? await calculator.prepare(analysisParams) : undefined;
        const label = calculator.label || calculator.featureKey;
        const reportProgress = createCalculatorProgressReporter(label);
        const context: AudioFeatureCalculatorContext = {
            audioBuffer: options.audioBuffer,
            hopTicks,
            hopSeconds,
            frameCount,
            analysisParams,
            analysisProfileId: requestedProfileId,
            timing: timingSlice,
            tempoProjection,
            tempoMapper,
            prepared,
            reportProgress,
            signal,
        };
        const result = await calculator.calculate(context);
        assertSignalNotAborted(signal);
        const tracks = Array.isArray(result) ? result : [result];
        for (const track of tracks) {
            const projectedHopTicks = resolveHopTicks(track, tempoProjection, tempoMapper);
            track.hopTicks = projectedHopTicks;
            track.startTimeSeconds = track.startTimeSeconds ?? 0;
            track.tempoProjection = track.tempoProjection
                ? cloneTempoProjection(track.tempoProjection, projectedHopTicks)
                : cloneTempoProjection(tempoProjection, projectedHopTicks);
            const resolvedTrackProfile = sanitizeAnalysisProfileId(track.analysisProfileId) ?? requestedProfileId;
            track.analysisProfileId = resolvedTrackProfile;
            if (track.channelLayout === undefined) {
                const aliases =
                    track.channels > 1 && track.channels <= 8
                        ? inferChannelAliases(track.channels)
                        : track.channels <= 1
                          ? inferChannelAliases(options.audioBuffer.numberOfChannels || 1)
                          : null;
                track.channelLayout = aliases ? { aliases } : null;
            }
            const trackIdentity = parseFeatureTrackKey(track.key);
            const baseFeatureKey = trackIdentity.featureKey || calculator.featureKey || track.key;
            const compositeKey = buildFeatureTrackKey(baseFeatureKey, resolvedTrackProfile);
            track.key = compositeKey;
            track.analysisProfileId = resolvedTrackProfile;
            featureTracks[compositeKey] = track;
        }
        completedCalculators += 1;
        if (progress) {
            progress(completedCalculators / totalCalculators, label);
        }
    }
    if (progress) {
        progress(1, 'complete');
    }
    const analysisProfiles = buildDefaultProfile(analysisParams, requestedProfileId);
    if (requestedProfileId !== DEFAULT_ANALYSIS_PROFILE_ID) {
        const descriptor = analysisProfiles[requestedProfileId];
        analysisProfiles[DEFAULT_ANALYSIS_PROFILE_ID] = {
            ...descriptor,
            id: DEFAULT_ANALYSIS_PROFILE_ID,
        };
    }
    const channelLayout = { aliases: inferChannelAliases(options.audioBuffer.numberOfChannels || 1) };
    return {
        cache: {
            version: 6,
            audioSourceId: options.audioSourceId,
            hopTicks,
            hopSeconds,
            startTimeSeconds: 0,
            tempoProjection,
            frameCount,
            featureTracks,
            analysisParams,
            analysisProfiles,
            defaultAnalysisProfileId: requestedProfileId,
            channelLayout,
        },
    };
}
