import { Music2, User } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/cn";
import { pickImage } from "../../lib/images";
import type { SpotifyImage } from "../../spotify/types";

/** A rounding class of its own, without a variant ("rounded-2xl", not only "md:rounded-2xl"). */
const OWN_ROUNDING = /(^|\s)rounded(-\S+)?(?=\s|$)/;

/**
 * Lazy-loaded cover art sized for the slot it's shown in (see pickImage). Falls back to a
 * themed placeholder if there's no image or it fails to load.
 */
export function Artwork({
	images,
	size,
	alt = "",
	round,
	className,
	priority,
}: {
	images: SpotifyImage[] | undefined;
	/** Rendered CSS size in px (used to choose 64/300/640 variants). */
	size: number;
	alt?: string;
	round?: boolean;
	className?: string;
	priority?: boolean;
}) {
	const src = pickImage(images, size);
	// Remembered per URL: the same slot often shows another picture next (the player bar, a new song).
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);
	// A rounding passed in replaces the default one rather than competing with it: cn() doesn't merge
	// classes, and of two roundings the one the stylesheet lists last would win, whatever was asked.
	const shape = OWN_ROUNDING.test(className ?? "") ? null : round ? "rounded-full" : size >= 120 ? "rounded-xl" : "rounded-md";
	if (!src || failedSrc === src) {
		return (
			<div aria-hidden={alt ? undefined : true} role={alt ? "img" : undefined} aria-label={alt || undefined} className={cn("grid shrink-0 place-items-center bg-surface-3 text-subtle", shape, className)}>
				{round ? <User className="size-2/5" /> : <Music2 className="size-2/5" />}
			</div>
		);
	}
	return (
		<img
			src={src}
			alt={alt}
			loading={priority ? "eager" : "lazy"}
			decoding="async"
			draggable={false}
			onLoad={() => setLoaded(true)}
			onError={() => setFailedSrc(src)}
			className={cn("shrink-0 bg-surface-3 object-cover transition-opacity duration-300", loaded ? "opacity-100" : "opacity-0", shape, className)}
		/>
	);
}

/** Animated "now playing" bars. Static when paused or when motion is reduced. */
export function Equalizer({ playing = true, className }: { playing?: boolean; className?: string }) {
	return (
		<span aria-hidden className={cn("inline-flex h-3.5 items-end gap-[2px]", className)}>
			{[0, 1, 2, 3].map((i) => (
				<span
					key={i}
					className={cn("w-[3px] origin-bottom rounded-full bg-accent", playing ? "animate-eq" : "scale-y-50")}
					style={{ height: "100%", animationDelay: `${i * -0.22}s`, animationDuration: `${0.9 + i * 0.15}s` }}
				/>
			))}
		</span>
	);
}

export function ExplicitBadge() {
	return (
		<span data-tip="Explicit" className="inline-grid size-4 shrink-0 place-items-center rounded-[3px] bg-muted text-[9px] font-bold text-canvas">
			E<span className="sr-only">xplicit</span>
		</span>
	);
}
