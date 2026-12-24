import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useScene } from '@context/SceneContext';
import { useUndo } from '@context/UndoContext';
import logo from '@assets/Logo_Transparent.png';
import { FaCog, FaEllipsisV, FaFileExport, FaPen, FaSave } from 'react-icons/fa';
import { LuHouse, LuRedo2, LuUndo2 } from 'react-icons/lu';
import SceneSettingsModal from '@workspace/modals/SceneSettingsModal';
import { BrowseTemplatesButton } from '@workspace/templates/BrowseTemplatesButton';
import { easyModeTemplates } from '@workspace/templates/easyModeTemplates';
import { useTemplateApply } from '@workspace/templates/useTemplateApply';
import type { TemplateDefinition } from '@workspace/templates/types';
import { matchesShortcut, useGlobalShortcut } from '@context/shortcuts/shortcutRegistry';
import { Button, buttonClasses } from '@workspace/components/Button';
import { CommandContextMenu, type CommandMenuEntry } from '@workspace/components/CommandContextMenu';
import { useDocumentSaveStatusStore } from '@state/documentSaveStatusStore';

const DEFAULT_DOCUMENT_TITLE = 'MVMNT – Interactive MIDI Visualizer';

export function DocumentSaveStatus() {
    const { phase, progress, message, details, queued } = useDocumentSaveStatusStore((state) => ({
        phase: state.phase,
        progress: state.progress,
        message: state.message,
        details: state.details,
        queued: state.queued,
    }));
    if (phase === 'idle') return null;

    const tone =
        phase === 'error'
            ? 'border-red-800 bg-red-950 text-red-200'
            : phase === 'warning'
              ? 'border-amber-800 bg-amber-950 text-amber-200'
              : 'border-neutral-800 bg-neutral-800 text-neutral-200';
    const label = queued && phase === 'saving' ? `${message} · latest queued` : message;

    return (
        <div
            className={`relative max-w-52 overflow-hidden rounded border px-2 py-1 text-[11px] leading-none ${tone}`}
            role="status"
            aria-live="polite"
            title={details.length > 0 ? details.join('\n') : label}
        >
            <span className="block truncate">{label}</span>
            {phase === 'saving' && typeof progress === 'number' ? (
                <span
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-neutral-700"
                    role="progressbar"
                    aria-label="Project save progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(progress * 100)}
                >
                    <span className="block h-full bg-sky-400" style={{ width: `${progress * 100}%` }} />
                </span>
            ) : null}
        </div>
    );
}

interface MenuBarProps {
    onCommunity?: () => void;
}

/** Menu-bar dropdown anchored under its trigger; the shared context menu owns outside-click and Escape. */
const MenuButton: React.FC<{
    label: string;
    entries: readonly CommandMenuEntry[];
    icon: React.ReactNode;
}> = ({ label, entries, icon }) => {
    const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
    const open = position !== null;

    return (
        <>
            <Button
                variant="icon-lg"
                aria-label={label}
                title={label}
                aria-haspopup="menu"
                aria-expanded={open}
                className={open ? 'bg-neutral-700 text-white' : undefined}
                onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    setPosition((previous) => (previous ? null : { x: rect.left, y: rect.bottom + 4 }));
                }}
            >
                {icon}
            </Button>
            {position ? (
                <CommandContextMenu
                    position={position}
                    entries={entries}
                    onClose={() => setPosition(null)}
                    ariaLabel={`${label} menu`}
                />
            ) : null}
        </>
    );
};

