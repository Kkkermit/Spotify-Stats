import { ChevronRight, Folder as FolderIcon, ListMusic, X } from "lucide-react";
import { useState } from "react";
import { NavLink, useLocation } from "react-router";
import { cn } from "../../lib/cn";
import { useShelf, type Folder, type PlaylistLabel } from "../../library/shelf";
import { announce } from "../../lib/notify";
import { Artwork } from "../media/Artwork";

const ROW = "group/pin relative flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors duration-150";
const OPEN_KEY = "ss.sidebar-open-folders";

function readOpen(): string[] {
	try {
		const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]") as unknown;
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
	} catch {
		return [];
	}
}

function Thumb({ label, className }: { label?: PlaylistLabel; className?: string }) {
	return label?.image ? (
		<Artwork images={[{ url: label.image, width: null, height: null }]} size={32} alt="" className={cn("size-6 shrink-0 rounded-md", className)} />
	) : (
		<span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-md bg-surface-3 text-muted", className)}>
			<ListMusic className="size-3.5" />
		</span>
	);
}

/** Unpin, on hover or keyboard focus (expanded sidebar only). */
function UnpinButton({ name, onUnpin, collapsed }: { name: string; onUnpin: () => void; collapsed: boolean }) {
	return (
		<button
			type="button"
			aria-label={`Unpin ${name}`}
			data-tip="Unpin"
			onClick={onUnpin}
			className={cn(
				"absolute top-1/2 right-1.5 hidden size-7 -translate-y-1/2 place-items-center rounded-lg text-muted opacity-0 transition-opacity group-hover/pin:opacity-100 hover:bg-surface-3 hover:text-fg focus-visible:opacity-100",
				!collapsed && "lg:grid",
			)}
		>
			<X aria-hidden className="size-3.5" />
		</button>
	);
}

