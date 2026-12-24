import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useTimelineStore } from '@state/timelineStore';
import { getProjectLoadDiagnostics, subscribeProjectLoadDiagnostics } from '@utils/projectLoadDiagnostics';
import { analytics } from '../analytics';
import { useAnalyticsConsent } from '../useAnalyticsConsent';

const PLAYBACK_SAMPLE_MS = 5000;

export function useWorkspacePerformanceAnalytics() {
    const consent = useAnalyticsConsent();
    const { pathname, state } = useLocation();
    const isInteractiveWorkspace = pathname === '/workspace' && !state?.backgroundExport && !state?.automationRender;
    const playbackSampled = useRef(false);

    useEffect(() => {
        if (consent !== 'granted' || !isInteractiveWorkspace) return;

        let active = true;
        let unsubscribePlayback: (() => void) | undefined;
        const startedListeningAt = performance.now();
        let lastReportedLoad: number | undefined;
        let frame: number | undefined;
        let previousFrame: number | undefined;
        let elapsedMs = 0;
        let intervals: number[] = [];

        function stopSampling() {
            if (frame !== undefined) cancelAnimationFrame(frame);
            frame = undefined;
            previousFrame = undefined;
            elapsedMs = 0;
            intervals = [];
        }

        function sample(timestamp: number) {
            if (previousFrame !== undefined) {
                const interval = timestamp - previousFrame;
                if (interval > 0) {
                    elapsedMs += interval;
                    intervals.push(interval);
                }
            }
            previousFrame = timestamp;
            if (elapsedMs < PLAYBACK_SAMPLE_MS) {
                frame = requestAnimationFrame(sample);
                return;
            }

            intervals.sort((a, b) => a - b);
            const p95 = intervals[Math.ceil(intervals.length * 0.95) - 1];
            const fps = Math.round((intervals.length * 1000) / elapsedMs);
            playbackSampled.current = true;
            stopSampling();
            void analytics.captureMilestone('playback_performance', {
                ui_fps: Math.min(1000, fps),
                frame_interval_p95_ms: Math.max(1, Math.min(10_000, Math.round(p95))),
            });
        }

        function syncPlayback() {
            const isPlaying = useTimelineStore.getState().transport.isPlaying;
            if (document.hidden || analytics.getConsent() !== 'granted' || !isPlaying || playbackSampled.current) {
                stopSampling();
            } else if (frame === undefined) {
                frame = requestAnimationFrame(sample);
            }
        }

        function reportProjectLoad() {
            const load = getProjectLoadDiagnostics();
            if (
                !load ||
                load.startedAt < startedListeningAt ||
                load.startedAt === lastReportedLoad ||
                load.editorReadyMs === undefined
            )
                return;
            lastReportedLoad = load.startedAt;
            if (document.hidden || analytics.getConsent() !== 'granted') return;
            void analytics.capture('project_open_performance', {
                editor_ready_ms: Math.min(300_000, Math.round(load.editorReadyMs / 50) * 50),
            });
        }

        // Subscribe immediately so a fast project import cannot finish while the SDK is loading.
        const unsubscribeLoad = subscribeProjectLoadDiagnostics(reportProjectLoad);
        void analytics.initialize().then((ready) => {
            if (!active || !ready || playbackSampled.current) return;
            unsubscribePlayback = useTimelineStore.subscribe((current, previous) => {
                if (current.transport.isPlaying !== previous.transport.isPlaying) syncPlayback();
            });
            document.addEventListener('visibilitychange', syncPlayback);
            syncPlayback();
        });

        return () => {
            active = false;
            unsubscribeLoad();
            unsubscribePlayback?.();
            document.removeEventListener('visibilitychange', syncPlayback);
            stopSampling();
        };
    }, [consent, isInteractiveWorkspace]);
}
