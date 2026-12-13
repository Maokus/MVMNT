import { getSharedTimingManager, useTimelineStore, type TimelineState } from '@state/timelineStore';
import { CANONICAL_PPQ } from '@core/timing/ppq';
import { getTempoAlignedFrame } from '@audio/features/tempoAlignedViewAdapter';
import { resolveFeatureTrackFromCache, sanitizeAnalysisProfileId } from '@audio/features/featureTrackIdentity';
import type {
    AudioFeatureDescriptor,
    AudioFeatureTrack,
    AudioSamplingOptions,
} from '@audio/features/audioFeatureTypes';
import type { AudioFeatureFrameSample } from '@state/selectors/audioFeatureSelectors';
import type { TempoAlignedAdapterDiagnostics } from '@audio/features/tempoAlignedViewAdapter';
import type { AudioTrack } from '@audio/audioTypes';
import type { TimelineTrack } from '@state/timelineStore';
import type { ChannelLayoutMeta } from '@audio/features/audioFeatureTypes';
import { getAudioClipsForTrack } from '@state/timeline/audioClips';
import { createTimingContext, secondsToTicks } from '@state/timelineTime';

type TimelineTrackEntry = TimelineTrack | AudioTrack;

type SamplingCache = Map<string, AudioFeatureFrameSample | null>;

const featureSampleCache = new WeakMap<AudioFeatureTrack, Map<string, SamplingCache>>();
const wideSampleCache = new WeakMap<AudioFeatureTrack, { key: string; sample: AudioFeatureFrameSample | null }>();
const tempoMapIds = new WeakMap<object, number>();
let nextTempoMapId = 1;
const MAX_FEATURE_CACHE_ENTRIES = 128;
//
const MAX_CACHED_SAMPLE_CHANNELS = 8;

export type ChannelSelector = number | string | { index?: number | null; alias?: string | null };

export interface ChannelSampleSelection {
    values: number[];
    channelIndex: number;
    channelCount: number;
    alias?: string | null;
    channelLayout?: ChannelLayoutMeta | null;
}

export function normalizeChannelSelectorInput(value: unknown): string | number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return Math.max(0, Math.floor(value));
    }
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!trimmed.length) {
            return null;
        }
        const numeric = Number(trimmed);
        if (Number.isFinite(numeric)) {
            return Math.max(0, Math.floor(numeric));
        }
        return trimmed;
    }
    return null;
}

function resolveSemanticChannelIndex(
    token: string,
    semantics: ChannelLayoutMeta['semantics'] | undefined,
    channelCount: number
): number | null {
    const normalized = token.trim().toLowerCase();
    if (!normalized.length) {
        return null;
    }
    switch (semantics) {
        case 'mono':
            return 0;
        case 'stereo':
            if (normalized === 'l' || normalized === 'left') {
                return 0;
            }
            if (normalized === 'r' || normalized === 'right') {
                return Math.min(1, Math.max(0, channelCount - 1));
            }
            break;
        case 'mid-side':
            if (normalized === 'mid') {
                return 0;
            }
            if (normalized === 'side') {
                return Math.min(1, Math.max(0, channelCount - 1));
            }
            break;
        default:
            break;
    }
    return null;
}

function resolveChannelIndex(
    selector: ChannelSelector | null | undefined,
    aliases: (string | null | undefined)[] | null | undefined,
    layout: ChannelLayoutMeta | null | undefined,
    channelCount: number
): number {
    if (selector != null) {
        if (typeof selector === 'number' && Number.isFinite(selector)) {
            const clamped = Math.max(0, Math.floor(selector));
            return Math.min(clamped, Math.max(0, channelCount - 1));
        }
        if (typeof selector === 'string') {
            const trimmed = selector.trim();
            if (trimmed.length) {
                const normalized = trimmed.toLowerCase();
                const aliasList = aliases?.map((alias) => alias?.toLowerCase?.() ?? '') ?? [];
                const aliasIndex = aliasList.findIndex((alias) => alias === normalized);
                if (aliasIndex >= 0) {
                    return Math.min(Math.max(aliasIndex, 0), Math.max(0, channelCount - 1));
                }
                const semanticIndex = resolveSemanticChannelIndex(normalized, layout?.semantics, channelCount);
                if (semanticIndex != null) {
                    return semanticIndex;
                }
                const numeric = Number(trimmed);
                if (Number.isFinite(numeric)) {
                    const clamped = Math.max(0, Math.floor(numeric));
                    return Math.min(clamped, Math.max(0, channelCount - 1));
                }
            }
        } else if (typeof selector === 'object') {
            const index = typeof selector.index === 'number' ? selector.index : undefined;
            if (index != null && Number.isFinite(index)) {
                const clamped = Math.max(0, Math.floor(index));
                return Math.min(clamped, Math.max(0, channelCount - 1));
            }
            const alias = typeof selector.alias === 'string' ? selector.alias.trim() : '';
            if (alias.length) {
                const normalized = alias.toLowerCase();
                const aliasList = aliases?.map((entry) => entry?.toLowerCase?.() ?? '') ?? [];
                const aliasIndex = aliasList.findIndex((entry) => entry === normalized);
                if (aliasIndex >= 0) {
                    return Math.min(Math.max(aliasIndex, 0), Math.max(0, channelCount - 1));
                }
                const semanticIndex = resolveSemanticChannelIndex(normalized, layout?.semantics, channelCount);
                if (semanticIndex != null) {
                    return semanticIndex;
                }
            }
        }
    }
    return 0;
}

