import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MacroProvider } from '@context/MacroContext';
import { useSceneStore } from '@state/sceneStore';
import MacroConfig from '../MacroConfig';

vi.mock('@context/VisualizerContext', () => ({ useVisualizer: () => ({ visualizer: null }) }));

afterEach(() => useSceneStore.getState().clearScene());

it('uses the workspace picker for both color macro types and only edits opacity on alpha colors', async () => {
    const { createMacro } = useSceneStore.getState();
    createMacro('Primary color', { type: 'color', value: '#000000' });
    createMacro('Overlay color', { type: 'colorAlpha', value: '#00FF00FF' });
    render(
        <MacroProvider>
            <MacroConfig />
        </MacroProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Primary color: #000000' }));
    const opaquePicker = await screen.findByRole('dialog', { name: 'Color picker for Primary color' });
    expect(within(opaquePicker).queryByRole('slider', { name: 'Opacity' })).toBeNull();
    const hex = within(opaquePicker).getByRole('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value: '123456' } });
    fireEvent.blur(hex);
    expect(useSceneStore.getState().macros.byId['Primary color'].value).toBe('#123456');
    fireEvent.keyDown(hex, { key: 'Escape' });
    expect(opaquePicker).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Overlay color: #00FF00FF (100% opacity)' }));
    const alphaPicker = await screen.findByRole('dialog', { name: 'Color picker for Overlay color' });
    expect(within(alphaPicker).getByRole('slider', { name: 'Opacity' })).toBeInTheDocument();
    const opacity = within(alphaPicker).getByRole('textbox', { name: 'Opacity percent' });
    fireEvent.change(opacity, { target: { value: '50' } });
    fireEvent.blur(opacity);
    expect(useSceneStore.getState().macros.byId['Overlay color'].value).toBe('#00FF0080');
    expect(screen.getByRole('button', { name: 'Overlay color: #00FF0080 (50% opacity)' })).toBeInTheDocument();
});
