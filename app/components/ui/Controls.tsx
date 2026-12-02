import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { useScrollMore } from "../../lib/hooks";

/** A dropdown in the app's style: its own chevron with room to breathe, themed option list. */
export function Select<T extends string>({
	label,
	value,
	options,
	onChange,
	className,
}: {
	label: string;
	value: T;
	options: { value: T; label: string }[];
	onChange: (value: T) => void;
	className?: string;
}) {
	const id = useId();
	return (
		<div className={cn("relative inline-flex min-w-0", className)}>
			<label htmlFor={id} className="sr-only">
				{label}
			</label>
			<select
				id={id}
				value={value}
				onChange={(e) => onChange(e.target.value as T)}
				className="h-10 w-full min-w-0 cursor-pointer appearance-none truncate rounded-full border border-line-strong bg-surface-2 py-0 pr-10 pl-4 text-sm font-semibold text-fg transition-colors [color-scheme:dark] hover:border-muted focus-visible:border-fg [[data-scheme=light]_&]:[color-scheme:light]"
			>
				{options.map((o) => (
					<option key={o.value} value={o.value}>
						{o.label}
					</option>
				))}
			</select>
			<ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted" />
		</div>
	);
}

interface SegmentOption<T extends string> {
	value: T;
	label: ReactNode;
	ariaLabel?: string;
	/** A keyboard shortcut that picks this option (`aria-keyshortcuts`); its tooltip shows the key. */
	shortcut?: string;
}

/** Single-choice control (radio group semantics, arrow-key navigation). */
export function Segmented<T extends string>({
	value,
	onChange,
	options,
	label,
	size = "md",
}: {
	value: T;
	onChange: (value: T) => void;
	options: SegmentOption<T>[];
	label: string;
	size?: "sm" | "md";
}) {
	const refs = useRef<(HTMLButtonElement | null)[]>([]);
	const boxRef = useRef<HTMLDivElement>(null);
	useScrollMore(boxRef, value);
	const onKey = (e: KeyboardEvent, i: number) => {
		const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
		if (!dir) return;
		e.preventDefault();
		const next = (i + dir + options.length) % options.length;
		onChange(options[next].value);
		refs.current[next]?.focus();
	};
	return (
		<div
			ref={boxRef}
			role="radiogroup"
			aria-label={label}
			className="inline-flex max-w-full min-w-0 overflow-x-auto rounded-full bg-surface-2 p-1 [scrollbar-width:none]"
		>
			{options.map((opt, i) => {
				const selected = opt.value === value;
				return (
					<button
						key={opt.value}
						ref={(el) => {
							refs.current[i] = el;
						}}
						type="button"
						role="radio"
						aria-checked={selected}
						aria-label={opt.ariaLabel}
						aria-keyshortcuts={opt.shortcut}
						// The tip exists only to show the key: the visible label already names the option.
						data-tip={opt.shortcut ? (opt.ariaLabel ?? (typeof opt.label === "string" ? opt.label : undefined)) : undefined}
						tabIndex={selected ? 0 : -1}
						onClick={() => onChange(opt.value)}
						onKeyDown={(e) => onKey(e, i)}
						className={cn(
							"shrink-0 rounded-full font-semibold whitespace-nowrap transition-colors duration-200",
							size === "sm" ? "h-8 px-3 text-xs" : "h-9 px-4 text-sm",
							selected ? "bg-fg text-canvas shadow-sm" : "text-muted hover:text-fg",
						)}
					>
						{opt.label}
					</button>
				);
			})}
		</div>
	);
}

