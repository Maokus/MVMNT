// Enhanced Base BoundSceneElement class with Property Binding System
import { EnhancedConfigSchema, PropertyDefinition } from '@core/scene/runtime/schema';
import type { SceneElementInstance } from './types';
import { prop } from '@core/scene/runtime/schema-builders';
import { getSceneElementPluginId } from '@core/scene/registry/plugin-id-resolver';
import { EmptyRenderObject, PerspectiveElementRoot, RenderObject } from '@core/render/render-objects';
import {
    createPerspectiveCameraWarp,
    IDENTITY_PERSPECTIVE_WARP,
    type PerspectiveCameraProjection,
    type PerspectiveWarp,
} from '@math/perspective-warp';
import {
    PropertyBinding,
    ConstantBinding,
    MacroBinding,
    PropertyBindingUtils,
    PropertyBindingData,
    BindingType,
    type PropertyBindingContext,
} from '@bindings/property-bindings';
import { subscribeToMacroEvents, type MacroEvent } from '@state/scene/macroSyncService';
import { clearFeatureData } from '@audio/features/sceneApi';
import { getFeatureSubscriptionController } from '@audio/features/featureSubscriptionController';
import { getFeatureRequirements } from '../../../audio/audioElementMetadata';
import { debugLog } from '@utils/debug-log';
import { isTestEnvironment } from '@utils/env';
import { withRenderSafety, limitRenderObjects, DEFAULT_SAFETY_CONFIG } from '@core/scene/plugins/plugin-safety';
import { loadBundledAssetForElement } from '@core/scene/plugins/bundled-asset-registry';
import { BundledSprite, BundledSparrowHandle, BundledGridAtlasHandle } from '@core/resources/bundled-sprite';
import type { AtlasLayout } from '@core/resources/visual-source-descriptor';
import { VisualResourceHandle } from '@core/resources/visual-resource-handle';
import { useVisualAssetRegistryStore } from '@state/visualAssetRegistryStore';
import { isFeatureEnabled } from '@utils/featureFlags';
import { PERSPECTIVE_WARP_BINDING_DEFAULTS } from '@core/scene/perspective-bindings';
import { calculateElementBounds } from './element-bounds';
import { freezeRenderObjectTree } from './render-object-freeze';
import { ManagedElementResources } from './managed-element-resources';
import {
    getRuntimePropertyDescriptors,
    type PropertyDescriptor,
    type PropertyDescriptorMap,
    type PropertySnapshot,
    type PropertyTransform,
} from './property-runtime';
export { PERSPECTIVE_WARP_BINDING_DEFAULTS } from '@core/scene/perspective-bindings';
export { asBoolean, asNumber, asString, asTrimmedString } from './property-transforms';
export type {
    PropertyDescriptor,
    PropertyDescriptorMap,
    PropertySnapshot,
    PropertyTransform,
} from './property-runtime';

const _schemaIndex = new WeakMap<Function, Map<string, PropertyDefinition>>();

function getSchemaIndex(ctor: any): Map<string, PropertyDefinition> {
    if (!_schemaIndex.has(ctor)) {
        const map = new Map<string, PropertyDefinition>();
        const schema = ctor.getConfigSchema?.() as EnhancedConfigSchema | undefined;
        for (const tab of schema?.tabs ?? [])
            for (const group of tab.groups ?? [])
                for (const p of (group.properties ?? []) as PropertyDefinition[]) if (p?.key) map.set(p.key, p);
        _schemaIndex.set(ctor, map);
    }
    return _schemaIndex.get(ctor)!;
}

export class BoundSceneElement implements SceneElementInstance {
    public type: string;
    public id: string | null;

    // Property bindings - these replace direct property storage
    protected bindings: Map<string, PropertyBinding> = new Map();

    // Cache for frequently accessed values
    private _cachedValues: Map<string, any> = new Map();
    private _cacheValid: Map<string, boolean> = new Map();
    // Cache for computed scene element bounds (per target time bucket and mode)
    private _boundsCache: Map<string, { x: number; y: number; width: number; height: number }> = new Map();
    private _boundsDirty: boolean = true;
    private _staticContentCache: {
        childRenderObjects: RenderObject[];
        layoutBounds: { x: number; y: number; width: number; height: number };
        visualBounds: { x: number; y: number; width: number; height: number };
        usePerspective: boolean;
        perspectiveProjection: PerspectiveCameraProjection | null;
        perspectivePivotLinked: boolean;
        skewX: number;
        skewY: number;
        visible: boolean;
        contentAnchorX: number;
        contentAnchorY: number;
    } | null = null;

    private _macroUnsubscribe?: () => void;
    private _renderContext: PropertyBindingContext | null = null;
    private _keyframeBoundKeys: Set<string> = new Set();
    /** Handles/sprites registered via factory methods; destroyed automatically in dispose(). */
    private readonly _managedResources = new ManagedElementResources();

    constructor(type: string, id: string | null = null, config: { [key: string]: any } = {}) {
        this.type = type;
        this.id = id;

        // Initialize default bindings from schema
        this._initializeDefaultBindings();

        // Apply configuration, converting values to bindings
        this._applyConfig(config);

        // Set up macro change listener to invalidate cache
        this._setupMacroListener();

        this._subscribeToRequiredFeatures();
    }

