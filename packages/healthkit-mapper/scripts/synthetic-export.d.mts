export function createRandom(seed: number): () => number;
export function expectedContents(days: number): { runs: number; strengthWorkouts: number; dailyMetrics: number };
export function syntheticExportChunks(options: { days: number; seed?: number }): AsyncGenerator<string>;