export function Switch({
	checked,
	onChange,
	label,
	description,
	disabled,
}: {
	checked: boolean;
	onChange: (checked: boolean) => void;
	label: string;
	description?: ReactNode;
	disabled?: boolean;
}) {
	const id = useId();
	return (
		<div className="flex items-center justify-between gap-6 py-3">
			<div className="min-w-0">
				<label htmlFor={id} className="block font-medium text-fg">
					{label}
				</label>
				{description ? (
					<p id={`${id}-desc`} className="mt-0.5 text-sm text-muted">
						{description}
					</p>
				) : null}
			</div>
			<button
				id={id}
				type="button"
				role="switch"
				aria-checked={checked}
				aria-describedby={description ? `${id}-desc` : undefined}
				disabled={disabled}
				onClick={() => onChange(!checked)}
				className={cn(
					"relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors duration-200",
					checked ? "border-transparent bg-accent" : "border-line-strong bg-surface-3",
					disabled && "opacity-40",
				)}
			>
				<span
					aria-hidden
					className={cn(
						"inline-block size-5 rounded-full shadow transition-transform duration-200 ease-out",
						checked ? "translate-x-6 bg-accent-ink" : "translate-x-1 bg-fg",
					)}
				/>
			</button>
		</div>
	);
}

const COMMIT_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);

export function Slider({
	value,
	onChange,
	min = 0,
	max = 100,
	step = 1,
	label,
	valueText,
	className,
	disabled,
	showThumb,
	onCommit,
}: {
	value: number;
	onChange: (value: number) => void;
	onCommit?: (value: number) => void;
	min?: number;
	max?: number;
	step?: number;
	label: string;
	valueText?: string;
	className?: string;
	disabled?: boolean;
	showThumb?: boolean;
}) {
	const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
	const ref = useRef<HTMLInputElement>(null);
	// Moved since the last commit, and a value key held down: each value change is committed once.
	const moved = useRef(false);
	const keyHeld = useRef(false);
	const commitRef = useRef(onCommit);
	useEffect(() => {
		commitRef.current = onCommit;
	});
	const commit = useCallback(() => {
		if (!moved.current || !ref.current) return;
		moved.current = false;
		commitRef.current?.(Number(ref.current.value));
	}, []);
	// The browser's own "change" ends a gesture however it was made: a drag let go anywhere (even
	// outside the slider, where no pointerup reaches it) or a screen reader setting the value, which
	// sends no pointer or key events at all. Without it the value is never committed (a seek is never
	// sent, and the seek bar stays where it was left). While a key is held it fires on every repeat,
	// so that waits for the key to come up.
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const onNativeChange = () => {
			if (!keyHeld.current) commit();
		};
		el.addEventListener("change", onNativeChange);
		return () => el.removeEventListener("change", onNativeChange);
	}, [commit]);
	return (
		<input
			ref={ref}
			type="range"
			className={cn("range w-full", className)}
			style={{ ["--fill" as string]: `${pct}%` }}
			min={min}
			max={max}
			step={step}
			value={value}
			disabled={disabled}
			aria-label={label}
			aria-valuetext={valueText}
			data-always-thumb={showThumb ? "true" : undefined}
			onChange={(e) => {
				moved.current = true;
				onChange(Number(e.target.value));
			}}
			onPointerUp={commit}
			onPointerCancel={commit}
			onKeyDown={(e) => {
				if (COMMIT_KEYS.has(e.key)) keyHeld.current = true;
			}}
			onKeyUp={(e) => {
				if (!COMMIT_KEYS.has(e.key)) return;
				keyHeld.current = false;
				commit();
			}}
			onBlur={() => {
				keyHeld.current = false;
				commit();
			}}
		/>
	);
}

export function Kbd({ children }: { children: ReactNode }) {
	return (
		<kbd className="inline-flex min-w-6 items-center justify-center rounded-md border border-line-strong bg-surface-2 px-1.5 py-0.5 font-sans text-xs font-semibold text-fg">
			{children}
		</kbd>
	);
}

export function Badge({ children, tone = "default", className }: { children: ReactNode; tone?: "default" | "accent"; className?: string }) {
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
				tone === "accent" && "bg-accent-soft text-accent-text",
				tone === "default" && "bg-surface-2 text-muted",
				className,
			)}
		>
			{children}
		</span>
	);
}
