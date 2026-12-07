import { getScoringWindowResult } from "./gpsAnalysis.ts";
import type { GpsTrackPoint } from "./gpsAnalysis.ts";

export const COMPARISON_GRAPH_TOP_M = 3400;
export const COMPARISON_GRAPH_BOTTOM_M = 1100;
export const COMPARISON_GRAPH_ALTITUDE_TICKS = [
  1100,
  1500,
  2000,
  2500,
  3000,
  3400,
];

export function trimComparisonTrackForPlayback(
  points: GpsTrackPoint[],
  windowOffsetM: number,
) {
  const pointsInAltitudeBand = points.filter(
    (point) =>
      Number.isFinite(point.altitudeM) &&
      point.altitudeM <= COMPARISON_GRAPH_TOP_M &&
      point.altitudeM >= COMPARISON_GRAPH_BOTTOM_M,
  );
  const scoringWindow = getScoringWindowResult(
    pointsInAltitudeBand,
    windowOffsetM,
  );

  if (!scoringWindow) {
    return [];
  }

  // The aircraft climb passes through the same altitude band as the jump.
  // Anchor the comparison at the final highest point before the valid scoring
  // descent so climb samples cannot inflate time or distance playback.
  let exitIndex = 0;
  let exitAltitudeM = Number.NEGATIVE_INFINITY;

  for (let index = 0; index <= scoringWindow.startIndex; index += 1) {
    const altitudeM = pointsInAltitudeBand[index].altitudeM;

    if (altitudeM >= exitAltitudeM) {
      exitAltitudeM = altitudeM;
      exitIndex = index;
    }
  }

  return pointsInAltitudeBand.slice(exitIndex);
}
