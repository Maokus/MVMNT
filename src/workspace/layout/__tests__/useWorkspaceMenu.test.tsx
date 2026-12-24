import { act, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopMenuCommand, MvmntDesktopApi } from '../../../../electron/shared/desktop-api';
import { useWorkspacePanelsStore } from '@state/workspacePanelsStore';
import { useWorkspaceMenu } from '../useWorkspaceMenu';

let dispatch: (command: DesktopMenuCommand) => void;
const setWorkspaceState = vi.fn();
const unsubscribe = vi.fn();
const actions = { help: vi.fn(), controls: vi.fn(), community: vi.fn() };

beforeEach(() => {
    vi.clearAllMocks();
    useWorkspacePanelsStore.getState().reset();
    const menu: MvmntDesktopApi['menu'] = {
        onCommand: (callback) => {
            dispatch = callback;
            return unsubscribe;
        },
        setWorkspaceState,
    };
    vi.stubGlobal('mvmntDesktop', { menu });
});

afterEach(() => vi.unstubAllGlobals());

describe('workspace native menu bridge', () => {
    it('publishes the current layout and tracks native toggles, dock hides, and layout reset', () => {
        const layout = useWorkspacePanelsStore.getState;
        layout().toggle('macros');
        const { unmount } = renderHook(() => useWorkspaceMenu(actions, false));
        expect(setWorkspaceState).toHaveBeenLastCalledWith(['assets', 'elements', 'properties']);

        act(() => dispatch('toggle-panel:macros'));
        expect(setWorkspaceState).toHaveBeenLastCalledWith(['assets', 'elements', 'properties', 'macros']);
        expect(layout().sections.right[1].active).toBe('macros');

        act(() => layout().toggle('properties'));
        expect(setWorkspaceState).toHaveBeenLastCalledWith(['assets', 'elements', 'macros']);

        act(() => dispatch('reset-layout'));
        expect(setWorkspaceState).toHaveBeenLastCalledWith(['assets', 'elements', 'properties', 'macros']);
        expect(layout().sections.right.map(({ active }) => active)).toEqual(['elements', 'properties']);

        unmount();
        act(() => layout().toggle('assets'));
        expect(setWorkspaceState).toHaveBeenLastCalledWith(null);
        expect(unsubscribe).toHaveBeenCalledOnce();
    });

    it('routes native Help actions and lets ? open Controls / Shortcuts outside text fields', () => {
        const { rerender } = renderHook(({ open }) => useWorkspaceMenu(actions, open), {
            initialProps: { open: false },
        });
        act(() => {
            dispatch('help');
            dispatch('community');
            dispatch('controls');
        });
        expect(actions.help).toHaveBeenCalledOnce();
        expect(actions.community).toHaveBeenCalledOnce();
        expect(actions.controls).toHaveBeenCalledOnce();

        const input = document.createElement('input');
        document.body.append(input);
        try {
            expect(fireEvent.keyDown(input, { key: '?', code: 'Slash', shiftKey: true })).toBe(true);
            expect(actions.controls).toHaveBeenCalledOnce();
        } finally {
            input.remove();
        }
        fireEvent.keyDown(document.body, { key: '?', code: 'Slash', shiftKey: true });
        expect(actions.controls).toHaveBeenCalledTimes(2);

        rerender({ open: true });
        fireEvent.keyDown(document.body, { key: '?', code: 'Slash', shiftKey: true });
        expect(actions.controls).toHaveBeenCalledTimes(2);
    });
});