    /**
     * Set up listener for macro changes to invalidate cache
     */
    private _setupMacroListener(): void {
        this._macroUnsubscribe = subscribeToMacroEvents((event: MacroEvent) => {
            let requiresFeatureResubscribe = false;
            let propertiesInvalidated = false;
            if (event.type === 'macroValueChanged') {
                this.bindings.forEach((binding, key) => {
                    if (binding instanceof MacroBinding && binding.getMacroId() === event.macroId) {
                        this._cacheValid.set(key, false);
                        propertiesInvalidated = true;
                        this._invalidateBoundsCache();
                        if (this._isTrackRefProperty(key)) {
                            requiresFeatureResubscribe = true;
                        }
                    }
                });
            } else if (event.type === 'macroDeleted') {
                this.bindings.forEach((binding, key) => {
                    if (binding instanceof MacroBinding && binding.getMacroId() === event.macroId) {
                        const currentValue = binding.getValue();
                        this.bindings.set(key, new ConstantBinding(currentValue));
                        this._cacheValid.set(key, false);
                        propertiesInvalidated = true;
                        this._invalidateBoundsCache();
                        if (this._isTrackRefProperty(key)) {
                            requiresFeatureResubscribe = true;
                        }
                    }
                });
            } else if (event.type === 'macrosImported') {
                // Imported snapshots may replace macro objects entirely; drop caches for macro-bound props.
                const trackRefKeys = this._findTrackRefKeys();
                this.bindings.forEach((binding, key) => {
                    if (binding instanceof MacroBinding) {
                        this._cacheValid.set(key, false);
                        propertiesInvalidated = true;
                    }
                });
                this._invalidateBoundsCache();
                if (trackRefKeys.some((key) => this.bindings.get(key) instanceof MacroBinding)) {
                    requiresFeatureResubscribe = true;
                }
            }

            if (requiresFeatureResubscribe) {
                this._subscribeToRequiredFeatures();
            }
            if (propertiesInvalidated) this.onPropertyBindingsInvalidated();
        });
    }

    /** Called when effective macro-backed props may have changed. */
    protected onPropertyBindingsInvalidated(): void {}

    protected onPropertyChanged(key: string, oldValue: unknown, newValue: unknown): void {
        if (oldValue !== newValue && this._isTrackRefProperty(key)) {
            this._subscribeToRequiredFeatures();
        }
    }

    private _isTrackRefProperty(key: string): boolean {
        const def = getSchemaIndex(this.constructor).get(key);
        return def ? def.type === 'timelineTrackRef' : key === 'audioTrackId';
    }

    private _findTrackRefKeys(): string[] {
        const keys: string[] = [];
        for (const [key, def] of getSchemaIndex(this.constructor)) {
            if (def.type === 'timelineTrackRef') {
                keys.push(key);
            }
        }
        return keys.length > 0 ? keys : ['audioTrackId'];
    }

    protected _subscribeToRequiredFeatures(): void {
        const requirements = getFeatureRequirements(this.type);
        const trackRefKeys = this._findTrackRefKeys();
        let rawTrack: string | null = null;
        for (const key of trackRefKeys) {
            if (this.bindings.get(key)) {
                const value = this.getProperty<string>(key);
                if (value) {
                    rawTrack = value;
                    break;
                }
            }
        }
        const controller = getFeatureSubscriptionController(this);
        controller.setStaticRequirements(requirements);
        controller.updateTrack(rawTrack);
    }

    /**
     * Lifecycle hook for subclasses to release resources.
     * The base implementation clears any lazily managed audio feature intents.
     */
    protected onDestroy(): void {
        clearFeatureData(this);
    }

    /**
     * Load a bundled asset from this plugin's assets/ directory.
     * Works in both dev mode (via the Vite dev server) and production (via the ZIP bundle).
     * Returns a URL string that can be used as an <img> src or similar.
     */
    protected loadBundledAsset(assetPath: string): Promise<string> {
        return loadBundledAssetForElement(this.type, assetPath);
    }

    /**
     * Create a managed handle for a bundled image asset.
     * Call `handle.get()` each frame to receive `{ resource, status }` ready for
     * `VisualMedia.setResource()`. Call `handle.destroy()` in `onDestroy()`.
     */
    protected bundledImage(filename: string): BundledSprite {
        const sprite = new BundledSprite(filename, (f) => this._makeBundledLoader(f));
        return this._managedResources.track(sprite);
    }

    /**
     * Create a managed bundled-sprite helper for a plugin image asset.
     * Call `sprite.build(x, y, w, h)` each frame to get a ready `VisualMedia`
     * render object. Call `sprite.destroy()` in `onDestroy()`.
     */
    protected bundledSprite(filename: string): BundledSprite {
        const sprite = new BundledSprite(filename, (f) => this._makeBundledLoader(f));
        return this._managedResources.track(sprite);
    }

    /**
     * Create a managed handle for a bundled Sparrow atlas (paired PNG + XML).
     * Call `handle.get()` each frame to receive `{ resource, status }` ready for
     * `VisualMedia.setResource()`. The atlas is automatically registered in the
     * visual asset registry so it appears in the Asset Manager.
     * Call `handle.destroy()` in `onDestroy()`.
     */
    protected bundledSparrow(pngFilename: string, xmlFilename: string, defaultFps?: number): BundledSparrowHandle {
        const handle = new BundledSparrowHandle(
            pngFilename,
            xmlFilename,
            (f) => this.loadBundledAsset(f),
            (pngUrl, xmlUrl) => {
                const registryId = `${this.type}:${pngFilename}`;
                const basename = pngFilename.split('/').pop() ?? pngFilename;
                const displayName = basename.replace(/\.[^.]+$/, '');
                useVisualAssetRegistryStore.getState().addPluginSparrowEntry(registryId, displayName, pngUrl, xmlUrl);
            },
            defaultFps
        );
        return this._managedResources.track(handle);
    }