const MenuBar: React.FC<MenuBarProps> = ({ onCommunity }) => {
    const { sceneName, renameScene, saveToLocal, saveAs, isDirty, leaveWorkspace } = useScene();
    const { canUndo, canRedo, undo, redo } = useUndo();
    const navigate = useNavigate();
    const [isEditingName, setIsEditingName] = useState(false);
    const sceneNameInputRef = useRef<HTMLInputElement>(null);
    // temporary local state while editing so user can clear the input fully
    const [tempSceneName, setTempSceneName] = useState<string>(sceneName || '');
    const [showSettingsModal, setShowSettingsModal] = useState(false);
    const templates = useMemo(() => easyModeTemplates, []);
    const hasTemplates = templates.length > 0;
    const applyTemplate = useTemplateApply();

    const handleBrowseTemplates = useCallback(
        (template: TemplateDefinition) => applyTemplate(template),
        [applyTemplate]
    );

    // The window/document title tracks the project name; the native menu no longer owns it.
    useEffect(() => {
        document.title = `${isDirty ? '● ' : ''}${sceneName || 'Untitled'} — MVMNT`;
    }, [sceneName, isDirty]);
    useEffect(
        () => () => {
            document.title = DEFAULT_DOCUMENT_TITLE;
        },
        []
    );

    useGlobalShortcut({
        id: 'document.scene-settings',
        domain: 'document',
        matches: (event) => matchesShortcut(event, { key: ',', primary: true }),
        handle: (event) => {
            event.preventDefault();
            setShowSettingsModal(true);
            return true;
        },
    });

    const startRename = () => {
        setTempSceneName(sceneName);
        setIsEditingName(true);
    };

    // The overflow menu restores focus on close. Focus the editor after that cleanup.
    useEffect(() => {
        if (isEditingName) sceneNameInputRef.current?.focus();
    }, [isEditingName]);

    const commitRename = () => {
        setIsEditingName(false);
        void renameScene(tempSceneName);
    };

    const handleSceneNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            commitRename();
        } else if (e.key === 'Escape') {
            setTempSceneName(sceneName);
            setIsEditingName(false);
        }
    };

    const handleGoHome = async (event: React.MouseEvent<HTMLAnchorElement>) => {
        event.preventDefault();
        if (await leaveWorkspace()) navigate('/');
    };

    const sceneEntries: CommandMenuEntry[] = [
        { label: 'Save', shortcut: 'Mod+S', icon: <FaSave size={14} />, onSelect: () => void saveToLocal() },
        {
            label: 'Save As…',
            shortcut: 'Mod+Shift+S',
            icon: <FaFileExport size={14} />,
            onSelect: () => void saveAs(),
        },
        { label: 'Rename', icon: <FaPen size={14} />, onSelect: startRename },
    ];

    return (
        <>
            <div className="menu-bar">
                <div className="flex shrink-0 items-center gap-1 justify-self-start">
                    <Link to="/" onClick={handleGoHome} title="Go to Home" className="mr-2">
                        <img width="40" src={logo} alt="MVMNT" />
                    </Link>
                    <Link
                        to="/"
                        onClick={handleGoHome}
                        aria-label="Home"
                        title="Home"
                        className={buttonClasses('icon', 'full')}
                    >
                        <LuHouse size={16} aria-hidden="true" />
                    </Link>
                    <Button
                        variant="icon"
                        size="full"
                        onClick={undo}
                        disabled={!canUndo}
                        aria-label="Undo"
                        title="Undo"
                        className="disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-neutral-400"
                    >
                        <LuUndo2 size={16} aria-hidden="true" />
                    </Button>
                    <Button
                        variant="icon"
                        size="full"
                        onClick={redo}
                        disabled={!canRedo}
                        aria-label="Redo"
                        title="Redo"
                        className="disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-neutral-400"
                    >
                        <LuRedo2 size={16} aria-hidden="true" />
                    </Button>
                </div>

                <div className="menu-section scene-name-section">
                    <div className="scene-name-container">
                        {isEditingName ? (
                            <form
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    commitRename();
                                }}
                            >
                                <input
                                    ref={sceneNameInputRef}
                                    type="text"
                                    className="scene-name-input"
                                    value={tempSceneName}
                                    onChange={(e) => setTempSceneName(e.target.value)}
                                    onBlur={commitRename}
                                    onKeyDown={handleSceneNameKeyDown}
                                    aria-label="Project name"
                                />
                            </form>
                        ) : (
                            <span
                                className="scene-name-display"
                                title="Double-click to rename the project"
                                onDoubleClick={startRename}
                            >
                                {sceneName}
                                {isDirty ? (
                                    <span title="Unsaved changes" style={{ marginLeft: 2, opacity: 0.7 }}>
                                        *
                                    </span>
                                ) : null}
                            </span>
                        )}

                        <DocumentSaveStatus />

                        <span className="inline-flex" data-tutorial-target="save">
                            <MenuButton label="Scene options" icon={<FaEllipsisV size={16} />} entries={sceneEntries} />
                        </span>
                        <Button
                            variant="icon-lg"
                            onClick={() => setShowSettingsModal(true)}
                            title="Scene settings"
                            aria-label="Scene settings"
                        >
                            <FaCog size={16} />
                        </Button>
                    </div>
                </div>

                <div className="menu-section menu-actions max-[480px]:col-span-2 max-[480px]:flex-wrap">
                    <Button variant="secondary" title="Community" onClick={() => onCommunity?.()}>
                        Community
                    </Button>
                    <BrowseTemplatesButton
                        templates={templates}
                        onTemplateSelect={handleBrowseTemplates}
                        className="px-3 py-1 rounded cursor-pointer text-[12px] font-semibold inline-flex items-center justify-center border border-neutral-800 bg-neutral-900 text-neutral-100 hover:bg-neutral-800 focus:outline-none"
                        disabled={!hasTemplates}
                    >
                        Browse Templates
                    </BrowseTemplatesButton>
                    <Button
                        variant="gradient"
                        onClick={() => window.dispatchEvent(new CustomEvent('open-render-modal'))}
                        data-tutorial-target="render"
                        title="Render / Export Video"
                    >
                        Render
                    </Button>
                </div>
            </div>
            {showSettingsModal && <SceneSettingsModal onClose={() => setShowSettingsModal(false)} />}
        </>
    );
};

export default MenuBar;
