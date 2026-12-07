import {
  getScoringWindowResult,
  GPS_SAMPLE_PERIOD_SECONDS,
} from "./gpsAnalysis.ts";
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

const EXIT_DESCENT_TRIGGER_MPS = 3;
const EXIT_DESCENT_CONFIRMATION_SECONDS = 5;
const EXIT_DESCENT_MINIMUM_ALTITUDE_LOSS_M = 20;

function findSustainedDescentStartIndex(
  points: GpsTrackPoint[],
  scoringWindowStartIndex: number,
) {
  const confirmationSamples = Math.round(
    EXIT_DESCENT_CONFIRMATION_SECONDS / GPS_SAMPLE_PERIOD_SECONDS,
  );
  let detectedStartIndex: number | null = null;

  for (
    let index = 1;
    index + confirmationSamples <= scoringWindowStartIndex;
    index += 1
  ) {
    const crossedDescentTrigger =
      points[index - 1].verticalSpeedMps < EXIT_DESCENT_TRIGGER_MPS &&
      points[index].verticalSpeedMps >= EXIT_DESCENT_TRIGGER_MPS;

    if (!crossedDescentTrigger) {
      continue;
    }

    const confirmationPoints = points.slice(
      index,
      index + confirmationSamples + 1,
    );
    const descendingPointRatio =
      confirmationPoints.filter(
        (point) => point.verticalSpeedMps >= EXIT_DESCENT_TRIGGER_MPS,
      ).length / confirmationPoints.length;
    const altitudeLossM =
      confirmationPoints[0].altitudeM -
      confirmationPoints[confirmationPoints.length - 1].altitudeM;

    if (
      descendingPointRatio >= 0.8 &&
      altitudeLossM >= EXIT_DESCENT_MINIMUM_ALTITUDE_LOSS_M
    ) {
      // Keep the final sustained descent before window entry. This dismisses
      // an earlier bad-lock descent followed by more aircraft jump run.
      detectedStartIndex = index;
    }
  }

  return detectedStartIndex;
}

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

  // Prefer the final transition into sustained descent before the scoring
  // window. Aircraft climb and level jump run can share the same altitude as
  // the jump, so altitude alone is not a reliable exit boundary.
  const sustainedDescentStartIndex = findSustainedDescentStartIndex(
    pointsInAltitudeBand,
    scoringWindow.startIndex,
  );

  if (sustainedDescentStartIndex !== null) {
    return pointsInAltitudeBand.slice(sustainedDescentStartIndex);
  }

  // Some files begin after descent has already started and therefore contain
  // no transition. In that case, retain the highest pre-window point fallback.
  let fallbackExitIndex = 0;
  let fallbackExitAltitudeM = Number.NEGATIVE_INFINITY;

  for (let index = 0; index <= scoringWindow.startIndex; index += 1) {
    const altitudeM = pointsInAltitudeBand[index].altitudeM;

    if (altitudeM >= fallbackExitAltitudeM) {
      fallbackExitAltitudeM = altitudeM;
      fallbackExitIndex = index;
    }
  }

  return pointsInAltitudeBand.slice(fallbackExitIndex);
}