function PlaylistLink({ id, label, collapsed, nested }: { id: string; label?: PlaylistLabel; collapsed: boolean; nested?: boolean }) {
	const name = label?.name ?? "Playlist";
	return (
		<NavLink
			to={`/playlist/${id}`}
			title={collapsed ? name : undefined}
			className={({ isActive }) =>
				cn(ROW, "justify-center", !collapsed && "lg:justify-start lg:pr-9", nested && !collapsed && "lg:h-9 lg:pl-9", isActive ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg")
			}
		>
			<Thumb label={label} className={nested ? "lg:size-5" : undefined} />
			<span className={cn("sr-only truncate", !collapsed && "lg:not-sr-only")}>{name}</span>
		</NavLink>
	);
}

function FolderRow({ folder, labels, collapsed, open, onToggle, onUnpin }: { folder: Folder; labels: Record<string, PlaylistLabel>; collapsed: boolean; open: boolean; onToggle: () => void; onUnpin: () => void }) {
	const location = useLocation();
	const active = location.pathname === "/library" && new URLSearchParams(location.search).get("folder") === folder.id;
	const listId = `pinned-folder-${folder.id}`;
	return (
		<li>
			<div className="group/pin relative">
				<NavLink
					to={`/library?folder=${encodeURIComponent(folder.id)}`}
					title={collapsed ? folder.name : undefined}
					aria-current={active ? "page" : undefined}
					className={cn(ROW, "justify-center", !collapsed && "lg:justify-start lg:pr-16", active ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg")}
				>
					<span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text">
						<FolderIcon className="size-3.5" />
					</span>
					<span className={cn("sr-only truncate", !collapsed && "lg:not-sr-only")}>{folder.name}</span>
				</NavLink>
				{folder.playlists.length ? (
					<button
						type="button"
						aria-expanded={open}
						aria-controls={listId}
						aria-label={`${open ? "Hide" : "Show"} playlists in ${folder.name}`}
						onClick={onToggle}
						className={cn("absolute top-1/2 right-9 hidden size-7 -translate-y-1/2 place-items-center rounded-lg text-muted hover:bg-surface-3 hover:text-fg", !collapsed && "lg:grid")}
					>
						<ChevronRight aria-hidden className={cn("size-4 transition-transform duration-200", open && "rotate-90")} />
					</button>
				) : null}
				<UnpinButton name={folder.name} onUnpin={onUnpin} collapsed={collapsed} />
			</div>
			{open && !collapsed ? (
				<ul id={listId} aria-label={folder.name} className="hidden space-y-0.5 lg:block">
					{folder.playlists.map((id) => (
						<li key={id}>
							<PlaylistLink id={id} label={labels[id]} collapsed={collapsed} nested />
						</li>
					))}
				</ul>
			) : null}
		</li>
	);
}

/** The sidebar's Pinned section: up to four playlists or folders (folders open to show theirs). */
export function SidebarPins({ collapsed }: { collapsed: boolean }) {
	const shelf = useShelf();
	const [openFolders, setOpenFolders] = useState<string[]>(readOpen);
	if (!shelf.account || !shelf.pins.length) return null;

	const toggleFolder = (id: string) => {
		const next = openFolders.includes(id) ? openFolders.filter((x) => x !== id) : [...openFolders, id];
		setOpenFolders(next);
		try {
			localStorage.setItem(OPEN_KEY, JSON.stringify(next));
		} catch {
			/* not remembered */
		}
	};

	return (
		<div className="mt-4">
			<p id="pinned-heading" className={cn("eyebrow mb-1.5 hidden px-3", !collapsed && "lg:block")}>
				Pinned
			</p>
			<ul aria-labelledby="pinned-heading" className="space-y-0.5">
				{shelf.pins.map((pin) => {
					if (pin.kind === "folder") {
						const folder = shelf.folders.find((f) => f.id === pin.id);
						return folder ? (
							<FolderRow
								key={`f:${pin.id}`}
								folder={folder}
								labels={shelf.labels}
								collapsed={collapsed}
								open={openFolders.includes(folder.id)}
								onToggle={() => toggleFolder(folder.id)}
								onUnpin={() => {
									shelf.togglePin(pin);
									announce(`Unpinned ${folder.name}`);
								}}
							/>
						) : null;
					}
					const label = shelf.labels[pin.id];
					return (
						<li key={`p:${pin.id}`} className="group/pin relative">
							<PlaylistLink id={pin.id} label={label} collapsed={collapsed} />
							<UnpinButton
								name={label?.name ?? "playlist"}
								collapsed={collapsed}
								onUnpin={() => {
									shelf.togglePin(pin);
									announce(`Unpinned ${label?.name ?? "playlist"}`);
								}}
							/>
						</li>
					);
				})}
			</ul>
		</div>
	);
}

/** Phones have no sidebar: the pins sit at the top of the More sheet instead. */
export function MobilePins({ onNavigate }: { onNavigate: () => void }) {
	const shelf = useShelf();
	if (!shelf.account || !shelf.pins.length) return null;
	return (
		<div className="mb-3">
			<p id="mobile-pinned" className="eyebrow mb-2 px-1">
				Pinned
			</p>
			<ul aria-labelledby="mobile-pinned" className="grid grid-cols-2 gap-2">
				{shelf.pins.map((pin) => {
					const folder = pin.kind === "folder" ? shelf.folders.find((f) => f.id === pin.id) : undefined;
					if (pin.kind === "folder" && !folder) return null;
					const label = shelf.labels[pin.id];
					return (
						<li key={`${pin.kind}:${pin.id}`}>
							<NavLink
								to={folder ? `/library?folder=${encodeURIComponent(folder.id)}` : `/playlist/${pin.id}`}
								onClick={onNavigate}
								className="flex h-12 items-center gap-2.5 rounded-xl bg-surface-2 px-2.5 text-sm font-semibold"
							>
								{folder ? (
									<span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text">
										<FolderIcon className="size-4" />
									</span>
								) : (
									<Thumb label={label} className="size-7" />
								)}
								<span className="min-w-0 truncate">{folder ? folder.name : (label?.name ?? "Playlist")}</span>
							</NavLink>
						</li>
					);
				})}
			</ul>
		</div>
	);
}
