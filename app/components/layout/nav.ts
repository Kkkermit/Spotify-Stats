import { Activity, ChartColumn, Disc3, History, House, Library, Search, Settings, Trophy, Upload, type LucideIcon } from "lucide-react";

export interface NavItem {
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

/** Five destinations for the phone tab bar; everything else lives under "More". */
export const MOBILE_TABS = ["/", "/top", "/search", "/library"];
