import { describe, expect, it } from 'vitest';
import { getCanvasWorldPoint } from '../interaction';

describe('getCanvasWorldPoint', () => {
    it('maps a scaled preview backing store back into scene coordinates', () => {
        const canvas = {
            width: 687,
            height: 386,
            dataset: { stageWidth: '1920', stageHeight: '1080' },
            getBoundingClientRect: () => ({ left: 10, top: 20, width: 687, height: 386 }),
        } as unknown as HTMLCanvasElement;

        expect(getCanvasWorldPoint(canvas, 353.5, 213)).toEqual({ x: 960, y: 540 });
    });
});
