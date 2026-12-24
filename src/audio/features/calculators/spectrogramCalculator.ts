import type {
    AudioFeatureCalculator,
    AudioFeatureCalculatorContext,
    AudioFeatureTrack,
    AudioFeatureTempoProjection,
} from '../audioFeatureTypes';
import { createFftPlan, fftRadix2 } from '../fft';
import type { SerializedAudioFeatureTrack } from '../audioFeatureAnalysis';

const SPECTROGRAM_MIN_DECIBELS = -80;
const SPECTROGRAM_MAX_DECIBELS = 0;
const SPECTROGRAM_EPSILON = 1e-8;

function isPowerOfTwo(value: number): boolean {
    return Number.isInteger(value) && value >= 32 && (value & (value - 1)) === 0;
}

export interface SpectrogramCalculatorDependencies {
    createAnalysisYieldController: (signal?: AbortSignal) => () => Promise<void>;
    mixBufferToMono: (buffer: AudioBuffer, maybeYield?: () => Promise<void>) => Promise<Float32Array>;
    hannWindow: (length: number) => Float32Array;
    cloneTempoProjection: (projection: AudioFeatureTempoProjection, hopTicks: number) => AudioFeatureTempoProjection;
    serializeTrack: (track: AudioFeatureTrack) => SerializedAudioFeatureTrack;
    deserializeTrack: (payload: SerializedAudioFeatureTrack) => AudioFeatureTrack;
}

export function createSpectrogramCalculator({
    createAnalysisYieldController,
    mixBufferToMono,
    hannWindow,
    cloneTempoProjection,
    serializeTrack,
    deserializeTrack,
}: SpectrogramCalculatorDependencies): AudioFeatureCalculator {
    return {
        id: 'mvmnt.spectrogram',
        version: 4,
        featureKey: 'spectrogram',
        label: 'Spectrogram',
        async calculate(context: AudioFeatureCalculatorContext): Promise<AudioFeatureTrack> {
            const { audioBuffer, analysisParams, hopTicks, hopSeconds, frameCount, signal } = context;
            const maybeYield = createAnalysisYieldController(signal);
            const mono = await mixBufferToMono(audioBuffer, maybeYield);
            const { windowSize, hopSize } = analysisParams;
            const derivedFftSize = Math.pow(2, Math.ceil(Math.log2(Math.max(32, windowSize))));
            const requestedFftSize = analysisParams.fftSize;
            const fftSize =
                isPowerOfTwo(requestedFftSize ?? NaN) && requestedFftSize! >= windowSize
                    ? requestedFftSize!
                    : derivedFftSize;
            const binCount = Math.floor(fftSize / 2) + 1;
            const window = hannWindow(windowSize);
            //
            const output = new Uint8Array(frameCount * binCount);
            const decibelScale = 255 / (SPECTROGRAM_MAX_DECIBELS - SPECTROGRAM_MIN_DECIBELS);
            const sampleRate = audioBuffer.sampleRate || 44100;
            // Each FFT represents the entire window, so its timestamp belongs at the
            // window centre rather than its first sample. This keeps visual events
            // aligned with timeline beat markers and audio playback.
            const windowCenterSeconds = windowSize / (2 * sampleRate);
            const magnitudeScale = 2 / Math.max(1, windowSize);
            const binYieldInterval = Math.max(1, Math.floor(binCount / 8));
            const frameYieldInterval = Math.max(1, Math.floor(frameCount / 4));
            const fftPlan = createFftPlan(fftSize);
            const real = new Float32Array(fftSize);
            const imag = new Float32Array(fftSize);

            for (let frame = 0; frame < frameCount; frame++) {
                const start = frame * hopSize;
                real.fill(0);
                imag.fill(0);
                for (let n = 0; n < windowSize; n++) {
                    real[n] = (mono[start + n] ?? 0) * window[n];
                }
                fftRadix2(real, imag, fftPlan);
                for (let bin = 0; bin < binCount; bin++) {
                    const realValue = real[bin];
                    const imagValue = imag[bin];
                    const magnitude = Math.sqrt(realValue * realValue + imagValue * imagValue) * magnitudeScale;
                    const decibels = 20 * Math.log10(magnitude + SPECTROGRAM_EPSILON);
                    const clamped = Math.max(SPECTROGRAM_MIN_DECIBELS, Math.min(SPECTROGRAM_MAX_DECIBELS, decibels));
                    output[frame * binCount + bin] = Math.round((clamped - SPECTROGRAM_MIN_DECIBELS) * decibelScale);
                    if ((bin + 1) % binYieldInterval === 0) {
                        await maybeYield();
                    }
                }
                if ((frame + 1) % frameYieldInterval === 0) {
                    await maybeYield();
                }
                context.reportProgress?.(frame + 1, frameCount);
            }
            await maybeYield();

            const track: AudioFeatureTrack = {
                key: 'spectrogram',
                calculatorId: 'mvmnt.spectrogram',
                version: 4,
                frameCount,
                channels: binCount,
                hopTicks,
                hopSeconds,
                startTimeSeconds: windowCenterSeconds,
                tempoProjection: cloneTempoProjection(context.tempoProjection, hopTicks),
                format: 'uint8',
                data: output,
                metadata: {
                    fftSize,
                    hopSize,
                    sampleRate,
                    window: 'hann',
                    windowCenterSeconds,
                    minDecibels: SPECTROGRAM_MIN_DECIBELS,
                    maxDecibels: SPECTROGRAM_MAX_DECIBELS,
                },
                analysisParams: {
                    fftSize,
                    windowSize,
                    hopSize,
                    minDecibels: SPECTROGRAM_MIN_DECIBELS,
                    maxDecibels: SPECTROGRAM_MAX_DECIBELS,
                    window: 'hann',
                    windowCenterSeconds,
                },
                analysisProfileId: context.analysisProfileId,
                channelLayout: null,
            };

            return track;
        },
        serializeResult(track: AudioFeatureTrack) {
            return serializeTrack(track);
        },
        deserializeResult(payload: Record<string, unknown>) {
            const track = deserializeTrack(payload as SerializedAudioFeatureTrack);
            return track;
        },
    };
}
