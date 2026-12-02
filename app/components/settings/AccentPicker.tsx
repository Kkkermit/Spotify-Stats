import { Check, Pipette } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { cn } from "../../lib/cn";
import { useMediaQuery } from "../../lib/hooks";
import { ACCENT_PRESETS, accentColor, accentTokens, hexToRgb, hslToRgb, normalizeHex, rgbToHex, rgbToHsl, type AccentId } from "../../settings/accent";
import { resolveTheme } from "../../settings/apply";
import { useSettings } from "../../settings/store";

const SWATCH = "grid size-10 place-items-center rounded-full border-2 transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-text";
const RAINBOW = "conic-gradient(from 90deg, #ff6b6b, #fcd34d, #7ed957, #34d399, #4dabf7, #a78bfa, #f472b6, #ff6b6b)";

/** Your own colour: the system colour picker, a hue slider, and hex or RGB values. */
function CustomColour({ value, onChange }: { value: string; onChange: (hex: string) => void }) {
	const rgb = hexToRgb(value);
	const [h, s, l] = rgbToHsl(rgb);
	// What's typed in the hex box while it's being edited (a half-typed colour isn't applied).
	const [hexDraft, setHexDraft] = useState<string | null>(null);

	const setHue = (hue: number) => {
		// Greys have no hue to turn, so the slider starts them from a clear, mid-bright colour.
		const sat = s < 0.15 ? 0.75 : s;
		const light = l < 0.25 || l > 0.85 ? 0.62 : l;
		onChange(rgbToHex(hslToRgb([hue, sat, light])));
	};
	const setChannel = (i: number, v: string) => {
		const n = Math.round(Number(v));
		if (!Number.isFinite(n)) return;
		const next = [...rgb] as typeof rgb;
		next[i] = Math.min(255, Math.max(0, n)) / 255;
		onChange(rgbToHex(next));
	};
	// Text fields show focus with a strong border, like every other field in the app. (An outline
	// after `focus:outline-none` would never show: that sets the outline style to none for it too.)
	const field = "h-9 rounded-lg border border-line bg-surface px-2.5 text-sm tabular-nums text-fg focus:border-fg focus:outline-none aria-invalid:border-danger";
	// A character no colour code has, or too many: said at once rather than ignored on blur.
	const hexInvalid = hexDraft !== null && !/^#?[0-9a-f]{0,6}$/i.test(hexDraft.trim());

	return (
		<div className="mt-4 grid gap-4 rounded-xl border border-line bg-[var(--card-2)] p-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
			<label className="group relative grid size-16 cursor-pointer place-items-center rounded-2xl shadow-card ring-1 ring-line-strong has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent-text" style={{ background: value }} data-tip="Open the colour picker">
				<Pipette aria-hidden className="size-5 opacity-0 drop-shadow transition-opacity group-hover:opacity-90" style={{ color: l > 0.6 ? "#0a0a0a" : "#ffffff" }} />
				<input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Colour picker" className="absolute inset-0 size-full cursor-pointer opacity-0" />
			</label>
			<div className="@container min-w-0 space-y-3">
				<div>
					<div className="mb-1.5 flex items-baseline justify-between text-sm">
						<label htmlFor="accent-hue" className="font-medium">
							Hue
						</label>
						<span className="text-muted tabular-nums">{Math.round(h)}°</span>
					</div>
					<input id="accent-hue" type="range" min={0} max={359} step={1} value={Math.round(h)} onChange={(e) => setHue(Number(e.target.value))} className="hue-range w-full" aria-valuetext={`${Math.round(h)} degrees`} />
				</div>
				{/* Hex on a row of its own where four fields would cut "255" short (a 320 px phone). */}
				<div className="grid max-w-sm grid-cols-3 items-end gap-2 @3xs:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))]">
					<label className="col-span-3 grid gap-1 text-xs font-medium text-muted @3xs:col-span-1">
						Hex
						<input
							value={hexDraft ?? value}
							maxLength={7}
							spellCheck={false}
							aria-invalid={hexInvalid || undefined}
							aria-describedby={hexInvalid ? "accent-hex-error" : undefined}
							onChange={(e) => {
								setHexDraft(e.target.value);
								const hex = normalizeHex(e.target.value);
								if (hex && e.target.value.replace("#", "").length === 6) onChange(hex);
							}}
							onBlur={() => setHexDraft(null)}
							className={cn(field, "w-full font-mono uppercase")}
						/>
					</label>
					{(["Red", "Green", "Blue"] as const).map((name, i) => (
						<label key={name} className="grid gap-1 text-xs font-medium text-muted">
							<span aria-hidden>{name[0]}</span>
							<input type="number" min={0} max={255} aria-label={name} value={Math.round(rgb[i] * 255)} onChange={(e) => setChannel(i, e.target.value)} className={cn(field, "w-full [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none")} />
						</label>
					))}
				</div>
				{hexInvalid ? (
					<p id="accent-hex-error" className="text-xs text-danger">
						A hex colour is # and six of <span className="whitespace-nowrap">0–9</span> and <span className="whitespace-nowrap">A–F</span>, like #7ED957.
					</p>
				) : null}
			</div>
		</div>
	);
}

