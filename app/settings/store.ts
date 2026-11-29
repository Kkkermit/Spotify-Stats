import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { followOtherTabs } from "../lib/storage";
import type { DesktopEffect } from "../lib/platform";
import type { TimeRange } from "../spotify/types";
import { ACCENT_IDS, DEFAULT_ACCENT_COLOR, normalizeHex, type AccentId } from "./accent";

export type ThemeId = "midnight" | "oled" | "forest" | "light" | "contrast" | "system";
export type MotionPref = "system" | "full" | "reduced";
/** Flowing album-colour background: in full screen only, everywhere, or never. */
export type AlbumBackground = "fullscreen" | "always" | "off";
/** Top charts' starting range: one of Spotify's, or all time from your listening history. */
export type DefaultRange = TimeRange | "all_time";

export interface Settings {
	theme: ThemeId;
	/** A preset colour, or "custom" for accentColor. */
	accent: AccentId;
	/** The user's own accent colour (#rrggbb), used when accent is "custom". */
	accentColor: string;
	/** Let the backdrop (album-art glow, or the desktop behind the window) show through. */
	transparency: boolean;
	/** 0-90: how see-through the background is when transparency is on. */
	transparencyLevel: number;
	/** Frosted-glass blur behind panels (costs GPU; disabled in performance mode). */
	blur: boolean;
	/** In transparent mode, tint the see-through background with the playing song's colours. */
	ambient: boolean;
	/** Flowing waves in the playing song's colours behind the app (when not transparent). */
	albumBackground: AlbumBackground;
	motion: MotionPref;
	/** Turns off blur, ambient glow and decorative animation for low-power use. */
	performance: boolean;
	desktopEffect: DesktopEffect;
	closeToTray: boolean;
	defaultRange: DefaultRange;
	previewVolume: number;
	/** User-supplied Spotify Client ID (public identifier, not a secret). */
	clientId: string;
	sidebarCollapsed: boolean;
	/** Look up lyrics on LRCLIB for the playing track. */
	lyrics: boolean;
	/** Nudge lyric timing: positive shows lyrics earlier, negative later (ms). */
	lyricsOffsetMs: number;
	/** Interface size: 1 is 100 %. */
	uiScale: number;
	/** Pick songs up where they stopped (see player/resume.ts). */
	resumeSongs: boolean;
	/** Desktop: start the Spotify app hidden when Play finds no device (see player/autostart.ts). */
	startSpotifyHidden: boolean;
	/**
	 * Shortcuts on a single key (Space, letters, / ? [). Speech input and stray key presses can
	 * set them off, so they can be turned off (WCAG 2.1.4); those with Ctrl, Alt or Shift + an
	 * arrow keep working.
	 */
	singleKeyShortcuts: boolean;
}

export const LYRICS_OFFSET_LIMIT_MS = 3_000;
export const UI_SCALE = { min: 0.75, max: 1.5, step: 0.05 } as const;

/** Clamp an interface size to the supported range, in 5 % steps. */
export function clampScale(value: number): number {
	const v = Math.round(value / UI_SCALE.step) * UI_SCALE.step;
	return Number(Math.min(UI_SCALE.max, Math.max(UI_SCALE.min, v)).toFixed(2));
}

export const DEFAULT_SETTINGS: Settings = {
	theme: "midnight",
	accent: "lime",
	accentColor: DEFAULT_ACCENT_COLOR,
	transparency: false,
	transparencyLevel: 35,
	blur: true,
	ambient: true,
	albumBackground: "fullscreen",
	motion: "system",
	performance: false,
	// Clear: apps behind the window show through. Mica only tints with the wallpaper.
	desktopEffect: "none",
	closeToTray: false,
	defaultRange: "short_term",
	previewVolume: 0.6,
	clientId: "",
	sidebarCollapsed: false,
	lyrics: true,
	lyricsOffsetMs: 0,
	uiScale: 1,
	resumeSongs: true,
	startSpotifyHidden: true,
	singleKeyShortcuts: true,
};

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
	typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
const bool = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);
const num = (value: unknown, min: number, max: number, fallback: number): number =>
	typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/**
 * Validate persisted settings field by field. Storage can hold anything (older versions,
 * manual edits, corruption), and a bad value must never crash a page.
 */
