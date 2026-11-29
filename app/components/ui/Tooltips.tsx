/**
 * Themed tooltips for anything with a `data-tip` attribute, served by one delegated layer for
 * the whole app. Shows the element's `aria-keyshortcuts` as key chips, flips and clamps to stay
 * on screen, and never appears on touch. A tip stays while the pointer rests on it and Esc
 * dismisses it (WCAG 1.4.13).
 *
 *   <button aria-label="Next" data-tip="Next" aria-keyshortcuts="Shift+ArrowRight">
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const SHOW_DELAY = 450;
/** Moving to another control within this time shows its tip straight away. */
const WARM_MS = 400;
/** Time to move the pointer from the control onto its tip before the tip goes. */
const LEAVE_GRACE_MS = 150;
const GAP = 8;
const MARGIN = 8;

interface Tip {
	el: HTMLElement;
	text: string;
	keys: string[];
}

const KEY_LABELS: Record<string, string> = { ArrowRight: "→", ArrowLeft: "←", ArrowUp: "↑", ArrowDown: "↓", Control: "Ctrl", Escape: "Esc", " ": "Space" };

/** "Shift+ArrowRight Control+K" -> first combination as key chips. */
function keysOf(el: HTMLElement): string[] {
	const first = el.getAttribute("aria-keyshortcuts")?.trim().split(/\s+/)[0];
	return first ? first.split("+").map((k) => KEY_LABELS[k] ?? k) : [];
}

function tipTarget(node: EventTarget | null): HTMLElement | null {
	return node instanceof Element ? node.closest<HTMLElement>("[data-tip]") : null;
}

