import { Activity, ChartColumn, Disc3, History, House, Library, Search, Settings, Trophy, Upload, type LucideIcon } from "lucide-react";
import { MOD_KEY } from "../ui/tips";

interface NavItem {
	to: string;
	label: string;
	icon: LucideIcon;
	end?: boolean;
	group: "Stats" | "Music" | "App";
	/** Its keyboard shortcut (handled in useShortcuts.ts), as tooltip key chips (`data-tip-keys`). */
	keys?: string;
}

export const NAV: NavItem[] = [
	{ to: "/", label: "Overview", icon: House, end: true, group: "Stats", keys: "G O" },
	{ to: "/top", label: "Top charts", icon: Trophy, group: "Stats", keys: "G T" },
	{ to: "/streams", label: "Streams", icon: Activity, group: "Stats" },
	{ to: "/recent", label: "Recently played", icon: History, group: "Stats", keys: "G R" },
	{ to: "/insights", label: "Insights", icon: ChartColumn, group: "Stats", keys: "G I" },
	{ to: "/library", label: "Library", icon: Library, group: "Music", keys: "G L" },
	{ to: "/search", label: "Search", icon: Search, group: "Music", keys: `${MOD_KEY}+K` },
	{ to: "/now-playing", label: "Now playing", icon: Disc3, group: "Music" },
	{ to: "/import", label: "Import history", icon: Upload, group: "App" },
	{ to: "/settings", label: "Settings", icon: Settings, group: "App", keys: "G S" },
];

/** Colours of a sidebar link (pages and pins): the current page stands out. */
export const sideLinkTone = (active: boolean): string => (active ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg");

/** The phone tab bar's destinations, beside "More", which holds everything else. */
export const MOBILE_TABS = ["/", "/top", "/search", "/library"];
