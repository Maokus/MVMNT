import { describe, expect, it } from 'vitest';
import { isAnalyticsEventName, validateAnalyticsEvent } from '../analytics/schema';

describe('analytics runtime event schema', () => {
    it('accepts only reviewed event names and exact property sets', () => {
        expect(isAnalyticsEventName('document_saved')).toBe(true);
        expect(isAnalyticsEventName('$pageview')).toBe(false);
        expect(validateAnalyticsEvent('$pageview' as never, {})).toBeNull();
        expect(validateAnalyticsEvent('document_saved', { save_mode: 'save' })).toEqual({ save_mode: 'save' });
        expect(
            validateAnalyticsEvent('document_saved', { save_mode: 'save', filename: 'private-project.mvt' })
        ).toBeNull();
    });

    it('rejects invalid categorical, numeric, and identifier-like values', () => {
        expect(validateAnalyticsEvent('screen_viewed', { screen: '/workspace?project=private' })).toBeNull();
        expect(validateAnalyticsEvent('community_item_rated', { rating: 0 })).toBeNull();
        expect(validateAnalyticsEvent('community_item_rated', { rating: 6 })).toBeNull();
        expect(validateAnalyticsEvent('community_item_rated', { rating: 4.5 })).toBeNull();
        expect(validateAnalyticsEvent('scene_element_added', { element_type: 'author/private-plugin' })).toBeNull();
        expect(
            validateAnalyticsEvent('media_import_failed', { media_type: 'image', failure_category: 'import' })
        ).toBeNull();
        expect(
            validateAnalyticsEvent('media_import_failed', { media_type: 'midi', failure_category: 'unknown' })
        ).toBeNull();
    });

    it('accepts reviewed safe values', () => {
        expect(validateAnalyticsEvent('community_item_rated', { rating: 5 })).toEqual({ rating: 5 });
        expect(validateAnalyticsEvent('scene_element_added', { element_type: 'audio-spectrum' })).toEqual({
            element_type: 'audio-spectrum',
        });
        expect(
            validateAnalyticsEvent('media_import_failed', {
                media_type: 'audio',
                failure_category: 'import',
                stage: 'decode_or_add',
            })
        ).toEqual({
            media_type: 'audio',
            failure_category: 'import',
            stage: 'decode_or_add',
        });
        expect(
            validateAnalyticsEvent('export_started', {
                export_attempt_id: '123e4567-e89b-42d3-a456-426614174000',
                export_format: 'video',
                includes_audio: true,
                transparent_background: false,
                execution_mode: 'background',
            })
        ).toEqual({
            export_attempt_id: '123e4567-e89b-42d3-a456-426614174000',
            export_format: 'video',
            includes_audio: true,
            transparent_background: false,
            execution_mode: 'background',
        });
        expect(validateAnalyticsEvent('tutorial_step_completed', { step: 'import_midi' })).toEqual({
            step: 'import_midi',
        });
        expect(validateAnalyticsEvent('tutorial_step_completed', { step: 'private_file.mid' })).toBeNull();
        expect(validateAnalyticsEvent('independent_project_started', { source: 'opened' })).toEqual({
            source: 'opened',
        });
        expect(validateAnalyticsEvent('plugin_operation_failed', { operation: 'install', stage: 'load' })).toEqual({
            operation: 'install',
            stage: 'load',
        });
    });

    it('accepts bounded performance summaries and rejects extra or invalid values', () => {
        const frameTiming = { ui_fps: 60, frame_interval_p95_ms: 19 };
        expect(validateAnalyticsEvent('playback_performance', frameTiming)).toEqual(frameTiming);
        expect(validateAnalyticsEvent('project_open_performance', { editor_ready_ms: 450 })).toEqual({
            editor_ready_ms: 450,
        });
        expect(validateAnalyticsEvent('playback_performance', { ...frameTiming, filename: 'private.mvt' })).toBeNull();
        expect(validateAnalyticsEvent('playback_performance', { ...frameTiming, ui_fps: Infinity })).toBeNull();
        expect(validateAnalyticsEvent('project_open_performance', { editor_ready_ms: 300_001 })).toBeNull();
    });
});
