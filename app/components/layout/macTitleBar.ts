/**
 * Window points at any interface size: the webview zooms the page (`--ui-zoom`, settings/apply.ts)
 * but not macOS's traffic lights, so what holds them keeps its size on screen rather than in CSS px.
 */
export const macPoints = (px: number) => `calc(${px}px / var(--ui-zoom, 1))`;

/** The Mac title bar's height, with the traffic lights centred in it; the full-screen player starts below it. */
export const MAC_TITLE_BAR_HEIGHT = macPoints(36);
