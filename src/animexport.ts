// Saving a slider animation as a GIF or a video.
//
// Frames are rendered one at a time at fixed slider values (not recorded from the live
// plot), so the result is smooth however long a frame takes to draw. GIFs are encoded
// with gifenc; videos with WebCodecs through Mediabunny, as MP4 (H.264) when the system
// has an encoder for it, otherwise WebM (VP9).

import { GIFEncoder, quantize } from "gifenc";
import { GifWriter, mapToPalette, paletteCache, samplePixels } from "./gifpalette";
import {
	BufferTarget,
	CanvasSource,
	canEncodeVideo,
	Mp4OutputFormat,
	Output,
	Quality,
	WebMOutputFormat,
} from "mediabunny";

export interface FrameSource {
	width: number;
	height: number;
	count: number;
	fps: number;
	/** Draws frame i onto the (opaque) canvas context. */
	draw(i: number, c: CanvasRenderingContext2D): Promise<void>;
	/** Called after each frame; return false to cancel. */
	progress?(done: number, total: number): boolean | void;
}

export class ExportCancelled extends Error {
	constructor() {
		super("cancelled");
	}
}

function makeCanvas(width: number, height: number) {
	const canvas = createEl("canvas");
	canvas.width = width;
	canvas.height = height;
	const c = canvas.getContext("2d", { willReadFrequently: true });
	if (!c) throw new Error("no canvas");
	return { canvas, c };
}

/** Frames sampled to build the shared GIF palette. */
const PALETTE_SAMPLES = 8;
/**
 * Grain amplitude (0..255 units) for colors between palette entries: about one palette
 * step, enough to hide bands. Stronger grain is noisier and much larger (noise hardly
 * compresses).
 */
const GIF_GRAIN = 5;
/** Grains are 2×2 pixels (2^1): still grainy, and 10–15% smaller than 1-pixel grain. */
const GIF_GRAIN_SHIFT = 1;

/**
 * Animated, looping GIF. One palette of up to 255 colors, built from frames spread over
 * the whole animation, is shared by every frame so colors stay steady; gradients get a
 * fixed grain instead of bands. GifWriter keeps the file small (changed rectangles,
 * deltas, merged repeats).
 */
export async function encodeGif(src: FrameSource): Promise<Uint8Array> {
	const { width, height, count } = src;
	const { c } = makeCanvas(width, height);
	const samples = Math.min(PALETTE_SAMPLES, count);
	const total = samples + count;
	const sampled: Uint8ClampedArray[] = [];
	for (let k = 0; k < samples; k++) {
		await src.draw(Math.floor((k * count) / samples), c);
		sampled.push(c.getImageData(0, 0, width, height).data);
		if (src.progress?.(k + 1, total) === false) throw new ExportCancelled();
	}
	const colors = quantize(samplePixels(sampled), 255);
	sampled.length = 0;
	const cache = paletteCache();
	const writer = new GifWriter((auto) => GIFEncoder({ auto }), width, height, colors, src.fps);
	for (let i = 0; i < count; i++) {
		await src.draw(i, c);
		const { data } = c.getImageData(0, 0, width, height);
		writer.add(mapToPalette(data, width, height, colors, GIF_GRAIN, cache, GIF_GRAIN_SHIFT));
		if (src.progress?.(samples + i + 1, total) === false) throw new ExportCancelled();
	}
	return writer.finish();
}

/** Video codecs this system can encode at this size, best first. */
export async function videoFormat(width: number, height: number): Promise<"mp4" | "webm" | null> {
	if (typeof VideoEncoder === "undefined") return null;
	const quality = new Quality("high");
	if (await canEncodeVideo("avc", { width, height, quality })) return "mp4";
	if (await canEncodeVideo("vp9", { width, height, quality })) return "webm";
	return null;
}

/** MP4 (H.264) or WebM (VP9) video of the frames. Width and height must be even. */
export async function encodeVideo(src: FrameSource): Promise<{ data: ArrayBuffer; ext: "mp4" | "webm" }> {
	const ext = await videoFormat(src.width, src.height);
	if (!ext) throw new Error("this system has no video encoder (WebCodecs); save as GIF instead");
	const { canvas, c } = makeCanvas(src.width, src.height);
	const target = new BufferTarget();
	const output = new Output({
		format: ext === "mp4" ? new Mp4OutputFormat({ fastStart: "in-memory" }) : new WebMOutputFormat(),
		target,
	});
	const source = new CanvasSource(canvas, { codec: ext === "mp4" ? "avc" : "vp9", quality: new Quality("high") });
	output.addVideoTrack(source, { frameRate: src.fps });
	await output.start();
	try {
		for (let i = 0; i < src.count; i++) {
			await src.draw(i, c);
			await source.add(i / src.fps, 1 / src.fps);
			if (src.progress?.(i + 1, src.count) === false) throw new ExportCancelled();
		}
		await output.finalize();
	} catch (err) {
		await output.cancel();
		throw err;
	}
	if (!target.buffer) throw new Error("the video could not be written");
	return { data: target.buffer, ext };
}
