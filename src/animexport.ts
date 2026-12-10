// Saving a slider animation as a GIF or a video.
//
// Frames are rendered one at a time at fixed slider values (not recorded from the live
// plot), so the result is smooth however long a frame takes to draw. GIFs are encoded
// with gifenc; videos with WebCodecs through Mediabunny, as MP4 (H.264) when the system
// has an encoder for it, otherwise WebM (VP9).

import { applyPalette, GIFEncoder, quantize } from "gifenc";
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

/** Animated, looping GIF with a palette of up to 256 colors per frame. */
export async function encodeGif(src: FrameSource): Promise<Uint8Array> {
	const { c } = makeCanvas(src.width, src.height);
	const gif = GIFEncoder();
	const delay = Math.round(1000 / src.fps);
	for (let i = 0; i < src.count; i++) {
		await src.draw(i, c);
		const { data } = c.getImageData(0, 0, src.width, src.height);
		const palette = quantize(data, 256);
		const index = applyPalette(data, palette);
		gif.writeFrame(index, src.width, src.height, { palette, delay, repeat: 0 });
		if (src.progress?.(i + 1, src.count) === false) throw new ExportCancelled();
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
