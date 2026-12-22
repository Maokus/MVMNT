import { afterEach, describe, expect, it } from 'vitest';
import { sceneElementRegistry } from '@core/scene/registry';
import { PerspectiveElementRoot } from '@core/render/render-objects/perspective-element-root';
import { createFlatSceneGraph } from '@state/scene-graph';
import { resolveSceneFrame } from '@state/scene/resolvedScene';
import { enableFeatureForSession } from '@utils/featureFlags';

function snapshot(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(snapshot);
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map((key) => [key, snapshot((value as Record<string, unknown>)[key])])
        );
    }
    return typeof value === 'function' ? '[function]' : value;
}

function createElements() {
    return {
        shape: sceneElementRegistry.createElement('basicShapes', {
            id: 'shape',
            shapeType: 'rectangle',
            rectWidth: 200,
            rectHeight: 100,
            color: '#4488ff',
        })!,
        text: sceneElementRegistry.createElement('textOverlay', {
            id: 'text',
            text: 'Random access',
            fontSize: 32,
            color: '#ffffff',
        })!,
    };
}

function createGraph() {
    const graph = createFlatSceneGraph(['shape', 'text']);
    const shapeNode = graph.nodesById['element:shape'];
    const textNode = graph.nodesById['element:text'];
    shapeNode.userNodeTransform.translationX = 120;
    textNode.userNodeTransform.translationY = -80;
    textNode.userNodeTransform.rotation = 0.2;
    return graph;
}

const config = {
    canvas: { width: 1920, height: 1080 },
    viewport: { width: 1280, height: 720 },
};

afterEach(() => enableFeatureForSession('elementPerspectiveWarp', false));

describe('static render-object cache random access', () => {
    it('matches a fresh evaluation after forward, backward, repeated, and shuffled requests', () => {
        const freshElements = createElements();
        const freshGraph = createGraph();
        const fresh = resolveSceneFrame({
            graph: freshGraph,
            time: 2,
            runtimeVersion: 1,
            config,
            getElement: (id) => freshElements[id as keyof typeof freshElements],
        });

        const elements = createElements();
        const graph = createGraph();
        const frameAt = (time: number) =>
            resolveSceneFrame({
                graph,
                time,
                runtimeVersion: 1,
                config,
                getElement: (id) => elements[id as keyof typeof elements],
            });
        frameAt(5);
        frameAt(0);
        frameAt(2);
        frameAt(2);
        const replayed = frameAt(2);

        expect(snapshot(replayed.renderObjects)).toEqual(snapshot(fresh.renderObjects));
        expect(snapshot(replayed.byElementId.get('shape')?.artworkBounds)).toEqual(
            snapshot(fresh.byElementId.get('shape')?.artworkBounds)
        );
    });

    it('does not leak frame mutations or blend mode into another frame', () => {
        enableFeatureForSession('elementPerspectiveWarp', true);
        const graph = createGraph();
        const shapeNode = graph.nodesById['element:shape'];
        if (shapeNode.kind !== 'element') throw new Error('Expected shape element node');
        const warpedElements = {
            ...createElements(),
            shape: sceneElementRegistry.createElement('basicShapes', {
                id: 'shape',
                shapeType: 'rectangle',
                rectWidth: 200,
                rectHeight: 100,
                warpEnabled: true,
                perspectiveRotationY: 20,
            })!,
        };
        const frameAt = (time: number) =>
            resolveSceneFrame({
                graph,
                time,
                runtimeVersion: 1,
                config,
                getElement: (id) => warpedElements[id as keyof typeof warpedElements],
            });

        shapeNode.outputBlendMode = 'multiply';
        const first = frameAt(0);
        const firstPayload = first.byElementId.get('shape')?.geometryPayload as PerspectiveElementRoot;
        expect(firstPayload).toBeInstanceOf(PerspectiveElementRoot);
        expect(firstPayload.outputBlendMode).toBe('multiply');

        shapeNode.outputBlendMode = 'source-over';
        const second = frameAt(1);
        const secondPayload = second.byElementId.get('shape')?.geometryPayload as PerspectiveElementRoot;
        expect(secondPayload).toBeInstanceOf(PerspectiveElementRoot);
        expect(secondPayload).not.toBe(firstPayload);
        expect(secondPayload.outputBlendMode).toBeNull();
        expect(firstPayload.outputBlendMode).toBe('multiply');

        firstPayload.setOpacity(0.1);
        const third = frameAt(2);
        expect((third.byElementId.get('shape')?.geometryPayload as PerspectiveElementRoot).opacity).toBe(1);
    });

    it('uses the current viewport for cached perspective content', () => {
        enableFeatureForSession('elementPerspectiveWarp', true);
        const element = sceneElementRegistry.createElement('basicShapes', {
            id: 'shape',
            shapeType: 'rectangle',
            rectWidth: 200,
            rectHeight: 100,
            warpEnabled: true,
            perspectiveRotationY: 20,
        })!;
        const first = element.buildRenderObjects(
            { canvas: { width: 800, height: 450 }, viewport: { width: 800, height: 450 } },
            0
        )[0] as PerspectiveElementRoot;
        const second = element.buildRenderObjects(
            { canvas: { width: 600, height: 900 }, viewport: { width: 600, height: 900 } },
            1
        )[0] as PerspectiveElementRoot;
        const fresh = sceneElementRegistry
            .createElement('basicShapes', {
                id: 'fresh',
                shapeType: 'rectangle',
                rectWidth: 200,
                rectHeight: 100,
                warpEnabled: true,
                perspectiveRotationY: 20,
            })!
            .buildRenderObjects(
                { canvas: { width: 600, height: 900 }, viewport: { width: 600, height: 900 } },
                0
            )[0] as PerspectiveElementRoot;

        expect(second).not.toBe(first);
        expect(second.perspectiveWarp).toEqual(fresh.perspectiveWarp);
        expect(second.perspectiveWarp).not.toEqual(first.perspectiveWarp);
    });

    it('applies anchor-point config without rebuilding cached static content', () => {
        const element = sceneElementRegistry.createElement('basicShapes', {
            id: 'shape',
            shapeType: 'rectangle',
            rectWidth: 200,
            rectHeight: 100,
        })!;
        const plain = element.buildRenderObjects({}, 0)[0] as any;
        const withAnchors = element.buildRenderObjects({ showAnchorPoints: true }, 1)[0] as any;
        const plainAgain = element.buildRenderObjects({ showAnchorPoints: false }, 2)[0] as any;

        expect(plain.anchorVisualizationData).toBeUndefined();
        expect(withAnchors.anchorVisualizationData).toBeDefined();
        expect(plainAgain.anchorVisualizationData).toBeUndefined();
    });
});
