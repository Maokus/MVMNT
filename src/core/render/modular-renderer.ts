/* Minimal typing; refine in later iterations */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { PerspectiveCompositor } from './perspective-compositor';
import { PerspectiveElementRoot } from './render-objects/perspective-element-root';
import { renderResourceManager } from './render-resource-manager';

export interface RenderObject {
    render?: (ctx: CanvasRenderingContext2D, config: any, time: number) => void;
    fillColor?: string;
    getBounds?: () => { x: number; y: number; width: number; height: number } | undefined;
}

export class ModularRenderer {
    private readonly perspectiveCompositor = new PerspectiveCompositor();

    render(ctx: CanvasRenderingContext2D, renderObjects: RenderObject[], config: any, currentTime: number) {
        this.perspectiveCompositor.beginFrame();
        if (config.transparent) {
            this.clearCanvas(ctx, ctx.canvas.width, ctx.canvas.height, null);
        } else {
            const first = renderObjects[0];
            const hasExplicitBg =
                first && typeof first.fillColor !== 'undefined' && first.fillColor === config.backgroundColor;
            if (!renderObjects.length || !hasExplicitBg) {
                this.clearCanvas(ctx, ctx.canvas.width, ctx.canvas.height, config.backgroundColor);
            }
        }
        try {
            for (const ro of renderObjects) {
                try {
                    if (ro instanceof PerspectiveElementRoot) {
                        const rendered = ro.renderPerspective(this.perspectiveCompositor, ctx, config, currentTime);
                        if (!rendered) {
                            if (ro.warpInvalidReason) {
                                this.perspectiveCompositor.reportFallback(
                                    'invalid-warp',
                                    `Invalid perspective values were ignored (${ro.warpInvalidReason}).`
                                );
                            } else {
                                this.perspectiveCompositor.recordFallback();
                            }
                            ro.render(ctx, config, currentTime);
                        }
                    } else {
                        ro && ro.render && ro.render(ctx, config, currentTime);
                    }
                } catch (e) {
                    // Non-fatal render error
                }
            }
        } finally {
            this.perspectiveCompositor.endFrame();
        }
    }

    getPerspectiveDiagnostics() {
        return this.perspectiveCompositor.diagnostics.getSnapshot();
    }

    dispose(): void {
        this.perspectiveCompositor.dispose();
        renderResourceManager.clear();
    }

    clearCanvas(ctx: CanvasRenderingContext2D, width: number, height: number, backgroundColor: string | null) {
        // clear in device space so a scaled preview still covers the canvas.
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (backgroundColor == null) {
            ctx.clearRect(0, 0, width, height);
        } else {
            ctx.fillStyle = backgroundColor;
            ctx.fillRect(0, 0, width, height);
        }
        ctx.restore();
    }

    renderFrame(ctx: CanvasRenderingContext2D, renderObjects: RenderObject[], config: any, timestamp: number) {
        this.render(ctx, renderObjects, config, timestamp);
    }

    getFrameData(
        canvas: HTMLCanvasElement,
        renderObjects: RenderObject[],
        config: any,
        timestamp: number,
        outputFormat: 'imageData' | 'dataURL' | 'blob' = 'imageData'
    ): any {
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = canvas.width;
        tempCanvas.height = canvas.height;
        const tempCtx = tempCanvas.getContext('2d')!;
        this.render(tempCtx, renderObjects, { ...config, canvas: tempCanvas }, timestamp);
        switch (outputFormat) {
            case 'imageData':
                return tempCtx.getImageData(0, 0, tempCanvas.width, tempCanvas.height);
            case 'dataURL':
                return tempCanvas.toDataURL();
            case 'blob':
                return new Promise<Blob | null>((resolve) => tempCanvas.toBlob(resolve));
            default:
                return tempCtx.getImageData(0, 0, tempCanvas.width, tempCanvas.height);
        }
    }

    renderFrameSequence(
        canvas: HTMLCanvasElement,
        resolveRenderObjects: (time: number) => RenderObject[],
        config: any,
        startTime: number,
        endTime: number,
        frameRate: number
    ) {
        const frames: { time: number; dataURL: string }[] = [];
        const frameDuration = 1 / frameRate;
        for (let t = startTime; t <= endTime; t += frameDuration) {
            const frameCanvas = document.createElement('canvas');
            frameCanvas.width = canvas.width;
            frameCanvas.height = canvas.height;
            const frameCtx = frameCanvas.getContext('2d')!;
            const renderObjects = resolveRenderObjects(t);
            this.render(frameCtx, renderObjects, { ...config, canvas: frameCanvas }, t);
            frames.push({ time: t, dataURL: frameCanvas.toDataURL() });
        }
        return frames;
    }
}
