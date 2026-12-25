// @vitest-environment node
/// <reference path="../../../electron/build-globals.d.ts" />
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, dialog, ipcMain } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const startup = vi.hoisted(() => ({ ready: async () => {} }));

vi.mock('electron', () => {
    const noop = () => {};
    return {
        app: {
            isPackaged: false,
            getPath: vi.fn(),
            on: noop,
            requestSingleInstanceLock: () => true,
            setAboutPanelOptions: noop,
            setName: noop,
            whenReady: () => ({
                then: (callback: () => Promise<void>) => {
                    startup.ready = callback;
                },
            }),
        },
        BrowserWindow: class {
            webContents = { on: noop, once: noop, setWindowOpenHandler: noop };
            on = noop;
            once = noop;
            loadURL = noop;
            setDocumentEdited = noop;
            setRepresentedFilename = noop;
        },
        dialog: { showMessageBox: vi.fn() },
        ipcMain: { handle: vi.fn(), on: noop },
        Menu: { buildFromTemplate: noop, setApplicationMenu: noop },
        protocol: { registerSchemesAsPrivileged: noop, handle: noop },
        session: { defaultSession: { setPermissionRequestHandler: noop, on: noop } },
    };
});

async function renameProject(filename: string) {
    const registration = vi.mocked(ipcMain.handle).mock.calls.find(([channel]) => channel === 'documents:rename');
    if (!registration) throw new Error('Rename IPC handler was not registered');
    return registration[1]({} as Electron.IpcMainInvokeEvent, { filename });
}

describe('desktop project replacement', () => {
    let directory: string;
    let sourcePath: string;
    let targetPath: string;
    let statePath: string;

    beforeEach(async () => {
        vi.resetModules();
        vi.clearAllMocks();
        directory = await mkdtemp(join(tmpdir(), 'mvmnt-rename-'));
        sourcePath = join(directory, 'Current.mvt');
        targetPath = join(directory, 'Existing.mvt');
        statePath = join(directory, 'document-state.json');
        await Promise.all([
            writeFile(sourcePath, 'current project'),
            writeFile(targetPath, 'existing project'),
            writeFile(statePath, JSON.stringify({ activeDocumentPath: sourcePath })),
        ]);
        vi.mocked(app.getPath).mockReturnValue(directory);
        vi.stubGlobal('__POSTHOG_CSP_CONNECT_SRC__', '');
        await import('../../../electron/main.js');
        await startup.ready();
    });

    afterEach(async () => {
        vi.unstubAllGlobals();
        await rm(directory, { recursive: true, force: true });
    });

    it('preserves the existing project when the source moves while Replace is open', async () => {
        const movedPath = join(directory, 'Moved.mvt');
        vi.mocked(dialog.showMessageBox).mockImplementationOnce(async () => {
            await rename(sourcePath, movedPath);
            return { response: 1, checkboxChecked: false };
        });

        expect(await renameProject('Existing.mvt')).toMatchObject({ status: 'error' });
        expect(await readFile(targetPath, 'utf8')).toBe('existing project');
        expect(await readFile(movedPath, 'utf8')).toBe('current project');
        expect(JSON.parse(await readFile(statePath, 'utf8'))).toEqual({ activeDocumentPath: sourcePath });
    });

    it('replaces the existing project and persists the new path when Replace succeeds', async () => {
        vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 1, checkboxChecked: false });

        expect(await renameProject('Existing.mvt')).toEqual({ status: 'renamed', displayName: 'Existing.mvt' });
        expect(await readFile(targetPath, 'utf8')).toBe('current project');
        await expect(readFile(sourcePath)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(JSON.parse(await readFile(statePath, 'utf8'))).toEqual({ activeDocumentPath: targetPath });
    });

    it('preserves both projects when replacement is canceled', async () => {
        vi.mocked(dialog.showMessageBox).mockResolvedValueOnce({ response: 0, checkboxChecked: false });

        expect(await renameProject('Existing.mvt')).toEqual({ status: 'canceled' });
        expect(await readFile(sourcePath, 'utf8')).toBe('current project');
        expect(await readFile(targetPath, 'utf8')).toBe('existing project');
    });
});
