import { useRef, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { TILT_LIMITS, usePointerTilt } from "./tilt";

/**
 * The part of a cover that leans (see tilt.ts), with the sheen on top. Its transform exists only
 * through the `tilt:` variant, while the pointer is over the element usePointerTilt watches and
 * motion is welcome: at rest there is none, so a grid of covers costs no compositing layers.
 * `className` must give it the artwork's rounding, which the sheen follows.
 */
export function TiltSurface({ children, className }: { children: ReactNode; className?: string }) {
	return (
		<div
			className={cn(
				"relative transition-transform ease-out tilt:duration-(--tilt-ms) tilt:transform-[perspective(var(--tilt-depth,1000px))_translate3d(var(--tilt-tx,0px),var(--tilt-ty,0px),0)_rotateX(var(--tilt-rx,0deg))_rotateY(var(--tilt-ry,0deg))]",
				className,
			)}
		>
			{children}
			<span
				aria-hidden
				className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[image:radial-gradient(circle_at_var(--tilt-gx,50%)_var(--tilt-gy,50%),var(--tilt-sheen),transparent_62%)] opacity-0 transition-opacity tilt:opacity-(--tilt-glow) tilt:duration-(--tilt-ms)"
			/>
		</div>
	);
}

/**
 * Artwork that leans toward the pointer. `className` places and sizes it as the artwork would be
 * (the artwork inside keeps its own size), and must carry the artwork's rounding. `gentle` for
 * covers in a grid.
 */
export function TiltCover({
	children,
	className,
	gentle,
}: {
	children: ReactNode;
	className?: string;
	gentle?: boolean;
}) {
	const ref = useRef<HTMLDivElement>(null);
	usePointerTilt(ref, gentle ? TILT_LIMITS.gentle : TILT_LIMITS.full);
	return (
		<div ref={ref} className={className}>
			<TiltSurface className="rounded-[inherit]">{children}</TiltSurface>
		</div>
	);
}
