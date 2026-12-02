/**
 * Themed tooltips for anything with a `data-tip` attribute, served by one delegated layer for
 * the whole app.
 *
 *   <button aria-label="Next" data-tip="Next" aria-keyshortcuts="Shift+ArrowRight">
 *
 * - `data-tip-state`: a short state after the text ("Repeat: off"). Say it through ARIA as well
 *   (aria-pressed, the name): a tip that repeats the name is hidden from screen readers.
 * - `data-tip-keys`: key chips for a sequence `aria-keyshortcuts` can't express ("G O" is G, then
 *   O), or "" for none. Otherwise the first `aria-keyshortcuts` combination is shown. Single-key
 *   shortcuts aren't shown while they're turned off.
 * - `data-tip-side`: "top" (default), "bottom", "left" or "right". The tip flips to the other side
 *   or shifts along it to stay on screen.
 *
 * Shown after a short delay on hover (at once when moving between controls, or on keyboard
 * focus), never on touch, where a tap would leave it behind. It stays while the pointer rests on
 * it, and Esc dismisses it (WCAG 1.4.13). A tip that only repeats the element's name is
 * aria-hidden; one that adds to it describes the element (aria-describedby) while it shows.
 */
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSettings } from "../../settings/store";
import { placeTip, tipKeys, tipRepeatsName, type TipSide } from "./tips";

const SHOW_DELAY = 350;
/** Moving to another control within this time shows its tip straight away. */
const WARM_MS = 400;
/** Time to move the pointer from the control onto its tip before the tip goes. */
const LEAVE_GRACE_MS = 150;
/** Focus this soon after a touch came from the tap, not the keyboard. */
const TAP_FOCUS_MS = 1000;
const SIDES = new Set<string>(["top", "bottom", "left", "right"]);
/** The tip starts a few pixels towards its element and settles into place. */
const ENTER_FROM: Record<TipSide, string> = { top: "0, 3px", bottom: "0, -3px", left: "3px, 0", right: "-3px, 0" };

interface Tip {
	el: HTMLElement;
	text: string;
	state: string | null;
	keys: string[][];
	/** Repeats the element's name: kept out of the accessibility tree. */
	hidden: boolean;
	/**
	 * Where the tip is drawn: the modal dialog its element is in, or the page. A modal dialog sits
	 * in the browser's top layer, above everything else on the page whatever its z-index, and
	 * makes the rest inert: a tip outside it would be hidden under the dialog and its backdrop.
	 */
	host: HTMLElement;
}

function tipTarget(node: EventTarget | null): HTMLElement | null {
	return node instanceof Element ? node.closest<HTMLElement>("[data-tip]") : null;
}

function addToken(el: HTMLElement, attr: string, token: string) {
	const tokens = (el.getAttribute(attr) ?? "").split(/\s+/).filter(Boolean);
	if (!tokens.includes(token)) el.setAttribute(attr, [...tokens, token].join(" "));
}

function removeToken(el: HTMLElement, attr: string, token: string) {
	const tokens = (el.getAttribute(attr) ?? "").split(/\s+/).filter((t) => t && t !== token);
	if (tokens.length) el.setAttribute(attr, tokens.join(" "));
	else el.removeAttribute(attr);
}

