import { RenderObject } from '@core/render/render-objects';

function freezeValue(value: unknown, seen: WeakSet<object>): void {
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
        for (const item of value) freezeValue(item, seen);
        Object.freeze(value);
        return;
    }
    for (const key of Object.keys(value)) {
        freezeValue((value as Record<string, unknown>)[key], seen);
    }
    Object.freeze(value);
}

/**
 * Makes a cached static render-object template deeply immutable so frames can
 * share its leaf objects without sharing mutable state.
 */
export function freezeRenderObjectTree<T extends RenderObject>(source: T): T {
    freezeValue(source, new WeakSet());
    return source;
}
