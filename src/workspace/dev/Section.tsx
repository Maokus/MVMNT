import type { ReactNode } from 'react';

export function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
    return (
        <section>
            <div className="flex flex-wrap items-center justify-between gap-x-2 border-b border-neutral-800 bg-neutral-800/50 px-3 py-1.5">
                <h3 className="text-xs font-medium text-white">{title}</h3>
                {subtitle && <span className="text-neutral-400">{subtitle}</span>}
            </div>
            <div className="px-3 py-2">{children}</div>
        </section>
    );
}
