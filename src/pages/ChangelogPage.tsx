import { BackToHomeLink } from '../components/BackToHomeLink';
import React from 'react';
import { BUILD_INFO } from '@app/build-info';
// Using Tailwind component classes defined in tailwind.css

/**
 * Changelog / Updates page. Keep recent notable changes here.
 */
const ChangelogPage: React.FC = () => {
    return (
        <div className="min-h-screen bg-neutral-800 text-neutral-200 px-6 py-10">
            <main className="max-w-4xl mx-auto">
                <div className="mb-10 flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <h1 className="text-4xl font-extrabold tracking-tight text-white">Changelog</h1>
                        <p className="mt-3 text-neutral-400 text-sm">
                            Recent updates for MVMNT v{BUILD_INFO.displayVersion}.
                        </p>
                    </div>
                    <BackToHomeLink />
                </div>

                <div className="space-y-10">
                    <ChangelogEntry
                        version="0.16.1"
                        date="Unreleased"
                        notes={[
                            group(
                                'Improvements and new features',
                                group(
                                    'Workspace improvements (by yuuntal)',
                                    'Dock, stack, reorder, and resize panels on all four edges. Drop guides show where your panel will land.',
                                    'The default layout gives Elements its own space, with Properties and Macros together below it. Selecting an element can bring Properties into view.',
                                    'New project menu with Rename, refreshed buttons and dialogs, and View and Help in the native desktop menu.',
                                    'Zoom around your cursor, pan with a trackpad or middle mouse button, and use shortcuts to frame your selection. The new Controls / Shortcuts guide has the full list.'
                                ),
                                group(
                                    'Scene editing',
                                    'Copy and paste elements or whole groups. Paste or duplicate without automation (cmd+shift+v) to keep the current pose and leave the keyframes behind.',
                                    'Expand or collapse all groups from the scene hierarchy or automation timeline. Projects now open with groups collapsed.',
                                    'Navigate the scene hierarchy with the keyboard and search shared properties when editing several elements.',
                                    'Whole Bar mode in Chord Estimate Display looks at all the notes in the current bar and holds the chord until the next one.'
                                ),
                                group(
                                    'Timeline and audio',
                                    'Drag MIDI and audio clips together with live previews and overlap protection, then undo the whole move in one go.',
                                    'Import MIDI and audio files together with one Import files button.',
                                    'Drag the track volume to adjust it and see the playback range highlighted in the ruler.',
                                    'Create a timeline-track macro for MIDI or audio and pick its default track. Track setup skips inputs you already connected.'
                                ),
                                group(
                                    'Big projects should feel a lot less sluggish (by yuuntal)',
                                    'Smoother preview playback and snappier scene hierarchy and automation editing.',
                                    'Open the editor while audio gets ready in the background. Switching projects from the welcome screen uses less memory, too.',
                                    'Faster saves, faster pitch analysis, and smaller spectrogram caches. Older builds may redo audio analysis when opening a newly saved project.'
                                ),
                                'App errors show a recovery screen instead of a blank window',
                                'Linux x64 builds, available as Debian packages and portable ZIPs',
                                'Community opens on plugins by default'
                            ),
                            group(
                                'Bugfixes',
                                'Fixed scene multi-select, inline renaming, and deleting from the right-click menu. Fully transparent elements are selectable again.',
                                'Fixed preview and perspective rendering after resizing, including height-only changes, and restored the stage size after export.',
                                'Fixed timeline selection, playback range handles, and overlap checks when moving trimmed clips.',
                                'Text automation keeps its keyframes without showing a curve editor, and Backspace inside a tempo value edits the text without deleting the keyframe.',
                                'Fixed playback while audio is still getting ready, volume changes on muted tracks, and stale peak hold after clip edits.',
                                'Audio-analysis progress follows queued jobs, and the prompts stay clear of track setup.',
                                'Desktop recovery saves keep running during playback.',
                                'Corrected Community download counts and plugin compatibility handling',
                                'Fixed Windows keyboard focus after native dialogs and invalid MIDI tempo handling'
                            ),
                        ]}
                    />

                    <ChangelogEntry
                        version="0.16.0"
                        date="8-10-26"
                        notes={[
                            group(
                                'MVMNT is now a desktop app for macOS and Windows',
                                'Rendering speed ++',
                                'Streams renders directly to disk',
                                'Hidden-window CLI rendering',
                                'fonts now embed in scene files so that they work offline',
                                'Autosave'
                            ),
                            group(
                                'Clip timeline improvements',
                                'Separate tracks and clips for both MIDI and audio, with multiple clips per track',
                                'Clip selection and manipulation (standard copy, paste, whatnot)',
                                'Clip resolver for same track selection semantics',
                                'Improved midi and audio display',
                                'Clips retain leading silence visually',
                                'First MIDI import sets bpm + time signature',
                                'Replaced cryptic +0|1 labels with readable Start bar|beat|tick'
                            ),
                            group(
                                'Scene Element Improvements',
                                'Graph structure allows groups and recursive transforms!',
                                'Improved element reordering and graph reparenting',
                                'Multiselect: transform, edit properties in batches',
                                'Pseudo-3d perspective transform',
                                'New builtin elements: Vectorscope and spectrogram',
                                'Improved chord estimation algorithm',
                                'Shift+A add element menu',
                                'System for custom property panel ui elements'
                            ),
                            group(
                                'API 2.0',
                                'Removed API 1.0 support (all elements must be updated to API 2.0)',
                                'Plugin SDK 2 and CLI tools for custom elements',
                                'Documented boundaries between application internals and the plugin API',
                                'Keyframe calculus helpers',
                                'Simulation system (experimental)'
                            ),
                            group(
                                'Other misc Features',
                                'Improved graphics caching',
                                'Transparent video export',
                                'Bulk edit keyframe interpolation',
                                'MIDI Audio synthesized preview',
                                'Progress bar for audio feature calculation',
                                'Arbitrary time division snapping (joserizzal req)',
                                'Double click to manually enter tempo values in tempo automation',
                                'Change duplicate element name behaviour (no more _copy chains, ivlayz req)',
                                'Analytics',
                                'Automatic update checking',
                                'Custom color picker with system level eyedropper',
                                'Improved metadata creation logic',
                                'Live scene time tracking in document metadata'
                            ),
                            group(
                                'Audio optimisation',
                                'Removed deprecated inline scene export, track-level audio placement, and legacy audio sampling paths',
                                'Audio feature caches now write V4 channelLayout metadata (V3 scenes are migrated on import)',
                                'Moved document audio to IndexedDB to reduce memory use',
                                'Removed audio data from undo payloads (deleting an audio track should actually clear memory now)',
                                'Reduced peak memory use during save and export',
                                'Added progress indicators for save and load, and abort option'
                            ),
                        ]}
                    />

                    <ChangelogEntry
                        version="0.15.4"
                        date="1-7-26"
                        notes={[
                            group(
                                'Bugfixes',
                                'allow empty text keyframe',
                                'Constant interpolation now flips on tick rather than one tick after, so you can see the value of the keyframe at its tick.'
                            ),
                            'Changed most rotation units back to degrees from radians',
                            'New rescale/reposition change resolution behaviour',
                            'Blender dope-sheet like selection behaviour for header keyframes',
                        ]}
                    />

                    <ChangelogEntry
                        version="0.15.3"
                        date="15-6-26"
                        notes={[
                            group(
                                'Bugfixes',
                                '"Incompatble with this version of MVMNT" appear in the community page even if untrue.',
                                'Keyframe no drag and sticky drag (default browser behaviour interference)',
                                'Ctrl Z would not restore automation',
                                'Add menu submenu position incorrect on long plugin list'
                            ),
                            'Cleaned up some timeline panel code and made tracks fixed-height',
                        ]}
                    />

                    <ChangelogEntry
                        version="0.15.2"
                        date="15-6-26"
                        notes={[
                            'Fixed bug which made japanese impossible to type into macros',
                            'Improved renderobject constructor consistency (all take options object, deprecated old constructors)',
                            'Added pixelgrid render object for easier drawing of pixel-art stuff',
                            'Implemented transparent png export',
                            'Bumped API version',
                            'Made some new plugins! (check out community page <3)',
                        ]}
                    />

                    <ChangelogEntry
                        version="0.15.1"
                        date="15-5-26"
                        notes={[
                            'fixed a bug where japanese characters broke save/load system',
                            'updated supporters in about page',
                            'moved example plugins out of the plugin directory',
                        ]}
                    />

                    <ChangelogEntry
                        version="0.15.0"
                        date="15-5-26"
                        notes={[
                            group(
                                'AUTOMATION.',
                                'Full automation editor with easing & custom beziers.',
                                'Tempo automation (finally!)',
                                'Blender-like autokey',
                                'Press I on property to keyframe, or in preview to open keyframe menu (try typing: x, y, sx, sy, r, t)'
                            ),
                            group(
                                'Community page',
                                'Explore, install and share plugins in one place!',
                                'Search and filter by tags (only admins can make tags for now)',
                                "I'm not going to talk about the boring authentication and database stuff but its there"
                            ),
                            group(
                                'Builtin content improvements',
                                'New note animations',
                                'Basic shapes element, MIDI CC monitor',
                                'Notes Playing Display given two new display modes inspired by tn-shi and ableton push respectively',
                                'Stabilise layout bounds',
                                'Implemented musicpy-like algo for Chord Estimate Display',
                                'Rework audio reactive elements for accuracy and flexibility',
                                'Notes played tracker is formattable now'
                            ),
                            group(
                                'Custom element system',
                                'Implemented API (Data access, helpers, asset management, etc)',
                                "Wrote documentation and quickstart guides. Shouldn't take more than 15 minutes to make a simple element.",
                                'Added helper scripts for templates and compilation',
                                'Version conflict management (elements specify compatible API versions, and the host will load the closest match available)'
                            ),
                            group(
                                'General UX',
                                "Many, many changes but I'll only put the bigger ones here",
                                'Browser, indexeddb based saving (no more infinite downloaded copies!)',
                                'Implemented property tabs for better organisation of complex elements',
                                'Remember opened property groups',
                                'Edit metadata in export modal',
                                'Make builtin element property taxonomy more consistent',
                                'Remove easy mode',
                                'Rework selection system for predictability (delete works as expected! wow!)',
                                'Added multiline string prop'
                            ),
                            group(
                                'Timeline UX',
                                'The timeline panel alone has over 7k lines of code now. I hate it.',
                                'Improved timeline navigation (scroll in peace!)',
                                'Navigation shortcuts (shift 1, shift 2, +, -, arrows, ...)',
                                'Adaptive snapping based on zoom (S to toggle)'
                            ),
                            group(
                                'Render Object improvements',
                                'Support for blend modes, filters and layers',
                                'Improved glow logic (offscreen rendering, separate glow pass to avoid per-shape compositing artifacts)',
                                'Implemented origin calculations for more intuitive rotation and scaling'
                            ),
                            group(
                                'Image and asset management',
                                'Explicit lifecycle management',
                                'Drag and drop image creation',
                                'Support for sparrow atlases (like FNF!)',
                                'Generalised image render object to VisualMedia for better flexibility and atlas support'
                            ),
                            group(
                                'Internals',
                                'Reduced compute load of MIDI Preview',
                                'Allow elements to access raw audio data'
                            ),
                        ]}
                    />

                    <ChangelogEntry
                        version="0.14.0"
                        date="20-1-26"
                        notes={[
                            'Implemented audio feature extraction and analysis',
                            'Added audio elements (volume meter, oscilloscope, spectrum analyzer)',
                            'Overhauled properties system for improved UX and template compatibility',
                            'Improved responsiveness through lazy loading and user indicators',
                            'Added new templates',
                            'Improved chord estimation controls',
                            'Improved color selection with picker and alpha support',
                            'Bugfixes (weird midi parser issues, negative offsets, scroll desync)',
                        ]}
                    />

                    <ChangelogEntry
                        version="0.13.0"
                        date="05-10-25"
                        notes={[
                            'Added audio track support: playback, export, mixing',
                            'Added custom font upload manager in scene settings',
                            'Various UI/UX improvements',
                            'Added video codec selection (AVC, VP8, VP9, AV1, HEVC, etc)',
                            'Reworked entire document store system for improved reliability and modularity',
                            'Allowed panel dragging and resizing',
                            'Added easy mode',
                            'Midi track visual aid',
                            'Save files now embed audio and midi data, and compress to radically reduce file sizes.',
                        ]}
                    />
                    <ChangelogEntry
                        version="0.12.1"
                        date="19-09-25"
                        notes={[
                            'Improved undo stack reliability and snapshot creation',
                            'fixed various minor ui/ux issues (scrolling disabled, unreliable ',
                            'Developed ptsd from trying to improve the ctrl z feature',
                        ]}
                    />

                    <ChangelogEntry
                        version="0.12.0"
                        date="12-09-25"
                        notes={[
                            'Overhauled timing & MIDI system (timeline panel, better arrangement)',
                            'Improved save/load format',
                            'Added the legendary ctrl z',
                            'Added homepage, improved styling',
                            'Migrated to MediaBunny for faster exports & responsiveness',
                            'Partial migration to Zustand (more responsive UI)',
                            'TailwindCSS adoption for consistency & dev speed',
                        ]}
                    />
                    <ChangelogEntry
                        version="0.11.5"
                        date="24-08-25"
                        notes={[
                            'Added chord estimation element',
                            'Added played notes tracker element',
                            'Added playing notes display element',
                        ]}
                    />
                    <ChangelogEntry
                        version="0.11.4"
                        date="24-08-25"
                        notes={[
                            'Changed bounding box handling logic (includeInLayoutBounds flag)',
                            'Cleaned up some renderObject logic',
                        ]}
                    />
                    <ChangelogEntry
                        version="0.11.3"
                        date="24-08-25"
                        notes={['Added Moving Notes Piano Roll', 'Fixed piano not rendering', 'General UI tidy-up']}
                    />
                    <ChangelogEntry
                        version="0.11.2"
                        date="17-08-25"
                        notes={[
                            'Added GIF support',
                            'Fixed save/load z-index functionality',
                            'Refactored image load logic',
                        ]}
                    />
                    <ChangelogEntry
                        version="0.11.1"
                        date="16-08-25"
                        notes={[
                            'Bugfixes (properties panel actually shows properties)',
                            'Onboarding overlay',
                            'Source opened publicly',
                            'UI improvements (logo button)',
                            'Spacebar playback control corner cases handled',
                            'OpenGraph meta',
                        ]}
                    />
                    <ChangelogEntry version="0.11.0" date="—" notes={['Initial beta release']} />
                </div>
            </main>
        </div>
    );
};

