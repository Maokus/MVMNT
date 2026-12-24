import { describe, expect, it } from 'vitest';
import { elementPropertyTarget, nodePropertyTarget } from '@automation/types';
import { resolveMacroInput } from './macroInputOptions';

const elements = { first: { type: 'textOverlay' }, second: { type: 'textOverlay' } };

describe('macro input options', () => {
    it('inherits numeric settings across assignments to one property kind', () => {
        expect(
            resolveMacroInput(
                { type: 'number', options: {} },
                [elementPropertyTarget('first', 'opacity'), elementPropertyTarget('second', 'opacity')],
                elements
            ).options
        ).toMatchObject({ min: 0, max: 1, step: 0.01 });
    });

    it('keeps explicit settings and falls back to them for mixed or empty assignments', () => {
        const macro = { type: 'number' as const, options: { min: 0.2, step: 0.05 } };
        expect(resolveMacroInput(macro, [elementPropertyTarget('first', 'opacity')], elements).options).toMatchObject({
            min: 0.2,
            max: 1,
            step: 0.05,
        });
        expect(
            resolveMacroInput(
                macro,
                [elementPropertyTarget('first', 'opacity'), elementPropertyTarget('second', 'fontSize')],
                elements
            ).options
        ).toEqual(macro.options);
        expect(resolveMacroInput(macro, [], elements).options).toEqual(macro.options);
        expect(
            resolveMacroInput(
                macro,
                [elementPropertyTarget('first', 'opacity'), elementPropertyTarget('third', 'opacity')],
                { ...elements, third: { type: 'background' } }
            ).options
        ).toEqual(macro.options);
    });

    it('inherits choices and host-node numeric settings', () => {
        const choiceOptions = resolveMacroInput(
            { type: 'select', options: {} },
            [elementPropertyTarget('first', 'blendMode'), elementPropertyTarget('second', 'blendMode')],
            elements
        ).options;
        expect(choiceOptions.selectOptions).toContainEqual({ value: 'source-over', label: 'Normal' });
        expect(
            resolveMacroInput(
                { type: 'number', options: {} },
                [nodePropertyTarget('one', 'localOpacity'), nodePropertyTarget('two', 'localOpacity')],
                elements
            ).options
        ).toMatchObject({ min: 0, max: 1, step: 0.01 });
        expect(
            resolveMacroInput({ type: 'number', options: {} }, [nodePropertyTarget('one', 'rotation')], elements)
                .options.step
        ).toBeCloseTo(Math.PI / 180);
    });

    it('labels element angles already stored in degrees without adding a conversion', () => {
        const input = resolveMacroInput(
            { type: 'number', options: {} },
            [elementPropertyTarget('shape', 'startAngle')],
            { shape: { type: 'basicShapes' } }
        );
        expect(input.unit).toBe('°');
        expect(input.anglePresentation).toBeUndefined();
    });

    it('shares a degree display for macros assigned to both element skew and node rotation', () => {
        const input = resolveMacroInput(
            { type: 'number', options: {} },
            [elementPropertyTarget('first', 'elementSkewX'), nodePropertyTarget('one', 'rotation')],
            elements
        );
        expect(input.unit).toBe('°');
        expect(input.anglePresentation?.toDisplay(Math.PI / 4)).toBeCloseTo(45);
    });
});
