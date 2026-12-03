import React from 'react';
// Using Tailwind component classes defined in tailwind.css
import { Link } from 'react-router-dom';
import './aboutpage.css';
import { BUILD_INFO, readRuntimeBuildInfo } from '@app/build-info';
import type { BuildInfo } from '../../electron/shared/build-info';

const channelLabels = {
    development: 'Development',
    nightly: 'Nightly',
    stable: 'Stable',
} as const;

const betaTesters: { name: string; href?: string }[] = [
    { name: 'Sunnexo', href: 'https://www.youtube.com/sunnexo' },
    { name: 'Djeb', href: 'https://www.youtube.com/@djebrayass' },
    { name: '2L&L', href: 'https://www.youtube.com/@2L3L' },
    { name: 'Weivblank' },
    { name: 'Tnky' },
    { name: 'ivlayz' },
    { name: 'joserizzal' },
    { name: 'merlin' },
    { name: 'marujirushi' },
    { name: 'codersmusic' },
    { name: 'yuuntal' },
    { name: 'etanh' },
    { name: 'dopegamer_129' },
].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

const betaTesterInitials = [...new Set(betaTesters.map(({ name }) => name[0].toLowerCase()))].filter((initial) =>
    /^[a-z]$/.test(initial)
);

function BetaTesterCredits() {
    const [testers] = React.useState(() => {
        const initial = betaTesterInitials[Math.floor(Math.random() * betaTesterInitials.length)];
        const start = betaTesters.findIndex(({ name }) => name[0].toLowerCase() === initial);
        return [...betaTesters.slice(start), ...betaTesters.slice(0, start)];
    });
    const [showFullList, setShowFullList] = React.useState(false);

    return (
        <section aria-labelledby="beta-testers-heading">
            <h3 id="beta-testers-heading">Beta testers</h3>
            <ul
                className={showFullList ? 'beta-testers-list' : 'beta-testers-list beta-testers-list--scrolling'}
                style={{ '--beta-tester-count': testers.length } as React.CSSProperties}
            >
                {testers.map(({ name, href }, index) => (
                    <li key={name} style={{ '--beta-tester-index': index } as React.CSSProperties}>
                        {href ? (
                            <a href={href} target="_blank" rel="noopener noreferrer">
                                {name}
                            </a>
                        ) : (
                            name
                        )}
                    </li>
                ))}
            </ul>
            <button
                type="button"
                className="beta-testers-toggle mt-2 text-xs text-neutral-400 underline hover:text-neutral-200"
                onClick={() => setShowFullList((show) => !show)}
            >
                {showFullList ? 'Resume scrolling' : 'Show full list'}
            </button>
        </section>
    );
}

function updatePolicy(buildInfo: BuildInfo): string {
    if (buildInfo.channel === 'development') return 'Development build — update checks disabled.';
    if (buildInfo.channel === 'nightly') return 'Testing build — install newer testing artifacts manually.';
    return 'Stable build — checks GitHub for new releases; updates are downloaded manually.';
}

/**
 * About / Getting Started page.
 * Reuses MenuBar + global styles for consistency.
 */
const AboutPage: React.FC = () => {
    const [buildInfo, setBuildInfo] = React.useState(BUILD_INFO);

    React.useEffect(() => {
        let mounted = true;
        void readRuntimeBuildInfo().then((info) => {
            if (mounted) setBuildInfo(info);
        });
        return () => {
            mounted = false;
        };
    }, []);

    return (
        <div className="min-h-screen bg-neutral-800 text-neutral-200 px-6 py-10">
            <main className="max-w-5xl mx-auto">
                <div className="flex justify-between items-start mb-10">
                    <div>
                        <h1 className="text-4xl font-extrabold tracking-tight text-white">
                            MVMNT <span className="text-indigo-400">v{buildInfo.displayVersion}</span>
                        </h1>
                        <p className=" text-neutral-400 leading-relaxed max-w-2xl text-sm">
                            Music Visualization & Motion eNgineering Tools
                        </p>
                        <p className="mt-3 text-neutral-400 leading-relaxed max-w-2xl">
                            MVMNT (pronounced movement) is a free, open-source MIDI visualization & rendering tool by{' '}
                            <a
                                className="text-indigo-300 hover:text-indigo-200 underline"
                                href="https://maok.us"
                                target="_blank"
                            >
                                Maokus
                            </a>
                            .{' '}
                        </p>
                    </div>
                    <Link to="/" className="px-4 py-2 rounded bg-indigo-600 hover:bg-indigo-500 text-sm font-medium">
                        Back to Home
                    </Link>
                </div>

                <div className="about-body">
                    <section className="mb-8 rounded border border-neutral-800 bg-neutral-900 p-4">
                        <h2 className="mb-3 text-lg font-semibold text-white">Build information</h2>
                        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[8rem_1fr]">
                            <dt className="text-neutral-500">Version</dt>
                            <dd>{buildInfo.displayVersion}</dd>
                            <dt className="text-neutral-500">Channel</dt>
                            <dd>{channelLabels[buildInfo.channel]}</dd>
                            <dt className="text-neutral-500">Commit</dt>
                            <dd className="font-mono">{buildInfo.commit}</dd>
                            <dt className="text-neutral-500">Build date</dt>
                            <dd>
                                <time dateTime={buildInfo.builtAt}>{buildInfo.builtAt}</time>
                            </dd>
                        </dl>
                        <p className="mt-3 text-sm text-neutral-400">{updatePolicy(buildInfo)}</p>
                    </section>
                    <div className="acknowledgements-boxes">
                        <section>
                            <h3>Acknowledgements</h3>
                            <ul>
                                <li>
                                    <a href="https://x.com/Kashiwade_music/status/1931349155101982945" target="_blank">
                                        Kashiwade's
                                    </a>{' '}
                                    custom midi visualiser inspired this whole project!
                                </li>
                                <li>
                                    <a href="https://x.com/vanilagy" target="_blank">
                                        Vanilagy
                                    </a>{' '}
                                    made Mediabunny which powers the rendering system!!!!
                                </li>
                                <li>
                                    <a href="https://x.com/vanilagy" target="_blank">
                                        Weivblank
                                    </a>{' '}
                                    made some icons for the elements panel :)
                                </li>
                                <li>
                                    yuuntal made the modular layout system that lets you dock, stack, and resize panels
                                    around the workspace :D
                                </li>
                            </ul>
                        </section>
                        <BetaTesterCredits />
                        <section>
                            <h3>Supporters</h3>
                            <ul>
                                <li>wolfboy_777</li>
                                <li>geniway</li>
                                <li>gbl08ma</li>
                                <li>djickson</li>
                            </ul>
                        </section>
                    </div>
                    <br />
                    <h2>Motivation</h2>
                    <p>
                        MVMNT aims to fill the void of powerful, general-purpose tools for visualising music
                        information. It aims to be user-friendly for beginners while also providing a flexible platform
                        for advanced users.
                    </p>
                    <br />
                    <div className="flex flex-wrap gap-3 mt-5">
                        <Link
                            to="/"
                            className="px-4 py-2 rounded bg-neutral-800 hover:bg-neutral-700 text-xs font-medium"
                        >
                            Back to Home
                        </Link>
                        <Link
                            to="/contribute"
                            className="px-4 py-2 rounded bg-indigo-600 hover:bg-indigo-500 text-xs font-medium"
                        >
                            Ways to Contribute
                        </Link>
                    </div>
                </div>
            </main>
        </div>
    );
};

export default AboutPage;
