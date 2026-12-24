import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UndoProvider } from '@context/UndoContext';
import { dispatchSceneCommand } from '@state/scene';
import { DeveloperOverlay } from '../DeveloperOverlay';

describe('DeveloperOverlay', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('shows one diagnostic panel at a time and samples performance only while its tab is active', async () => {
        vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] });
        const getCpuUsage = vi.fn().mockResolvedValue(12.5);
        vi.stubGlobal('mvmntDesktop', { app: { getCpuUsage } });
        render(<DeveloperOverlay />);
        act(() => {
            window.dispatchEvent(
                new CustomEvent('mvmnt-debug-settings-changed', { detail: { showDevelopmentOverlay: true } })
            );
        });

        const transportTab = screen.getByRole('tab', { name: 'Transport' });
        expect(transportTab).toHaveAttribute('aria-selected', 'true');
        expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
        expect(getCpuUsage).not.toHaveBeenCalled();

        transportTab.focus();
        fireEvent.keyDown(transportTab, { key: 'ArrowRight' });
        const performanceTab = screen.getByRole('tab', { name: 'Performance' });
        expect(performanceTab).toHaveFocus();
        expect(performanceTab).toHaveAttribute('aria-selected', 'true');
        const performancePanel = within(screen.getByRole('tabpanel', { name: 'Performance' }));
        expect(performancePanel.getByText('UI frame rate')).toBeInTheDocument();

        await act(() => vi.advanceTimersByTimeAsync(1100));
        expect(performancePanel.getByText(/\d+\.\d FPS/)).toBeInTheDocument();
        expect(performancePanel.getByText('12.5%')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('tab', { name: 'Undo' }));
        expect(screen.getByRole('tabpanel', { name: 'Undo' })).toBeInTheDocument();
        expect(screen.queryByRole('tabpanel', { name: 'Performance' })).not.toBeInTheDocument();
        const samples = getCpuUsage.mock.calls.length;
        await act(() => vi.advanceTimersByTimeAsync(2000));
        expect(getCpuUsage).toHaveBeenCalledTimes(samples);
    });

    it('reads the active undo history after the workspace controller is remounted', () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        vi.stubGlobal('getUndoStack', undefined);
        vi.stubGlobal('dumpUndo', undefined);
        render(
            <StrictMode>
                <UndoProvider>
                    <DeveloperOverlay />
                </UndoProvider>
            </StrictMode>
        );
        act(() => {
            window.dispatchEvent(
                new CustomEvent('mvmnt-debug-settings-changed', { detail: { showDevelopmentOverlay: true } })
            );
        });
        fireEvent.click(screen.getByRole('tab', { name: 'Undo' }));
        const panel = within(screen.getByRole('tabpanel', { name: 'Undo' }));
        expect(panel.getByText('0 / 0')).toBeInTheDocument();

        act(() => {
            for (const elementId of ['diagnostic-undo-first', 'diagnostic-undo-second']) {
                dispatchSceneCommand({ type: 'addElement', elementType: 'textOverlay', elementId, config: {} });
            }
            vi.advanceTimersByTime(1000);
        });
        expect(panel.getByText('2 / 2')).toBeInTheDocument();
        expect(panel.getAllByRole('listitem')).toHaveLength(2);
        const diagnostics = window as typeof window & { getUndoStack?: () => { size: number } | undefined };
        expect(diagnostics.getUndoStack?.()?.size).toBe(2);

        fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
        act(() => vi.advanceTimersByTime(1000));
        expect(panel.getByText('1 / 2')).toBeInTheDocument();

        fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
        act(() => vi.advanceTimersByTime(1000));
        expect(panel.getByText('2 / 2')).toBeInTheDocument();
    });
});
