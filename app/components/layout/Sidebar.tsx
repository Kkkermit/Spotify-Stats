import { ChevronsLeft, LogIn, LogOut } from "lucide-react";
import { Fragment, useRef } from "react";
import { NavLink } from "react-router";
import { cn } from "../../lib/cn";
import { useMediaQuery, useScrollMore } from "../../lib/hooks";
import { useShelf } from "../../library/shelf";
import { prefetchOnIntent } from "../../routes";
import { useSettings } from "../../settings/store";
import { signOut, useAuth } from "../../spotify/auth";
import { useSignIn } from "../../spotify/useSignIn";
import { useMe } from "../../spotify/queries";
import { Logo } from "../brand/Logo";
import { Artwork } from "../media/Artwork";
import { isSingleKey, useKeyShortcuts } from "../ui/tips";
import { NAV, sideLinkTone } from "./nav";
import { SideLabel, SidebarPins } from "./SidebarPins";

const GROUPS = ["Stats", "Music", "App"] as const;

export function Sidebar() {
	const collapsedSetting = useSettings((s) => s.sidebarCollapsed);
	const set = useSettings((s) => s.set);
	const status = useAuth((s) => s.status);
	const { data: me } = useMe();
	const signIn = useSignIn();
	const keys = useKeyShortcuts();
	const singleKeys = useSettings((s) => s.singleKeyShortcuts);
	// Below the lg breakpoint the sidebar shows icons only, whatever the setting, so links need tooltips.
	const iconOnly = !useMediaQuery("(min-width: 64rem)") || collapsedSetting;
	// With their labels showing, links only get a tip that adds their shortcut.
	const shortcutWorks = (sequence?: string) => Boolean(sequence && (singleKeys || !sequence.split(" ").some(isSingleKey)));
	// Its scrollbar is hidden, so a fade at the bottom says the pins below are there to scroll to.
	const scrollRef = useRef<HTMLDivElement>(null);
	const pins = useShelf().pins.length;
	useScrollMore(scrollRef, `${pins}${collapsedSetting}`, "y");

	return (
		<nav
			aria-label="Main"
			data-collapsed={collapsedSetting}
			className={cn(
				"chrome group/side relative hidden shrink-0 flex-col border-r border-line transition-[width] duration-300 ease-[var(--ease-out-expo)] md:flex",
				"w-[4.75rem]",
				collapsedSetting ? "lg:w-[4.75rem]" : "lg:w-64",
			)}
		>
			<div className={cn("flex h-16 shrink-0 items-center gap-2.5 px-4 short:h-12", collapsedSetting ? "lg:justify-center lg:px-0" : "lg:px-5", "justify-center")}>
				<NavLink to="/" aria-label="Statsify home" className="flex items-center gap-2.5 rounded-lg">
					<Logo className="size-9 transition-transform duration-500 hover:rotate-[8deg]" title={null} />
					<span className={cn("hidden text-lg font-extrabold tracking-tight", !collapsedSetting && "lg:inline")}>
						Stats<span className="text-accent-text">ify</span>
					</span>
				</NavLink>
			</div>

			<button
				type="button"
				onClick={() => set("sidebarCollapsed", !collapsedSetting)}
				aria-label={collapsedSetting ? "Expand sidebar" : "Collapse sidebar"}
				aria-expanded={!collapsedSetting}
				aria-keyshortcuts={keys("[")}
				data-tip={collapsedSetting ? "Expand sidebar" : "Collapse sidebar"}
				data-tip-side="bottom"
				className="absolute top-5 -right-3.5 z-30 hidden size-7 short:top-2.5 place-items-center rounded-full border border-line-strong bg-surface-2 text-muted opacity-0 shadow-card transition-[opacity,background-color,color,transform] duration-200 group-hover/side:opacity-100 hover:scale-110 hover:bg-surface-3 hover:text-fg focus-visible:opacity-100 lg:grid"
			>
				<ChevronsLeft aria-hidden className={cn("size-4 transition-transform duration-300", collapsedSetting && "rotate-180")} />
			</button>

			<div ref={scrollRef} data-sidebar-scroll className="flex-1 overflow-y-auto px-3 pb-4 [scrollbar-width:none]">
				{GROUPS.map((group) => (
					<Fragment key={group}>
						<div className="mt-4 first:mt-1">
							<p className={cn("eyebrow mb-1.5 hidden px-3", !collapsedSetting && "lg:block")}>{group}</p>
							<ul className="space-y-0.5">
								{NAV.filter((n) => n.group === group).map(({ to, label, icon: Icon, end, keys: sequence }) => (
									<li key={to}>
										<NavLink
											to={to}
											end={end}
											{...prefetchOnIntent(to)}
											data-tip={iconOnly || shortcutWorks(sequence) ? label : undefined}
											data-tip-keys={sequence ?? ""}
											data-tip-side="right"
											className={({ isActive }) =>
												cn(
													"group relative flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors duration-150",
													"justify-center",
													!collapsedSetting && "lg:justify-start",
													sideLinkTone(isActive),
												)
											}
										>
											{({ isActive }) => (
												<>
													<span
														aria-hidden
														className={cn(
															"absolute top-1/2 left-0 w-1 -translate-y-1/2 rounded-r-full bg-accent transition-all duration-300",
															// Exclusive, so the bar grows in: cn() doesn't merge, and h-5 beside h-0 would win.
															isActive ? "h-5 opacity-100" : "h-0 opacity-0",
														)}
													/>
													<Icon aria-hidden className={cn("size-5 shrink-0 transition-colors", isActive && "text-accent-text")} />
													<SideLabel collapsed={collapsedSetting}>{label}</SideLabel>
												</>
											)}
										</NavLink>
									</li>
								))}
							</ul>
						</div>
						{/* Pins go last, so the main links never move as pins come and go. */}
						{group === "App" ? <SidebarPins collapsed={iconOnly} /> : null}
					</Fragment>
				))}
			</div>

			<div className="border-t border-line p-3">
				{status === "signed-in" ? (
					<div className={cn("flex items-center gap-3 rounded-xl p-1.5", collapsedSetting ? "justify-center" : "lg:justify-start", "justify-center")}>
						<Artwork images={me?.images} size={36} round className="size-9" alt="" />
						<div className={cn("hidden min-w-0 flex-1", !collapsedSetting && "lg:block")}>
							<p className="truncate text-sm font-semibold">{me?.displayName ?? "Signed in"}</p>
							{/* 24 px tall at least (WCAG 2.5.8), though its text is small: touch laptops get this sidebar too. */}
							<button type="button" onClick={() => signOut()} className="inline-flex min-h-6 items-center gap-1 text-xs text-muted hover:text-fg">
								<LogOut aria-hidden className="size-3" /> Sign out
							</button>
						</div>
					</div>
				) : (
					<button
						type="button"
						onClick={signIn}
						data-tip={iconOnly ? "Use my Spotify" : undefined}
						data-tip-side="right"
						className={cn(
							"flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-bold text-accent-ink transition-colors hover:bg-accent-hover",
						)}
					>
						<LogIn aria-hidden className="size-4 shrink-0" />
						<span className={cn("sr-only", !collapsedSetting && "lg:not-sr-only")}>Use my Spotify</span>
					</button>
				)}
			</div>
		</nav>
	);
}
