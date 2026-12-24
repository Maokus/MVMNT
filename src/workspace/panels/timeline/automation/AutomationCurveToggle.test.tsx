import React from 'react';
import { cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useCurveEditor } from '@automation/hooks';
import { createChannel, elementPropertyTarget } from '@automation/types';
import { useSceneEditorStore } from '@state/sceneEditorStore';
import AutomationLaneRow from './AutomationLaneRow';

afterEach(() => {
    cleanup();
    useSceneEditorStore.getState().setAutomationExpandedCurves([]);
});

it('ignores double-clicks and stale expansion state for text content', () => {
    const channel = createChannel(elementPropertyTarget('text', 'content'), 'string');
    const { container } = render(<AutomationLaneRow channel={channel} width={600} />);
    fireEvent.doubleClick(container.querySelector('svg')!);
    expect(useSceneEditorStore.getState().automationExpandedCurves).toEqual([]);
    cleanup();
    useSceneEditorStore.getState().setAutomationExpandedCurves([channel.id]);
    const { result } = renderHook(() => useCurveEditor(channel));
    expect(result.current.curveExpanded).toBe(false);
    expect(result.current.toggleCurve).toBeUndefined();
});

it.each(['number', 'boolean', 'color'] as const)('toggles the %s curve on lane double-click', (type) => {
    const channel = createChannel(elementPropertyTarget('text', type), type);
    const { container } = render(<AutomationLaneRow channel={channel} width={600} />);
    const lane = container.querySelector('svg')!;
    fireEvent.doubleClick(lane);
    expect(useSceneEditorStore.getState().automationExpandedCurves).toEqual([channel.id]);
    fireEvent.doubleClick(lane);
    expect(useSceneEditorStore.getState().automationExpandedCurves).toEqual([]);
});
