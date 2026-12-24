export function isControlsShortcut(event: KeyboardEvent): boolean {
    return (
        !event.repeat &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        (event.key === '?' || (event.code === 'Slash' && event.shiftKey))
    );
}

export function isDeveloperOverlayShortcut(event: KeyboardEvent): boolean {
    return event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey && event.code === 'KeyD';
}
