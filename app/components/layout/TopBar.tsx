import { ChevronLeft, ChevronRight, Expand, FlaskConical, Keyboard, Search, Shrink } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { signOut, useAuth } from "../../spotify/auth";
import { useSignIn } from "../../spotify/useSignIn";
import { useMe } from "../../spotify/queries";
import { Logo } from "../brand/Logo";
import { Artwork } from "../media/Artwork";
import { IconButton } from "../ui/Button";
import { MOD_KEY, useKeyShortcuts } from "../ui/tips";
import { IS_DESKTOP } from "../../lib/platform";
import { toggleWindowFullscreen, useFullscreen, WINDOW_FULLSCREEN_KEYS } from "../../visuals/fullscreen";
import { Menu } from "../ui/Menu";

export function TopBar({ onShortcuts }: { onShortcuts: () => void }) {
	const fullscreen = useFullscreen((f) => f.windowFullscreen);
	const navigate = useNavigate();
	const location = useLocation();
	const status = useAuth((s) => s.status);
	const { data: me } = useMe();
	const signIn = useSignIn();
	const keys = useKeyShortcuts();
	const [q, setQ] = useState("");
	const onSearchPage = location.pathname.startsWith("/search");

	const submit = (e: FormEvent) => {
		e.preventDefault();
		navigate(`/search?q=${encodeURIComponent(q.trim())}`);
		setQ("");
	};

	return (
		// Its controls line up with the page below at every width: the same gutters and maximum width
		// as a page (Layout.tsx), and room for a scrollbar like the page's scroller (<main>) keeps.
		<div className="chrome relative z-20 h-16 shrink-0 overflow-hidden border-b border-line [scrollbar-gutter:stable] short:h-12">
			<div className="mx-auto flex h-full w-full max-w-[96rem] items-center gap-2 px-4 sm:px-6 lg:px-10">
				<Logo className="size-8 md:hidden" title={null} />
				<div className="hidden items-center gap-1 md:flex">
					<IconButton label="Go back" size="sm" onClick={() => navigate(-1)}>
						<ChevronLeft aria-hidden className="size-5" />
					</IconButton>
					<IconButton label="Go forward" size="sm" onClick={() => navigate(1)}>
						<ChevronRight aria-hidden className="size-5" />
					</IconButton>
				</div>

				{!onSearchPage ? (
					<form role="search" onSubmit={submit} className="ml-1 min-w-0 flex-1 sm:max-w-md">
						<label className="group flex h-10 items-center gap-2 rounded-full border border-transparent bg-surface-2 px-4 transition-colors focus-within:border-fg hover:border-line">
							<Search aria-hidden className="size-4 shrink-0 text-muted" />
							<span className="sr-only">Search Spotify and your library</span>
							<input
								id="global-search"
								value={q}
								onChange={(e) => setQ(e.target.value)}
								placeholder="Search songs, artists, playlists"
								className="min-w-0 flex-1 bg-transparent text-sm text-fg placeholder:text-subtle focus:outline-none"
								aria-keyshortcuts={keys(`/ ${MOD_KEY}+K`)}
							/>
						</label>
					</form>
				) : (
					<div className="flex-1" />
				)}

				<div className="ml-auto flex items-center gap-1">
					{/* A toggle keeps its name and says it's on with aria-pressed; the tip says what a press does. */}
					<IconButton
						label="Full screen"
						data-tip={fullscreen ? "Exit full screen" : "Full screen"}
						size="sm"
						onClick={() => void toggleWindowFullscreen()}
						aria-pressed={fullscreen}
						aria-keyshortcuts={IS_DESKTOP ? WINDOW_FULLSCREEN_KEYS : undefined}
						className="max-sm:hidden"
					>
						{fullscreen ? <Shrink aria-hidden className="size-4" /> : <Expand aria-hidden className="size-4" />}
					</IconButton>
					<IconButton label="Keyboard shortcuts" size="sm" onClick={onShortcuts} aria-keyshortcuts={keys("?")} className="max-sm:hidden">
						<Keyboard aria-hidden className="size-4" />
					</IconButton>
					{status === "demo" ? (
						<span className="hidden items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1.5 text-xs font-bold text-accent-text sm:inline-flex">
							<FlaskConical aria-hidden className="size-3.5" /> Demo mode
						</span>
					) : null}
					<Menu
						label="Account"
						className="size-10"
						trigger={<Artwork images={me?.images} size={32} round className="size-8" />}
						items={
							status === "signed-in"
								? [
										{ label: me?.displayName ? `Signed in as ${me.displayName}` : "Signed in", onSelect: () => navigate("/settings") },
										{ label: "Settings", onSelect: () => navigate("/settings") },
										{ label: "Sign out", onSelect: () => signOut() },
									]
								: [
										{ label: "Use my Spotify account", onSelect: signIn },
										{ label: "Settings", onSelect: () => navigate("/settings") },
										{ label: "Leave demo", onSelect: () => signOut() },
									]
						}
					/>
				</div>
			</div>
		</div>
	);
}
