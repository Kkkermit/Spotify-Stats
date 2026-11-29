import { Check, Copy } from "lucide-react";
import { copyText } from "../../lib/clipboard";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/cn";

const COPIED_MS = 1500;

/** Copies `value` to the clipboard and says "Copied" for a moment. */
export function CopyButton({ value, label, className }: { value: string; label: string; className?: string }) {
	const [copied, setCopied] = useState(false);
	const timer = useRef(0);
	useEffect(() => () => window.clearTimeout(timer.current), []);
	const copy = () =>
		void copyText(value, "").then((ok) => {
			if (!ok) return;
			setCopied(true);
			window.clearTimeout(timer.current);
			timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
		});
	return (
		<button type="button" onClick={copy} className={cn("inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold hover:bg-surface-3", className)}>
			{copied ? <Check aria-hidden className="size-4 text-accent-text" /> : <Copy aria-hidden className="size-4" />}
			{copied ? "Copied" : label}
		</button>
	);
}