export function selectChannelSample(
    sample: AudioFeatureFrameSample | null | undefined,
    selector?: ChannelSelector | null
): ChannelSampleSelection | null {
    if (!sample) {
        return null;
    }
    const aliasSource = sample.channelLayout?.aliases ?? null;
    const layout = sample.channelLayout ?? null;
    const fallbackChannels = Math.max(1, sample.channels || aliasSource?.length || 0);
    const materializedChannels =
        Array.isArray(sample.channelValues) && sample.channelValues.length > 0 ? sample.channelValues : null;
    const values = Array.isArray(sample.values) ? sample.values : [];
    // wide tracks materialize channels only when requested.
    const wideNumeric =
        sample.channels > 1 && sample.format !== 'waveform-minmax' && sample.format !== 'waveform-periodic';
    const channelValues =
        materializedChannels ??
        (wideNumeric ? Array.from({ length: sample.channels }, (_, index) => [values[index] ?? 0]) : [values]);
    const channelCount = channelValues.length || fallbackChannels;
    const index = resolveChannelIndex(selector ?? null, aliasSource, layout, channelCount);
    const resolvedIndex = Math.min(Math.max(index, 0), Math.max(0, channelCount - 1));
    const selectedValues = channelValues[resolvedIndex] ? [...channelValues[resolvedIndex]] : [];
    const alias = aliasSource && aliasSource[resolvedIndex] != null ? aliasSource[resolvedIndex] : null;

    return {
        values: selectedValues,
        channelIndex: resolvedIndex,
        channelCount,
        alias: alias ?? null,
        channelLayout: layout,
    };
}

export function resolveDescriptorProfileId(descriptor: AudioFeatureDescriptor | null | undefined): string | null {
    if (!descriptor) {
        return null;
    }
    return (
        sanitizeAnalysisProfileId(descriptor.analysisProfileId) ??
        sanitizeAnalysisProfileId(descriptor.requestedAnalysisProfileId) ??
        null
    );
}

export function resolveFeatureContext(
    trackId: string | null,
    featureKey: string | null,
    analysisProfileId?: string | null,
    state: TimelineState = useTimelineStore.getState()
) {
    if (!trackId || !featureKey) return null;
    const entry = state.tracks[trackId] as TimelineTrackEntry | undefined;
    if (!entry || entry.type !== 'audio') return null;
    const sourceIds = getAudioClipsForTrack(entry)
        .filter((clip) => clip.enabled !== false)
        .map((clip) => clip.sourceId);
    for (const sourceId of sourceIds) {
        const cache = state.audioFeatureCaches[sourceId];
        const { track: featureTrack } = resolveFeatureTrackFromCache(cache, featureKey, {
            analysisProfileId: sanitizeAnalysisProfileId(analysisProfileId),
        });
        if (featureTrack) return { state, track: entry, sourceId, cache, featureTrack } as const;
    }
    return null;
}

function buildSampleCacheKey(
    trackId: string,
    placementSignature: string,
    timingSignature: string,
    tick: number,
    descriptor: AudioFeatureDescriptor,
    analysisProfileId: string | null
): string {
    const featureKey = typeof descriptor.featureKey === 'string' ? descriptor.featureKey.trim() : '';
    const band = descriptor.bandIndex != null ? `b${descriptor.bandIndex}` : 'b*';
    const profileComponent = sanitizeAnalysisProfileId(analysisProfileId) ?? 'default';
    const overridesHash = descriptor.profileOverridesHash ?? null;
    const base = `track:${trackId}|placement:${placementSignature}|timing:${timingSignature}|tick:${tick}|feature:${featureKey || 'unknown'}|${band}`;
    const profilePart = `profile:${profileComponent}`;
    const overridesPart = overridesHash ? `|overrides:${overridesHash}` : '';
    return `${base}|${profilePart}${overridesPart}`;
}

function timingCacheSignature(state: TimelineState): string {
    const map = state.timeline.masterTempoMap;
    if (!map) return `bpm:${state.timeline.globalBpm || 120}|map:none`;
    let id = tempoMapIds.get(map);
    if (id == null) {
        id = nextTempoMapId++;
        tempoMapIds.set(map, id);
    }
    return `bpm:${state.timeline.globalBpm || 120}|map:${id}`;
}

