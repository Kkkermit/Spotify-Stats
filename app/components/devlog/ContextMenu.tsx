import { ArrowLeft, ArrowRight, Bug, ClipboardCopy, Keyboard, RotateCw, SquareTerminal } from "lucide-react";
import { copyText } from "../../lib/clipboard";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/cn";
import { devlog, openDevlog } from "../../lib/devlog";
import { IS_DESKTOP, IS_MAC } from "../../lib/platform";
import { useTopDialog } from "../ui/openDialogs";
import { openDevTools } from "./devtools";

interface Item {
	label: string;
	icon: ReactNode;
	keys?: string;
	run: () => void;
	separatorBefore?: boolean;
}

/** Where the browser's own menu stays: text fields (cut, paste, spelling). */
function wantsNativeMenu(target: EventTarget | null): boolean {
	return target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

function refocus(el: HTMLElement | null): void {
	if (el?.isConnected) el.focus({ preventScroll: true });
}

/**
 * The app's right-click menu: copy, back/forward, reload, and the developer log and tools.
 * Shift + right-click (and right-clicking in a text field) shows the normal menu instead.
 */
export function ContextMenu() {
	const [menu, setMenu] = useState<{ x: number; y: number; items: Item[] } | null>(null);
	// Over a modal dialog the menu is drawn inside it: anywhere else it would be under the dialog
	// and inert, so a right-click there would show nothing at all.
	const dialog = useTopDialog();
	const boxRef = useRef<HTMLDivElement>(null);
	// Where focus was before the menu took it; it goes back there unless the user clicked away.
	const returnTo = useRef<HTMLElement | null>(null);
	const closeAndRestore = () => {
		setMenu(null);
		refocus(returnTo.current);
	};

	useEffect(() => {
		const onContext = (e: MouseEvent) => {
			if (e.shiftKey || wantsNativeMenu(e.target)) return;
			e.preventDefault();
			const active = document.activeElement;
			if (!boxRef.current?.contains(active)) returnTo.current = active instanceof HTMLElement ? active : null;
			const selection = window.getSelection()?.toString() ?? "";
			const items: Item[] = [
				...(selection.trim()
					? [{ label: "Copy", icon: <ClipboardCopy />, keys: IS_MAC ? "⌘C" : "Ctrl C", run: () => void copyText(selection, "Copied") }]
					: []),
				// The Mac's WebView has no keys for going back, forward or reloading (Safari's are its
				// own menus), so none are shown there; ⌘ takes Ctrl's place in the rest.
				{ label: "Back", icon: <ArrowLeft />, keys: IS_MAC ? undefined : "Alt ←", run: () => history.back(), separatorBefore: Boolean(selection.trim()) },
				{ label: "Forward", icon: <ArrowRight />, keys: IS_MAC ? undefined : "Alt →", run: () => history.forward() },
				{ label: "Reload", icon: <RotateCw />, keys: IS_MAC ? undefined : "Ctrl R", run: () => location.reload() },
				{ label: "Developer log", icon: <Bug />, keys: IS_MAC ? "⇧⌘L" : "Ctrl Shift L", run: () => openDevlog(), separatorBefore: true },
				{ label: "Developer tools", icon: <SquareTerminal />, keys: IS_DESKTOP ? "F12" : undefined, run: openDevTools },
				{ label: "Keyboard shortcuts", icon: <Keyboard />, keys: "?", run: () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "?" })) },
			];
			setMenu({ x: e.clientX, y: e.clientY, items });
		};
		document.addEventListener("contextmenu", onContext);
		return () => document.removeEventListener("contextmenu", onContext);
	}, []);

	useEffect(() => {
		if (!menu) return;
		const close = () => setMenu(null);
		const onDown = (e: PointerEvent) => {
			if (!boxRef.current?.contains(e.target as Node)) close();
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				setMenu(null);
				refocus(returnTo.current);
			}
		};
		// Browsers deliver scroll events with the next frame, so one arriving in the menu's first
		// frame is from scrolling done before it opened (a right-click on something just scrolled
		// into view): only later ones close it.
		let settled = false;
		const frame = requestAnimationFrame(() => {
			settled = true;
		});
		const onScroll = () => {
			if (settled) close();
		};
		document.addEventListener("pointerdown", onDown, true);
		document.addEventListener("keydown", onKey, true);
		window.addEventListener("scroll", onScroll, true);
		window.addEventListener("resize", close);
		window.addEventListener("blur", close);
		return () => {
			document.removeEventListener("pointerdown", onDown, true);
			document.removeEventListener("keydown", onKey, true);
			cancelAnimationFrame(frame);
			window.removeEventListener("scroll", onScroll, true);
			window.removeEventListener("resize", close);
			window.removeEventListener("blur", close);
		};
	}, [menu]);

	// Keep it on screen, then put focus on the first item for keyboard use. Its layout size, not
	// its box on screen: it pops in from a little smaller, which would leave it short of the edge.
	useLayoutEffect(() => {
		const box = boxRef.current;
		if (!menu || !box) return;
		const width = box.offsetWidth;
		const height = box.offsetHeight;
		box.style.left = `${Math.max(4, Math.min(menu.x, innerWidth - width - 4))}px`;
		box.style.top = `${Math.max(4, Math.min(menu.y, innerHeight - height - 4))}px`;
		box.style.visibility = "visible";
		// Without scrolling: over a dialog that is still popping in, the browser would scroll the
		// dialog to reveal the menu, and any scroll closes it.
		box.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus({ preventScroll: true });
	}, [menu]);

	if (!menu) return null;
	const pick = (item: Item) => {
		closeAndRestore();
		devlog.event("menu", `Right-click: ${item.label}`);
		item.run();
	};
	const onKeyDown = (e: ReactKeyboardEvent) => {
		const items = [...(boxRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
		const i = items.indexOf(document.activeElement as HTMLButtonElement);
		const target = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
		if (target !== undefined) {
			e.preventDefault();
			items[(target + items.length) % items.length]?.focus({ preventScroll: true });
		} else if (e.key === "Tab") {
			e.preventDefault();
			closeAndRestore();
		}
	};

	return createPortal(
		<div
			ref={boxRef}
			role="menu"
			aria-label="Menu"
			onKeyDown={onKeyDown}
			style={{ left: menu.x, top: menu.y, visibility: "hidden" }}
			className="fixed z-[96] min-w-56 animate-[tip-in_120ms_var(--ease-out-expo)] rounded-xl border border-line-strong bg-surface-3 p-1 text-sm shadow-pop"
		>
			{menu.items.map((item) => (
				<div key={item.label}>
					{item.separatorBefore ? <div role="separator" className="my-1 h-px bg-line" /> : null}
					<button
						type="button"
						role="menuitem"
						onClick={() => pick(item)}
						className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-fg hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:-outline-offset-2 [&_svg]:size-4 [&_svg]:text-muted")}
					>
						<span aria-hidden>{item.icon}</span>
						<span className="flex-1">{item.label}</span>
						{item.keys ? <span className="text-xs text-subtle">{item.keys}</span> : null}
					</button>
				</div>
			))}
			{!IS_DESKTOP ? <p className="border-t border-line px-2.5 pt-1.5 pb-1 text-[11px] text-subtle">Shift + right-click for the browser's menu</p> : null}
		</div>,
		dialog ?? document.body,
	);
}
