import { AnimatePresence, m } from "framer-motion";
import { LogIn, LogOut, MoreHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { NavLink, useLocation } from "react-router";
import { cn } from "../../lib/cn";
import { prefetchOnIntent } from "../../routes";
import { signOut, useAuth } from "../../spotify/auth";
import { useSignIn } from "../../spotify/useSignIn";
import { MOBILE_TABS, NAV } from "./nav";
import { MobilePins } from "./SidebarPins";

const FOCUSABLE = "a[href], button:not([disabled])";

/** Phone tab bar with a "More" sheet for the remaining destinations. */
export function MobileNav() {
	const location = useLocation();
	// The page the sheet was opened on: going anywhere else (a link, Back, a shortcut) closes it.
	const [openOn, setOpenOn] = useState<string | null>(null);
	const open = openOn === location.pathname;
	const moreRef = useRef<HTMLButtonElement>(null);
	const sheetRef = useRef<HTMLDivElement>(null);
	const status = useAuth((s) => s.status);
	const signIn = useSignIn();
	const tabs = NAV.filter((n) => MOBILE_TABS.includes(n.to));
	const more = NAV.filter((n) => !MOBILE_TABS.includes(n.to));
	const moreActive = more.some((n) => location.pathname.startsWith(n.to));

	const dismiss = () => {
		setOpenOn(null);
		moreRef.current?.focus();
	};

	// Focus moves into the sheet when it opens, and Esc puts it back on "More".
	useEffect(() => {
		if (!open) return;
		sheetRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (e.key !== "Escape") return;
			setOpenOn(null);
			moreRef.current?.focus();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open]);

	// Tab stays inside the open sheet, as in any modal dialog.
	const trapTab = (e: KeyboardEvent) => {
		if (e.key !== "Tab" || !sheetRef.current) return;
		const items = Array.from(sheetRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
		const first = items[0];
		const last = items[items.length - 1];
		if (e.shiftKey && document.activeElement === first) {
			e.preventDefault();
			last?.focus();
		} else if (!e.shiftKey && document.activeElement === last) {
			e.preventDefault();
			first?.focus();
		}
	};

	return (
		<>
			<nav aria-label="Main" className="chrome relative z-40 border-t border-line pb-[env(safe-area-inset-bottom)] md:hidden">
				<ul className="grid grid-cols-5">
					{tabs.map(({ to, label, icon: Icon, end }) => (
						<li key={to}>
							<NavLink
								to={to}
								end={end}
								{...prefetchOnIntent(to)}
								className={({ isActive }) =>
									cn("flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors short:h-12 short:gap-0.5", isActive ? "text-fg" : "text-subtle")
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
							ref={moreRef}
							type="button"
							aria-expanded={open}
							aria-controls="more-sheet"
							onClick={() => setOpenOn(open ? null : location.pathname)}
							className={cn("flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-semibold short:h-12 short:gap-0.5", moreActive || open ? "text-fg" : "text-subtle")}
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
							onClick={dismiss}
						/>
						<m.div
							key="sheet"
							ref={sheetRef}
							id="more-sheet"
							role="dialog"
							aria-modal="true"
							aria-label="More"
							onKeyDown={trapTab}
							initial={{ y: "100%" }}
							animate={{ y: 0 }}
							exit={{ y: "100%" }}
							transition={{ type: "spring", damping: 32, stiffness: 340 }}
							// Never taller than the screen (a phone on its side is 320 px high): the list
							// scrolls under a header that keeps Close in reach.
							className="fixed inset-x-0 bottom-0 z-50 flex max-h-[calc(100dvh-1rem)] flex-col rounded-t-3xl border-t border-line-strong bg-surface pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:hidden"
						>
							<div className="mb-2 flex shrink-0 items-center justify-between px-4">
								<p className="text-lg font-bold">More</p>
								<button type="button" aria-label="Close" data-tip="Close" aria-keyshortcuts="Escape" onClick={dismiss} className="grid size-10 place-items-center rounded-full text-muted hover:bg-surface-2">
									<X aria-hidden className="size-5" />
								</button>
							</div>
							{/* Room above and below the first and last links for their focus rings. */}
							<div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-1">
								<MobilePins onNavigate={() => setOpenOn(null)} />
								<ul className="space-y-1">
									{more.map(({ to, label, icon: Icon }) => (
										<li key={to}>
											<NavLink
												to={to}
												{...prefetchOnIntent(to)}
												onClick={() => setOpenOn(null)}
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
													setOpenOn(null);
													signIn();
												}}
												className="flex h-12 w-full items-center gap-3 rounded-xl px-3 font-semibold text-accent-text"
											>
												<LogIn aria-hidden className="size-5" /> Use my Spotify account
											</button>
										)}
									</li>
								</ul>
							</div>
						</m.div>
					</>
				) : null}
			</AnimatePresence>
		</>
	);
}
