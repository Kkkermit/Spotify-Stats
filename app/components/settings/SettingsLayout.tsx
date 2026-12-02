import { useId, type ReactNode } from "react";

/** A card of related settings, named by its heading. */
export function SettingsGroup({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
	const headingId = useId();
	return (
		<section aria-labelledby={headingId} className="card p-5 sm:p-7">
			<h2 id={headingId} className="text-lg font-bold">
				{title}
			</h2>
			{description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
			{/* Every row is 16 px from its dividers; the first and last sit flush with the card's padding. */}
			<div className="mt-5 divide-y divide-line [&>*:first-child]:pt-0 [&>*:last-child]:pb-0">{children}</div>
		</section>
	);
}

/** A setting's name and explanation on the left, its control on the right (stacked on phones). */
export function SettingRow({ label, description, children }: { label: string; description?: ReactNode; children: ReactNode }) {
	return (
		<div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
			<div className="min-w-0">
				<p className="font-medium">{label}</p>
				{description ? <p className="mt-0.5 text-sm text-muted">{description}</p> : null}
			</div>
			{/* Flex, so an inline control (a Segmented row) gets no line of text around it, and with it no extra space below. */}
			<div className="flex shrink-0">{children}</div>
		</div>
	);
}

/** A slider with its name and current value above it, and an optional hint below. */
export function SliderSetting({ label, value, action, hint, children }: { label: string; value: ReactNode; action?: ReactNode; hint?: ReactNode; children: ReactNode }) {
	return (
		<div className="py-4">
			<div className="mb-2 flex items-baseline justify-between gap-3 text-sm">
				<span className="font-medium">{label}</span>
				<span className="flex items-baseline gap-3">
					<span className="text-muted tabular-nums">{value}</span>
					{action}
				</span>
			</div>
			{children}
			{hint ? <p className="mt-2 text-xs text-subtle">{hint}</p> : null}
		</div>
	);
}
