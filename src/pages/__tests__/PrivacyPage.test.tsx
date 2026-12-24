import { act, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrivacyPage } from '../PrivacyPage';

type AccountSession = { user: { id: string } };

const auth = vi.hoisted(() => ({
    onAuthStateChange: vi.fn<(callback: (event: string, session: AccountSession | null) => void) => unknown>(),
    unsubscribe: vi.fn(),
}));
const getConsent = vi.hoisted(() => vi.fn());

vi.mock('../../lib/supabase', () => ({ supabase: { auth } }));
vi.mock('@app/useAnalyticsConsent', () => ({ useAnalyticsConsent: getConsent }));

describe('PrivacyPage', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
        getConsent.mockReturnValue('denied');
        auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: auth.unsubscribe } } });
    });

    it('uses the home background and clearly separates collected from prohibited data', () => {
        const { container } = render(
            <MemoryRouter>
                <PrivacyPage />
            </MemoryRouter>
        );
        expect(auth.onAuthStateChange).not.toHaveBeenCalled();

        expect(container.querySelector('main')).toHaveClass('bg-neutral-800');
        expect(screen.getByRole('heading', { name: /i will collect/i })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: /i never collect/i })).toBeInTheDocument();
        expect(screen.getByText(/contact me through/i)).toBeInTheDocument();
    });

    it('shows the Community UUID in Your choice only while signed in and opted in', async () => {
        const accountId = '123e4567-e89b-42d3-a456-426614174000';
        const page = () => (
            <MemoryRouter>
                <PrivacyPage />
            </MemoryRouter>
        );
        const { rerender } = render(page());
        expect(auth.onAuthStateChange).not.toHaveBeenCalled();
        getConsent.mockReturnValue('granted');
        rerender(page());
        await waitFor(() => expect(auth.onAuthStateChange).toHaveBeenCalledOnce());
        const onAuth = auth.onAuthStateChange.mock.calls[0][0];

        act(() => onAuth('INITIAL_SESSION', { user: { id: accountId } }));
        const yourChoice = screen.getByRole('heading', { name: 'Your choice' }).closest('section')!;
        expect(within(yourChoice).getByText(accountId)).toBeVisible();

        act(() => onAuth('SIGNED_OUT', null));
        expect(screen.queryByText(accountId)).not.toBeInTheDocument();
        act(() => onAuth('SIGNED_IN', { user: { id: accountId } }));
        getConsent.mockReturnValue('denied');
        rerender(page());
        expect(screen.queryByText(accountId)).not.toBeInTheDocument();
        expect(auth.unsubscribe).toHaveBeenCalledOnce();
    });
});