/** Accent colour: presets in a row, plus any colour of your own. */
export function AccentPicker() {
	const accent = useSettings((s) => s.accent);
	const custom = useSettings((s) => s.accentColor);
	const themeId = useSettings((s) => s.theme);
	const set = useSettings((s) => s.set);
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	const theme = resolveTheme(themeId, prefersLight);
	const groupRef = useRef<HTMLDivElement>(null);
	const options: { id: AccentId; label: string; color: string }[] = [...ACCENT_PRESETS, { id: "custom", label: "Custom colour", color: custom }];
	const chosen = accentColor(accent, custom);
	const shown = accentTokens(chosen, theme)["--accent"];
	const adjusted = shown !== chosen && theme !== "contrast";

	// Arrow keys move between colours (and pick them), like any radio group.
	const onKeyDown = (e: KeyboardEvent) => {
		const i = options.findIndex((o) => o.id === accent);
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
		if (step === undefined) return;
		e.preventDefault();
		const next = options[(i + step + options.length) % options.length];
		set("accent", next.id);
		groupRef.current?.querySelector<HTMLButtonElement>(`[data-id="${next.id}"]`)?.focus();
	};

	return (
		<div className="py-4">
			<p className="font-medium" id="accent-label">
				Accent colour
			</p>
			<p className="mt-0.5 text-sm text-muted">Buttons, highlights, charts and heatmaps. Pick one, or make your own.</p>
			<div ref={groupRef} role="radiogroup" aria-labelledby="accent-label" onKeyDown={onKeyDown} className="mt-3 flex flex-wrap gap-1.5">
				{options.map((o) => {
					const selected = accent === o.id;
					return (
						<button
							key={o.id}
							type="button"
							role="radio"
							data-id={o.id}
							aria-checked={selected}
							aria-label={o.label}
							data-tip={o.label}
							tabIndex={selected ? 0 : -1}
							onClick={() => set("accent", o.id)}
							className={cn(SWATCH, selected ? "border-fg" : "border-transparent")}
						>
							<span className="grid size-7 place-items-center rounded-full" style={{ background: o.id === "custom" ? RAINBOW : o.color }}>
								{o.id === "custom" ? <span className="size-3.5 rounded-full ring-2 ring-black/30" style={{ background: custom }} /> : null}
								{/* Every preset is light enough for a black tick. */}
								{selected && o.id !== "custom" ? <Check aria-hidden className="size-4 text-[#0a0a0a]" /> : null}
							</span>
						</button>
					);
				})}
			</div>
			{accent === "custom" ? <CustomColour value={custom} onChange={(hex) => set("accentColor", hex)} /> : null}
			{adjusted ? (
				<p className="mt-2 flex items-center gap-2 text-xs text-muted">
					<span aria-hidden className="size-3 rounded-full" style={{ background: shown }} />
					Shown a little {theme === "light" ? "darker" : "lighter"} on this theme so it stays easy to see.
				</p>
			) : null}
		</div>
	);
}
