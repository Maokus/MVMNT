import type { AudioFeatureTrack } from './audioFeatureTypes';
import { parseFeatureTrackKey } from './featureTrackIdentity';

function metadataNumber(track: AudioFeatureTrack, key: string): number | undefined {
    const metadata = Number(track.metadata?.[key]);
    if (Number.isFinite(metadata)) return metadata;
    const analysis = Number(track.analysisParams?.[key]);
    return Number.isFinite(analysis) ? analysis : undefined;
}

/** decode a stored sample back to its calculator value. */
export function readFeatureTrackValue(track: AudioFeatureTrack, raw: number): number {
    if (track.format === 'uint8') {
        const min = metadataNumber(track, 'minDecibels');
        const max = metadataNumber(track, 'maxDecibels');
        if (min !== undefined && max !== undefined && max > min) {
            return min + (raw / 255) * (max - min);
        }
        return raw / 255;
    }
    if (track.format === 'int16') return raw / 32768;
    return raw;
}

/** quantize spectrogram decibels to 8-bit; error stays under one colour step and memory drops 4x. */
export function quantizeSpectrogramTrack(track: AudioFeatureTrack): AudioFeatureTrack {
    if (track.format !== 'float32' || !(track.data instanceof Float32Array)) return track;
    const { featureKey } = parseFeatureTrackKey(track.key);
    if (featureKey !== 'spectrogram' && track.calculatorId !== 'mvmnt.spectrogram') return track;
    const min = metadataNumber(track, 'minDecibels');
    const max = metadataNumber(track, 'maxDecibels');
    if (min === undefined || max === undefined || max <= min) return track;

    const source = track.data;
    const target = new Uint8Array(source.length);
    const scale = 255 / (max - min);
    for (let index = 0; index < source.length; index += 1) {
        target[index] = Math.max(0, Math.min(255, Math.round((source[index]! - min) * scale)));
    }
    return { ...track, format: 'uint8', data: target };
}
