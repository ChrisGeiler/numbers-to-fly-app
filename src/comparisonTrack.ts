import type { GpsTrackPoint } from "./gpsAnalysis.ts";

export const COMPARISON_GRAPH_TOP_M = 3400;
export const COMPARISON_GRAPH_BOTTOM_M = 1100;
export const COMPARISON_GRAPH_ALTITUDE_TICKS = [
  1100, 1500, 2000, 2500, 3000, 3400,
];

export function getComparisonTrackPoints(
  jumpPoints: GpsTrackPoint[],
  dzElevationM: number,
) {
  // The analyser has already sliced these points at the automatic or saved exit.
  return jumpPoints
    .map((point) => ({ ...point, altitudeM: point.altitudeM - dzElevationM }))
    .filter((point) =>
      point.altitudeM >= COMPARISON_GRAPH_BOTTOM_M &&
      point.altitudeM <= COMPARISON_GRAPH_TOP_M,
    );
}
