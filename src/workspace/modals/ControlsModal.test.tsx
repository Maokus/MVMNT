import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerGlobalShortcut, resetGlobalShortcutsForTest } from '@context/shortcuts/shortcutRegistry';
import { DeveloperOverlay } from '@workspace/dev/DeveloperOverlay';
import { useWorkspaceMenu } from '@workspace/layout/useWorkspaceMenu';
import { ControlsModal } from './ControlsModal';

function Harness() {
    const [open, setOpen] = useState(false);
    useWorkspaceMenu({ help: () => {}, controls: () => setOpen(true), community: () => {} }, open);
    return (
        <>
            <button onClick={() => setOpen(true)}>controls</button>
            {open && <ControlsModal onClose={() => setOpen(false)} />}
        </>
    );
}

describe('ControlsModal', () => {
    afterEach(() => {
        cleanup();
        resetGlobalShortcutsForTest();
    });

    it('toggles with ?, blocks editor shortcuts, and restores focus on close', async () => {
        const editor = vi.fn(() => true);
        const unregister = registerGlobalShortcut({
            id: 'test.editor',
            domain: 'scene',
            matches: (event) => event.key.toLowerCase() === 'a',
            handle: editor,
        });
        const escape = vi.fn(() => true);
        registerGlobalShortcut({
            id: 'test.escape',
            domain: 'scene',
            matches: (event) => event.key === 'Escape',
            handle: escape,
        });
        render(<Harness />);
        const opener = screen.getByRole('button', { name: 'controls' });
        opener.focus();
        fireEvent.keyDown(opener, { key: '?', code: 'Slash', shiftKey: true });
        const dialog = screen.getByRole('dialog', { name: 'Controls / Shortcuts' });
        await waitFor(() => expect(dialog).toHaveFocus());
        fireEvent.keyDown(dialog, { key: 'a' });
        expect(editor).not.toHaveBeenCalled();
        fireEvent.keyDown(dialog, { key: 'Escape' });
        expect(escape).not.toHaveBeenCalled();
        expect(dialog).toBeInTheDocument();
        fireEvent.keyDown(dialog, { key: '?', code: 'Slash', shiftKey: true, repeat: true });
        expect(dialog).toBeInTheDocument();
        fireEvent.keyDown(dialog, { key: '?', code: 'Slash', shiftKey: true });
        expect(screen.queryByRole('dialog', { name: 'Controls / Shortcuts' })).not.toBeInTheDocument();
        await waitFor(() => expect(opener).toHaveFocus());
        unregister();
    });

    it('lets the developer overlay toggle on and off while Controls / Shortcuts stays open', () => {
        render(
            <>
                <Harness />
                <DeveloperOverlay />
            </>
        );
        act(() =>
            window.dispatchEvent(
                new CustomEvent('mvmnt-debug-settings-changed', { detail: { showDevelopmentOverlay: true } })
            )
        );
        expect(screen.getByText('Development Overlay')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'controls' }));
        const dialog = screen.getByRole('dialog', { name: 'Controls / Shortcuts' });
        const toggle = { key: 'D', code: 'KeyD', ctrlKey: true, shiftKey: true };
        fireEvent.keyDown(dialog, toggle);
        expect(screen.queryByText('Development Overlay')).not.toBeInTheDocument();
        fireEvent.keyDown(dialog, toggle);
        expect(screen.getByText('Development Overlay')).toBeInTheDocument();
        expect(dialog).toBeInTheDocument();
    });

    it('focuses the dialog surface rather than the close button on open', async () => {
        render(<Harness />);
        fireEvent.click(screen.getByRole('button', { name: 'controls' }));

        const dialog = screen.getByRole('dialog', { name: 'Controls / Shortcuts' });
        await waitFor(() => expect(dialog).toHaveFocus());
        expect(screen.getByRole('button', { name: 'Close Controls / Shortcuts' })).not.toHaveFocus();
    });

    it('labels preview reset, scaling, and pane-specific shortcuts', () => {
        render(<Harness />);
        fireEvent.click(screen.getByRole('button', { name: 'controls' }));
        const dialog = screen.getByRole('dialog', { name: 'Controls / Shortcuts' });
        expect(dialog).toHaveTextContent('Shift + 0');
        expect(dialog).toHaveTextContent('Alt + drag scale handle');
        expect(dialog).toHaveTextContent('Copy / paste / cut clips (clip pane)');
        expect(dialog).toHaveTextContent('Previous / next keyframe (automation pane)');
        expect(dialog).toHaveTextContent('Ctrl + Shift + D');
        expect(dialog).toHaveTextContent('Space');
        expect(dialog).not.toHaveTextContent('Space + drag');
    });
});