export function sanitizeSettings(raw: unknown): Settings {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = DEFAULT_SETTINGS;
	return {
		theme: pick(r.theme, ["midnight", "oled", "forest", "light", "contrast", "system"], d.theme),
		// "mint", a preset before custom colours existed, became Teal ("emerald").
		accent: pick(r.accent === "mint" ? "emerald" : r.accent, ACCENT_IDS, d.accent),
		accentColor: normalizeHex(r.accentColor) ?? d.accentColor,
		transparency: bool(r.transparency, d.transparency),
		transparencyLevel: Math.round(num(r.transparencyLevel, 0, 90, d.transparencyLevel)),
		blur: bool(r.blur, d.blur),
		ambient: bool(r.ambient, d.ambient),
		albumBackground: pick(r.albumBackground, ["fullscreen", "always", "off"], d.albumBackground),
		motion: pick(r.motion, ["system", "full", "reduced"], d.motion),
		performance: bool(r.performance, d.performance),
		desktopEffect: pick(r.desktopEffect, ["mica", "acrylic", "none"], d.desktopEffect),
		closeToTray: bool(r.closeToTray, d.closeToTray),
		defaultRange: pick(r.defaultRange, ["short_term", "medium_term", "long_term", "all_time"], d.defaultRange),
		previewVolume: num(r.previewVolume, 0, 1, d.previewVolume),
		clientId: typeof r.clientId === "string" && r.clientId.length <= 64 ? r.clientId.trim() : d.clientId,
		sidebarCollapsed: bool(r.sidebarCollapsed, d.sidebarCollapsed),
		lyrics: bool(r.lyrics, d.lyrics),
		lyricsOffsetMs: Math.round(num(r.lyricsOffsetMs, -LYRICS_OFFSET_LIMIT_MS, LYRICS_OFFSET_LIMIT_MS, d.lyricsOffsetMs) / 100) * 100,
		uiScale: clampScale(num(r.uiScale, UI_SCALE.min, UI_SCALE.max, d.uiScale)),
		resumeSongs: bool(r.resumeSongs, d.resumeSongs),
		startSpotifyHidden: bool(r.startSpotifyHidden, d.startSpotifyHidden),
		singleKeyShortcuts: bool(r.singleKeyShortcuts, d.singleKeyShortcuts),
	};
}

/**
 * Upgrade settings saved by older versions. Version 1 defaulted to Mica, which only tints with
 * the wallpaper and hides the apps behind the window, so it moves to Clear ("none").
 */
export function migrateSettings(persisted: unknown, version: number): Record<string, unknown> {
	const p = { ...(persisted && typeof persisted === "object" ? (persisted as Record<string, unknown>) : {}) };
	if (version < 2 && p.desktopEffect === "mica") p.desktopEffect = "none";
	return p;
}

interface SettingsStore extends Settings {
	set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
	reset: () => void;
}

export const useSettings = create<SettingsStore>()(
	persist(
		(set) => ({
			...DEFAULT_SETTINGS,
			set: (key, value) => set({ [key]: value } as Partial<Settings>),
			reset: () => set((s) => ({ ...DEFAULT_SETTINGS, clientId: s.clientId })),
		}),
		{
			name: "ss.settings",
			version: 2,
			// Not yet valid settings: merge() checks every field.
			migrate: (persisted, version) => migrateSettings(persisted, version) as unknown as SettingsStore,
			storage: createJSONStorage(() => localStorage),
			partialize: (s) => {
				const { set: _set, reset: _reset, ...rest } = s;
				return rest;
			},
			merge: (persisted, current) => ({ ...current, ...sanitizeSettings(persisted) }),
		},
	),
);
followOtherTabs(useSettings);

export const THEMES: { id: ThemeId; label: string; description: string; swatch: [string, string, string] }[] = [
	{ id: "midnight", label: "Midnight", description: "Soft black, easy on the eyes", swatch: ["#070707", "#1c1c1c", "#7ed957"] },
	{ id: "oled", label: "OLED black", description: "Pure black, easiest on OLED screens", swatch: ["#000000", "#151515", "#7ed957"] },
	{ id: "forest", label: "Forest", description: "Deep green-tinted dark", swatch: ["#08120b", "#1e3222", "#7ed957"] },
	{ id: "light", label: "Light", description: "Clean and bright", swatch: ["#f3f5f1", "#ffffff", "#2b6e14"] },
	{ id: "contrast", label: "High contrast", description: "Maximum legibility", swatch: ["#000000", "#ffffff", "#9dff70"] },
	{ id: "system", label: "Match system", description: "Midnight or Light from your OS", swatch: ["#070707", "#f3f5f1", "#7ed957"] },
];
