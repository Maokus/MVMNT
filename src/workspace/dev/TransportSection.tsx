import React from 'react';
import { Section } from './Section';

type TransportState = {
    mode?: string;
    source?: string;
    lastDerivedTick?: number;
};

export const TransportSection: React.FC<{ transportState: TransportState }> = ({ transportState }) => (
    <Section title="Transport">
        <div>
            Mode: <span style={{ color: '#4ade80' }}>{transportState.mode ?? '—'}</span>
        </div>
        <div>
            Source: <span>{transportState.source ?? '—'}</span>
        </div>
        <div>
            Tick: <span>{transportState.lastDerivedTick ?? '—'}</span>
        </div>
    </Section>
);
