import { describe, expect, it } from 'vitest';
import { applyOpacity } from '../color';

describe('applyOpacity', () => {
    it('replaces embedded alpha and reuses cached conversions', () => {
        expect(applyOpacity('#336699', 0.5)).toBe('#33669980');
        expect(applyOpacity('#336699FF', 0.25)).toBe('#33669940');
        expect(applyOpacity('#369', 1)).toBe('#336699FF');
        expect(applyOpacity('#336699', 0.5)).toBe('#33669980');
    });
});