    /**
     * Create a managed handle for a bundled grid-atlas spritesheet.
     *
     * The sheet is divided into a uniform grid described by `layout`. Call
     * `handle.get()` each frame to receive `{ resource, status }` ready for
     * `VisualMedia.setResource()`. Use `setAnimation(null)` and `setLocalTime(N)`
     * to freeze on a specific frame index N (with `frameDurationMs: 1000` in
     * the layout, localTimeSec N maps directly to frame N).
     *
     * The handle is automatically destroyed when the element is disposed.
     *
     * @example
     * private readonly _holds = this.bundledGridAtlas(
     *   'hold_assets.png',
     *   { columns: 4, rows: 2, frameDurationMs: 1000 }
     * );
     */
    protected bundledGridAtlas(filename: string, layout: AtlasLayout): BundledGridAtlasHandle {
        const handle = new BundledGridAtlasHandle(filename, layout, (f) => this.loadBundledAsset(f));
        return this._managedResources.track(handle);
    }

    /**
     * Create a `VisualResourceHandle` that is automatically destroyed when this
     * element is disposed. Use instead of `new VisualResourceHandle()` so you
     * don't need a manual `handle.destroy()` call in `onDestroy()`.
     *
     * @example
     * private readonly _handle = this.visualHandle();
     */
    protected visualHandle(): VisualResourceHandle {
        const handle = new VisualResourceHandle();
        return this._managedResources.track(handle);
    }

    private async _makeBundledLoader(filename: string): Promise<string> {
        const url = await this.loadBundledAsset(filename);
        const registryId = `${this.type}:${filename}`;
        const basename = filename.split('/').pop() ?? filename;
        const displayName = basename.replace(/\.[^.]+$/, '');
        const type = /\.gif$/i.test(filename) ? ('gif' as const) : ('image' as const);
        useVisualAssetRegistryStore.getState().addPluginEntry(registryId, displayName, url, type);
        return url;
    }

    /**
     * Dispose element resources and detach listeners
     */
    dispose(): void {
        this.onDestroy();
        this._managedResources?.dispose();
        if (this._macroUnsubscribe) {
            this._macroUnsubscribe();
            this._macroUnsubscribe = undefined;
        }
    }

    /**
     * Initialize default bindings from the element's config schema
     */
    private _initializeDefaultBindings(): void {
        const schema: EnhancedConfigSchema = (this.constructor as any).getConfigSchema();
        if (schema && schema.tabs) {
            for (const group of schema.tabs.flatMap((t) => t.groups)) {
                for (const prop of group.properties as PropertyDefinition[]) {
                    if (prop && prop.key && prop.default !== undefined && prop.key !== 'id' && prop.key !== 'type') {
                        this.bindings.set(prop.key, new ConstantBinding(prop.default));
                    }
                }
            }
        }

        // Set default bindings for base properties
        this.bindings.set('visible', new ConstantBinding(true));
        this.bindings.set('elementSkewX', new ConstantBinding(0));
        this.bindings.set('elementSkewY', new ConstantBinding(0));
        for (const [key, value] of Object.entries(PERSPECTIVE_WARP_BINDING_DEFAULTS)) {
            this.bindings.set(key, new ConstantBinding(value));
        }
    }

    /**
     * Get a property value through its binding
     */
    protected getProperty<T>(key: string): T {
        // Check cache first
        if (this._cacheValid.get(key)) {
            return this._cachedValues.get(key);
        }

        const binding = this.bindings.get(key);
        if (!binding) {
            if (!isTestEnvironment()) {
                console.warn(`No binding found for property '${key}' in element ${this.id}`);
            }
            return undefined as T;
        }

        const context = this._renderContext;
        let value =
            context && typeof binding.getValueWithContext === 'function'
                ? binding.getValueWithContext(context)
                : binding.getValue();

        // Cache the value
        this._cachedValues.set(key, value);
        this._cacheValid.set(key, true);
        // Property read doesn't affect bounds cache

        return value;
    }

    /** Resolve a property at a specific timeline time without changing render state or caches. */
    protected getPropertyAtTime<T>(key: string, targetTime: number): T {
        const binding = this.bindings.get(key);
        if (!binding) return undefined as T;
        return typeof binding.getValueWithContext === 'function'
            ? binding.getValueWithContext({
                  targetTime,
                  sceneConfig: this._renderContext?.sceneConfig ?? {},
              })
            : binding.getValue();
    }

    protected getProps<TDescriptors extends PropertyDescriptorMap<this>>(
        descriptors: TDescriptors
    ): PropertySnapshot<TDescriptors, this> {
        const resolved = {} as PropertySnapshot<TDescriptors, this>;

        for (const key of Object.keys(descriptors) as Array<keyof TDescriptors>) {
            const descriptor = descriptors[key];
            const raw = this.getProperty(key as string);
            const transform = descriptor?.transform as PropertyTransform<unknown, this> | undefined;
            const transformed = transform ? transform(raw, this) : raw;
            const finalValue =
                transformed !== undefined && transformed !== null ? transformed : descriptor?.defaultValue;

            resolved[key] = finalValue as PropertySnapshot<TDescriptors, this>[typeof key];
        }

        return resolved;
    }

