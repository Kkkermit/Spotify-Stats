import { Search } from "lucide-react";

export function FilterInput({ value, onChange, label, placeholder }: { value: string; onChange: (v: string) => void; label: string; placeholder: string }) {
	return (
		<label className="flex h-11 w-full items-center gap-2 rounded-full border border-line-strong bg-surface-2 px-4 transition-colors focus-within:border-fg sm:w-80">
			<Search aria-hidden className="size-4 shrink-0 text-muted" />
			<span className="sr-only">{label}</span>
			<input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="min-w-0 flex-1 bg-transparent text-sm placeholder:text-subtle focus:outline-none" />
		</label>
	);
}