type ChangelogNote = string | { label: string; notes: ChangelogNote[] };

function group(label: string, ...notes: ChangelogNote[]): ChangelogNote {
    return { label, notes };
}

function ChangelogNotes({ notes, nested = false }: { notes: ChangelogNote[]; nested?: boolean }) {
    return (
        <ul className={`list-disc list-inside space-y-1 ${nested ? 'mt-1 ml-5' : 'text-sm text-neutral-300'}`}>
            {notes.map((note) =>
                typeof note === 'string' ? (
                    <li key={note}>{note}</li>
                ) : (
                    <li key={note.label}>
                        {nested ? (
                            <span className="font-semibold">{note.label}</span>
                        ) : (
                            <h3 className="inline font-semibold">{note.label}</h3>
                        )}
                        <ChangelogNotes notes={note.notes} nested />
                    </li>
                )
            )}
        </ul>
    );
}

function ChangelogEntry({ version, date, notes }: { version: string; date: string; notes: ChangelogNote[] }) {
    return (
        <section className="p-6 rounded bg-neutral-900 border border-neutral-800">
            <div className="flex items-baseline justify-between mb-3">
                <h2 className="text-lg font-semibold text-white">v{version}</h2>
                <span className="text-xs text-neutral-500 font-mono">{date}</span>
            </div>
            <ChangelogNotes notes={notes} />
        </section>
    );
}

export default ChangelogPage;