    protected getSchemaProps<TAdditional extends PropertyDescriptorMap<this>>(
        additionalDescriptors?: TAdditional
    ): PropertySnapshot<PropertyDescriptorMap<this> & TAdditional, this> {
        const ctor = this.constructor as typeof BoundSceneElement;
        const typedBase = getRuntimePropertyDescriptors<this>(ctor);
        if (!additionalDescriptors || Object.keys(additionalDescriptors).length === 0) {
            const baseOnly = this.getProps(typedBase as PropertyDescriptorMap<this>);
            return baseOnly as PropertySnapshot<PropertyDescriptorMap<this> & TAdditional, this>;
        }

        const merged = {
            ...(typedBase as Record<string, PropertyDescriptor<any, this>>),
            ...(additionalDescriptors as Record<string, PropertyDescriptor<any, this>>),
        } as PropertyDescriptorMap<this> & TAdditional;

        return this.getProps(merged);
    }

    /**
     * Set a property value through its binding
     */
    protected setProperty<T>(key: string, value: T): void {
        let oldValue: unknown = undefined;
        const existingBinding = this.bindings.get(key);
        if (existingBinding) {
            try {
                oldValue = this.getProperty(key);
            } catch (error) {
                oldValue = undefined;
            }
        }

        if (!existingBinding) {
            // Create a new constant binding
            this.bindings.set(key, new ConstantBinding(value));
        } else {
            existingBinding.setValue(value);
        }

        // Invalidate cache
        this._cacheValid.set(key, false);
        this._invalidateBoundsCache();

        let newValue: unknown = undefined;
        const updatedBinding = this.bindings.get(key);
        if (updatedBinding) {
            try {
                newValue = this.getProperty(key);
            } catch (error) {
                newValue = undefined;
            }
        }

        if (oldValue !== newValue) {
            this.onPropertyChanged(key, oldValue, newValue);
        }
    }

    /**
     * Bind a property to a macro
     */
    bindToMacro(propertyKey: string, macroId: string): void {
        this.bindings.set(propertyKey, new MacroBinding(macroId));
        this._cacheValid.set(propertyKey, false);
        this._invalidateBoundsCache();
    }

    /**
     * Convert a property to a constant binding
     */
    unbindFromMacro(propertyKey: string): void {
        const binding = this.bindings.get(propertyKey);
        if (binding instanceof MacroBinding) {
            // Get the current value and make it constant
            const currentValue = binding.getValue();
            this.bindings.set(propertyKey, new ConstantBinding(currentValue));
            this._cacheValid.set(propertyKey, false);
            this._invalidateBoundsCache();
        }
    }

    /**
     * Get property binding for inspection
     */
    getBinding(propertyKey: string): PropertyBinding | undefined {
        return this.bindings.get(propertyKey);
    }

    /**
     * Set property binding directly
     */
    setBinding(propertyKey: string, binding: PropertyBinding): void {
        this.bindings.set(propertyKey, binding);
        this._cacheValid.set(propertyKey, false);
        this._invalidateBoundsCache();
    }

    /**
     * Check if a property is bound to a specific macro
     */
    isBoundToMacro(propertyKey: string, macroId: string): boolean {
        const binding = this.bindings.get(propertyKey);
        return PropertyBindingUtils.isBoundToMacro(binding, macroId);
    }

    /**
     * Get all properties that are bound to macros
     */
    getMacroBoundProperties(): { [propertyKey: string]: string } {
        const result: { [propertyKey: string]: string } = {};
        this.bindings.forEach((binding, key) => {
            if (binding instanceof MacroBinding) {
                result[key] = binding.getMacroId();
            }
        });
        return result;
    }

    /**
     * Search through bindings for bindings of a certain type
     * @param bindingType - The type of binding to search for ('macro' | 'constant')
     * @returns Array of objects containing property path and binding details
     */
    getBindingsByType(bindingType: BindingType): Array<{ propertyPath: string; binding: PropertyBinding }> {
        const result: Array<{ propertyPath: string; binding: PropertyBinding }> = [];
        this.bindings.forEach((binding, propertyPath) => {
            if (binding.type === bindingType) {
                result.push({ propertyPath, binding });
            }
        });
        return result;
    }

    /**
     * Get all macro bindings for a specific macro
     * @param macroId - The ID of the macro to search for
     * @returns Array of property paths that are bound to this macro
     */
    getMacroBindingsForMacro(macroId: string): string[] {
        const result: string[] = [];
        this.bindings.forEach((binding, propertyPath) => {
            if (binding instanceof MacroBinding && binding.getMacroId() === macroId) {
                result.push(propertyPath);
            }
        });
        return result;
    }

    // Property getters using the binding system
    get visible(): boolean {
        return this.getProperty('visible');
    }
    get elementSkewX(): number {
        return this.getProperty('elementSkewX');
    }
    get elementSkewY(): number {
        return this.getProperty('elementSkewY');
    }

