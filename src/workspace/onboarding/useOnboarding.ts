import { useEffect, useRef, useState } from 'react';
import { useSceneStore } from '@state/sceneStore';
import { useTimelineStore } from '@state/timelineStore';
import { useSceneEditorStore } from '@state/sceneEditorStore';
import { useSceneMetadataStore } from '@state/sceneMetadataStore';
import { useDocumentRevisionStore } from '@state/documentRevisionStore';
import { useDocumentSaveStatusStore } from '@state/documentSaveStatusStore';
import { useTemplateStatusStore } from '@state/templateStatusStore';
import { useTemplateApply } from '@workspace/templates/useTemplateApply';
import { easyModeTemplates } from '@workspace/templates/easyModeTemplates';
import { analytics } from '@app/analytics';
import type { TutorialStepName } from '@app/analytics/contracts';
import { rememberOnboarding, shouldShowWelcome } from './preferences';
import { TUTORIAL_MIDI_TRACK_MACRO, TUTORIAL_TITLE_MACRO } from './tutorialMacros';

interface TutorialSession {
    id: number;
    initialTitle: string;
    initialTrackIds: string[];
    played: boolean;
    edited: boolean;
    midiImported: boolean;
    midiConnected: boolean;
    importedMidiTrackIds: string[];
    audioImported: boolean;
    saved: boolean;
    rendered: boolean;
}

export type TutorialStep =
    'play' | 'edit-title' | 'import-midi' | 'connect-midi' | 'import-audio' | 'save' | 'render' | 'complete';

function getTutorialStep(session: TutorialSession | null): TutorialStep | null {
    if (!session) return null;
    if (!session.played) return 'play';
    if (!session.edited) return 'edit-title';
    if (!session.midiImported) return 'import-midi';
    if (!session.midiConnected) return 'connect-midi';
    if (!session.audioImported) return 'import-audio';
    if (!session.saved) return 'save';
    if (!session.rendered) return 'render';
    return 'complete';
}

const completedStepFields = [
    ['played', 'play'],
    ['edited', 'edit_title'],
    ['midiImported', 'import_midi'],
    ['midiConnected', 'connect_midi'],
    ['audioImported', 'import_audio'],
    ['saved', 'save'],
    ['rendered', 'render'],
] as const;

function analyticsStep(step: TutorialStep): TutorialStepName | 'complete' {
    return step.replaceAll('-', '_') as TutorialStepName | 'complete';
}

