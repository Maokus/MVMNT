import type { Menu, MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { applicationMenuTemplate, updateWorkspaceMenu } from '../../../electron/application-menu';

const stable = { channel: 'stable', displayVersion: '0.16.0', isPackaged: true } as const;
const developmentRoles = ['reload', 'forceReload', 'toggleDevTools'];

function submenu(template: MenuItemConstructorOptions[], name: string) {
    return template.find((item) => item.label === name || item.role === name)?.submenu as MenuItemConstructorOptions[];
}

describe('native application menu', () => {
    it.each(['darwin', 'win32', 'linux'] as const)('preserves native menus and release actions on %s', (platform) => {
        const template = applicationMenuTemplate(platform, stable, vi.fn(), vi.fn());
        expect(template.map((item) => item.label ?? item.role)).toEqual([
            ...(platform === 'darwin' ? ['appMenu'] : []),
            'File',
            'editMenu',
            'View',
            'windowMenu',
            'help',
        ]);
        expect(submenu(template, 'File').at(-1)?.role).toBe(platform === 'darwin' ? 'close' : 'quit');
        expect(submenu(template, 'View').flatMap(({ role }) => (role ? [role] : []))).toEqual([
            'resetZoom',
            'zoomIn',
            'zoomOut',
            'togglefullscreen',
        ]);
        expect(submenu(template, 'View').find(({ role }) => role === 'resetZoom')?.accelerator).toBe('CmdOrCtrl+Alt+0');
        const version = submenu(template, 'help').find(({ label }) => label === 'MVMNT v0.16.0');
        if (platform === 'darwin') expect(version).toBeUndefined();
        else expect(version?.enabled).toBe(false);
    });

    it.each([
        ['development', false, developmentRoles],
        ['development', true, []],
        ['nightly', false, []],
        ['nightly', true, []],
    ] as const)('gates developer actions for %s builds (packaged: %s)', (channel, isPackaged, expected) => {
        const template = applicationMenuTemplate('darwin', { ...stable, channel, isPackaged }, vi.fn(), vi.fn());
        const roles = submenu(template, 'View').map((item) => item.role);
        expect(developmentRoles.filter((role) => roles.some((itemRole) => itemRole === role))).toEqual(expected);
    });

    it('dispatches View and Help commands and reflects renderer state in the native items', () => {
        const onCommand = vi.fn();
        const openGitHub = vi.fn();
        const template = applicationMenuTemplate('win32', stable, onCommand, openGitHub);
        const items = [...submenu(template, 'View'), ...submenu(template, 'help')];
        expect(items.find(({ id }) => id === 'controls')?.label).toBe('Controls / Shortcuts… (?)');
        const menu = { getMenuItemById: (id: string) => items.find((item) => item.id === id) } as unknown as Menu;
        const panelItems = items.filter((item) => item.id?.startsWith('toggle-panel:'));
        expect(panelItems.map((item) => item.label)).toEqual(['Assets', 'Elements', 'Properties', 'Macros']);
        expect(panelItems.every((item) => item.type === 'checkbox' && !item.enabled && !item.checked)).toBe(true);

        updateWorkspaceMenu(menu, ['assets', 'properties']);
        expect(panelItems.map((item) => item.checked)).toEqual([true, false, true, false]);
        expect(panelItems.every((item) => item.enabled)).toBe(true);

        for (const item of items) {
            if (item.enabled !== false) item.click?.({} as never, undefined, {} as never);
        }
        expect(onCommand.mock.calls.flat()).toEqual([
            'toggle-panel:assets',
            'toggle-panel:elements',
            'toggle-panel:properties',
            'toggle-panel:macros',
            'reset-layout',
            'help',
            'controls',
            'community',
        ]);
        expect(openGitHub).toHaveBeenCalledOnce();

        updateWorkspaceMenu(menu, null);
        expect(items.filter((item) => item.id).every((item) => item.enabled === false && !item.checked)).toBe(true);
    });
});
