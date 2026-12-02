/**
 * Flowing, glossy waves in the colours of the playing song.
 *
 * A WebGL fragment shader draws a domain-warped wave field, lit like a glossy surface. It
 * renders at a fraction of screen resolution and is scaled up (the image is soft anyway), at
 * most 24 frames a second, and pauses when the window is hidden, so it costs very little GPU.
 * Colours glide to the next song's palette instead of jumping. Without WebGL it falls back to
 * CSS gradients.
 */
import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn";
import { toHex, type RGB } from "./palette";

/** "flow": full motion. "drift": slow and sparse (transparent mode). "still": one frame. */
export type WaveMotion = "flow" | "drift" | "still";

const VERT = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision mediump float;
uniform vec2 uRes;
uniform float uTime;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform float uGloss;

float hash(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}
float noise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
	float v = 0.0;
	float a = 0.5;
	for (int i = 0; i < 4; i++) {
		v += a * noise(p);
		p = p * 2.03 + 17.1;
		a *= 0.45;
	}
	return v;
}
// Slowly drifting noise that bends the waves.
vec2 warp(vec2 p, float t) {
	return vec2(fbm(p + vec2(0.0, t * 0.6)), fbm(p + vec2(5.2, -t * 0.5)));
}
// Rolling bands of liquid colour: sine waves bent by the warp.
float surface(vec2 p, vec2 q, float t) {
	float waves = sin(p.x * 1.7 + q.y * 3.2 + t * 1.1) * 0.5 + sin(p.y * 2.1 - q.x * 2.7 - t * 0.9) * 0.5;
	return fbm(p * 1.25 + q * 1.9 + t * 0.12) * 0.78 + waves * 0.2 + 0.08;
}
void main() {
	vec2 uv = gl_FragCoord.xy / uRes;
	vec2 p = vec2(uv.x * uRes.x / uRes.y, uv.y) * 1.05;
	// The warp barely changes over the small step used for the slope, so it is shared.
	vec2 q = warp(p, uTime);
	float h = surface(p, q, uTime);
	float e = 0.025;
	float hx = surface(p + vec2(e, 0.0), q, uTime) - h;
	float hy = surface(p + vec2(0.0, e), q, uTime) - h;
	vec3 col = mix(uC0, uC1, smoothstep(0.22, 0.78, h));
	col = mix(col, uC2, smoothstep(0.55, 0.95, h) * 0.8);
	col = mix(col, uC3, smoothstep(0.62, 0.0, h) * 0.55);
	// Treat the field as a glossy surface: soft diffuse shading plus a specular sheen.
	vec3 n = normalize(vec3(-hx / e * 0.32, -hy / e * 0.32, 1.0));
	vec3 l = normalize(vec3(-0.35, 0.55, 0.75));
	float diff = dot(n, l) * 0.5 + 0.5;
	float spec = pow(max(dot(normalize(l + vec3(0.0, 0.0, 1.0)), n), 0.0), 22.0);
	col *= 0.86 + 0.2 * diff;
	col += spec * uGloss;
	col *= 0.82 + 0.18 * smoothstep(1.3, 0.3, length(uv - 0.5));
	gl_FragColor = vec4(col, 1.0);
}`;

const SPEED: Record<WaveMotion, number> = { flow: 0.09, drift: 0.025, still: 0 };
const FRAME_MS: Record<WaveMotion, number> = { flow: 1000 / 24, drift: 1000 / 12, still: Infinity };
/** Render at 1/SCALE of the element's size, never more than this many pixels wide. */
const SCALE = 6;
const MAX_WIDTH = 360;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
	const shader = gl.createShader(type);
	if (!shader) return null;
	gl.shaderSource(shader, src);
	gl.compileShader(shader);
	return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
}

/** Frees the GPU context now rather than at garbage collection; browsers allow only a few at once. */
function releaseContext(gl: WebGLRenderingContext): void {
	gl.getExtension("WEBGL_lose_context")?.loseContext();
}

function createRenderer(canvas: HTMLCanvasElement) {
	// With an alpha channel, though every pixel it draws is opaque: a canvas without one tells the
	// compositor it hides everything under it, so the theme's canvas beneath isn't drawn, and any
	// frame the waves aren't there for (partly covered by the full-screen player, a context being
	// rebuilt) is a hole straight through a see-through window to the desktop.
	const gl = canvas.getContext("webgl", { antialias: false, depth: false, stencil: false, alpha: true, powerPreference: "low-power", preserveDrawingBuffer: false });
	if (!gl) return null;
	const vs = compileShader(gl, gl.VERTEX_SHADER, VERT);
	const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG);
	const program = gl.createProgram();
	if (vs && fs && program) {
		gl.attachShader(program, vs);
		gl.attachShader(program, fs);
		gl.linkProgram(program);
	}
	if (!vs || !fs || !program || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
		releaseContext(gl);
		return null;
	}
	gl.useProgram(program);
	const buffer = gl.createBuffer();
	gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
	// One triangle that covers the screen.
	gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
	const loc = gl.getAttribLocation(program, "p");
	gl.enableVertexAttribArray(loc);
	gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
	const u = (name: string) => gl.getUniformLocation(program, name);
	return { gl, res: u("uRes"), time: u("uTime"), colors: [u("uC0"), u("uC1"), u("uC2"), u("uC3")], gloss: u("uGloss") };
}

let webglSupport: boolean | null = null;

/** Whether this browser can draw the waves with WebGL (checked once). */
function supportsWebGL(): boolean {
	if (webglSupport === null) {
		try {
			const gl = document.createElement("canvas").getContext("webgl");
			webglSupport = Boolean(gl);
			if (gl) releaseContext(gl);
		} catch {
			webglSupport = false;
		}
	}
	return webglSupport;
}

/** Pure CSS stand-in when WebGL isn't available: soft colour fields that drift. */
function CssWaves({ colors, motion }: { colors: RGB[]; motion: WaveMotion }) {
	const [a, b, c, d] = colors.map(toHex);
	return (
		<div className="absolute inset-0 overflow-hidden" style={{ background: d }}>
			<div
				className={cn("absolute -inset-1/4", motion !== "still" && "animate-[waves-drift_40s_ease-in-out_infinite_alternate]")}
				style={{
					background: `radial-gradient(40% 50% at 25% 30%, ${a}, transparent 70%), radial-gradient(45% 45% at 75% 60%, ${b}, transparent 70%), radial-gradient(50% 40% at 40% 85%, ${c}, transparent 70%)`,
				}}
			/>
		</div>
	);
}

export function AlbumWaves({ colors, motion, gloss = 0.18 }: { colors: RGB[]; motion: WaveMotion; gloss?: number }) {
	const hostRef = useRef<HTMLDivElement>(null);
	const [renderer, setRenderer] = useState<"webgl" | "css">(() => (supportsWebGL() ? "webgl" : "css"));
	// Latest props for the animation loop, without restarting it.
	const target = useRef({ colors, motion, gloss });
	useEffect(() => {
		target.current = { colors, motion, gloss };
	});
	const kick = useRef<() => void>(() => undefined);
	useEffect(() => kick.current(), [colors, motion, gloss]);

	useEffect(() => {
		const host = hostRef.current;
		if (!host || renderer !== "webgl") return;
		// A fresh canvas per mount, so its GPU context can be released on unmount.
		const canvas = document.createElement("canvas");
		canvas.className = "block size-full";
		host.appendChild(canvas);
		const ctx = createRenderer(canvas);
		if (!ctx) {
			// WebGL is there but the shader didn't build: use the CSS version from now on.
			canvas.remove();
			webglSupport = false;
			void Promise.resolve().then(() => setRenderer("css"));
			return;
		}
		const { gl } = ctx;
		const shown = target.current.colors.map((c) => c.map((v) => v / 255));
		let time = Math.random() * 100;
		let last = performance.now();
		let lastDraw = 0;
		let raf = 0;
		let blending = 0;
		let stopped = false;
		let verified = false;

		const resize = () => {
			const w = Math.max(32, Math.min(MAX_WIDTH, Math.round(canvas.clientWidth / SCALE)));
			const h = Math.max(32, Math.round((w * canvas.clientHeight) / Math.max(1, canvas.clientWidth)));
			if (canvas.width !== w || canvas.height !== h) {
				canvas.width = w;
				canvas.height = h;
				gl.viewport(0, 0, w, h);
			}
		};
		const draw = () => {
			gl.uniform2f(ctx.res, canvas.width, canvas.height);
			gl.uniform1f(ctx.time, time);
			shown.forEach((c, i) => gl.uniform3f(ctx.colors[i], c[0], c[1], c[2]));
			gl.uniform1f(ctx.gloss, target.current.gloss);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		};
		const frame = (now: number) => {
			raf = 0;
			if (stopped) return;
			const { motion: m, colors: goal } = target.current;
			const dt = Math.min(100, now - last);
			last = now;
			// Glide towards the current palette over about a second.
			const k = 1 - Math.exp(-dt / 350);
			let moving = false;
			shown.forEach((c, i) => {
				for (let j = 0; j < 3; j++) {
					const want = (goal[i] ?? goal[0])[j] / 255;
					c[j] += (want - c[j]) * k;
					if (Math.abs(want - c[j]) > 0.002) moving = true;
				}
			});
			time += (dt / 1000) * SPEED[m];
			if (now - lastDraw >= Math.min(FRAME_MS[m], moving ? 1000 / 30 : Infinity) || blending > 0) {
				lastDraw = now;
				resize();
				draw();
				blending = Math.max(0, blending - 1);
				if (!verified) {
					verified = true;
					// Some drivers hand out a WebGL context that draws nothing. Check one pixel
					// after the first frame; if colour was expected and none arrived, use CSS.
					const px = new Uint8Array(4);
					gl.readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
					const expected = Math.max(...shown.flat()) * 255;
					if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR || (expected > 24 && Math.max(px[0], px[1], px[2]) < 3)) {
						stopped = true;
						webglSupport = false;
						void Promise.resolve().then(() => setRenderer("css"));
						return;
					}
				}
			}
			if ((m !== "still" || moving) && !document.hidden) raf = requestAnimationFrame(frame);
		};
		const start = () => {
			if (!raf && !stopped) {
				last = performance.now();
				blending = 1;
				raf = requestAnimationFrame(frame);
			}
		};
		kick.current = start;
		const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(start) : null;
		ro?.observe(canvas);
		const onVisible = () => {
			if (!document.hidden) start();
		};
		document.addEventListener("visibilitychange", onVisible);
		const onLost = (e: Event) => {
			e.preventDefault();
			stopped = true;
			setRenderer("css");
		};
		canvas.addEventListener("webglcontextlost", onLost);
		start();
		return () => {
			stopped = true;
			cancelAnimationFrame(raf);
			kick.current = () => undefined;
			ro?.disconnect();
			document.removeEventListener("visibilitychange", onVisible);
			canvas.removeEventListener("webglcontextlost", onLost);
			releaseContext(gl);
			canvas.remove();
		};
	}, [renderer]);

	return (
		<div aria-hidden className="absolute inset-0 overflow-hidden" data-renderer={renderer} data-motion={motion} data-palette={colors.map(toHex).join(",")}>
			{renderer === "webgl" ? <div ref={hostRef} className="size-full" /> : <CssWaves colors={colors} motion={motion} />}
		</div>
	);
}
