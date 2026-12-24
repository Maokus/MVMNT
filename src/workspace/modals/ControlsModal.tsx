import { FloatingFocusManager, FloatingOverlay, useFloating } from '@floating-ui/react';
import { FaTimes } from 'react-icons/fa';
import { isControlsShortcut, isDeveloperOverlayShortcut } from '@context/shortcuts/overlayShortcuts';
import { useGlobalShortcut } from '@context/shortcuts/shortcutRegistry';
import { Button } from '@workspace/components/Button';

const sections = [
    {
        title: 'Preview',
        rows: [
            ['Shift + 1', 'Fit canvas and visible artwork'],
            ['Shift + 2', 'Fit selected elements'],
            ['Shift + 0', 'Reset zoom and pan'],
            ['⌘/Ctrl + 0', 'Reset zoom and pan'],
            ['⌘/Ctrl + scroll', 'Zoom around pointer'],
            ['Two-finger scroll', 'Pan preview'],
            ['Middle-button drag', 'Pan preview'],
            ['Double middle-click', 'Reset zoom and pan'],
            ['Shift + A', 'Add element'],
            ['I', 'Insert keyframe for the selected node'],
            ['Alt + drag element', 'Duplicate dragged selection'],
            ['Alt + drag scale handle', 'Scale around the pivot'],
            ['Shift + drag rotation handle', 'Snap rotation to 15°'],
            ['⌘/Ctrl + drag element', 'Bypass move snapping'],
            ['Arrow keys', 'Nudge selected elements by 1'],
            ['Shift + arrows', 'Nudge selected elements by 10'],
            ['Right-click', 'Clear preview selection'],
        ],
    },
    {
        title: 'Timeline',
        rows: [
            ['← / →', 'Move one beat'],
            ['⌘/Ctrl + ← / →', 'Move playhead one tick (any editor)'],
            ['Shift + 1', 'Fit all timeline content'],
            ['Shift + 2', 'Fit timeline selection'],
            ['F', 'Frame selection, or center on playhead'],
            ['J / K', 'Previous / next keyframe (automation pane)'],
            ['= / + / −', 'Zoom timeline'],
            ['S', 'Toggle snapping'],
            ['⌘/Ctrl + A', 'Select all clips (clip pane)'],
            ['⌘/Ctrl + C / V / X', 'Copy / paste / cut clips (clip pane)'],
            ['⌘/Ctrl + D', 'Duplicate clips (clip pane)'],
            ['⌘/Ctrl + C / V', 'Copy / paste keyframes (automation pane)'],
            ['⌘/Ctrl + D', 'Duplicate selected keyframes (automation pane)'],
            ['Space', 'Play / pause'],
            ['Middle-button drag', 'Pan timeline'],
            ['Horizontal scroll', 'Pan timeline'],
            ['⌘/Ctrl + scroll', 'Zoom timeline around pointer'],
        ],
    },
    {
        title: 'Scene editing',
        rows: [
            ['↑ / ↓', 'Move selection in the scene hierarchy'],
            ['← / →', 'Collapse, expand, or step in and out of a group'],
            ['Home / End', 'Jump to the first or last hierarchy row'],
            ['F2', 'Rename the selected hierarchy row'],
            ['⌘/Ctrl + click group arrow', 'Expand / collapse the group and all descendants'],
            ['⌘/Ctrl + G', 'Group selected elements'],
            ['⌘/Ctrl + Shift + G', 'Ungroup selected elements'],
            ['⌘/Ctrl + C / V', 'Copy / paste elements and groups'],
            ['⌘/Ctrl + Shift + V', 'Paste without automation (pose at copy time)'],
            ['⌘/Ctrl + D', 'Duplicate selected elements'],
            ['Delete / Backspace', 'Delete selection in the active editor'],
            ['⌘/Ctrl + A', 'Select all in scene tree'],
            ['Esc', 'Clear scene selection (tree or preview)'],
        ],
    },
    {
        title: 'Project and help',
        rows: [
            ['⌘/Ctrl + Z', 'Undo'],
            ['⌘/Ctrl + Shift + Z', 'Redo'],
            ['⌘/Ctrl + Y', 'Redo'],
            ['⌘/Ctrl + S', 'Save'],
            ['⌘/Ctrl + Shift + S', 'Save as'],
            ['⌘/Ctrl + O', 'Open'],
            ['⌘/Ctrl + N', 'New scene'],
            ['⌘/Ctrl + ,', 'Scene settings'],
            ['?', 'Toggle Controls / Shortcuts'],
            ['Ctrl + Shift + D', 'Toggle developer overlay (when enabled)'],
        ],
    },
];

export function ControlsModal({ onClose }: { onClose: () => void }) {
    const { refs, context } = useFloating({ open: true, onOpenChange: (open) => !open && onClose() });
    useGlobalShortcut({
        id: 'modal.controls',
        domain: 'modal',
        matches: (event) => !isDeveloperOverlayShortcut(event),
        handle: (event) => {
            if (isControlsShortcut(event)) {
                event.preventDefault();
                onClose();
            }
            if ((event.ctrlKey || event.metaKey) && ['s', 'o', 'n', 'z', 'y'].includes(event.key.toLowerCase())) {
                event.preventDefault();
            }
            return true;
        },
    });
    return (
        <FloatingOverlay
            lockScroll
            className="z-[9000] flex items-center justify-center bg-black/60 p-4"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <FloatingFocusManager context={context} outsideElementsInert returnFocus initialFocus={refs.floating}>
                <section
                    ref={refs.setFloating}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="controls-title"
                    tabIndex={-1}
                    className="flex max-h-[85dvh] w-full max-w-4xl flex-col overflow-hidden rounded border border-neutral-800 bg-neutral-900 text-neutral-200 shadow-xl outline-none"
                >
                    <div className="flex shrink-0 items-center justify-between border-b border-neutral-800 py-2 pl-5 pr-3">
                        <h2 id="controls-title" className="m-0 text-lg font-semibold text-white">
                            Controls / Shortcuts
                        </h2>
                        <div className="flex items-center gap-2">
                            <kbd className="rounded border border-neutral-700 bg-neutral-800 px-1.5 py-0.5 font-mono text-xs text-neutral-300">
                                ?
                            </kbd>
                            <Button
                                variant="icon-lg"
                                size="full"
                                onClick={onClose}
                                aria-label="Close Controls / Shortcuts"
                                aria-keyshortcuts="?"
                            >
                                <FaTimes size={16} />
                            </Button>
                        </div>
                    </div>
                    <div className="grid items-start gap-4 overflow-y-auto p-4 sm:grid-cols-2">
                        {sections.map((section) => (
                            <div key={section.title} className="min-w-0 rounded border border-neutral-800">
                                <h3 className="border-b border-neutral-800 bg-neutral-800/60 px-3 py-2 text-sm font-semibold text-white">
                                    {section.title}
                                </h3>
                                <dl className="m-0 divide-y divide-neutral-800/70">
                                    {section.rows.map(([keys, label]) => (
                                        <div
                                            key={`${keys}:${label}`}
                                            className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-1.5 text-xs"
                                        >
                                            <dt className="min-w-0 flex-1 text-neutral-300">{label}</dt>
                                            <dd className="m-0 max-w-full">
                                                <kbd className="inline-block rounded border border-neutral-700 bg-neutral-800 px-1.5 py-0.5 font-mono text-[11px] text-neutral-200">
                                                    {keys}
                                                </kbd>
                                            </dd>
                                        </div>
                                    ))}
                                </dl>
                            </div>
                        ))}
                    </div>
                </section>
            </FloatingFocusManager>
        </FloatingOverlay>
    );
}
