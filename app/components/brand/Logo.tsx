import { useId } from "react";
import { cn } from "../../lib/cn";

/**
 * The Statsify mark as SVG, crisp at any size. The ring follows the text colour; the bars use
 * the accent colour (brand lime when there is none). `animated` pulses the bars like an equaliser.
 */
export function Logo({ className, animated = false, title = "Statsify" }: { className?: string; animated?: boolean; title?: string | null }) {
	const clipId = useId();
	const bars = [
		{ x: 291, y: 447 },
		{ x: 366, y: 474 },
		{ x: 441, y: 382 },
		{ x: 516, y: 301 },
		{ x: 595, y: 473 },
		{ x: 674, y: 427 },
	];
	return (
		<svg
			viewBox="150 150 724 724"
			className={cn("shrink-0", className)}
			role={title ? "img" : undefined}
			aria-hidden={title ? undefined : true}
			aria-label={title ?? undefined}
		>
			<defs>
				<clipPath id={clipId}>
					<circle cx="512" cy="512" r="250" />
				</clipPath>
			</defs>
			<circle cx="512" cy="512" r="328" fill="none" stroke="currentColor" strokeWidth="52" />
			<g fill="var(--accent, #7ED957)">
				<g clipPath={`url(#${clipId})`}>
					{bars.map((b, i) => (
						<rect
							key={b.x}
							x={b.x}
							y={b.y}
							width="43"
							height={784 - b.y}
							rx="21.5"
							className={animated ? "origin-bottom animate-eq-soft motion-reduce:animate-none" : undefined}
							style={animated ? { transformBox: "fill-box", animationDelay: `${i * -0.17}s`, animationDuration: `${1 + (i % 3) * 0.25}s` } : undefined}
						/>
					))}
				</g>
				<circle cx="312.5" cy="404.5" r="21" />
				<circle cx="387.5" cy="404.5" r="21" />
				<circle cx="462.5" cy="278.5" r="21" />
				<circle cx="462.5" cy="338.5" r="21" />
				<circle cx="695.5" cy="381.5" r="21" />
			</g>
		</svg>
	);
}

/** Logo and name. The name is one flex item, so the gap never splits "Stats" from "ify". */
export function Wordmark({ className }: { className?: string }) {
	return (
		<span className={cn("inline-flex items-center gap-2.5 font-extrabold tracking-tight", className)}>
			<Logo className="size-9" title={null} />
			<span>
				Stats<span className="text-accent-text">ify</span>
			</span>
		</span>
	);
}
