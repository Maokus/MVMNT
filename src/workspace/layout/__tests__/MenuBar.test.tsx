import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { UndoProvider } from '@context/UndoContext';
import { dispatchSceneCommand } from '@state/scene';
import { useSceneStore } from '@state/sceneStore';
import MenuBar from '../MenuBar';

const renameScene = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const saveToLocal = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const saveAs = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const leaveWorkspace = vi.hoisted(() => vi.fn().mockResolvedValue(true));

vi.mock('@context/SceneContext', () => ({
    useScene: () => ({
        sceneName: 'Untitled',
        renameScene,
        saveToLocal,
        saveAs,
        isDirty: false,
        leaveWorkspace,
    }),
}));

vi.mock('@workspace/templates/useTemplateApply', () => ({ useTemplateApply: () => vi.fn() }));

function CurrentLocation() {
    const { pathname } = useLocation();
    return <output aria-label="Current location">{pathname}</output>;
}

const renderMenuBar = (onCommunity?: () => void) =>
    render(
        <MemoryRouter initialEntries={['/workspace']}>
            <UndoProvider>
                <MenuBar onCommunity={onCommunity} />
            </UndoProvider>
            <CurrentLocation />
        </MemoryRouter>
    );

describe('MenuBar project name and save', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('shows the project name in the bar and renames it from there', () => {
        renderMenuBar();

        fireEvent.doubleClick(screen.getByText('Untitled'));
        const input = screen.getByLabelText('Project name');
        fireEvent.change(input, { target: { value: 'My Song' } });
        fireEvent.keyDown(input, { key: 'Enter' });

        expect(renameScene).toHaveBeenCalledWith('My Song');
    });

    it('focuses the inline editor from Rename and discards the draft on Escape', () => {
        renderMenuBar();
        const options = screen.getByRole('button', { name: 'Scene options' });
        options.focus();
        fireEvent.click(options);
        fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));

        const input = screen.getByRole('textbox', { name: 'Project name' });
        expect(input).toHaveFocus();
        expect(input).toHaveValue('Untitled');
        fireEvent.change(input, { target: { value: 'Discard this' } });
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(renameScene).not.toHaveBeenCalled();
        expect(screen.getByText('Untitled')).toBeInTheDocument();

        fireEvent.click(options);
        fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
        const reopened = screen.getByRole('textbox', { name: 'Project name' });
        fireEvent.change(reopened, { target: { value: 'From the menu' } });
        fireEvent.keyDown(reopened, { key: 'Enter' });
        expect(renameScene).toHaveBeenCalledExactlyOnceWith('From the menu');
    });

    it('saves and saves as from the scene options menu', () => {
        renderMenuBar();

        fireEvent.click(screen.getByRole('button', { name: 'Scene options' }));
        fireEvent.click(screen.getByText('Save'));

        fireEvent.click(screen.getByRole('button', { name: 'Scene options' }));
        fireEvent.click(screen.getByText('Save As…'));

        expect(saveToLocal).toHaveBeenCalledTimes(1);
        expect(saveAs).toHaveBeenCalledTimes(1);
    });

    it('keeps the home logo and Community action alongside the project tools', () => {
        const onCommunity = vi.fn();
        renderMenuBar(onCommunity);

        expect(screen.getByRole('link', { name: 'MVMNT' })).toHaveAttribute('href', '/');
        expect(screen.queryByRole('button', { name: 'View' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Help' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Community' }));
        expect(onCommunity).toHaveBeenCalledOnce();
    });

    it('uses the workspace leave flow when the Home icon is clicked', async () => {
        leaveWorkspace.mockResolvedValueOnce(false);
        renderMenuBar();
        const link = screen.getByRole('link', { name: 'Home' });

        await act(async () => fireEvent.click(link));
        expect(leaveWorkspace).toHaveBeenCalledOnce();
        expect(screen.getByLabelText('Current location')).toHaveTextContent('/workspace');

        fireEvent.click(link);
        await waitFor(() => expect(screen.getByLabelText('Current location')).toHaveTextContent(/^\/$/));
        expect(leaveWorkspace).toHaveBeenCalledTimes(2);
    });

    it('applies history from the toolbar and updates both buttons after keyboard undo', () => {
        renderMenuBar();
        const undo = screen.getByRole('button', { name: 'Undo' });
        const redo = screen.getByRole('button', { name: 'Redo' });
        const elementId = 'toolbar-undo';
        const getElement = () => useSceneStore.getState().elements[elementId];

        expect(undo).toBeDisabled();
        expect(redo).toBeDisabled();
        act(() => {
            dispatchSceneCommand({ type: 'addElement', elementType: 'textOverlay', elementId, config: {} });
        });
        expect(undo).toBeEnabled();
        expect(getElement()).toBeDefined();

        fireEvent.click(undo);
        expect(getElement()).toBeUndefined();
        expect(undo).toBeDisabled();
        expect(redo).toBeEnabled();

        fireEvent.click(redo);
        expect(getElement()).toBeDefined();
        expect(undo).toBeEnabled();
        expect(redo).toBeDisabled();

        fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
        expect(getElement()).toBeUndefined();
        expect(undo).toBeDisabled();
        expect(redo).toBeEnabled();
    });
});
