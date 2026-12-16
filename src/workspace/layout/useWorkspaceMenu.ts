import { useEffect, useRef } from 'react';
import { isTextEditingTarget, useGlobalShortcut } from '@context/shortcuts/shortcutRegistry';
import { isPanelVisible, useWorkspacePanelsStore, WORKSPACE_PANEL_IDS } from '@state/workspacePanelsStore';

export function useWorkspaceMenu(
    actions: { help: () => void; controls: () => void; community: () => void },
    controlsOpen: boolean
) {
    const actionsRef = useRef(actions);
    actionsRef.current = actions;

    useGlobalShortcut({
        id: 'document.controls',
        domain: 'document',
        enabled: !controlsOpen,
        matches: (event) =>
            !isTextEditingTarget(event.target) &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            (event.key === '?' || (event.code === 'Slash' && event.shiftKey)),
        handle: (event) => {
            event.preventDefault();
            actions.controls();
            return true;
        },
    });

    useEffect(() => {
        const menu = window.mvmntDesktop?.menu;
        if (!menu) return;

        const publish = ({ sections, hidden }: ReturnType<typeof useWorkspacePanelsStore.getState>) =>
            menu.setWorkspaceState(WORKSPACE_PANEL_IDS.filter((id) => isPanelVisible(sections, hidden, id)));

        const unsubscribeCommands = menu.onCommand((command) => {
            const layout = useWorkspacePanelsStore.getState();
            if (command === 'help' || command === 'controls' || command === 'community') {
                actionsRef.current[command]();
            } else if (command === 'reset-layout') {
                layout.reset();
            } else {
                const panel = WORKSPACE_PANEL_IDS.find((id) => command === `toggle-panel:${id}`);
                if (panel) layout.toggle(panel);
            }
        });
        const unsubscribeLayout = useWorkspacePanelsStore.subscribe((layout, previous) => {
            if (layout.sections !== previous.sections || layout.hidden !== previous.hidden) publish(layout);
        });
        publish(useWorkspacePanelsStore.getState());
        return () => {
            unsubscribeCommands();
            unsubscribeLayout();
            menu.setWorkspaceState(null);
        };
    }, []);
}
