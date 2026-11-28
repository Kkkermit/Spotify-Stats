import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { DesktopEffect } from "../lib/platform";
import type { TimeRange } from "../spotify/types";

export type ThemeId = "midnight" | "oled" | "forest" | "light" | "contrast" | "system";
export type AccentId = "lime" | "emerald" | "mint" | "white";
export type MotionPref = "system" | "full" | "reduced";

export interface Settings {
	theme: ThemeId;
	accent: AccentId;
	/** Let the backdrop (album-art glow, or the desktop behind the window) show through. */
	transparency: boolean;
	/** 0-90: how see-through the background is when transparency is on. */
	transparencyLevel: number;
	/** Frosted-glass blur behind panels (costs GPU; disabled in performance mode). */
	blur: boolean;
	/** Soft glow from the current track's artwork behind the app. */
	ambient: boolean;
	motion: MotionPref;
	/** Turns off blur, ambient glow and decorative animation for low-power use. */
	performance: boolean;
	desktopEffect: DesktopEffect;
	closeToTray: boolean;
	defaultRange: TimeRange;
	previewVolume: number;
	/** User-supplied Spotify Client ID (public identifier, not a secret). */
	clientId: string;
	sidebarCollapsed: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
	theme: "midnight",
	accent: "lime",
	transparency: false,
	transparencyLevel: 35,
	blur: true,
	ambient: true,
	motion: "system",
	performance: false,
	desktopEffect: "mica",
	closeToTray: false,
	defaultRange: "short_term",
	previewVolume: 0.6,
	clientId: "",
	sidebarCollapsed: false,
};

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
			version: 1,
			storage: createJSONStorage(() => localStorage),
			partialize: (s) => {
				const { set: _set, reset: _reset, ...rest } = s;
				return rest;
			},
		},
	),
);

export const THEMES: { id: ThemeId; label: string; description: string; swatch: [string, string, string] }[] = [
	{ id: "midnight", label: "Midnight", description: "Soft black with lime accents", swatch: ["#070707", "#1c1c1c", "#7ed957"] },
	{ id: "oled", label: "OLED black", description: "Pure black, easiest on OLED screens", swatch: ["#000000", "#151515", "#7ed957"] },
	{ id: "forest", label: "Forest", description: "Deep green-tinted dark", swatch: ["#08120b", "#1e3222", "#7ed957"] },
	{ id: "light", label: "Light", description: "Clean white with green", swatch: ["#f3f5f1", "#ffffff", "#2b6e14"] },
	{ id: "contrast", label: "High contrast", description: "Maximum legibility", swatch: ["#000000", "#ffffff", "#9dff70"] },
	{ id: "system", label: "Match system", description: "Midnight or Light from your OS", swatch: ["#070707", "#f3f5f1", "#7ed957"] },
];

export const ACCENTS: { id: AccentId; label: string; color: string }[] = [
	{ id: "lime", label: "Lime", color: "#7ed957" },
	{ id: "emerald", label: "Emerald", color: "#34d399" },
	{ id: "mint", label: "Mint", color: "#6ee7b7" },
	{ id: "white", label: "Mono", color: "#f5f5f5" },
];