export function useOnboarding({
    ready,
    suppressed,
    renderingVideo,
}: {
    ready: boolean;
    suppressed: boolean;
    renderingVideo: boolean;
}) {
    const [welcomeRequested, setWelcomeRequested] = useState(shouldShowWelcome);
    const [session, setSession] = useState<TutorialSession | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const loading = useRef(false);
    const nextSessionId = useRef(0);
    const reportedSteps = useRef(new Set<string>());
    const reportedDismissals = useRef(new Set<number>());
    const reportedCompletions = useRef(new Set<number>());
    const sessionRef = useRef<TutorialSession | null>(null);
    const mounted = useRef(true);
    const applyTemplate = useTemplateApply();
    sessionRef.current = session;

    const reportDismissal = (current: TutorialSession | null) => {
        if (!current || reportedDismissals.current.has(current.id)) return;
        const step = getTutorialStep(current);
        if (step && step !== 'complete') {
            reportedDismissals.current.add(current.id);
            void analytics.capture('tutorial_dismissed', { last_step: analyticsStep(step) });
        }
    };

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    // Subscribe only for the active tutorial. Loading, opening, or creating another
    // document ends the guide rather than carrying progress into unrelated work.
    useEffect(() => {
        if (!session) return;
        const initialTitle = session.initialTitle;
        const metadata = useSceneMetadataStore.getState().metadata;
        const stop = () => {
            reportDismissal(sessionRef.current);
            setSession(null);
        };
        const unsubscribers = [
            useSceneMetadataStore.subscribe((state) => {
                if (state.metadata.id !== metadata.id || state.metadata.createdAt !== metadata.createdAt) stop();
            }),
            useSceneEditorStore.subscribe((state, previous) => {
                if (state.hydrationRevision !== previous.hydrationRevision) stop();
            }),
            useTemplateStatusStore.subscribe((state) => {
                if (state.isTemplateLoading) stop();
            }),
            useTimelineStore.subscribe((state, previous) => {
                if (
                    state.transport.isPlaying &&
                    previous.transport.isPlaying &&
                    state.timeline.currentTick !== previous.timeline.currentTick
                ) {
                    setSession((current) => (current && !current.played ? { ...current, played: true } : current));
                }
                setSession((current) => {
                    if (!current) return current;
                    const importedTrackIds = state.tracksOrder.filter(
                        (trackId) => !current.initialTrackIds.includes(trackId)
                    );
                    const importedMidiTrackIds = importedTrackIds.filter(
                        (trackId) => state.tracks[trackId]?.type === 'midi'
                    );
                    const audioImported = importedTrackIds.some((trackId) => state.tracks[trackId]?.type === 'audio');
                    if (
                        importedMidiTrackIds.join() === current.importedMidiTrackIds.join() &&
                        audioImported === current.audioImported
                    ) {
                        return current;
                    }
                    return {
                        ...current,
                        importedMidiTrackIds,
                        midiImported: importedMidiTrackIds.length > 0,
                        midiConnected: importedMidiTrackIds.includes(
                            String(useSceneStore.getState().macros.byId[TUTORIAL_MIDI_TRACK_MACRO]?.value)
                        ),
                        audioImported,
                        saved: false,
                        rendered: false,
                    };
                });
            }),
            useSceneStore.subscribe((state, previous) => {
                const title = state.macros.byId[TUTORIAL_TITLE_MACRO]?.value;
                const midiTrackId = state.macros.byId[TUTORIAL_MIDI_TRACK_MACRO]?.value;
                if (
                    title === previous.macros.byId[TUTORIAL_TITLE_MACRO]?.value &&
                    midiTrackId === previous.macros.byId[TUTORIAL_MIDI_TRACK_MACRO]?.value
                )
                    return;
                if (typeof title !== 'string') {
                    stop();
                    return;
                }
                setSession((current) => {
                    if (!current) return current;
                    const edited = Boolean(title.trim()) && title !== initialTitle;
                    const midiConnected = current.importedMidiTrackIds.includes(String(midiTrackId));
                    return { ...current, edited, midiConnected, saved: false, rendered: false };
                });
            }),
            useDocumentSaveStatusStore.subscribe((state, previous) => {
                if (state.successfulSave === previous.successfulSave || !state.successfulSave) return;
                if (state.successfulSave.revision !== useDocumentRevisionStore.getState().revision) return;
                setSession((current) =>
                    current?.edited && current.midiConnected && current.audioImported
                        ? { ...current, saved: true }
                        : current
                );
            }),
        ];
        return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
        // Step changes must not replace the subscriptions or their document baseline.
    }, [session?.id]);

    useEffect(() => {
        if (!renderingVideo) return;
        setSession((current) => (current?.saved ? { ...current, rendered: true } : current));
    }, [renderingVideo]);

    const complete = Boolean(
        session?.played &&
        session.edited &&
        session.midiConnected &&
        session.audioImported &&
        session.saved &&
        session.rendered
    );
    useEffect(() => {
        if (complete && session) {
            rememberOnboarding('completed');
            if (!reportedCompletions.current.has(session.id)) {
                reportedCompletions.current.add(session.id);
                void analytics.capture('tutorial_completed', {});
            }
        }
    }, [complete, session]);

    useEffect(() => {
        if (!session) return;
        for (const [field, step] of completedStepFields) {
            if (!session[field]) continue;
            const key = `${session.id}:${step}`;
            if (reportedSteps.current.has(key)) continue;
            reportedSteps.current.add(key);
            void analytics.capture('tutorial_step_completed', { step });
        }
    }, [session]);

    const startTutorial = async () => {
        if (loading.current || suppressed || !ready) return;
        loading.current = true;
        setBusy(true);
        setError('');
        try {
            const template = easyModeTemplates.find((candidate) => candidate.id === 'kashiwadelike');
            if (!template) throw new Error('The tutorial is unavailable. You can continue with your project.');
            if (!(await applyTemplate(template, 'tutorial'))) return;
            if (!mounted.current) return;
            useTimelineStore.getState().pause();
            const title = useSceneStore.getState().macros.byId[TUTORIAL_TITLE_MACRO]?.value;
            if (typeof title !== 'string')
                throw new Error('The tutorial title control is unavailable. Please try again.');
            setSession({
                id: ++nextSessionId.current,
                initialTitle: title,
                initialTrackIds: [...useTimelineStore.getState().tracksOrder],
                played: false,
                edited: false,
                midiImported: false,
                midiConnected: false,
                importedMidiTrackIds: [],
                audioImported: false,
                saved: false,
                rendered: false,
            });
            rememberOnboarding('started');
            void analytics.capture('tutorial_started', {});
            setWelcomeRequested(false);
        } catch (cause) {
            if (mounted.current) {
                void analytics.capture('tutorial_failed', { stage: 'setup' });
                setError(cause instanceof Error ? cause.message : 'Could not load the tutorial. Please try again.');
            }
        } finally {
            loading.current = false;
            if (mounted.current) setBusy(false);
        }
    };

    return {
        showWelcome: welcomeRequested && !suppressed && (ready || busy),
        session,
        busy,
        error,
        complete,
        step: getTutorialStep(session),
        startTutorial,
        openWelcome: () => {
            setError('');
            setWelcomeRequested(true);
        },
        closeWelcome: () => {
            if (loading.current) return;
            rememberOnboarding('dismissed');
            setWelcomeRequested(false);
        },
        dismissGuide: () => {
            reportDismissal(sessionRef.current);
            rememberOnboarding(complete ? 'completed' : 'dismissed');
            setSession(null);
        },
    };
}
