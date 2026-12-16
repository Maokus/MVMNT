import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MenuBar from '../MenuBar';

const renameScene = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const saveToLocal = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const saveAs = vi.hoisted(() => vi.fn().mockResolvedValue(true));

vi.mock('@context/SceneContext', () => ({
    useScene: () => ({
        sceneName: 'Untitled',
        renameScene,
        saveToLocal,
        saveAs,
        isDirty: false,
        leaveWorkspace: vi.fn().mockResolvedValue(true),
    }),
}));

vi.mock('@workspace/templates/useTemplateApply', () => ({ useTemplateApply: () => vi.fn() }));

const renderMenuBar = (onCommunity?: () => void) =>
    render(
        <MemoryRouter>
            <MenuBar onCommunity={onCommunity} />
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
});
