import { test } from "node:test";
import assert from "node:assert/strict";
import { getComparisonTrackPoints } from "../src/comparisonTrack.ts";
import { getScoringWindowResult, getValidatedJumpTrackWithManualExit } from "../src/gpsAnalysis.ts";
import type { GpsTrackPoint } from "../src/gpsAnalysis.ts";

const ground = 100;

function point(altitudeAglM: number, index: number, verticalSpeedMps: number): GpsTrackPoint {
  return {
    time: new Date(index * 200).toISOString(),
    timestampMs: index * 200,
    lat: -33,
    lon: 151 + index * 0.0001,
    velNMps: 20,
    velEMps: 30,
    altitudeM: altitudeAglM + ground,
    horizontalSpeedMps: 36,
    verticalSpeedMps,
    totalSpeedMps: Math.hypot(36, verticalSpeedMps),
    glideRatio: verticalSpeedMps > 0 ? 36 / verticalSpeedMps : null,
  };
}

function trackWithJumpRun() {
  const jumpRun = Array.from({ length: 60 }, (_, index) => point(3335, index, 0));
  const descent = Array.from({ length: 580 }, (_, index) =>
    point(3335 - (index + 1) * 4, index + jumpRun.length, 20),
  );
  return [...jumpRun, ...descent];
}

test("comparison starts at the same automatic exit used for individual analysis", () => {
  const analysis = getValidatedJumpTrackWithManualExit(trackWithJumpRun(), ground, null);
  assert.ok(analysis.exitPoint);
  const comparison = getComparisonTrackPoints(analysis.jumpPoints, ground);
  assert.equal(comparison[0].timestampMs, analysis.exitPoint.timestampMs);
  assert.equal(comparison[0].altitudeM, analysis.exitPoint.altitudeM - ground);
  assert.ok(getScoringWindowResult(comparison, 0));
});

test("comparison retains a saved exit even when sustained descent starts later", () => {
  const points = trackWithJumpRun();
  const saved = points[40];
  const analysis = getValidatedJumpTrackWithManualExit(points, ground, saved.timestampMs);
  const comparison = getComparisonTrackPoints(analysis.jumpPoints, ground);
  assert.equal(analysis.exitPoint, saved);
  assert.equal(comparison[0].timestampMs, saved.timestampMs);
  assert.equal(comparison[0].verticalSpeedMps, 0);
  assert.ok(getScoringWindowResult(comparison, 0));
});

test("comparison clips an analysed track to 3400–1100 m AGL", () => {
  const altitudes = [3500, 3400, 3300, 7000, 2500, 1500, 1100, 900];
  const points = altitudes.map((altitude, index) => point(altitude, index, 20));
  assert.deepEqual(
    getComparisonTrackPoints(points, ground).map((sample) => sample.altitudeM),
    [3400, 3300, 2500, 1500, 1100],
  );
});
