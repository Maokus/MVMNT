import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ElementSchema } from '@mvmnt-app/plugin-sdk';
import { builtInCatalog } from '../catalog';
import { audioReactive } from '@core/scene/authoring/templates/audio-reactive';
import { basicShape } from '@core/scene/authoring/templates/basic-shape';
import { bundledImage } from '@core/scene/authoring/templates/bundled-image';
import { gridAtlas } from '@core/scene/authoring/templates/grid-atlas';
import { atlasImage } from '@core/scene/authoring/templates/image-atlas';
import { simpleImage } from '@core/scene/authoring/templates/image-simple';
import { midiNotes } from '@core/scene/authoring/templates/midi-notes';
import { minimal } from '@core/scene/authoring/templates/minimal';
import { textDisplay } from '@core/scene/authoring/templates/text-display';
import { sceneElementRegistry } from '@core/scene/registry';

describe('SDK 2 element migration inventory', () => {
    it('registers every shipped built-in through a canonical definition', () => {
        expect(builtInCatalog.map(({ definition }) => definition.kind)).toEqual(
            new Array(builtInCatalog.length).fill('mvmnt.plugin-element.v2')
        );
        expect(builtInCatalog.map(({ definition }) => definition.type)).toEqual(sceneElementRegistry.getBuiltInTypes());
    });

    it('keeps every authoring template on definition/context APIs only', () => {
        const templates = [
            audioReactive,
            basicShape,
            bundledImage,
            gridAtlas,
            atlasImage,
            simpleImage,
            midiNotes,
            minimal,
            textDisplay,
        ];
        expect(templates.every((definition) => definition.kind === 'mvmnt.plugin-element.v2')).toBe(true);

        for (const filename of [
            'audio-reactive.ts',
            'basic-shape.ts',
            'bundled-image.ts',
            'grid-atlas.ts',
            'image-atlas.ts',
            'image-simple.ts',
            'midi-notes.ts',
            'minimal.ts',
            'text-display.ts',
        ]) {
            const source = readFileSync(resolve(process.cwd(), 'src/core/scene/authoring/templates', filename), 'utf8');
            expect(source).not.toMatch(/\bSceneElement\b|\bgetRequiredPluginApi\b|\bgetPluginHostApi\b|\bprop\./);
        }
    });

    it('uses separate color and opacity properties for formerly alpha-enabled colors', () => {
        const expectedPairs: Record<string, Array<[string, string]>> = {
            background: [['color', 'opacity']],
            basicShapes: [
                ['color', 'opacity'],
                ['strokeColor', 'strokeOpacity'],
                ['shadowColor', 'shadowOpacity'],
            ],
            image: [
                ['borderColor', 'borderOpacity'],
                ['shadowColor', 'shadowOpacity'],
            ],
            progressDisplay: [
                ['barColor', 'barOpacity'],
                ['barBgColor', 'barBgOpacity'],
                ['borderColor', 'borderOpacity'],
                ['statsTextColor', 'statsTextOpacity'],
            ],
            textOverlay: [
                ['color', 'opacity'],
                ['strokeColor', 'strokeOpacity'],
                ['backgroundColor', 'backgroundOpacity'],
            ],
            timeDisplay: [
                ['color', 'opacity'],
                ['textSecondaryColor', 'textSecondaryOpacity'],
                ['backgroundColor', 'backgroundOpacity'],
            ],
            notesPlayedTracker: [
                ['color', 'opacity'],
                ['backgroundColor', 'backgroundOpacity'],
            ],
            notesPlayingDisplay: [
                ['gridStrokeColor', 'gridStrokeOpacity'],
                ['textColor', 'textOpacity'],
                ['gridFillColor', 'gridFillOpacity'],
                ['backgroundColor', 'backgroundOpacity'],
            ],
            ccMonitor: [
                ['knobTrackColor', 'knobTrackOpacity'],
                ['knobValueColor', 'knobValueOpacity'],
                ['opacityRectColor', 'opacityRectOpacity'],
                ['color', 'opacity'],
            ],
        };

        for (const { type, definition } of builtInCatalog) {
            const schema = definition.schema as ElementSchema;
            const properties = schema.tabs.flatMap((tab) => tab.groups.flatMap((group) => group.properties));
            expect(properties.map((property) => property.type)).not.toContain('colorAlpha');

            const propertiesByKey = new Map(properties.map((property) => [property.key, property]));
            for (const [colorKey, opacityKey] of expectedPairs[type] ?? []) {
                expect(propertiesByKey.get(colorKey)?.type, `${type}.${colorKey}`).toBe('color');
                expect(propertiesByKey.get(opacityKey), `${type}.${opacityKey}`).toMatchObject({
                    type: 'number',
                    min: 0,
                    max: 1,
                });
            }
        }
    });

    it('reuses static built-in content as fresh isolated render objects until the element changes', () => {
        const snapshot = (value: unknown): unknown => {
            if (Array.isArray(value)) return value.map(snapshot);
            if (value && typeof value === 'object') {
                return Object.fromEntries(
                    Object.keys(value).map((key) => [key, snapshot((value as Record<string, unknown>)[key])])
                );
            }
            return typeof value === 'function' ? '[function]' : value;
        };
        const element = sceneElementRegistry.createElement('basicShapes', {
            id: 'shape',
            shapeType: 'rectangle',
            rectWidth: 200,
            rectHeight: 100,
        })!;

        const first = element.buildRenderObjects({}, 0)[0];
        const second = element.buildRenderObjects({}, 5)[0];
        expect(second).not.toBe(first);
        expect(second.constructor).toBe(first.constructor);
        expect(snapshot(second)).toEqual(snapshot(first));
        expect((second as any).children).not.toBe((first as any).children);
        expect((second as any).children[0]).toBe((first as any).children[0]);
        expect(Object.isFrozen((second as any).children[0])).toBe(true);

        // Downstream frame mutations must not leak back into later cached frames.
        const firstSnapshot = snapshot(first);
        (second as any).setVisible(false);
        (second as any).children[0] = null;
        const third = element.buildRenderObjects({}, 7)[0];
        expect(snapshot(third)).toEqual(firstSnapshot);

        element.updateConfig({ rectWidth: 300 });
        const updated = element.buildRenderObjects({}, 5)[0];
        expect(updated.getVisualBounds()).not.toEqual(first.getVisualBounds());

        const animated = sceneElementRegistry.createElement('basicShapes', {
            id: 'animated-shape',
            shapeType: 'rectangle',
            rectWidth: { type: 'keyframes', channelId: 'missing-channel' },
        })!;
        const animatedFirst = animated.buildRenderObjects({}, 0)[0];
        const animatedSecond = animated.buildRenderObjects({}, 5)[0];
        expect(animatedSecond).not.toBe(animatedFirst);
    });

    it('renders timeline built-ins without relying on the public plugin global', () => {
        const previousMvmnt = (globalThis as any).MVMNT;
        (globalThis as any).MVMNT = undefined;
        try {
            const notesDisplay = sceneElementRegistry.createElement('notesPlayingDisplay', { id: 'notes' });
            const noteTracker = sceneElementRegistry.createElement('notesPlayedTracker', { id: 'tracker' });

            expect(notesDisplay).not.toBeNull();
            expect(noteTracker).not.toBeNull();
            expect(() => notesDisplay?.buildRenderObjects({}, 0)).not.toThrow();
            expect(() => noteTracker?.buildRenderObjects({}, 0)).not.toThrow();
        } finally {
            (globalThis as any).MVMNT = previousMvmnt;
        }
    });
});
