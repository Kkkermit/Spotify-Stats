import { Check } from "lucide-react";
import { useRef, type KeyboardEvent } from "react";
import { cn } from "../../lib/cn";
import { accentColor, accentTokens } from "../../settings/accent";
import { THEMES, useSettings, type ThemeId } from "../../settings/store";

/** The themes as preview cards; each preview bar shows your accent as it looks on that theme. */
export function ThemePicker() {
	const theme = useSettings((s) => s.theme);
	const accent = useSettings((s) => s.accent);
	const custom = useSettings((s) => s.accentColor);
	const set = useSettings((s) => s.set);
	const groupRef = useRef<HTMLDivElement>(null);
	const accentOn = (id: ThemeId) => accentTokens(accentColor(accent, custom), id === "system" ? "midnight" : id)["--accent"];

	// One tab stop; arrow keys move between themes (and pick them), like any radio group.
	const onKeyDown = (e: KeyboardEvent) => {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
		if (step === undefined) return;
		e.preventDefault();
		const i = THEMES.findIndex((t) => t.id === theme);
		const next = THEMES[(i + step + THEMES.length) % THEMES.length];
		set("theme", next.id);
		groupRef.current?.querySelector<HTMLButtonElement>(`[data-id="${next.id}"]`)?.focus();
	};

	return (
		<div className="pb-5">
			<p id="theme-label" className="mb-3 font-medium">
				Theme
			</p>
			<div ref={groupRef} role="radiogroup" aria-labelledby="theme-label" onKeyDown={onKeyDown} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
				{THEMES.map((t) => {
					const selected = theme === t.id;
					return (
						<button
							key={t.id}
							type="button"
							role="radio"
							data-id={t.id}
							aria-checked={selected}
							tabIndex={selected ? 0 : -1}
							onClick={() => set("theme", t.id)}
							className={cn(
								"group relative rounded-xl border p-3 text-left transition-all duration-200 hover:-translate-y-0.5",
								selected ? "border-accent-text ring-2 ring-accent/40" : "border-line-strong hover:border-fg",
							)}
						>
							<span aria-hidden className="flex h-14 overflow-hidden rounded-lg border border-line">
								<span className="w-1/2" style={{ background: t.swatch[0] }} />
								<span className="flex w-1/2 items-end p-1.5" style={{ background: t.swatch[1] }}>
									<span className="h-2 w-full rounded-full" style={{ background: accentOn(t.id) }} />
								</span>
							</span>
							<span className="mt-2 block text-sm font-semibold">{t.label}</span>
							<span className="block text-xs text-muted">{t.description}</span>
							{selected ? <Check aria-hidden className="absolute top-2 right-2 size-4 rounded-full bg-accent p-0.5 text-accent-ink" /> : null}
						</button>
					);
				})}
			</div>
		</div>
	);
}
