import { ArrowDown, ArrowUp, ChevronRight, Folder as FolderIcon, ListMusic, MoreHorizontal, PinOff } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { cn } from "../../lib/cn";
import { useShelf, type Folder, type PinRef, type PlaylistLabel } from "../../library/shelf";
import { announce } from "../../lib/notify";
import { prefetchOnIntent } from "../../routes";
import { useReducedMotion } from "../../settings/apply";
import { Artwork } from "../media/Artwork";
import { Menu } from "../ui/Menu";
import { sideLinkTone } from "./nav";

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

/**
 * A sidebar row's name: read out always, shown only in the expanded sidebar, and cut short with an
 * ellipsis there. An inner box does the cutting: `truncate` next to `lg:not-sr-only` loses to it
 * (it restores normal wrapping), and a long name would then wrap out of its row.
 */
export function SideLabel({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
	return (
		<span className={cn("sr-only", !collapsed && "lg:not-sr-only lg:min-w-0 lg:flex-1")}>
			<span className="block truncate">{children}</span>
		</span>
	);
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

/** Where a pin sits in the list, and how to move or unpin it. */
interface PinActions {
	index: number;
	count: number;
	onMove: (by: -1 | 1) => void;
	onUnpin: () => void;
}

/**
 * A pin's ⋯ menu: Move up, Move down and Unpin. Reordering by dragging needs a way that takes
 * single clicks or taps too (WCAG 2.5.7), and touch has no drag here at all. Shown on hover or
 * keyboard focus in the expanded sidebar, and always on touch screens, which have no hover.
 */
function PinMenu({ name, actions, collapsed }: { name: string; actions: PinActions; collapsed: boolean }) {
	return (
		<Menu
			plain
			label={`Options for ${name}`}
			trigger={<MoreHorizontal aria-hidden className="size-4" />}
			items={[
				{ label: "Move up", icon: <ArrowUp />, onSelect: () => actions.onMove(-1), disabled: actions.index === 0 },
				{ label: "Move down", icon: <ArrowDown />, onSelect: () => actions.onMove(1), disabled: actions.index === actions.count - 1 },
				{ label: "Unpin", icon: <PinOff />, onSelect: actions.onUnpin },
			]}
			className={cn(
				"absolute top-1/2 right-1.5 hidden size-7 -translate-y-1/2 place-items-center rounded-lg text-muted opacity-0 transition-opacity group-hover/pin:opacity-100 hover:bg-surface-3 hover:text-fg focus-visible:opacity-100 aria-expanded:bg-surface-3 aria-expanded:text-fg aria-expanded:opacity-100 [@media(hover:none)]:opacity-100",
				!collapsed && "lg:grid",
			)}
		/>
	);
}

function PlaylistLink({ id, label, collapsed, nested, reorderable }: { id: string; label?: PlaylistLabel; collapsed: boolean; nested?: boolean; reorderable?: boolean }) {
	const name = label?.name ?? "Playlist";
	return (
		<NavLink
			to={`/playlist/${id}`}
			{...prefetchOnIntent("/playlist/")}
			data-tip={collapsed ? name : undefined}
			// Alt + arrow chips next to a playlist's name would read like a way to open it.
			data-tip-keys=""
			data-tip-side="right"
			aria-describedby={reorderable ? "pin-reorder-hint" : undefined}
			aria-keyshortcuts={reorderable ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
			className={({ isActive }) =>
				cn(ROW, "justify-center", !collapsed && "lg:justify-start lg:pr-9", nested && !collapsed && "lg:h-9 lg:pl-9", sideLinkTone(isActive))
			}
		>
			<Thumb label={label} className={nested ? "lg:size-5" : undefined} />
			<SideLabel collapsed={collapsed}>{name}</SideLabel>
		</NavLink>
	);
}

function FolderRow({
	folder,
	labels,
	collapsed,
	open,
	onToggle,
	actions,
	itemProps,
	className,
}: {
	folder: Folder;
	labels: Record<string, PlaylistLabel>;
	collapsed: boolean;
	open: boolean;
	onToggle: () => void;
	actions: PinActions;
	itemProps: Record<string, unknown>;
	className?: string;
}) {
	const location = useLocation();
	const active = location.pathname === "/library" && new URLSearchParams(location.search).get("folder") === folder.id;
	const listId = `pinned-folder-${folder.id}`;
	return (
		<li className={className} {...itemProps}>
			<div className="group/pin relative">
				{/* A plain Link: NavLink would call every folder the current page anywhere on /library. */}
				<Link
					to={`/library?folder=${encodeURIComponent(folder.id)}`}
					{...prefetchOnIntent("/library")}
					data-tip={collapsed ? folder.name : undefined}
					data-tip-keys=""
					data-tip-side="right"
					aria-current={active ? "page" : undefined}
					aria-describedby="pin-reorder-hint"
					aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
					className={cn(ROW, "justify-center", !collapsed && "lg:justify-start lg:pr-16", sideLinkTone(active))}
				>
					<span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text">
						<FolderIcon className="size-3.5" />
					</span>
					<SideLabel collapsed={collapsed}>{folder.name}</SideLabel>
				</Link>
				{folder.playlists.length ? (
					<button
						type="button"
						aria-expanded={open}
						aria-controls={listId}
						aria-label={`${open ? "Hide" : "Show"} playlists in ${folder.name}`}
						data-tip={open ? "Hide playlists" : "Show playlists"}
						onClick={onToggle}
						className={cn("absolute top-1/2 right-9 hidden size-7 -translate-y-1/2 place-items-center rounded-lg text-muted hover:bg-surface-3 hover:text-fg", !collapsed && "lg:grid")}
					>
						<ChevronRight aria-hidden className={cn("size-4 transition-transform duration-200", open && "rotate-90")} />
					</button>
				) : null}
				<PinMenu name={folder.name} actions={actions} collapsed={collapsed} />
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

const pinKey = (pin: PinRef) => `${pin.kind}:${pin.id}`;
/** How far the pointer must move before a press on a pin becomes a drag (a click otherwise). */
const DRAG_THRESHOLD_PX = 6;
/** The event is on the pin itself, not on a playlist listed inside a pinned folder (not a pin). */
const ownRow = (e: { target: EventTarget; currentTarget: EventTarget }) => (e.target as Element).closest("li") === e.currentTarget;

/**
 * Reorder pins by dragging them (mouse or pen), from their ⋯ menu, or with Alt + ↑ / ↓. Pins move
 * live as the pointer passes the middle of a neighbour. Touch is left to scrolling the sidebar.
 */
function usePinReorder(listRef: RefObject<HTMLUListElement | null>, pins: PinRef[], moveTo: (pin: PinRef, index: number) => void, nameOf: (pin: PinRef) => string) {
	// Only for the highlight: the drag itself lives in a ref, so fast pointer moves that arrive
	// before React re-renders are never missed.
	const [dragging, setDragging] = useState<string | null>(null);
	const stop = useRef<(() => void) | null>(null);
	// The press that ends a drag also clicks the link under it; that click must not navigate.
	const swallowClick = useRef(false);
	const latest = useRef({ pins, moveTo, nameOf });
	useEffect(() => {
		latest.current = { pins, moveTo, nameOf };
	});
	useEffect(() => () => stop.current?.(), []);

	const onPointerDown = (pin: PinRef) => (e: ReactPointerEvent) => {
		if (e.pointerType === "touch" || e.button !== 0 || (e.target as Element).closest("button") || !ownRow(e)) return;
		stop.current?.();
		const key = pinKey(pin);
		const startY = e.clientY;
		let active = false;
		const onMove = (ev: PointerEvent) => {
			if (!active) {
				if (Math.abs(ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
				active = true;
				setDragging(key);
				document.body.style.cursor = "grabbing";
			}
			const items = Array.from(listRef.current?.children ?? []) as HTMLElement[];
			const from = items.findIndex((li) => li.dataset.pin === key);
			// Where it belongs: after every other pin whose middle is above the pointer.
			let to = 0;
			items.forEach((li, i) => {
				const r = li.getBoundingClientRect();
				if (i !== from && ev.clientY > r.top + r.height / 2) to++;
			});
			if (from >= 0 && to !== from) latest.current.moveTo(pin, to);
		};
		const finish = (cancelled: boolean) => {
			cleanup();
			if (!active) return;
			if (!cancelled) {
				swallowClick.current = true;
				window.setTimeout(() => (swallowClick.current = false), 0);
				const list = latest.current.pins;
				const at = list.findIndex((p) => pinKey(p) === key);
				if (at >= 0) announce(`Moved ${latest.current.nameOf(pin)} to position ${at + 1} of ${list.length}`);
			}
		};
		const onUp = () => finish(false);
		const onCancel = () => finish(true);
		const onKey = (ev: globalThis.KeyboardEvent) => ev.key === "Escape" && finish(true);
		const cleanup = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onCancel);
			window.removeEventListener("keydown", onKey);
			document.body.style.cursor = "";
			setDragging(null);
			stop.current = null;
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onCancel);
		window.addEventListener("keydown", onKey);
		stop.current = cleanup;
	};

	/** One place up or down; `refocus` picks the control inside the pin that gets focus back. */
	const moveBy = (pin: PinRef, by: -1 | 1, refocus: string) => {
		const { pins: list, moveTo: move, nameOf: name } = latest.current;
		const from = list.findIndex((p) => pinKey(p) === pinKey(pin));
		const to = from + by;
		if (from < 0 || to < 0 || to >= list.length) return;
		move(pin, to);
		announce(`Moved ${name(pin)} to position ${to + 1} of ${list.length}`);
		// Moving the element in the page can drop focus; put it back on the same pin. Matched by
		// value, not in a selector: an id from storage could hold quotes that break one.
		const key = pinKey(pin);
		requestAnimationFrame(() => (Array.from(listRef.current?.children ?? []) as HTMLElement[]).find((li) => li.dataset.pin === key)?.querySelector<HTMLElement>(refocus)?.focus());
	};

	const onKeyDown = (pin: PinRef) => (e: KeyboardEvent) => {
		if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown") || !ownRow(e)) return;
		e.preventDefault();
		moveBy(pin, e.key === "ArrowUp" ? -1 : 1, "a");
	};

	return {
		dragging,
		/** For the pin's menu: focus goes back to its ⋯ button, ready for another move. */
		move: (pin: PinRef, by: -1 | 1) => moveBy(pin, by, '[aria-haspopup="menu"]'),
		/** `canDrag` only where the pin's menu offers Move up / Move down as well (WCAG 2.5.7). */
		itemProps: (pin: PinRef, canDrag: boolean) => ({ "data-pin": pinKey(pin), onPointerDown: canDrag ? onPointerDown(pin) : undefined, onKeyDown: onKeyDown(pin) }),
		listProps: {
			onClickCapture: (e: React.MouseEvent) => {
				if (!swallowClick.current) return;
				swallowClick.current = false;
				e.preventDefault();
				e.stopPropagation();
			},
			// Links and pictures are natively draggable; that would cancel ours.
			onDragStart: (e: React.DragEvent) => e.preventDefault(),
		},
	};
}

/** The sidebar's Pinned section: up to four playlists or folders (folders open to show theirs). */
export function SidebarPins({ collapsed }: { collapsed: boolean }) {
	const shelf = useShelf();
	const [openFolders, setOpenFolders] = useState<string[]>(readOpen);
	const listRef = useRef<HTMLUListElement>(null);
	const nameOf = (pin: PinRef) => (pin.kind === "folder" ? (shelf.folders.find((f) => f.id === pin.id)?.name ?? "folder") : (shelf.labels[pin.id]?.name ?? "playlist"));
	const reorder = usePinReorder(listRef, shelf.pins, shelf.movePinTo, nameOf);
	const reduced = useReducedMotion();
	// Pins sit below the main links, out of sight on shorter windows (1366 × 768 included) since the
	// sidebar's scrollbar is hidden: bring a new pin into view so pinning visibly does something.
	const pinCount = shelf.pins.length;
	const seen = useRef({ account: shelf.account, count: pinCount });
	useEffect(() => {
		// Only a pin added just now: not the account's pins appearing once it's known at start-up.
		const added = shelf.account === seen.current.account && pinCount > seen.current.count;
		seen.current = { account: shelf.account, count: pinCount };
		const item = added ? listRef.current?.lastElementChild : null;
		const scroller = item?.closest<HTMLElement>("[data-sidebar-scroll]");
		if (!item || !scroller) return;
		const below = item.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
		if (below > 0) scroller.scrollBy({ top: below + 8, behavior: reduced ? "auto" : "smooth" });
	}, [shelf.account, pinCount, reduced]);
	if (!shelf.account || !shelf.pins.length) return null;
	const dragClass = (pin: PinRef) => reorder.dragging === pinKey(pin) && "rounded-xl bg-surface-2 opacity-80 ring-2 ring-accent/60";

	const toggleFolder = (id: string) => {
		const next = openFolders.includes(id) ? openFolders.filter((x) => x !== id) : [...openFolders, id];
		setOpenFolders(next);
		try {
			localStorage.setItem(OPEN_KEY, JSON.stringify(next));
		} catch {
			/* not remembered */
		}
	};

	const unpin = (pin: PinRef, index: number) => {
		const nav = listRef.current?.closest("nav");
		const name = nameOf(pin);
		shelf.togglePin(pin);
		announce(`Unpinned ${name}`);
		// The pin (and the menu that unpinned it) is gone: focus the pin that took its place, or
		// the last sidebar link once no pins are left, rather than dropping it on the page.
		requestAnimationFrame(() => {
			const rest = Array.from(listRef.current?.querySelectorAll<HTMLElement>(":scope > li > a, :scope > li > div > a") ?? []);
			(rest[Math.min(index, rest.length - 1)] ?? Array.from(nav?.querySelectorAll<HTMLElement>("ul a") ?? []).at(-1))?.focus();
		});
	};
	const actionsFor = (pin: PinRef, index: number): PinActions => ({
		index,
		count: shelf.pins.length,
		onMove: (by) => reorder.move(pin, by),
		onUnpin: () => unpin(pin, index),
	});

	return (
		<div className="mt-4">
			<p id="pinned-heading" className={cn("eyebrow mb-1.5 hidden px-3", !collapsed && "lg:block")}>
				Pinned
			</p>
			<p id="pin-reorder-hint" className="sr-only">
				{collapsed ? "Press Alt with the up or down arrow to reorder." : "Drag to reorder, use the pin's options menu, or press Alt with the up or down arrow."}
			</p>
			<ul ref={listRef} aria-labelledby="pinned-heading" className="space-y-0.5 select-none" {...reorder.listProps}>
				{shelf.pins.map((pin, index) => {
					if (pin.kind === "folder") {
						const folder = shelf.folders.find((f) => f.id === pin.id);
						return folder ? (
							<FolderRow
								key={`f:${pin.id}`}
								itemProps={reorder.itemProps(pin, !collapsed)}
								className={dragClass(pin) || undefined}
								folder={folder}
								labels={shelf.labels}
								collapsed={collapsed}
								open={openFolders.includes(folder.id)}
								onToggle={() => toggleFolder(folder.id)}
								actions={actionsFor(pin, index)}
							/>
						) : null;
					}
					const label = shelf.labels[pin.id];
					return (
						<li key={`p:${pin.id}`} className={cn("group/pin relative", dragClass(pin))} {...reorder.itemProps(pin, !collapsed)}>
							<PlaylistLink id={pin.id} label={label} collapsed={collapsed} reorderable />
							<PinMenu name={label?.name ?? "playlist"} collapsed={collapsed} actions={actionsFor(pin, index)} />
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
								{...prefetchOnIntent(folder ? "/library" : "/playlist/")}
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
