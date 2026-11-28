import { forwardRef, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "outline" | "danger";
type Size = "sm" | "md" | "lg";

const base =
	"inline-flex items-center justify-center gap-2 font-semibold whitespace-nowrap select-none rounded-full transition-[background-color,color,border-color,transform,box-shadow] duration-200 ease-out active:scale-[0.97] disabled:opacity-50 disabled:active:scale-100";

const variants: Record<Variant, string> = {
	primary: "bg-accent text-accent-ink hover:bg-accent-hover hover:shadow-glow",
	secondary: "bg-fg text-canvas hover:opacity-90",
	ghost: "text-muted hover:text-fg hover:bg-surface-2",
	outline: "border border-line-strong text-fg hover:border-fg hover:bg-surface-2",
	danger: "border border-danger/50 text-danger hover:bg-danger/10",
};

const sizes: Record<Size, string> = {
	sm: "h-9 px-4 text-sm",
	md: "h-11 px-5 text-sm",
	lg: "h-13 px-7 text-base",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	variant?: Variant;
	size?: Size;
	icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
	{ variant = "primary", size = "md", icon, className, children, type = "button", ...rest },
	ref,
) {
	return (
		<button ref={ref} type={type} className={cn(base, variants[variant], sizes[size], className)} {...rest}>
			{icon}
			{children}
		</button>
	);
});

export function ButtonLink({
	variant = "primary",
	size = "md",
	icon,
	className,
	children,
	...rest
}: ComponentProps<typeof Link> & { variant?: Variant; size?: Size; icon?: ReactNode }) {
	return (
		<Link className={cn(base, variants[variant], sizes[size], className)} {...rest}>
			{icon}
			{children}
		</Link>
	);
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
	label: string;
	size?: "sm" | "md" | "lg";
	active?: boolean;
	tone?: "default" | "solid";
}

const iconSizes = { sm: "size-8", md: "size-10", lg: "size-12" };

/** Icon-only button. `label` is required and becomes the accessible name and tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
	{ label, size = "md", active, tone = "default", className, children, type = "button", ...rest },
	ref,
) {
	return (
		<button
			ref={ref}
			type={type}
			aria-label={label}
			data-tip={label}
			className={cn(
				"relative inline-grid place-items-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-90 disabled:opacity-40 disabled:active:scale-100",
				iconSizes[size],
				tone === "solid"
					? "bg-fg text-canvas hover:scale-105"
					: active
						? "text-accent-text hover:bg-surface-2"
						: "text-muted hover:text-fg hover:bg-surface-2",
				className,
			)}
			{...rest}
		>
			{children}
			{active && tone !== "solid" ? (
				<span aria-hidden className="absolute bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-accent" />
			) : null}
		</button>
	);
});