export function TooltipLayer() {
	const [tip, setTip] = useState<Tip | null>(null);
	const singleKeys = useSettings((s) => s.singleKeyShortcuts);
	const id = useId();
	const boxRef = useRef<HTMLDivElement>(null);
	const arrowRef = useRef<HTMLSpanElement>(null);
	const timer = useRef(0);
	const leaveTimer = useRef(0);
	const lastHidden = useRef(0);
	const lastTouch = useRef(0);
	/** Bumped by every show and hide, so a tip waiting for its dialog to settle can tell it's stale. */
	const generation = useRef(0);
	const shown = useRef<HTMLElement | null>(null);
	/** Dismissed with Esc: its tip stays away until the pointer leaves it or focus moves on. */
	const dismissed = useRef<HTMLElement | null>(null);
	const singleKeysRef = useRef(singleKeys);

	useEffect(() => {
		shown.current = tip?.el ?? null;
	}, [tip]);
	useEffect(() => {
		singleKeysRef.current = singleKeys;
	}, [singleKeys]);

	useEffect(() => {
		const hide = () => {
			window.clearTimeout(timer.current);
			window.clearTimeout(leaveTimer.current);
			generation.current++;
			setTip((current) => {
				if (current) lastHidden.current = Date.now();
				return null;
			});
		};
		const show = (el: HTMLElement, immediate: boolean) => {
			const text = el.dataset.tip?.trim();
			if (!text || el === dismissed.current) return;
			window.clearTimeout(timer.current);
			window.clearTimeout(leaveTimer.current);
			if (shown.current === el) return;
			const token = ++generation.current;
			const open = () => {
				if (!el.isConnected || token !== generation.current) return;
				const dialog = el.closest("dialog");
				// A dialog popping in is scaled, which would carry a tip drawn inside it along (fixed
				// positions follow a transformed ancestor): wait until it stands still.
				const settling = dialog?.getAnimations?.().filter((a) => a.playState === "running") ?? [];
				if (settling.length) {
					void Promise.all(settling.map((a) => a.finished)).then(open, () => undefined);
					return;
				}
				const state = el.dataset.tipState?.trim() || null;
				setTip({ el, text, state, keys: tipKeys(el, singleKeysRef.current), hidden: tipRepeatsName(el, text), host: dialog?.open ? dialog : document.body });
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
			if (from && !from.contains(to)) {
				window.clearTimeout(timer.current);
				// Nor may a tip still waiting for its dialog to settle show up after the pointer left.
				if (from !== shown.current) generation.current++;
				if (from === dismissed.current) dismissed.current = null;
			}
			// The pointer may cross the gap onto the tip and stay there to read it (WCAG 1.4.13),
			// so leaving only hides it after a moment, unless it arrives on the tip.
			if (shown.current && onTip(e.target as Node) && !onTip(to)) {
				window.clearTimeout(leaveTimer.current);
				leaveTimer.current = window.setTimeout(hide, LEAVE_GRACE_MS);
			}
		};
		const onDown = (e: PointerEvent) => {
			if (e.pointerType === "touch") lastTouch.current = Date.now();
			hide();
		};
		const onFocus = (e: FocusEvent) => {
			dismissed.current = null;
			const el = tipTarget(e.target);
			// Keyboard focus only: a click or a tap shouldn't leave a tip hanging. Some browsers
			// treat focus after a tap as keyboard focus when the last key press was recent.
			if (el && el.matches(":focus-visible") && Date.now() - lastTouch.current > TAP_FOCUS_MS) show(el, true);
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || !shown.current) return;
			dismissed.current = shown.current;
			hide();
		};
		// A showing tip follows its element (keyboard focus scrolls it into view just after its tip
		// appears) and goes once the element leaves the window. One still waiting to show stays: a
		// scroll that brings a control under the pointer shouldn't cancel it, and one that moves the
		// control away sends pointerout, which does.
		let frame = 0;
		const onScroll = () => {
			if (!shown.current || frame) return;
			frame = window.requestAnimationFrame(() => {
				frame = 0;
				const r = shown.current?.getBoundingClientRect();
				if (!r || r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) hide();
				else setTip((current) => (current ? { ...current } : current));
			});
		};
		document.addEventListener("pointerover", onOver, true);
		document.addEventListener("pointerout", onOut, true);
		document.addEventListener("pointerdown", onDown, true);
		document.addEventListener("focusin", onFocus, true);
		document.addEventListener("focusout", hide, true);
		document.addEventListener("keydown", onKey, true);
		window.addEventListener("scroll", onScroll, true);
		window.addEventListener("resize", hide);
		window.addEventListener("blur", hide);
		return () => {
			window.clearTimeout(timer.current);
			window.clearTimeout(leaveTimer.current);
			window.cancelAnimationFrame(frame);
			document.removeEventListener("pointerover", onOver, true);
			document.removeEventListener("pointerout", onOut, true);
			document.removeEventListener("pointerdown", onDown, true);
			document.removeEventListener("focusin", onFocus, true);
			document.removeEventListener("focusout", hide, true);
			document.removeEventListener("keydown", onKey, true);
			window.removeEventListener("scroll", onScroll, true);
			window.removeEventListener("resize", hide);
			window.removeEventListener("blur", hide);
		};
	}, []);

	// A tip whose element disappears (navigation, re-render) goes with it.
	useEffect(() => {
		if (!tip) return;
		const timerId = window.setInterval(() => {
			if (!tip.el.isConnected) setTip(null);
		}, 300);
		return () => window.clearInterval(timerId);
	}, [tip]);

	// A tip that adds to the name describes its element while it shows.
	useLayoutEffect(() => {
		if (!tip || tip.hidden) return;
		const el = tip.el;
		addToken(el, "aria-describedby", id);
		return () => removeToken(el, "aria-describedby", id);
	}, [tip, id]);

	// Measure, then place: on its side of the element if there's room, kept on screen.
	useLayoutEffect(() => {
		const box = boxRef.current;
		if (!tip || !box) return;
		const preferred = tip.el.dataset.tipSide ?? "top";
		const place = placeTip(
			tip.el.getBoundingClientRect(),
			{ width: box.offsetWidth, height: box.offsetHeight },
			{ width: window.innerWidth, height: window.innerHeight },
			(SIDES.has(preferred) ? preferred : "top") as TipSide,
		);
		box.style.left = `${place.left}px`;
		box.style.top = `${place.top}px`;
		box.style.setProperty("--tip-from", ENTER_FROM[place.side]);
		box.dataset.side = place.side;
		const arrow = arrowRef.current;
		if (arrow) {
			const vertical = place.side === "top" || place.side === "bottom";
			arrow.style.left = vertical ? `${place.arrow - 4}px` : "";
			arrow.style.top = vertical ? "" : `${place.arrow - 4}px`;
		}
		box.style.visibility = "visible";
	}, [tip]);

	if (!tip) return null;
	return createPortal(
		<div
			ref={boxRef}
			id={id}
			role="tooltip"
			aria-hidden={tip.hidden || undefined}
			style={{ left: 0, top: 0, visibility: "hidden" }}
			className="group/tip fixed z-[95] flex max-w-[min(18rem,calc(100vw-1rem))] animate-[tip-in_160ms_var(--ease-out-expo)] items-center gap-2 rounded-lg border border-tip-line bg-tip px-2.5 py-1.5 text-xs font-semibold text-tip-fg shadow-pop"
		>
			<span className="min-w-0 leading-snug whitespace-pre-line [overflow-wrap:anywhere]">
				{tip.text}
				{tip.state ? <span className="font-medium text-tip-muted">: {tip.state}</span> : null}
			</span>
			{tip.keys.length ? (
				<span className="flex shrink-0 items-center gap-1">
					{tip.keys.map((step, i) => (
						<Fragment key={i}>
							{i > 0 ? <span className="text-[10px] font-medium text-tip-muted">then</span> : null}
							<span className="flex items-center gap-0.5">
								{step.map((k) => (
									<kbd key={k} className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-tip-key-line bg-tip-key px-1 font-sans text-[10px] leading-none font-bold text-tip-fg">
										{k}
									</kbd>
								))}
							</span>
						</Fragment>
					))}
				</span>
			) : null}
			<span
				ref={arrowRef}
				aria-hidden
				className="absolute size-2 rotate-45 border-tip-line bg-tip group-data-[side=bottom]/tip:-top-[5px] group-data-[side=bottom]/tip:border-t group-data-[side=bottom]/tip:border-l group-data-[side=left]/tip:-right-[5px] group-data-[side=left]/tip:border-t group-data-[side=left]/tip:border-r group-data-[side=right]/tip:-left-[5px] group-data-[side=right]/tip:border-b group-data-[side=right]/tip:border-l group-data-[side=top]/tip:-bottom-[5px] group-data-[side=top]/tip:border-r group-data-[side=top]/tip:border-b"
			/>
		</div>,
		tip.host,
	);
}
