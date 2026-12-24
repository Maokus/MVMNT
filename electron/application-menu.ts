import type { Menu, MenuItemConstructorOptions } from 'electron';
import type { BuildInfo } from './shared/build-info.js';
import {
    WORKSPACE_PANEL_IDS,
    WORKSPACE_PANEL_LABELS,
    type DesktopMenuCommand,
    type DesktopWorkspaceMenuState,
} from './shared/desktop-api.js';

export function applicationMenuTemplate(
    platform: NodeJS.Platform,
    buildInfo: Pick<BuildInfo, 'channel' | 'isPackaged' | 'displayVersion'>,
    sendMenuCommand: (command: DesktopMenuCommand) => void,
    openGitHub: () => void
): MenuItemConstructorOptions[] {
    const isMac = platform === 'darwin';
    const developmentItems: MenuItemConstructorOptions[] =
        buildInfo.channel === 'development' && !buildInfo.isPackaged
            ? [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }]
            : [];
    const fileMenu: MenuItemConstructorOptions = {
        label: 'File',
        submenu: [
            { label: 'New', accelerator: 'CmdOrCtrl+N', click: () => sendMenuCommand('new') },
            { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => sendMenuCommand('open') },
            {
                role: 'recentDocuments',
                submenu: [{ role: 'clearRecentDocuments' }],
            },
            { type: 'separator' },
            { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => sendMenuCommand('save') },
            { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: () => sendMenuCommand('save-as') },
            { type: 'separator' },
            { label: 'Recovery Versions…', click: () => sendMenuCommand('recovery') },
            { label: 'Storage & Caches…', click: () => sendMenuCommand('storage') },
            { type: 'separator' },
            isMac ? { role: 'close' } : { role: 'quit' },
        ],
    };
    return [
        ...(isMac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
        fileMenu,
        { role: 'editMenu' },
        {
            label: 'View',
            submenu: [
                ...WORKSPACE_PANEL_IDS.map((id): MenuItemConstructorOptions => ({
                    id: `toggle-panel:${id}`,
                    label: WORKSPACE_PANEL_LABELS[id],
                    type: 'checkbox',
                    checked: false,
                    enabled: false,
                    click: () => sendMenuCommand(`toggle-panel:${id}`),
                })),
                {
                    id: 'reset-layout',
                    label: 'Reset Layout',
                    enabled: false,
                    click: () => sendMenuCommand('reset-layout'),
                },
                { type: 'separator' },
                ...developmentItems,
                { role: 'resetZoom', accelerator: 'CmdOrCtrl+Alt+0' },
                { role: 'zoomIn' },
                { role: 'zoomOut' },
                { type: 'separator' },
                { role: 'togglefullscreen' },
            ],
        },
        { role: 'windowMenu' },
        {
            role: 'help',
            submenu: [
                { id: 'help', label: 'Getting Started…', enabled: false, click: () => sendMenuCommand('help') },
                // The renderer owns ? so typing it in a text field does not open the shortcut guide.
                {
                    id: 'controls',
                    label: 'Controls / Shortcuts… (?)',
                    enabled: false,
                    click: () => sendMenuCommand('controls'),
                },
                { label: 'Community…', click: () => sendMenuCommand('community') },
                { type: 'separator' },
                {
                    label: 'MVMNT on GitHub',
                    click: openGitHub,
                },
                ...(isMac
                    ? []
                    : [
                          { type: 'separator' as const },
                          { label: `MVMNT v${buildInfo.displayVersion}`, enabled: false },
                      ]),
            ],
        },
    ];
}

export function updateWorkspaceMenu(menu: Menu | null, visiblePanels: DesktopWorkspaceMenuState): void {
    if (!menu) return;

    const workspaceOpen = visiblePanels !== null;
    for (const id of WORKSPACE_PANEL_IDS) {
        const item = menu.getMenuItemById(`toggle-panel:${id}`);
        if (item) {
            item.enabled = workspaceOpen;
            item.checked = visiblePanels?.includes(id) ?? false;
        }
    }
    for (const id of ['reset-layout', 'help', 'controls']) {
        const item = menu.getMenuItemById(id);
        if (item) item.enabled = workspaceOpen;
    }
}
