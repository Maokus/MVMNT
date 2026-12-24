import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AboutPage from '../AboutPage';
import HomePage from '../HomePage';
import ChangelogPage from '../ChangelogPage';
import ContributePage from '../ContributePage';
import { PrivacyPage } from '../PrivacyPage';

vi.mock('@app/build-info', () => {
    const BUILD_INFO = {
        version: '0.16.0',
        releaseLine: '0.16.0',
        displayVersion: '0.16.0',
        channel: 'stable',
        commit: '61ed441360d49f9647c975afed40ef920c2c93b4',
        builtAt: '2026-08-12T00:00:00Z',
        isPackaged: true,
        updateChecksEnabled: true,
    };
    return {
        BUILD_INFO,
        readRuntimeBuildInfo: async () => (await window.mvmntDesktop?.app.getBuildInfo?.()) ?? BUILD_INFO,
    };
});

vi.mock('@persistence/local-save-service', () => ({
    LocalSaveService: { hasSavedFile: vi.fn().mockResolvedValue(true) },
}));

afterEach(() => {
    Object.defineProperty(window, 'mvmntDesktop', { configurable: true, value: undefined });
});

describe('version pages', () => {
    it('shows the names and descriptions embedded in the home screen templates', async () => {
        render(
            <MemoryRouter>
                <HomePage />
            </MemoryRouter>
        );

        const templates = within(screen.getByRole('region', { name: 'Start from a template' }));
        expect(templates.getByRole('button', { name: /^fish 16x9 template with spectrum/ })).toBeInTheDocument();
        expect(templates.getByRole('button', { name: /^electone Electone template!/ })).toBeInTheDocument();
        await waitFor(() => expect(screen.getByRole('button', { name: 'RECOVER AUTOSAVE' })).toBeEnabled());
    });

    it.each([AboutPage, ChangelogPage, ContributePage, PrivacyPage])(
        'gives %s one header link back to Home',
        (Page) => {
            render(
                <MemoryRouter initialEntries={['/secondary']}>
                    <Page />
                </MemoryRouter>
            );
            const link = screen.getByRole('link', { name: 'Back to Home' });
            expect(link).toHaveAttribute('href', '/');
            expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
            expect(link.parentElement?.querySelector('h1')).toBeInTheDocument();
        }
    );

    it('groups the unreleased changelog and nests performance details under improvements', () => {
        render(
            <MemoryRouter>
                <ChangelogPage />
            </MemoryRouter>
        );

        const release = screen.getByRole('heading', { name: 'v0.16.1' }).closest('section')!;
        const improvements = within(release)
            .getByRole('heading', { name: 'Improvements and new features' })
            .closest('li')!;
        const bugfixes = within(release).getByRole('heading', { name: 'Bugfixes' }).closest('li')!;
        const performance = within(improvements)
            .getByText(/big projects should feel/i)
            .closest('li')!;
        const detail = within(performance).getByText(/smoother preview playback/i);

        expect(detail.parentElement?.parentElement).toBe(performance);
        expect(performance.parentElement?.parentElement).toBe(improvements);
        expect(improvements.parentElement).toBe(bugfixes.parentElement);
        expect(within(bugfixes).getByText(/height-only changes/i)).toBeInTheDocument();
    });

    it('keeps new documents separate from the explicit autosave recovery action', async () => {
        const LocationState = () => {
            const location = useLocation();
            return <output>{JSON.stringify({ pathname: location.pathname, state: location.state })}</output>;
        };

        render(
            <MemoryRouter>
                <HomePage />
                <LocationState />
            </MemoryRouter>
        );

        const recoverButton = await screen.findByRole('button', { name: 'RECOVER AUTOSAVE' });
        await waitFor(() => expect(recoverButton).toBeEnabled());
        fireEvent.click(recoverButton);
        await waitFor(() =>
            expect(screen.getByText('{"pathname":"/workspace","state":{"restoreAutosave":true}}')).toBeInTheDocument()
        );

        fireEvent.click(screen.getByRole('button', { name: 'NEW DOCUMENT' }));
        await waitFor(() =>
            expect(
                screen.getByText('{"pathname":"/workspace","state":{"template":"blank","desktopNew":true}}')
            ).toBeInTheDocument()
        );
    });

    it('shows detailed stable build information on About', () => {
        render(
            <MemoryRouter>
                <AboutPage />
            </MemoryRouter>
        );

        expect(screen.getByRole('heading', { name: 'MVMNT v0.16.0' })).toBeInTheDocument();
        expect(screen.getByText('Stable')).toBeInTheDocument();
        expect(screen.getByText('61ed441360d49f9647c975afed40ef920c2c93b4')).toBeInTheDocument();
        expect(screen.getByText(/updates are downloaded manually/i)).toBeInTheDocument();
    });

    it('starts credits at a randomly selected initial and keeps alphabetical order through the wrap', async () => {
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
        const openAbout = () =>
            render(
                <MemoryRouter>
                    <AboutPage />
                </MemoryRouter>
            );

        try {
            const firstVisit = openAbout();
            const credits = within(screen.getByRole('region', { name: 'Beta testers' }));
            expect(credits.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
                'marujirushi',
                'merlin',
                'Sunnexo',
                'Tnky',
                'Weivblank',
                'yuuntal',
                '2L&L',
                'codersmusic',
                'Djeb',
                'dopegamer_129',
                'etanh',
                'ivlayz',
                'joserizzal',
            ]);
            expect(screen.getByText(/yuuntal has contributed/i)).toBeInTheDocument();
            expect(credits.getByRole('link', { name: 'Djeb' })).toHaveAttribute(
                'href',
                'https://www.youtube.com/@djebrayass'
            );

            fireEvent.click(credits.getByRole('button', { name: 'Show full list' }));
            expect(credits.getByRole('list')).not.toHaveClass('beta-testers-list--scrolling');
            fireEvent.click(credits.getByRole('button', { name: 'Resume scrolling' }));
            expect(credits.getByRole('list')).toHaveClass('beta-testers-list--scrolling');
            expect(credits.getAllByRole('listitem')[0]).toHaveTextContent('marujirushi');
            firstVisit.unmount();

            random.mockReturnValue(0.99);
            openAbout();
            const reopenedCredits = within(screen.getByRole('region', { name: 'Beta testers' }));
            await waitFor(() => expect(reopenedCredits.getAllByRole('listitem')[0]).toHaveTextContent('yuuntal'));
        } finally {
            random.mockRestore();
        }
    });

    it('shows the packaged nightly channel when renderer metadata says stable', async () => {
        Object.defineProperty(window, 'mvmntDesktop', {
            configurable: true,
            value: {
                app: {
                    getBuildInfo: vi.fn().mockResolvedValue({
                        version: '0.16.0-nightly.20261013.42',
                        releaseLine: '0.16.0',
                        displayVersion: '0.16.0-nightly.20261013.42',
                        channel: 'nightly',
                        commit: 'nightly42',
                        builtAt: '2026-10-13T12:00:00Z',
                        isPackaged: true,
                        updateChecksEnabled: false,
                    }),
                },
            },
        });

        render(
            <MemoryRouter>
                <AboutPage />
            </MemoryRouter>
        );

        expect(await screen.findByText('Nightly')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'MVMNT v0.16.0-nightly.20261013.42' })).toBeInTheDocument();
        expect(screen.getByText('nightly42')).toBeInTheDocument();
        expect(screen.getByText(/install newer testing artifacts manually/i)).toBeInTheDocument();
    });

    it('shows a safe download action when GitHub reports a newer stable release', async () => {
        const openHttps = vi.fn().mockResolvedValue(true);
        Object.defineProperty(window, 'mvmntDesktop', {
            configurable: true,
            value: {
                documents: { listRecent: vi.fn().mockResolvedValue([]) },
                app: {
                    checkForUpdates: vi.fn().mockResolvedValue({
                        status: 'available',
                        latestVersion: '0.17.0',
                        downloadUrl: 'https://github.com/Maokus/MVMNT/releases/latest',
                    }),
                },
                external: { openHttps },
            },
        });

        render(
            <MemoryRouter>
                <HomePage />
            </MemoryRouter>
        );

        expect(await screen.findByText('MVMNT v0.17.0 is available.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Download' }));
        await waitFor(() => expect(openHttps).toHaveBeenCalledWith('https://github.com/Maokus/MVMNT/releases/latest'));
    });
});
