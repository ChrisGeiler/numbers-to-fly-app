import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COMPARISON_GRAPH_BOTTOM_M,
  COMPARISON_GRAPH_TOP_M,
  trimComparisonTrackForPlayback,
} from "../src/comparisonTrack.ts";
import type { GpsTrackPoint } from "../src/gpsAnalysis.ts";

function point(
  altitudeM: number,
  index: number,
  verticalSpeedMps = 10,
): GpsTrackPoint {
  return {
    time: new Date(index * 200).toISOString(),
    timestampMs: index * 200,
    lat: -33,
    lon: 151 + index * 0.0001,
    velNMps: 20,
    velEMps: 30,
    altitudeM,
    horizontalSpeedMps: 36,
    verticalSpeedMps,
    totalSpeedMps: 38,
    glideRatio: 3.6,
  };
}

test("comparison playback discards the aircraft climb and starts at jump altitude", () => {
  const altitudes = [
    900,
    1100,
    1600,
    2200,
    2800,
    3250,
    7000,
    3350,
    3300,
    3000,
    2600,
    2490,
    2000,
    1510,
    1490,
    1200,
    1100,
    900,
  ];
  const trimmed = trimComparisonTrackForPlayback(
    altitudes.map(point),
    0,
  );

  assert.equal(trimmed[0].altitudeM, 3350);
  assert.equal(trimmed.at(-1)?.altitudeM, 1100);
  assert.ok(trimmed.every((sample) =>
    sample.altitudeM >= COMPARISON_GRAPH_BOTTOM_M &&
    sample.altitudeM <= COMPARISON_GRAPH_TOP_M));
  assert.equal(trimmed.some((sample) => sample.altitudeM === 7000), false);
  assert.equal(trimmed.some((sample) => sample.altitudeM === 1100 && sample.timestampMs === 200), false);
});

test("a normal descending comparison track keeps its first high sample", () => {
  const altitudes = [3400, 3300, 3000, 2600, 2490, 2000, 1510, 1490, 1100];
  const trimmed = trimComparisonTrackForPlayback(
    altitudes.map(point),
    0,
  );

  assert.deepEqual(trimmed.map((sample) => sample.altitudeM), altitudes);
});

test("comparison playback starts at sustained descent after a long level jump run", () => {
  const jumpRun = Array.from({ length: 60 }, (_, index) =>
    point(3350 - index * 0.1, index, 0.5));
  const exitIndex = jumpRun.length;
  const descent = Array.from({ length: 190 }, (_, descentIndex) =>
    point(
      3344 - descentIndex * 12,
      exitIndex + descentIndex,
      descentIndex === 0 ? 3 : 12,
    ));
  const trimmed = trimComparisonTrackForPlayback(
    [...jumpRun, ...descent],
    0,
  );

  assert.equal(trimmed[0].timestampMs, exitIndex * 200);
  assert.equal(trimmed[0].altitudeM, 3344);
  assert.equal(trimmed.some((sample) => sample.verticalSpeedMps === 0.5), false);
});
