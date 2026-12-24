import { useEffect, useState } from 'react';
import { Section } from './Section';

const SAMPLE_INTERVAL_MS = 1000;

type FrameSample = {
    fps: number;
    p95FrameMs: number;
    longTaskMs: number | null;
};

function useFrameSample() {
    const [sample, setSample] = useState<FrameSample | null>(null);

    useEffect(() => {
        let frame = 0;
        let previousFrame: number | undefined;
        let frameGaps: number[] = [];
        let elapsedMs = 0;
        let longTaskMs = 0;

        const observer =
            typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')
                ? new PerformanceObserver((entries) => {
                      for (const entry of entries.getEntries()) longTaskMs += entry.duration;
                  })
                : null;
        observer?.observe({ entryTypes: ['longtask'] });

        const tick = (timestamp: number) => {
            if (previousFrame !== undefined) {
                const gap = timestamp - previousFrame;
                elapsedMs += gap;
                frameGaps.push(gap);
                if (elapsedMs >= SAMPLE_INTERVAL_MS) {
                    const sorted = frameGaps.sort((a, b) => a - b);
                    for (const entry of observer?.takeRecords() ?? []) longTaskMs += entry.duration;
                    setSample({
                        fps: (frameGaps.length * 1000) / elapsedMs,
                        p95FrameMs: sorted[Math.ceil(sorted.length * 0.95) - 1],
                        longTaskMs: observer ? longTaskMs : null,
                    });
                    elapsedMs = 0;
                    longTaskMs = 0;
                    frameGaps = [];
                }
            }
            previousFrame = timestamp;
            frame = requestAnimationFrame(tick);
        };

        const reset = () => {
            cancelAnimationFrame(frame);
            previousFrame = undefined;
            frameGaps = [];
            elapsedMs = 0;
            longTaskMs = 0;
            observer?.takeRecords();
            setSample(null);
            if (!document.hidden) frame = requestAnimationFrame(tick);
        };

        reset();
        document.addEventListener('visibilitychange', reset);
        return () => {
            cancelAnimationFrame(frame);
            document.removeEventListener('visibilitychange', reset);
            observer?.disconnect();
        };
    }, []);

    return sample;
}

export function PerformanceSection() {
    const sample = useFrameSample();
    const desktopApp = window.mvmntDesktop?.app;
    const [cpuUsage, setCpuUsage] = useState<number | null>(null);

    useEffect(() => {
        if (!desktopApp?.getCpuUsage) return;
        let disposed = false;
        let timeout: number;
        const poll = async (warmup = false) => {
            if (!document.hidden) {
                const usage = await desktopApp.getCpuUsage?.().catch(() => null);
                if (disposed) return;
                if (!warmup) setCpuUsage(typeof usage === 'number' && Number.isFinite(usage) ? usage : null);
            }
            timeout = window.setTimeout(() => void poll(), SAMPLE_INTERVAL_MS);
        };
        void poll(true);
        return () => {
            disposed = true;
            window.clearTimeout(timeout);
        };
    }, [desktopApp]);

    const metrics = [
        ['UI frame rate', sample ? `${sample.fps.toFixed(1)} FPS` : 'Measuring…'],
        ['UI frame interval (p95)', sample ? `${sample.p95FrameMs.toFixed(1)} ms` : 'Measuring…'],
        ['Long-task time per sample', sample?.longTaskMs != null ? `${sample.longTaskMs.toFixed(0)} ms` : '—'],
        ['App CPU load', cpuUsage != null ? `${cpuUsage.toFixed(1)}%` : desktopApp?.getCpuUsage ? '—' : 'Desktop only'],
    ];

    return (
        <Section title="Live performance">
            <dl className="grid grid-cols-2 gap-2">
                {metrics.map(([label, value]) => (
                    <div key={label} className="rounded border border-neutral-800 bg-neutral-800/40 p-2">
                        <dt className="text-[11px] text-neutral-400">{label}</dt>
                        <dd className="mt-1 font-mono text-sm tabular-nums text-white">{value}</dd>
                    </div>
                ))}
            </dl>
        </Section>
    );
}
