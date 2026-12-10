// A mathjs scope made of layers, read without copying them.
//
// Every formula of a block sees the point being drawn ({x, y}), the block's parameters
// and functions, and the plugin's function overrides. Merging those into a new object
// for each evaluation ({ ...overrides, ...block, ...point }) cost more than evaluating
// most formulas; this map looks names up layer by layer instead. mathjs accepts any
// object with get/set/has/keys as a scope.

const hasOwn = (o: object, key: string): boolean => Object.prototype.hasOwnProperty.call(o, key);

export class LayeredScope {
	/** Earlier layers win. */
	private layers: Array<Record<string, unknown>>;
	/** Assignments inside a formula (`a = 2`) land here, never in a layer. */
	private local: Map<string, unknown> | null = null;

	constructor(layers: Array<Record<string, unknown>>) {
		this.layers = layers;
	}

	get(key: string): unknown {
		if (this.local?.has(key)) return this.local.get(key);
		for (const layer of this.layers) if (hasOwn(layer, key)) return layer[key];
		return undefined;
	}

	has(key: string): boolean {
		if (this.local?.has(key)) return true;
		for (const layer of this.layers) if (hasOwn(layer, key)) return true;
		return false;
	}

	set(key: string, value: unknown): this {
		(this.local ??= new Map()).set(key, value);
		return this;
	}

	delete(key: string): boolean {
		return this.local?.delete(key) ?? false;
	}

	clear(): void {
		this.local?.clear();
	}

	keys(): IterableIterator<string> {
		const names = new Set<string>(this.local?.keys() ?? []);
		for (const layer of this.layers) for (const k of Object.keys(layer)) names.add(k);
		return names.values();
	}

	*entries(): IterableIterator<[string, unknown]> {
		for (const k of this.keys()) yield [k, this.get(k)];
	}

	[Symbol.iterator](): IterableIterator<[string, unknown]> {
		return this.entries();
	}

	forEach(cb: (value: unknown, key: string, map: this) => void): void {
		for (const k of this.keys()) cb(this.get(k), k, this);
	}

	get size(): number {
		return Array.from(this.keys()).length;
	}
}
