// Stand-in for the "obsidian" module, so tests can load main.ts outside Obsidian.
// Only what main.ts needs at import time and for parsing and evaluating lines.
export class App {}
export class MarkdownRenderChild {
	constructor(containerEl) {
		this.containerEl = containerEl;
	}
}
export class Menu {}
export class Notice {}
export class Plugin {
	constructor(app, manifest) {
		this.app = app;
		this.manifest = manifest;
	}
}
export class PluginSettingTab {}
export class Setting {}
export function finishRenderMath() {}
export async function loadMathJax() {}
export function renderMath() {
	return null;
}