export function TooltipLayer() {
	const [tip, setTip] = useState<Tip | null>(null);
	const boxRef = useRef<HTMLDivElement>(null);
	const arrowRef = useRef<HTMLSpanElement>(null);
	const timer = useRef(0);
	const leaveTimer = useRef(0);
	const lastHidden = useRef(0);
	const shown = useRef<HTMLElement | null>(null);

	useEffect(() => {
		shown.current = tip?.el ?? null;
	}, [tip]);

	useEffect(() => {
		const hide = () => {
			window.clearTimeout(timer.current);
			window.clearTimeout(leaveTimer.current);
			setTip((current) => {
				if (current) lastHidden.current = Date.now();
				return null;
			});
		};
		const show = (el: HTMLElement, immediate: boolean) => {
			const text = el.dataset.tip?.trim();
			if (!text) return;
			window.clearTimeout(timer.current);
			window.clearTimeout(leaveTimer.current);
			if (shown.current === el) return;
			const open = () => {
				if (el.isConnected) setTip({ el, text, keys: keysOf(el) });
			};
			// Straight from one control to the next: its tip replaces the one showing at once.
			if (immediate || shown.current || Date.now() - lastHidden.current < WARM_MS) open();
			else timer.current = window.setTimeout(open, SHOW_DELAY);
		};
		/** Inside the element with the tip, or the tip itself. */
		const onTip = (node: Node | null) => Boolean(node && (boxRef.current?.contains(node) || shown.current?.contains(node)));
		const onOver = (e: PointerEvent) => {
			if (e.pointerType === "touch") return;
			if (onTip(e.target as Node)) {
				window.clearTimeout(leaveTimer.current);
				return;
			}
			const el = tipTarget(e.target);
			if (el) show(el, false);
		};
		const onOut = (e: PointerEvent) => {
			const to = e.relatedTarget as Node | null;
			const from = tipTarget(e.target);
			if (from && !from.contains(to)) window.clearTimeout(timer.current);
			// The pointer may cross the gap onto the tip and stay there to read it (WCAG 1.4.13),
			// so leaving only hides it after a moment, unless it arrives on the tip.
			if (shown.current && onTip(e.target as Node) && !onTip(to)) {
				window.clearTimeout(leaveTimer.current);
				leaveTimer.current = window.setTimeout(hide, LEAVE_GRACE_MS);
			}
		};
		const onFocus = (e: FocusEvent) => {
			const el = tipTarget(e.target);
			// Keyboard focus only: a click shouldn't leave a tip hanging.
			if (el && el.matches(":focus-visible")) show(el, true);
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") hide();
		};
		document.addEventListener("pointerover", onOver, true);
		document.addEventListener("pointerout", onOut, true);
		document.addEventListener("pointerdown", hide, true);
		document.addEventListener("focusin", onFocus, true);
		document.addEventListener("focusout", hide, true);
		document.addEventListener("keydown", onKey, true);
		window.addEventListener("scroll", hide, true);
		window.addEventListener("resize", hide);
		return () => {
			window.clearTimeout(timer.current);
			document.removeEventListener("pointerover", onOver, true);
			document.removeEventListener("pointerout", onOut, true);
			document.removeEventListener("pointerdown", hide, true);
			document.removeEventListener("focusin", onFocus, true);
			document.removeEventListener("focusout", hide, true);
			document.removeEventListener("keydown", onKey, true);
			window.removeEventListener("scroll", hide, true);
			window.removeEventListener("resize", hide);
		};
	}, []);

	// A tip whose element disappears (navigation, re-render) goes with it.
	useEffect(() => {
		if (!tip) return;
		const id = window.setInterval(() => {
			if (!tip.el.isConnected) setTip(null);
		}, 300);
		return () => window.clearInterval(id);
	}, [tip]);

	// Measure, then place: above the element (or below if there's no room), kept on screen.
	useLayoutEffect(() => {
		const box = boxRef.current;
		if (!tip || !box) return;
		const r = tip.el.getBoundingClientRect();
		const w = box.offsetWidth;
		const h = box.offsetHeight;
		const preferred = tip.el.dataset.tipSide === "bottom" ? "bottom" : "top";
		const fitsTop = r.top - GAP - h >= MARGIN;
		const fitsBottom = r.bottom + GAP + h <= window.innerHeight - MARGIN;
		const side = preferred === "top" ? (fitsTop || !fitsBottom ? "top" : "bottom") : fitsBottom || !fitsTop ? "bottom" : "top";
		const center = r.left + r.width / 2;
		const left = Math.min(window.innerWidth - MARGIN - w, Math.max(MARGIN, center - w / 2));
		box.style.left = `${left}px`;
		box.style.top = `${side === "top" ? r.top - GAP - h : r.bottom + GAP}px`;
		box.style.transformOrigin = side === "top" ? "50% 100%" : "50% 0";
		box.dataset.side = side;
		if (arrowRef.current) arrowRef.current.style.left = `${Math.min(w - 12, Math.max(12, center - left)) - 4}px`;
		box.style.visibility = "visible";
	}, [tip]);

	if (!tip) return null;
	return createPortal(
		<div
			ref={boxRef}
			role="tooltip"
			style={{ left: 0, top: 0, visibility: "hidden" }}
			className="group/tip fixed z-[95] flex max-w-xs animate-[tip-in_140ms_var(--ease-out-expo)] items-center gap-2 rounded-lg border border-line-strong bg-surface-3 px-2.5 py-1.5 text-xs font-semibold text-fg shadow-pop"
		>
			<span className="leading-snug whitespace-pre-line">{tip.text}</span>
			{tip.keys.length ? (
				<span className="flex shrink-0 items-center gap-0.5">
					{tip.keys.map((k) => (
						<kbd key={k} className="inline-flex min-w-5 items-center justify-center rounded border border-line-strong bg-surface-2 px-1 font-sans text-[10px] font-bold text-muted">
							{k}
						</kbd>
					))}
				</span>
			) : null}
			<span
				ref={arrowRef}
				aria-hidden
				className="absolute size-2 rotate-45 border-line-strong bg-surface-3 group-data-[side=bottom]/tip:-top-[5px] group-data-[side=bottom]/tip:border-t group-data-[side=bottom]/tip:border-l group-data-[side=top]/tip:-bottom-[5px] group-data-[side=top]/tip:border-r group-data-[side=top]/tip:border-b"
			/>
		</div>,
		document.body,
	);
}
