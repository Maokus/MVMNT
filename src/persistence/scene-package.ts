import { unzipSync } from 'fflate';
import type { SceneExportEnvelope } from './export';
import { isZipBytes } from '../utils/importPayloadStorage';

export type SceneEnvelope = SceneExportEnvelope | Record<string, any>;

export interface ScenePackageContents {
    envelope: SceneEnvelope;
    audioPayloads: Map<string, Uint8Array>;
    midiPayloads: Map<string, Uint8Array>;
    fontPayloads: Map<string, Uint8Array>;
    visualPayloads: Map<string, Uint8Array>;
    waveformPayloads: Map<string, Map<string, Uint8Array>>;
    audioFeaturePayloads: Map<string, Map<string, Uint8Array>>;
    pluginPayloads: Map<string, Uint8Array>;
    warnings: { message: string }[];
}

export type ScenePackageErrorCode = 'ERR_PACKAGE_FORMAT' | 'ERR_ZIP_DOCUMENT' | 'ERR_JSON_PARSE';

export class ScenePackageError extends Error {
    public readonly code: ScenePackageErrorCode;

    constructor(code: ScenePackageErrorCode, message: string) {
        super(message);
        this.name = 'ScenePackageError';
        this.code = code;
    }
}

export function decodeSceneText(data: Uint8Array): string {
    return new TextDecoder().decode(data);
}

function collectScenePayloads(archive: Record<string, Uint8Array>): {
    audio: Map<string, Uint8Array>;
    midi: Map<string, Uint8Array>;
    fonts: Map<string, Uint8Array>;
    visual: Map<string, Uint8Array>;
    waveforms: Map<string, Map<string, Uint8Array>>;
    audioFeatures: Map<string, Map<string, Uint8Array>>;
    plugins: Map<string, Uint8Array>;
} {
    const audioPayloads = new Map<string, Uint8Array>();
    const midiPayloads = new Map<string, Uint8Array>();
    const fontPayloads = new Map<string, Uint8Array>();
    const visualPayloads = new Map<string, Uint8Array>();
    const waveformPayloads = new Map<string, Map<string, Uint8Array>>();
    const audioFeaturePayloads = new Map<string, Map<string, Uint8Array>>();
    const pluginPayloads = new Map<string, Uint8Array>();

    for (const path of Object.keys(archive)) {
        if (path.startsWith('assets/audio/')) {
            const parts = path.split('/');
            if (parts.length >= 3) {
                const assetId = parts[2];
                if (!audioPayloads.has(assetId)) {
                    audioPayloads.set(assetId, archive[path]);
                }
            }
        } else if (path.startsWith('assets/midi/')) {
            const parts = path.split('/');
            if (parts.length >= 3) {
                const assetId = parts[2];
                if (!midiPayloads.has(assetId)) {
                    midiPayloads.set(assetId, archive[path]);
                }
            }
        } else if (path.startsWith('assets/fonts/')) {
            const parts = path.split('/');
            if (parts.length >= 3) {
                const assetId = parts[2];
                // Schema v9 stores one payload per variant. Older packages have
                // one file directly below the asset directory.
                const variantId = parts.length >= 5 ? parts[3] : undefined;
                const key = variantId ? `${assetId}/${variantId}` : assetId;
                if (!fontPayloads.has(key)) {
                    fontPayloads.set(key, archive[path]);
                }
            }
        } else if (path.startsWith('assets/visual/')) {
            const parts = path.split('/');
            if (parts.length >= 3) {
                const assetId = parts[2];
                if (!visualPayloads.has(assetId)) {
                    visualPayloads.set(assetId, archive[path]);
                }
            }
        } else if (path.startsWith('assets/waveforms/')) {
            const parts = path.split('/');
            if (parts.length >= 4) {
                const assetId = parts[2];
                const filename = parts.slice(3).join('/');
                if (!waveformPayloads.has(assetId)) {
                    waveformPayloads.set(assetId, new Map());
                }
                const group = waveformPayloads.get(assetId)!;
                if (!group.has(filename)) {
                    group.set(filename, archive[path]);
                }
            }
        } else if (path.startsWith('assets/audio-features/')) {
            const parts = path.split('/');
            if (parts.length >= 4) {
                const assetId = parts[2];
                const filename = parts.slice(3).join('/');
                if (!audioFeaturePayloads.has(assetId)) {
                    audioFeaturePayloads.set(assetId, new Map());
                }
                const group = audioFeaturePayloads.get(assetId)!;
                if (!group.has(filename)) {
                    group.set(filename, archive[path]);
                }
            }
        } else if (path.startsWith('plugins/')) {
            const parts = path.split('/');
            if (parts.length >= 2) {
                const filename = parts.slice(1).join('/');
                const pluginId = filename.replace(/\.mvmnt-plugin$/i, '');
                if (!pluginPayloads.has(pluginId)) {
                    pluginPayloads.set(pluginId, archive[path]);
                }
            }
        }
    }

    return {
        audio: audioPayloads,
        midi: midiPayloads,
        fonts: fontPayloads,
        visual: visualPayloads,
        waveforms: waveformPayloads,
        audioFeatures: audioFeaturePayloads,
        plugins: pluginPayloads,
    };
}

function readSceneEnvelope(archive: Record<string, Uint8Array>): SceneEnvelope {
    const documentBytes = archive['document.json'];
    if (!documentBytes) {
        throw new ScenePackageError('ERR_ZIP_DOCUMENT', 'Scene package missing document.json');
    }

    try {
        return JSON.parse(decodeSceneText(documentBytes));
    } catch (error: any) {
        throw new ScenePackageError('ERR_JSON_PARSE', 'Invalid document.json: ' + error.message);
    }
}

export function parseScenePackage(bytes: Uint8Array): ScenePackageContents {
    if (!isZipBytes(bytes)) {
        throw new ScenePackageError('ERR_PACKAGE_FORMAT', 'Scene package must be a ZIP archive');
    }

    const archive = unzipSync(bytes);
    const envelope = readSceneEnvelope(archive);
    const payloads = collectScenePayloads(archive);
    return {
        envelope,
        audioPayloads: payloads.audio,
        midiPayloads: payloads.midi,
        fontPayloads: payloads.fonts,
        visualPayloads: payloads.visual,
        waveformPayloads: payloads.waveforms,
        audioFeaturePayloads: payloads.audioFeatures,
        pluginPayloads: payloads.plugins,
        warnings: [],
    };
}

export function extractSceneMetadataFromArtifact(
    data: Uint8Array
): { name?: string; author?: string; description?: string } | undefined {
    try {
        if (!isZipBytes(data)) return undefined;
        const envelope = readSceneEnvelope(unzipSync(data, { filter: (entry) => entry.name === 'document.json' }));
        const metadata = envelope?.metadata;
        if (!metadata || typeof metadata !== 'object') {
            return undefined;
        }
        return {
            name: typeof metadata.name === 'string' ? metadata.name : undefined,
            author: typeof metadata.author === 'string' ? metadata.author : undefined,
            description: typeof metadata.description === 'string' ? metadata.description : undefined,
        };
    } catch (error) {
        console.warn('[scene-package] Failed to extract metadata from artifact', error);
        return undefined;
    }
}
