import { AnimatePresence, m } from "framer-motion";
import { LogIn, LogOut, MoreHorizontal, X } from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router";
import { cn } from "../../lib/cn";
import { signOut, useAuth } from "../../spotify/auth";
import { useSignIn } from "../../spotify/useSignIn";
import { MOBILE_TABS, NAV } from "./nav";
import { MobilePins } from "./SidebarPins";

/** Phone tab bar with a "More" sheet for the remaining destinations. */
export function MobileNav() {
	const [open, setOpen] = useState(false);
	const location = useLocation();
	const status = useAuth((s) => s.status);
	const signIn = useSignIn();
	const tabs = NAV.filter((n) => MOBILE_TABS.includes(n.to));
	const more = NAV.filter((n) => !MOBILE_TABS.includes(n.to));
	const moreActive = more.some((n) => location.pathname.startsWith(n.to));

	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open]);

	return (
		<>
			<nav aria-label="Main" className="chrome relative z-40 border-t border-line pb-[env(safe-area-inset-bottom)] md:hidden">
				<ul className="grid grid-cols-5">
					{tabs.map(({ to, label, icon: Icon, end }) => (
						<li key={to}>
							<NavLink
								to={to}
								end={end}
								className={({ isActive }) =>
									cn("flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors", isActive ? "text-fg" : "text-subtle")
								}
							>
								{({ isActive }) => (
									<>
										<Icon aria-hidden className={cn("size-5", isActive && "text-accent-text")} />
										{label.split(" ")[0]}
									</>
								)}
							</NavLink>
						</li>
					))}
					<li>
						<button
							type="button"
							aria-expanded={open}
							aria-controls="more-sheet"
							onClick={() => setOpen((o) => !o)}
							className={cn("flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-semibold", moreActive || open ? "text-fg" : "text-subtle")}
						>
							<MoreHorizontal aria-hidden className={cn("size-5", moreActive && "text-accent-text")} />
							More
						</button>
					</li>
				</ul>
			</nav>
			<AnimatePresence>
				{open ? (
					<>
						<m.div
							key="scrim"
							aria-hidden
							initial={{ opacity: 0 }}
							animate={{ opacity: 1 }}
							exit={{ opacity: 0 }}
							className="fixed inset-0 z-40 bg-black/50 md:hidden"
							onClick={() => setOpen(false)}
						/>
						<m.div
							key="sheet"
							id="more-sheet"
							role="dialog"
							aria-label="More"
							initial={{ y: "100%" }}
							animate={{ y: 0 }}
							exit={{ y: "100%" }}
							transition={{ type: "spring", damping: 32, stiffness: 340 }}
							className="fixed inset-x-0 bottom-0 z-50 rounded-t-3xl border-t border-line-strong bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:hidden"
						>
							<div className="mb-3 flex items-center justify-between">
								<p className="text-lg font-bold">More</p>
								<button type="button" aria-label="Close" onClick={() => setOpen(false)} className="grid size-10 place-items-center rounded-full text-muted hover:bg-surface-2">
									<X aria-hidden className="size-5" />
								</button>
							</div>
							<MobilePins onNavigate={() => setOpen(false)} />
							<ul className="space-y-1">
								{more.map(({ to, label, icon: Icon }) => (
									<li key={to}>
										<NavLink
											to={to}
											onClick={() => setOpen(false)}
											className={({ isActive }) => cn("flex h-12 items-center gap-3 rounded-xl px-3 font-semibold", isActive ? "bg-surface-2 text-fg" : "text-muted")}
										>
											<Icon aria-hidden className="size-5" />
											{label}
										</NavLink>
									</li>
								))}
								<li>
									{status === "signed-in" ? (
										<button type="button" onClick={() => signOut()} className="flex h-12 w-full items-center gap-3 rounded-xl px-3 font-semibold text-muted">
											<LogOut aria-hidden className="size-5" /> Sign out
										</button>
									) : (
										<button
											type="button"
											onClick={() => {
												setOpen(false);
												signIn();
											}}
											className="flex h-12 w-full items-center gap-3 rounded-xl px-3 font-semibold text-accent-text"
										>
											<LogIn aria-hidden className="size-5" /> Use my Spotify account
										</button>
									)}
								</li>
							</ul>
						</m.div>
					</>
				) : null}
			</AnimatePresence>
		</>
	);
}
