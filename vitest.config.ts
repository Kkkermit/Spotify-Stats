import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default mergeConfig(
	viteConfig,
	defineConfig({
		test: {
			environment: "jsdom",
			setupFiles: ["./scripts/setupTests.ts"],
			include: ["app/**/*.test.{ts,tsx}", "scripts/**/*.test.ts", "site/**/*.test.ts"],
			css: false,
			restoreMocks: true,
			coverage: {
				provider: "v8",
				include: ["app/**/*.{ts,tsx}"],
				exclude: ["app/**/*.test.{ts,tsx}", "app/main.tsx", "app/**/*.d.ts"],
			},
		},
	}),
);
