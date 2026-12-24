import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from '../ErrorBoundary';

function Broken(): ReactNode {
    throw new Error('render exploded');
}

describe('AppErrorBoundary', () => {
    it('shows a recovery screen instead of a blank window', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        render(
            <AppErrorBoundary>
                <Broken />
            </AppErrorBoundary>
        );

        expect(screen.getByText('MVMNT hit an unexpected error')).toBeInTheDocument();
        expect(screen.getByText('render exploded')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
    });
});
