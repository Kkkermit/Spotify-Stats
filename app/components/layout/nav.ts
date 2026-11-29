import { Activity, ChartColumn, Disc3, History, House, Library, Search, Settings, Trophy, Upload, type LucideIcon } from "lucide-react";
import { useMediaQuery } from "../../lib/hooks";

interface NavItem {
	to: string;
	label: string;
	icon: LucideIcon;
	end?: boolean;
	group: "Stats" | "Music" | "App";
}

export const NAV: NavItem[] = [
	{ to: "/", label: "Overview", icon: House, end: true, group: "Stats" },
	{ to: "/top", label: "Top charts", icon: Trophy, group: "Stats" },
	{ to: "/streams", label: "Streams", icon: Activity, group: "Stats" },
	{ to: "/recent", label: "Recently played", icon: History, group: "Stats" },
	{ to: "/insights", label: "Insights", icon: ChartColumn, group: "Stats" },
	{ to: "/library", label: "Library", icon: Library, group: "Music" },
	{ to: "/search", label: "Search", icon: Search, group: "Music" },
	{ to: "/now-playing", label: "Now playing", icon: Disc3, group: "Music" },
	{ to: "/import", label: "Import history", icon: Upload, group: "App" },
	{ to: "/settings", label: "Settings", icon: Settings, group: "App" },
];

/** True while the sidebar shows icons without labels (collapsed, or below lg), so links need tooltips. */
export function useSidebarIconOnly(collapsed: boolean): boolean {
	return !useMediaQuery("(min-width: 64rem)") || collapsed;
}

/** Colours of a sidebar link (pages and pins): the current page stands out. */
export const sideLinkTone = (active: boolean): string => (active ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg");

/** Five destinations for the phone tab bar; everything else lives under "More". */
export const MOBILE_TABS = ["/", "/top", "/search", "/library"];
