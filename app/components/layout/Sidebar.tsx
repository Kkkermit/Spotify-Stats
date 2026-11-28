import { LogIn, LogOut, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { NavLink } from "react-router";
import { cn } from "../../lib/cn";
import { useSettings } from "../../settings/store";
import { signOut, useAuth } from "../../spotify/auth";
import { useSignIn } from "../../spotify/useSignIn";
import { useMe } from "../../spotify/queries";
import { Logo } from "../brand/Logo";
import { Artwork } from "../media/Artwork";
import { NAV } from "./nav";

export function Sidebar() {
	const collapsedSetting = useSettings((s) => s.sidebarCollapsed);
	const set = useSettings((s) => s.set);
	const status = useAuth((s) => s.status);
	const { data: me } = useMe();
	const signIn = useSignIn();
	const groups = ["Stats", "Music", "App"] as const;

	return (
		<nav
			aria-label="Main"
			data-collapsed={collapsedSetting}
			className={cn(
				"chrome group/side hidden shrink-0 flex-col border-r border-line md:flex",
				"w-[4.75rem]",
				collapsedSetting ? "lg:w-[4.75rem]" : "lg:w-64",
			)}
		>
			<div className={cn("flex h-16 items-center gap-2.5 px-4", collapsedSetting ? "lg:justify-center lg:px-0" : "lg:px-5", "justify-center")}>
				<NavLink to="/" aria-label="Spotify Stats home" className="flex items-center gap-2.5 rounded-lg">
					<Logo className="size-9 transition-transform duration-500 hover:rotate-[8deg]" title={null} />
					<span className={cn("hidden text-lg font-extrabold tracking-tight", !collapsedSetting && "lg:inline")}>
						Spotify <span className="text-accent-text">Stats</span>
					</span>
				</NavLink>
			</div>

			<div className="flex-1 overflow-y-auto px-3 pb-4 [scrollbar-width:none]">
				{groups.map((group) => (
					<div key={group} className="mt-4 first:mt-1">
						<p className={cn("eyebrow mb-1.5 hidden px-3", !collapsedSetting && "lg:block")}>{group}</p>
						<ul className="space-y-0.5">
							{NAV.filter((n) => n.group === group).map(({ to, label, icon: Icon, end }) => (
								<li key={to}>
									<NavLink
										to={to}
										end={end}
										title={collapsedSetting ? label : undefined}
										className={({ isActive }) =>
											cn(
												"group relative flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors duration-150",
												"justify-center",
												!collapsedSetting && "lg:justify-start",
												isActive ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg",
											)
										}
									>
										{({ isActive }) => (
											<>
												<span
													aria-hidden
													className={cn(
														"absolute top-1/2 left-0 h-5 w-1 -translate-y-1/2 rounded-r-full bg-accent transition-all duration-300",
														isActive ? "opacity-100" : "h-0 opacity-0",
													)}
												/>
												<Icon aria-hidden className={cn("size-5 shrink-0 transition-colors", isActive && "text-accent-text")} />
												<span className={cn("sr-only truncate", !collapsedSetting && "lg:not-sr-only")}>{label}</span>
											</>
										)}
									</NavLink>
								</li>
							))}
						</ul>
					</div>
				))}
			</div>

			<div className="border-t border-line p-3">
				{status === "signed-in" ? (
					<div className={cn("flex items-center gap-3 rounded-xl p-1.5", collapsedSetting ? "justify-center" : "lg:justify-start", "justify-center")}>
						<Artwork images={me?.images} size={36} round className="size-9" alt="" />
						<div className={cn("hidden min-w-0 flex-1", !collapsedSetting && "lg:block")}>
							<p className="truncate text-sm font-semibold">{me?.displayName ?? "Signed in"}</p>
							<button type="button" onClick={() => signOut()} className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
								<LogOut aria-hidden className="size-3" /> Sign out
							</button>
						</div>
					</div>
				) : (
					<button
						type="button"
						onClick={signIn}
						title="Sign in with Spotify"
						className={cn(
							"flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-bold text-accent-ink transition-colors hover:bg-accent-hover",
						)}
					>
						<LogIn aria-hidden className="size-4 shrink-0" />
						<span className={cn("sr-only", !collapsedSetting && "lg:not-sr-only")}>Use my Spotify</span>
					</button>
				)}
				<button
					type="button"
					onClick={() => set("sidebarCollapsed", !collapsedSetting)}
					aria-label={collapsedSetting ? "Expand sidebar" : "Collapse sidebar"}
					title={collapsedSetting ? "Expand sidebar" : "Collapse sidebar"}
					className="mt-2 hidden h-9 w-full items-center justify-center rounded-xl text-muted transition-colors hover:bg-surface-2 hover:text-fg lg:flex"
				>
					{collapsedSetting ? <PanelLeftOpen aria-hidden className="size-4" /> : <PanelLeftClose aria-hidden className="size-4" />}
				</button>
			</div>
		</nav>
	);
}
