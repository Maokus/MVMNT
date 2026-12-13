import { zipSync, strToU8, type ZippableFile } from 'fflate';
import { serializeStable } from './stable-stringify';

export interface PackageAsset {
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
}

export interface ScenePackageInput {
    envelope: unknown;
    iconBytes?: Uint8Array;
    audioAssets: Array<[string, PackageAsset]>;
    midiAssets: Array<[string, PackageAsset]>;
    fontAssets: Array<[string, PackageAsset]>;
    waveformAssets: Array<[string, PackageAsset]>;
    audioFeatureAssets: Array<[string, PackageAsset]>;
    pluginAssets: Array<[string, PackageAsset]>;
    visualAssets: Array<[string, PackageAsset]>;
}

/** large media payloads are usually already compressed or incompressible so i did this */
const LARGE_ASSET_BYTES = 8 * 1024 * 1024;

function packageFile(payload: PackageAsset): ZippableFile {
    return payload.bytes.byteLength >= LARGE_ASSET_BYTES ? [payload.bytes, { level: 0 }] : payload.bytes;
}

function addAssets(
    files: Record<string, ZippableFile>,
    assets: Array<[string, PackageAsset]>,
    pathFor: (id: string, payload: PackageAsset) => string
) {
    for (const [id, payload] of assets) files[pathFor(id, payload)] = packageFile(payload);
}

/** Pure, synchronous package builder. It is executed in a worker in production. */
export function buildScenePackage(input: ScenePackageInput): Uint8Array<ArrayBuffer> {
    const files: Record<string, ZippableFile> = { 'document.json': strToU8(serializeStable(input.envelope)) };
    files['Icon.icns'] = input.iconBytes ?? strToU8('icns', true);
    addAssets(files, input.audioAssets, (id, payload) => `assets/audio/${id}/${payload.filename || `${id}.bin`}`);
    addAssets(files, input.midiAssets, (id, payload) => `assets/midi/${id}/${payload.filename || 'source.mid'}`);
    addAssets(files, input.fontAssets, (id, payload) => `assets/fonts/${id}/${payload.filename || `${id}.bin`}`);
    addAssets(files, input.waveformAssets, (key, payload) => {
        const [id, ...rest] = key.split('/');
        return `assets/waveforms/${id}/${rest.join('/') || payload.filename || 'waveform.json'}`;
    });
    addAssets(files, input.audioFeatureAssets, (key, payload) => {
        const [id, ...rest] = key.split('/');
        return `assets/audio-features/${id}/${rest.join('/') || payload.filename || 'feature_caches.json'}`;
    });
    addAssets(files, input.pluginAssets, (id, payload) => `plugins/${payload.filename || `${id}.mvmnt-plugin`}`);
    addAssets(files, input.visualAssets, (id, payload) => `assets/visual/${id}/${payload.filename || `${id}.bin`}`);
    return zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer>;
}
