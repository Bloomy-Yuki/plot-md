// Saving a slider animation as a GIF or a video.
//
// Frames are rendered one at a time at fixed slider values (not recorded from the live
// plot), so the result is smooth however long a frame takes to draw. GIFs are encoded
// with gifenc; videos with WebCodecs through Mediabunny, as MP4 (H.264) when the system
// has an encoder for it, otherwise WebM (VP9).

import { GIFEncoder, quantize } from "gifenc";
import { deltaIndices, mapToPalette, paletteCache, samplePixels } from "./gifpalette";
import {
	BufferTarget,
	CanvasSource,
	canEncodeVideo,
	Mp4OutputFormat,
	Output,
	QUALITY_HIGH,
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
const GIF_GRAIN = 6;
/** Palette index meaning "unchanged since the previous frame". */
const UNCHANGED = 255;

/**
 * Animated, looping GIF. One palette of 255 colors, built from frames spread over the
 * whole animation, is shared by every frame so colors stay steady; gradients get a fine
 * fixed grain instead of bands. Each later frame is stored either whole or as only its
 * changed pixels (the rest transparent over the previous frame), whichever is smaller:
 * the delta wins when axes, labels and background stay put, the whole frame when grain
 * changes nearly everywhere and scattered transparent pixels would break up the runs
 * that GIF compression relies on.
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
	const colors = quantize(samplePixels(sampled), UNCHANGED);
	sampled.length = 0;
	// Pad to 256 entries; the last one is the transparent "unchanged" index.
	const palette = colors.concat(Array.from({ length: 256 - colors.length }, () => [0, 0, 0]));
	const cache = paletteCache();
	const shown = new Uint8Array(width * height);
	const gif = GIFEncoder();
	// Scratch encoders (no header) to measure both ways of storing a frame.
	const asWhole = GIFEncoder({ auto: false });
	const asDelta = GIFEncoder({ auto: false });
	const delay = Math.round(1000 / src.fps);
	for (let i = 0; i < count; i++) {
		await src.draw(i, c);
		const { data } = c.getImageData(0, 0, width, height);
		const index = mapToPalette(data, width, height, colors, GIF_GRAIN, cache);
		if (i === 0) {
			shown.set(index);
			// The first frame's palette becomes the global color table used by all frames.
			// Dispose 1 ("leave in place") so later frames draw over it.
			gif.writeFrame(index, width, height, { palette, delay, repeat: 0, dispose: 1 });
		} else {
			asWhole.reset();
			asWhole.writeFrame(index, width, height, { delay, dispose: 1 });
			asDelta.reset();
			asDelta.writeFrame(deltaIndices(index, shown, UNCHANGED), width, height, {
				delay,
				transparent: true,
				transparentIndex: UNCHANGED,
				dispose: 1,
			});
			const whole = asWhole.bytesView();
			const delta = asDelta.bytesView();
			gif.stream.writeBytesView(delta.length < whole.length ? delta : whole);
			// Either way the screen now shows this frame.
			shown.set(index);
		}
		if (src.progress?.(samples + i + 1, total) === false) throw new ExportCancelled();
	}
	gif.finish();
	return gif.bytes();
}

/** Video codecs this system can encode at this size, best first. */
export async function videoFormat(width: number, height: number): Promise<"mp4" | "webm" | null> {
	if (typeof VideoEncoder === "undefined") return null;
	if (await canEncodeVideo("avc", { width, height, quality: QUALITY_HIGH })) return "mp4";
	if (await canEncodeVideo("vp9", { width, height, quality: QUALITY_HIGH })) return "webm";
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
	const source = new CanvasSource(canvas, { codec: ext === "mp4" ? "avc" : "vp9", quality: QUALITY_HIGH });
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
