import type { ElementPropertyDefinition } from '@mvmnt-app/plugin-sdk';
import type { PropertyTarget } from '@automation/types';
import { descriptorForTarget, type PropertyPresentationCodec } from '@state/scene/propertyCatalog';
import type { Macro, MacroOptions } from '@state/scene/macros';

type ElementTypes = Readonly<Record<string, { type: string } | undefined>>;

export interface MacroInputConfig {
    options: MacroOptions;
    anglePresentation?: PropertyPresentationCodec;
    unit?: '°' | 'raw';
}

function inheritedOptions(
    definition: ElementPropertyDefinition,
    presentation: PropertyPresentationCodec
): MacroOptions {
    const options: MacroOptions = {};
    if (definition.type === 'number') {
        const numeric = (value: number, delta = false) => {
            const converted =
                delta && presentation.fromDisplayDelta
                    ? presentation.fromDisplayDelta(value)
                    : presentation.fromDisplay(value);
            return typeof converted === 'number' ? converted : value;
        };
        if (definition.min !== undefined) options.min = numeric(definition.min);
        if (definition.max !== undefined) options.max = numeric(definition.max);
        if (definition.step !== undefined) options.step = numeric(definition.step, true);
    }
    if (definition.type === 'select' && definition.options) {
        options.selectOptions = definition.options.map((entry) => ({ ...entry }));
    }
    if (definition.accept !== undefined) options.accept = definition.accept;
    if (definition.allowMultiple !== undefined) options.allowMultiple = definition.allowMultiple;
    if (definition.allowedTrackTypes) options.allowedTrackTypes = [...definition.allowedTrackTypes];
    if (definition.allowedAssetTypes) options.allowedAssetTypes = [...definition.allowedAssetTypes];
    return options;
}

export function resolveMacroInput(
    macro: Pick<Macro, 'type' | 'options'>,
    targets: readonly PropertyTarget[],
    elements: ElementTypes
): MacroInputConfig {
    const descriptors = targets.map((target) =>
        descriptorForTarget(target, target.owner.kind === 'element' ? elements[target.owner.id]?.type : undefined)
    );
    const first = descriptors[0];
    const config: MacroInputConfig = { options: macro.options };
    if (macro.type === 'number') {
        if (
            first?.presentation.unit === '°' &&
            descriptors.every((entry) => entry?.presentation === first.presentation)
        ) {
            config.anglePresentation = first.presentation;
            config.unit = '°';
        } else if (descriptors.some((entry) => entry?.presentation.unit === '°')) {
            // Mixed targets share one canonical value, which node rotation consumes in radians.
            config.unit = 'raw';
        } else if (
            first &&
            descriptors.every((entry) => entry?.definition.type === 'number' && entry.definition.label.includes('(°)'))
        ) {
            config.unit = '°';
        }
    }
    if (!first || descriptors.some((entry) => entry?.id !== first.id)) return config;
    const propertyType = first.definition.type === 'longString' ? 'string' : first.definition.type;
    if (macro.type !== propertyType && !(first.definition.type === 'file' && macro.type.startsWith('file-'))) {
        return config;
    }
    config.options = {
        ...inheritedOptions(first.definition, first.presentation),
        ...Object.fromEntries(Object.entries(macro.options).filter(([, value]) => value !== undefined)),
    };
    return config;
}
