import type { IngestCounts, IngestResponse } from "@gym-track/contracts";

const emptyCounts = (): IngestCounts => ({ inserted: 0, updated: 0, skipped: 0 });

export function emptyTotals(): IngestResponse {
  return { workouts: emptyCounts(), dailyMetrics: emptyCounts(), series: emptyCounts() };
}

const addCounts = (a: IngestCounts, b: IngestCounts): IngestCounts => ({
  inserted: a.inserted + b.inserted,
  updated: a.updated + b.updated,
  skipped: a.skipped + b.skipped,
});

/** Sums the per-kind counts of two ingest responses. Does not change its arguments. */
export function addResponse(totals: IngestResponse, response: IngestResponse): IngestResponse {
  return {
    workouts: addCounts(totals.workouts, response.workouts),
    dailyMetrics: addCounts(totals.dailyMetrics, response.dailyMetrics),
    series: addCounts(totals.series, response.series),
  };
}
