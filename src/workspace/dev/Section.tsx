import type { ReactNode } from 'react';
import { FaChevronDown, FaChevronRight } from 'react-icons/fa';
import { Button } from '@workspace/components/Button';

export type SectionProps = {
    title: string;
    open: boolean;
    onToggle: () => void;
    children: ReactNode;
    subtitle?: string;
};

export function Section({ title, open, onToggle, subtitle, children }: SectionProps) {
    return (
        <div className="rounded border border-neutral-800">
            <Button
                variant="list-row"
                size="full"
                onClick={onToggle}
                aria-expanded={open}
                className="gap-2 bg-neutral-800/50 py-1.5 text-xs font-medium"
            >
                <span>{title}</span>
                <span className="flex shrink-0 items-center gap-2 text-neutral-400">
                    {subtitle}
                    {open ? <FaChevronDown size={9} aria-hidden /> : <FaChevronRight size={9} aria-hidden />}
                </span>
            </Button>
            {open && <div className="border-t border-neutral-800 px-3 py-2">{children}</div>}
        </div>
    );
}