function buildSamplingOptionsKey(options?: AudioSamplingOptions | null): string {
    if (!options) {
        return 'default';
    }
    const smoothing = Number.isFinite(options.smoothing) ? Math.max(0, Math.floor(options.smoothing ?? 0)) : 0;
    const interpolation = options.interpolation ?? 'linear';
    return `smooth:${smoothing}|interp:${interpolation}`;
}

function recordDiagnostics(diagnostics: TempoAlignedAdapterDiagnostics, trackId: string) {
    const state = useTimelineStore.getState();
    state.recordTempoAlignedDiagnostics?.(diagnostics.sourceId ?? trackId, diagnostics);
    if (diagnostics.fallbackReason) {
        state.recordHybridCacheFallback?.({
            trackId,
            sourceId: diagnostics.sourceId ?? trackId,
            featureKey: diagnostics.featureKey,
            reason: diagnostics.fallbackReason,
        });
    }
}

export function sampleFeatureFrame(
    trackId: string,
    descriptor: AudioFeatureDescriptor,
    targetTime: number,
    samplingOptions?: AudioSamplingOptions | null,
    snapshot?: TimelineState,
    snapshotPPQ = CANONICAL_PPQ
): AudioFeatureFrameSample | null {
    const state = snapshot ?? useTimelineStore.getState();
    const analysisProfileId = resolveDescriptorProfileId(descriptor);
    const context = resolveFeatureContext(trackId, descriptor.featureKey, analysisProfileId, state);
    if (!context) {
        return null;
    }
    const { featureTrack } = context;
    const timing = createTimingContext(
        state.timeline,
        snapshot ? snapshotPPQ : getSharedTimingManager().ticksPerQuarter
    );
    const tick = secondsToTicks(timing, Math.max(0, targetTime));
    const placementSignature = getAudioClipsForTrack(context.track)
        .map(
            (clip) =>
                `${clip.id}:${clip.sourceId}:${clip.offsetTicks}:${clip.sourceStartSeconds ?? ''}:${clip.sourceEndSeconds ?? ''}:${clip.enabled !== false}`
        )
        .join(',');
    const cacheKey = buildSampleCacheKey(
        trackId,
        placementSignature,
        timingCacheSignature(state),
        tick,
        descriptor,
        analysisProfileId
    );
    const cacheable = descriptor.bandIndex != null || featureTrack.channels <= MAX_CACHED_SAMPLE_CHANNELS;
    const samplingKey = buildSamplingOptionsKey(samplingOptions);
    const wideKey = `${cacheKey}|${samplingKey}`;
    const wideCached = cacheable ? undefined : wideSampleCache.get(featureTrack);
    if (wideCached?.key === wideKey) return wideCached.sample ?? null;
    let trackCache: Map<string, Map<string, AudioFeatureFrameSample | null>> | undefined;
    let samplingCache: Map<string, AudioFeatureFrameSample | null> | undefined;
    if (cacheable) {
        trackCache = featureSampleCache.get(featureTrack);
        if (!trackCache) {
            trackCache = new Map();
            featureSampleCache.set(featureTrack, trackCache);
        }
        samplingCache = trackCache.get(cacheKey);
        if (!samplingCache) {
            samplingCache = new Map();
            trackCache.set(cacheKey, samplingCache);
        }
        if (samplingCache.has(samplingKey)) {
            return samplingCache.get(samplingKey) ?? null;
        }
    }
    const { sample, diagnostics } = getTempoAlignedFrame(state, {
        ticksPerQuarter: snapshot ? snapshotPPQ : undefined,
        trackId,
        featureKey: descriptor.featureKey,
        tick,
        analysisProfileId,
        options: {
            bandIndex: descriptor.bandIndex ?? undefined,
            smoothing: samplingOptions?.smoothing ?? undefined,
            interpolation:
                samplingOptions?.interpolation === 'nearest'
                    ? 'hold'
                    : samplingOptions?.interpolation === 'cubic'
                      ? 'spline'
                      : samplingOptions?.interpolation,
        },
    });
    if (diagnostics && !snapshot) {
        recordDiagnostics(diagnostics, trackId);
    }
    const resolved = sample ?? null;
    if (!cacheable) {
        wideSampleCache.set(featureTrack, { key: wideKey, sample: resolved });
    }
    if (samplingCache && trackCache) {
        samplingCache.set(samplingKey, resolved);
        if (trackCache.size > MAX_FEATURE_CACHE_ENTRIES) {
            trackCache.clear();
            const nextSamplingCache = new Map<string, AudioFeatureFrameSample | null>();
            if (resolved !== undefined) {
                nextSamplingCache.set(samplingKey, resolved);
            }
            trackCache.set(cacheKey, nextSamplingCache);
        }
    }
    return resolved;
}
