import type { SpotifyImage } from "../spotify/types";

/**
 * Spotify returns 640/300/64px variants. Pick the smallest one that is still sharp at the
 * rendered size on this screen, so a 48px row thumbnail never downloads a 640px cover.
 */
export function pickImage(images: SpotifyImage[] | undefined | null, displayPx: number): string | undefined {
	if (!images || images.length === 0) return undefined;
	const dpr = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 3);
	const needed = displayPx * dpr;
	const sized = images.filter((img) => img.width != null);
	if (sized.length === 0) return images[0]?.url;
	const sorted = [...sized].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
	return (sorted.find((img) => (img.width ?? 0) >= needed) ?? sorted[sorted.length - 1]).url;
}
