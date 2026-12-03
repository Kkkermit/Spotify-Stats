/// <reference types="vite/client" />

declare module "virtual:releases" {
	import type { Release } from "./releases";

	const releases: Release[];
	export default releases;
}