    get perspectiveWarp(): PerspectiveWarp {
        return createPerspectiveCameraWarp(
            { x: 0, y: 0, width: 1, height: 1 },
            { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
            { width: 1, height: 1 },
            this.perspectiveProjection
        ).warp;
    }

    get perspectiveProjection(): PerspectiveCameraProjection {
        return {
            rotationX: this.getProperty('perspectiveRotationX'),
            rotationY: this.getProperty('perspectiveRotationY'),
            strength: this.getProperty('perspectiveStrength'),
            pivotX: this.getProperty('perspectivePivotX'),
            pivotY: this.getProperty('perspectivePivotY'),
            vanishingPointX: this.getProperty('perspectiveVanishingPointX'),
            vanishingPointY: this.getProperty('perspectiveVanishingPointY'),
        };
    }

    /**
     * Template method for building RenderObjects with automatic transform application
     * Child classes should override _buildRenderObjects instead
     */
    buildRenderObjects(config: any, targetTime: number): RenderObject[] {
        if (this._staticContentCache) {
            return [this._materializeStaticContent(config)];
        }

        // Set render context and invalidate keyframe caches BEFORE any property reads
        // so that time-dependent bindings evaluate at the correct targetTime.
        this._renderContext = { targetTime, sceneConfig: config };

        // Invalidate cache for keyframe-bound properties each frame (values are time-dependent)
        for (const key of this._keyframeBoundKeys) {
            this._cacheValid.set(key, false);
        }

        if (!this.visible) {
            this._renderContext = null;
            return [];
        }

        const pluginId = getSceneElementPluginId(this.type);

        let childRenderObjects: RenderObject[];

        if (pluginId) {
            // This is a plugin element - apply safety controls
            const result = withRenderSafety(() => this._buildRenderObjects(config, targetTime), DEFAULT_SAFETY_CONFIG, {
                pluginId,
                elementType: this.type,
            });

            if (result === null) {
                // Render failed or timed out
                this._renderContext = null;
                return [];
            }

            // Limit render object count
            childRenderObjects = limitRenderObjects(result, DEFAULT_SAFETY_CONFIG, {
                pluginId,
                elementType: this.type,
            });
        } else {
            // Built-in element - no safety wrapper needed
            childRenderObjects = this._buildRenderObjects(config, targetTime);
        }

        if (childRenderObjects.length === 0) {
            this._renderContext = null;
            return [];
        }

        // Calculate the layout and visual bounding boxes and anchor point for transformation
        const layoutBounds = this._getCachedSceneElementBounds(childRenderObjects, targetTime, 'layout');
        const visualBounds = this._getCachedSceneElementBounds(childRenderObjects, targetTime, 'visual');

        const usePerspective =
            isFeatureEnabled('elementPerspectiveWarp') && this.getProperty<boolean>('warpEnabled') === true;
        const perspectiveProjection = usePerspective ? this.perspectiveProjection : null;
        const perspectivePivotLinked = usePerspective ? this.getProperty<boolean>('perspectivePivotLinked') : false;
        const contentAnchorXProp = this.getProperty<number>('contentAnchorX');
        const contentAnchorYProp = this.getProperty<number>('contentAnchorY');
        const contentAnchorX = Number.isFinite(contentAnchorXProp) ? contentAnchorXProp : 0.5;
        const contentAnchorY = Number.isFinite(contentAnchorYProp) ? contentAnchorYProp : 0.5;
        const elementSkewX = this.elementSkewX;
        const elementSkewY = this.elementSkewY;
        const visible = this.visible;

        // Clear render context after all property reads are complete
        this._renderContext = null;

        if (this.canCacheStaticContent) {
            this._staticContentCache = {
                childRenderObjects: childRenderObjects.map((child) => freezeRenderObjectTree(child)),
                layoutBounds: { ...layoutBounds },
                visualBounds: { ...visualBounds },
                usePerspective,
                perspectiveProjection: perspectiveProjection ? { ...perspectiveProjection } : null,
                perspectivePivotLinked,
                skewX: elementSkewX,
                skewY: elementSkewY,
                visible,
                contentAnchorX,
                contentAnchorY,
            };
            return [this._materializeStaticContent(config)];
        }

        // Create an empty render object that will contain all child objects.
        // setOriginFraction stores the anchor fractions lazily; EmptyRenderObject resolves
        // them to pixel originX/Y from baseBounds at render/bounds time.
        const containerObject = usePerspective
            ? new PerspectiveElementRoot(this.id, { ...IDENTITY_PERSPECTIVE_WARP }, 0, 0, 1, 1, 1)
            : new EmptyRenderObject(0, 0, 1, 1, 1);
        containerObject.setSkew(elementSkewX, elementSkewY).setVisible(visible);
        // The content anchor chooses which normalized point of the element's
        // layout bounds occupies its local origin. Node pivots remain a
        // separate, pixel-based transform concern.
        containerObject.setOriginFraction(contentAnchorX, contentAnchorY);

        // Add all child render objects to the container
        for (const childObj of childRenderObjects) {
            if (childObj) {
                // Cast to any to accommodate migrated TS RenderObject classes vs previous interface
                (containerObject as any).addChild(childObj as any);
            }
        }

        // Store the untransformed aggregate bounds for later transform math (selection, handles).
        // baseBounds must be set before render/bounds queries so _resolveOriginFractions works.
        (containerObject as any).baseBounds = { ...layoutBounds };
        if (containerObject instanceof PerspectiveElementRoot) {
            containerObject.visualBounds = { ...visualBounds };
            const viewport = config?.viewport ?? config?.canvas;
            containerObject.configureCamera(
                perspectiveProjection!,
                {
                    width: viewport?.width ?? layoutBounds.width,
                    height: viewport?.height ?? layoutBounds.height,
                },
                perspectivePivotLinked
            );
        }
        (containerObject as any).elementTransform = {
            offsetX: 0,
            offsetY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            skewX: elementSkewX,
            skewY: elementSkewY,
        };

        // Add anchor point visualization if enabled
        if (config?.showAnchorPoints) {
            containerObject.setAnchorVisualizationData(layoutBounds, visualBounds, contentAnchorX, contentAnchorY);
        }
        return [containerObject];
    }

    private _materializeStaticContent(config: any): RenderObject {
        const cache = this._staticContentCache!;
        const usePerspective = cache.usePerspective;
        const containerObject = usePerspective
            ? new PerspectiveElementRoot(this.id, { ...IDENTITY_PERSPECTIVE_WARP }, 0, 0, 1, 1, 1)
            : new EmptyRenderObject(0, 0, 1, 1, 1);
        containerObject.setSkew(cache.skewX, cache.skewY).setVisible(cache.visible);
        containerObject.setOriginFraction(cache.contentAnchorX, cache.contentAnchorY);
        for (const childObj of cache.childRenderObjects) {
            if (childObj) (containerObject as any).addChild(childObj);
        }
        (containerObject as any).baseBounds = { ...cache.layoutBounds };
        if (containerObject instanceof PerspectiveElementRoot && cache.perspectiveProjection) {
            containerObject.visualBounds = { ...cache.visualBounds };
            const viewport = config?.viewport ?? config?.canvas;
            containerObject.configureCamera(
                cache.perspectiveProjection,
                {
                    width: viewport?.width ?? cache.layoutBounds.width,
                    height: viewport?.height ?? cache.layoutBounds.height,
                },
                cache.perspectivePivotLinked
            );
        }
        (containerObject as any).elementTransform = {
            offsetX: 0,
            offsetY: 0,
            scaleX: 1,
            scaleY: 1,
            rotation: 0,
            skewX: cache.skewX,
            skewY: cache.skewY,
        };
        if (config?.showAnchorPoints) {
            containerObject.setAnchorVisualizationData(
                { ...cache.layoutBounds },
                { ...cache.visualBounds },
                cache.contentAnchorX,
                cache.contentAnchorY
            );
        }
        return containerObject;
    }

    /**
     * Abstract method for child classes to implement their specific rendering logic
     */
    protected _buildRenderObjects(config: any, targetTime: number): RenderObject[] {
        // Default implementation returns empty array
        return [];
    }

    /**
     * Retrieve scene element bounds from cache or compute and cache them.
     * Uses a time bucket (ms) to avoid excessive keys; invalidated on any property/macro change.
     */
    private _getCachedSceneElementBounds(
        renderObjects: RenderObject[],
        targetTime: number,
        mode: 'visual' | 'layout' = 'layout'
    ): { x: number; y: number; width: number; height: number } {
        const timeBucket = Math.floor((isFinite(targetTime) ? targetTime : 0) * 1000);
        const cacheKey = `${mode}:${timeBucket}`;
        if (!this._boundsDirty && this._boundsCache.has(cacheKey)) {
            const cached = this._boundsCache.get(cacheKey)!;
            return { ...cached };
        }

        const computed = calculateElementBounds(renderObjects, mode, this.id);

        // Update cache and mark clean for this mode/time
        this._boundsCache.set(cacheKey, computed);
        this._boundsDirty = false;

        // Prune cache to a small size to prevent growth (per mode/time entries)
        const MAX_ENTRIES = 16;
        if (this._boundsCache.size > MAX_ENTRIES) {
            const keys = Array.from(this._boundsCache.keys()).sort();
            while (this._boundsCache.size > MAX_ENTRIES) {
                const k = keys.shift();
                if (typeof k !== 'undefined') this._boundsCache.delete(k);
            }
        }

        return computed;
    }

    /**
     * Get the configuration schema for this element type
     */
    static getConfigSchema(): EnhancedConfigSchema {
        return {
            name: 'Bound Base Element',
            description: 'Base scene element with property bindings',
            category: 'general',
            tabs: [
                {
                    id: 'element',
                    label: 'Element',
                    groups: [
                        {
                            id: 'contentAnchor',
                            label: 'Content Anchor',
                            collapsed: false,
                            description: 'Choose which point of the element content is placed at its local origin.',
                            properties: [
                                prop.number('contentAnchorX', 'Content Anchor X', 0.5, {
                                    step: 0.01,
                                    description:
                                        'Horizontal anchor in normalized element coordinates; values outside 0–1 place the anchor beyond the element bounds.',
                                }),
                                prop.number('contentAnchorY', 'Content Anchor Y', 0.5, {
                                    step: 0.01,
                                    description:
                                        'Vertical anchor in normalized element coordinates; values outside 0–1 place the anchor beyond the element bounds.',
                                }),
                            ],
                            layout: [
                                {
                                    kind: 'control',
                                    control: 'anchor-grid',
                                    bindings: { x: 'contentAnchorX', y: 'contentAnchorY' },
                                    options: { label: 'Content Anchor' },
                                },
                                { kind: 'property', propertyKey: 'contentAnchorX' },
                                { kind: 'property', propertyKey: 'contentAnchorY' },
                            ],
                        },
                        {
                            id: 'advancedSkew',
                            label: 'Skew',
                            collapsed: false,
                            description: 'Advanced skew controls.',
                            properties: [
                                prop.number('elementSkewX', 'Skew X (°)', 0, {
                                    step: 1,
                                    description: 'Horizontal skew in degrees.',
                                }),
                                prop.number('elementSkewY', 'Skew Y (°)', 0, {
                                    step: 1,
                                    description: 'Vertical skew in degrees.',
                                }),
                            ],
                        },
                        {
                            id: 'perspective',
                            label: 'Perspective',
                            collapsed: false,
                            description: 'Tilt the element in 3D around its horizontal and vertical axes.',
                            properties: [
                                prop.boolean('warpEnabled', 'Enable Perspective', false, {
                                    description: 'Apply a planar perspective warp to this element.',
                                }),
                                prop.number('perspectiveRotationX', 'Tilt X (°)', 0, {
                                    min: -180,
                                    max: 180,
                                    step: 1,
                                    visibleWhen: [{ key: 'warpEnabled', equals: true }],
                                    description: 'Vertical tilt in degrees.',
                                }),
                                prop.number('perspectiveRotationY', 'Tilt Y (°)', 0, {
                                    min: -180,
                                    max: 180,
                                    step: 1,
                                    visibleWhen: [{ key: 'warpEnabled', equals: true }],
                                    description: 'Horizontal tilt in degrees.',
                                }),
                                prop.number('perspectiveStrength', 'Perspective Strength', 50, {
                                    min: 0,
                                    max: 100,
                                    step: 1,
                                    visibleWhen: [{ key: 'warpEnabled', equals: true }],
                                    description: 'Perspective convergence (0 = orthographic, 100 = strongest).',
                                }),
                                prop.boolean('perspectivePivotLinked', 'Use Node Pivot', true, {
                                    visibleWhen: [{ key: 'warpEnabled', equals: true }],
                                    description: 'Use the host node pivot as the 3D rotation pivot.',
                                }),
                                prop.number('perspectivePivotX', '3D Pivot X', 0.5, {
                                    step: 0.01,
                                    visibleWhen: [
                                        { key: 'warpEnabled', equals: true },
                                        { key: 'perspectivePivotLinked', equals: false },
                                    ],
                                    description:
                                        'Horizontal 3D rotation pivot in normalized element coordinates; values outside 0–1 are supported.',
                                }),
                                prop.number('perspectivePivotY', '3D Pivot Y', 0.5, {
                                    step: 0.01,
                                    visibleWhen: [
                                        { key: 'warpEnabled', equals: true },
                                        { key: 'perspectivePivotLinked', equals: false },
                                    ],
                                    description:
                                        'Vertical 3D rotation pivot in normalized element coordinates; values outside 0–1 are supported.',
                                }),
                                prop.number('perspectiveVanishingPointX', 'Vanishing Point X', 0.5, {
                                    min: -2,
                                    max: 3,
                                    step: 0.01,
                                    visibleWhen: [{ key: 'warpEnabled', equals: true }],
                                    description: 'Horizontal vanishing point in normalized canvas coordinates.',
                                }),
                                prop.number('perspectiveVanishingPointY', 'Vanishing Point Y', 0.5, {
                                    min: -2,
                                    max: 3,
                                    step: 0.01,
                                    visibleWhen: [{ key: 'warpEnabled', equals: true }],
                                    description: 'Vertical vanishing point in normalized canvas coordinates.',
                                }),
                            ],
                            layout: [
                                { kind: 'property', propertyKey: 'warpEnabled' },
                                {
                                    kind: 'section',
                                    id: 'perspective-basic',
                                    label: 'Basic',
                                    visibleWhen: [{ key: 'warpEnabled', equals: true }],
                                    children: [
                                        {
                                            kind: 'control',
                                            control: 'xy-pad',
                                            bindings: { x: 'perspectiveRotationY', y: 'perspectiveRotationX' },
                                            options: { label: 'Tilt' },
                                        },
                                        { kind: 'property', propertyKey: 'perspectiveRotationX' },
                                        { kind: 'property', propertyKey: 'perspectiveRotationY' },
                                        {
                                            kind: 'control',
                                            control: 'slider',
                                            bindings: { value: 'perspectiveStrength' },
                                        },
                                        { kind: 'property', propertyKey: 'perspectiveStrength' },
                                    ],
                                },
                                {
                                    kind: 'section',
                                    id: 'perspective-advanced',
                                    label: 'Advanced',
                                    collapsed: true,
                                    visibleWhen: [{ key: 'warpEnabled', equals: true }],
                                    children: [
                                        { kind: 'property', propertyKey: 'perspectivePivotLinked' },
                                        {
                                            kind: 'control',
                                            control: 'point-grid',
                                            bindings: { x: 'perspectivePivotX', y: 'perspectivePivotY' },
                                            options: {
                                                label: '3D pivot',
                                                xMin: 0,
                                                xMax: 1,
                                                yMin: 0,
                                                yMax: 1,
                                            },
                                            visibleWhen: [{ key: 'perspectivePivotLinked', equals: false }],
                                        },
                                        { kind: 'property', propertyKey: 'perspectivePivotX' },
                                        { kind: 'property', propertyKey: 'perspectivePivotY' },
                                        {
                                            kind: 'control',
                                            control: 'point-grid',
                                            bindings: {
                                                x: 'perspectiveVanishingPointX',
                                                y: 'perspectiveVanishingPointY',
                                            },
                                            options: { label: 'Vanishing point' },
                                        },
                                        { kind: 'property', propertyKey: 'perspectiveVanishingPointX' },
                                        { kind: 'property', propertyKey: 'perspectiveVanishingPointY' },
                                    ],
                                },
                                {
                                    kind: 'actions',
                                    visibleWhen: [{ key: 'warpEnabled', equals: true }],
                                    actions: [
                                        {
                                            id: 'reset-perspective',
                                            label: 'Reset Perspective',
                                            patch: {
                                                perspectiveRotationX: 0,
                                                perspectiveRotationY: 0,
                                                perspectiveStrength: 50,
                                                perspectivePivotLinked: true,
                                                perspectivePivotX: 0.5,
                                                perspectivePivotY: 0.5,
                                                perspectiveVanishingPointX: 0.5,
                                                perspectiveVanishingPointY: 0.5,
                                            },
                                        },
                                    ],
                                },
                            ],
                        },
                    ],
                },
            ],
        };
    }

    /**
     * Get current configuration including binding information
     */
    getConfig(): { [key: string]: any } {
        const config: { [key: string]: any } = {
            id: this.id,
            type: this.type,
        };

        // Add all bound properties with their current values
        this.bindings.forEach((binding, key) => {
            const val: any = binding.getValue();
            config[key] = val;
        });

        return config;
    }

    /**
     * Get configuration with binding metadata for serialization
     */
    getSerializableConfig(): { [key: string]: any } {
        const config: { [key: string]: any } = {
            id: this.id,
            type: this.type,
        };

        const omitUntouchedWarpDefaults = Object.entries(PERSPECTIVE_WARP_BINDING_DEFAULTS).every(
            ([key, defaultValue]) => {
                const binding = this.bindings.get(key);
                return binding instanceof ConstantBinding && Object.is(binding.getValue(), defaultValue);
            }
        );

        // Add all bindings in serialized form (debug logging only when enabled)
        this.bindings.forEach((binding, key) => {
            if (omitUntouchedWarpDefaults && key in PERSPECTIVE_WARP_BINDING_DEFAULTS) return;
            debugLog('[Bindings][Serialize]', key, binding);
            config[key] = binding.serialize();
        });

        return config;
    }

    /**
     * Apply configuration from either raw values or binding data
     */
    protected _applyConfig(config: { [key: string]: any }): void {
        for (const [key, value] of Object.entries(config)) {
            if (key === 'id' || key === 'type') continue;
            // Position belongs to the host scene node. Ignore legacy element offsets so
            // they cannot silently re-enter the element binding/serialization surface.
            if (
                key === 'offsetX' ||
                key === 'offsetY' ||
                key === 'elementRotation' ||
                key === 'anchorX' ||
                key === 'anchorY' ||
                key === 'elementScaleX' ||
                key === 'elementScaleY' ||
                key === 'elementOpacity'
            )
                continue;

            let oldValue: unknown = undefined;
            const hadBinding = this.bindings.has(key);
            if (hadBinding) {
                try {
                    oldValue = this.getProperty(key);
                } catch (error) {
                    oldValue = undefined;
                }
            }

            // Check if this is binding data
            if (
                value &&
                typeof value === 'object' &&
                value.type &&
                (value.type === 'constant' || value.type === 'macro' || value.type === 'keyframes')
            ) {
                // This is serialized binding data
                const binding = PropertyBinding.fromSerialized(value as PropertyBindingData);
                this.bindings.set(key, binding);
                // Track keyframe-bound keys for per-frame cache invalidation
                if (value.type === 'keyframes') {
                    this._keyframeBoundKeys.add(key);
                } else {
                    this._keyframeBoundKeys.delete(key);
                }
            } else {
                // Raw value OR already-instantiated binding — not keyframes
                this._keyframeBoundKeys.delete(key);
                if (value instanceof PropertyBinding) {
                    this.bindings.set(key, value);
                } else {
                    // Unwrap any accidental nested constant binding object shapes
                    const unwrap = (v: any, depth = 0): any => {
                        if (depth > 10) return v; // safety guard
                        if (v && typeof v === 'object' && v.type === 'constant' && 'value' in v) {
                            return unwrap(v.value, depth + 1);
                        }
                        return v;
                    };
                    const raw = unwrap(value);
                    this.bindings.set(key, new ConstantBinding(raw));
                }
            }

            this._cacheValid.set(key, false);
            this._invalidateBoundsCache();

            let newValue: unknown = undefined;
            const binding = this.bindings.get(key);
            if (binding) {
                try {
                    newValue = this.getProperty(key);
                } catch (error) {
                    newValue = undefined;
                }
            }

            if (oldValue !== newValue) {
                this.onPropertyChanged(key, oldValue, newValue);
            }
        }
    }

    /**
     * Update configuration with new values
     */
    updateConfig(newConfig: { [key: string]: any }): this {
        this._applyConfig(newConfig);
        return this;
    }

    protected get canCacheStaticContent(): boolean {
        return false;
    }

    protected get hasKeyframeBindings(): boolean {
        return this._keyframeBoundKeys.size > 0;
    }

    /** Invalidate the scene element bounds cache */
    protected _invalidateBoundsCache(): void {
        this._boundsDirty = true;
        this._boundsCache.clear();
        this._staticContentCache = null;
    }

    /**
     * Exposed hook so external lifecycle events (e.g., async font loads) can force a bounds refresh.
     */
    public markBoundsDirty(): void {
        this._invalidateBoundsCache();
    }

    // Setter methods that work with the binding system
    setVisible(visible: boolean): this {
        this.setProperty('visible', visible);
        return this;
    }

    setElementSkewX(skewX: number): this {
        this.setProperty('elementSkewX', skewX);
        return this;
    }

    setElementSkewY(skewY: number): this {
        this.setProperty('elementSkewY', skewY);
        return this;
    }

    setElementSkew(skewX: number, skewY: number): this {
        this.setElementSkewX(skewX);
        this.setElementSkewY(skewY);
        return this;
    }
}
