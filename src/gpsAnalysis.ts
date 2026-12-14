export type GpsTrackPoint = {
  time: string;
  timestampMs: number | null;
  lat: number;
  lon: number;
  velNMps: number;
  velEMps: number;
  altitudeM: number;
  horizontalSpeedMps: number;
  verticalSpeedMps: number;
  totalSpeedMps: number;
  glideRatio: number | null;
  hAccM?: number | null;
  vAccM?: number | null;
  speedAccuracyMps?: number | null;
  numSV?: number | null;
};

export const GPS_SAMPLE_PERIOD_SECONDS = 0.2;

const EXIT_VERTICAL_SPEED_TRIGGER_KMH = 9;
const EXIT_CONFIRMATION_ALTITUDE_LOSS_M = 50;
export const COMPETITION_MAX_EXIT_ALTITUDE_M = 3353;
const COMPETITION_WINDOW_TOP_M = 2500;
const FLARE_GLIDE_RATIO_TRIGGER = 3;
const FLARE_TRIGGER_DEADLINE_M = 2300;
const COMPETITION_DIVE_TRIGGER_DEG = 40;
const COMPETITION_DIVE_ANGLE_TOLERANCE_DEG = 1.5;
const COMPETITION_DIVE_MIN_RISE_DEG = 10;
const COMPETITION_DIVE_MIN_SAMPLES = 4;
const COMPETITION_DIVE_MAX_LOOKBACK_SECONDS = 5;
const VALIDATION_VERTICAL_SPEED_TRIGGER_MPS = 10;
const VALIDATION_DIVE_CONFIRMATION_SECONDS = 2;

function parseNumber(value: string | undefined) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return null;
  }

  return number;
}

export function parseFlySightCsv(csvText: string): GpsTrackPoint[] {
  const lines = csvText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return [];
  }

  const delimiter = lines.some((line) => line.includes("\t")) ? "\t" : ",";

  const splitLine = (line: string) =>
    line.split(delimiter).map((value) => value.trim());

  const flySight2HeaderIndex = lines.findIndex((line) => {
    const columns = splitLine(line);
    return columns[0] === "$COL" && columns[1] === "GNSS";
  });

  const isFlySight2 = flySight2HeaderIndex !== -1;

  const headers = isFlySight2
    ? splitLine(lines[flySight2HeaderIndex]).slice(2)
    : splitLine(lines[0]).map((header) => header.replace(/^\uFEFF/, ""));

  const dataLines = isFlySight2
    ? lines.slice(flySight2HeaderIndex + 1).filter((line) => {
        const columns = splitLine(line);
        return columns[0] === "$GNSS";
      })
    : lines.slice(1);

  const getIndex = (...names: string[]) =>
    headers.findIndex((header) =>
      names.some((name) => header.toLowerCase() === name.toLowerCase())
    );

  const timeIndex = getIndex("time", "date", "timestamp");
  const latIndex = getIndex("lat", "latitude");
  const lonIndex = getIndex("lon", "lng", "longitude");
  const altitudeIndex = getIndex("hMSL", "alt", "altitude", "height");
  const velNIndex = getIndex("velN", "vn", "north");
  const velEIndex = getIndex("velE", "ve", "east");
  const velDIndex = getIndex("velD", "vd", "down");
  const hAccIndex = getIndex("hAcc", "horizontal accuracy");
  const vAccIndex = getIndex("vAcc", "vertical accuracy");
  const sAccIndex = getIndex("sAcc", "speed accuracy");
  const numSVIndex = getIndex("numSV", "satellites", "sv");

  if (
    timeIndex === -1 ||
    latIndex === -1 ||
    lonIndex === -1 ||
    altitudeIndex === -1 ||
    velNIndex === -1 ||
    velEIndex === -1 ||
    velDIndex === -1
  ) {
    return [];
  }

  return dataLines.flatMap((line) => {
    const rawColumns = splitLine(line);
    const columns = isFlySight2 ? rawColumns.slice(1) : rawColumns;

    const lat = parseNumber(columns[latIndex]);
    const lon = parseNumber(columns[lonIndex]);
    const altitudeM = parseNumber(columns[altitudeIndex]);
    const velN = parseNumber(columns[velNIndex]);
    const velE = parseNumber(columns[velEIndex]);
    const velD = parseNumber(columns[velDIndex]);
    const hAccM = hAccIndex === -1 ? null : parseNumber(columns[hAccIndex]);
    const vAccM = vAccIndex === -1 ? null : parseNumber(columns[vAccIndex]);
    const speedAccuracyMps =
      sAccIndex === -1 ? null : parseNumber(columns[sAccIndex]);
    const numSV = numSVIndex === -1 ? null : parseNumber(columns[numSVIndex]);

    if (
      lat === null ||
      lon === null ||
      altitudeM === null ||
      velN === null ||
      velE === null ||
      velD === null
    ) {
      return [];
    }

    const horizontalSpeedMps = Math.sqrt(velN * velN + velE * velE);
    const verticalSpeedMps = velD;
    const totalSpeedMps = Math.sqrt(
      horizontalSpeedMps * horizontalSpeedMps +
        verticalSpeedMps * verticalSpeedMps
    );

    const glideRatio =
      verticalSpeedMps > 0 ? horizontalSpeedMps / verticalSpeedMps : null;

    const rawTime = columns[timeIndex] ?? "";

    const time = rawTime
      .trim()
      .replace(/^\uFEFF/, "")
      .replace(/^["']|["']$/g, "");

    const normalizedTime = time.replace(
      /\.(\d{1,2})Z$/,
      (_, fraction: string) => `.${fraction.padEnd(3, "0")}Z`
    );

    const parsedTimestampMs = Date.parse(normalizedTime);

    return [
      {
        time: normalizedTime,
        timestampMs: Number.isFinite(parsedTimestampMs)
          ? parsedTimestampMs
          : null,
        lat,
        lon,
        velNMps: velN,
        velEMps: velE,
        altitudeM,
        horizontalSpeedMps,
        verticalSpeedMps,
        totalSpeedMps,
        glideRatio,
        hAccM,
        vAccM,
        speedAccuracyMps,
        numSV,
      },
    ];
  });
}

function medianNumber(values: number[]) {
  if (values.length === 0) {
    return null;
  }

  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

export function estimateDzElevationM(points: GpsTrackPoint[]) {
  const altitudes = points
    .map((point) => point.altitudeM)
    .filter((altitude) => Number.isFinite(altitude));

  if (altitudes.length === 0) {
    return null;
  }

  const tailSampleCount = Math.min(
    points.length,
    Math.round(120 / GPS_SAMPLE_PERIOD_SECONDS)
  );

  const tailPoints = points.slice(points.length - tailSampleCount);

  const landedAltitudes = tailPoints
    .filter(
      (point) =>
        point.horizontalSpeedMps <= 8 &&
        Math.abs(point.verticalSpeedMps) <= 3
    )
    .map((point) => point.altitudeM)
    .filter((altitude) => Number.isFinite(altitude));

  if (landedAltitudes.length >= 5) {
    return Math.round(medianNumber(landedAltitudes) ?? landedAltitudes[0]);
  }

  const sortedAltitudes = [...altitudes].sort((a, b) => a - b);
  const lowPercentileIndex = Math.min(
    sortedAltitudes.length - 1,
    Math.max(0, Math.floor(sortedAltitudes.length * 0.02))
  );

  return Math.round(sortedAltitudes[lowPercentileIndex]);
}

function distanceBetweenPointsM(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
) {
  const earthRadiusM = 6371000;
  const lat1Rad = (lat1 * Math.PI) / 180;
  const lat2Rad = (lat2 * Math.PI) / 180;
  const deltaLatRad = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLonRad = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaLatRad / 2) * Math.sin(deltaLatRad / 2) +
    Math.cos(lat1Rad) *
      Math.cos(lat2Rad) *
      Math.sin(deltaLonRad / 2) *
      Math.sin(deltaLonRad / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return earthRadiusM * c;
}

export function getScoringWindowResult(
  points: GpsTrackPoint[],
  windowOffsetM: number
) {
  const windowTopM = 2500 + windowOffsetM;
  const windowBottomM = 1500 + windowOffsetM;

  const startIndex = points.findIndex(
    (point, index) =>
      index > 0 &&
      points[index - 1].altitudeM > windowTopM &&
      point.altitudeM <= windowTopM
  );

  if (startIndex === -1) {
    return null;
  }

  const endIndex = points.findIndex(
    (point, index) =>
      index > startIndex &&
      points[index - 1].altitudeM > windowBottomM &&
      point.altitudeM <= windowBottomM
  );

  if (endIndex === -1) {
    return null;
  }

  const startBefore = points[startIndex - 1];
  const startAfter = points[startIndex];
  const endBefore = points[endIndex - 1];
  const endAfter = points[endIndex];

  const interpolateFraction = (
    altitudeBeforeM: number,
    altitudeAfterM: number,
    targetAltitudeM: number
  ) => {
    const altitudeChangeM = altitudeAfterM - altitudeBeforeM;

    if (altitudeChangeM === 0) {
      return 0;
    }

    return (targetAltitudeM - altitudeBeforeM) / altitudeChangeM;
  };

  const startFraction = interpolateFraction(
    startBefore.altitudeM,
    startAfter.altitudeM,
    windowTopM
  );

  const endFraction = interpolateFraction(
    endBefore.altitudeM,
    endAfter.altitudeM,
    windowBottomM
  );

  const interpolateValue = (before: number, after: number, fraction: number) =>
    before + (after - before) * fraction;

  const entryLat = interpolateValue(startBefore.lat, startAfter.lat, startFraction);
  const entryLon = interpolateValue(startBefore.lon, startAfter.lon, startFraction);
  const exitLat = interpolateValue(endBefore.lat, endAfter.lat, endFraction);
  const exitLon = interpolateValue(endBefore.lon, endAfter.lon, endFraction);

  const elapsedSamples =
    endIndex - startIndex + endFraction - startFraction;

  const timeSeconds = elapsedSamples * GPS_SAMPLE_PERIOD_SECONDS;

  const distanceM = distanceBetweenPointsM(entryLat, entryLon, exitLat, exitLon);

  return {
    timeSeconds,
    distanceM,
    entryLat,
    entryLon,
    exitLat,
    exitLon,
    startIndex,
    endIndex,
    startFraction,
    endFraction,
  };
}

export function getValidationStartIndex(
  points: GpsTrackPoint[],
  scoringWindowStartIndex: number,
) {
  if (points.length === 0) {
    return null;
  }

  const boundedScoringWindowStartIndex = Math.min(
    Math.max(scoringWindowStartIndex, 0),
    points.length - 1,
  );
  const confirmationSamples = Math.round(
    VALIDATION_DIVE_CONFIRMATION_SECONDS / GPS_SAMPLE_PERIOD_SECONDS,
  );
  const diveStartCandidates: number[] = [];

  // Anchor the search to the scoring-window entry, then use the final sustained
  // 10 m/s crossing before it. This excludes an earlier aircraft exit and any
  // high-altitude setup flight when the competitor starts a later scoring dive.

  if (
    points[0].verticalSpeedMps >= VALIDATION_VERTICAL_SPEED_TRIGGER_MPS
  ) {
    diveStartCandidates.push(0);
  }

  for (let index = 1; index <= boundedScoringWindowStartIndex; index += 1) {
    const crossedVerticalSpeedTrigger =
      points[index - 1].verticalSpeedMps <
        VALIDATION_VERTICAL_SPEED_TRIGGER_MPS &&
      points[index].verticalSpeedMps >= VALIDATION_VERTICAL_SPEED_TRIGGER_MPS;

    if (!crossedVerticalSpeedTrigger) {
      continue;
    }

    const confirmationEndIndex = Math.min(
      points.length - 1,
      index + confirmationSamples - 1,
    );
    const confirmationPoints = points.slice(index, confirmationEndIndex + 1);
    const descendingPointRatio =
      confirmationPoints.filter(
        (point) =>
          point.verticalSpeedMps >= VALIDATION_VERTICAL_SPEED_TRIGGER_MPS,
      ).length / confirmationPoints.length;

    if (descendingPointRatio >= 0.8) {
      diveStartCandidates.push(index);
    }
  }

  const diveStartIndex = diveStartCandidates.at(-1);

  if (diveStartIndex === undefined) {
    return null;
  }

  const validationOffsetSamples = Math.round(9 / GPS_SAMPLE_PERIOD_SECONDS);

  return Math.min(diveStartIndex + validationOffsetSamples, points.length - 1);
}

export function getWindowTrackPoints(
  points: GpsTrackPoint[],
  windowOffsetM: number
) {
  const windowTopM = 2500 + windowOffsetM;
  const windowBottomM = 1500 + windowOffsetM;

  const windowStartIndex = points.findIndex(
    (point, index) =>
      index > 0 &&
      points[index - 1].altitudeM > windowTopM &&
      point.altitudeM <= windowTopM
  );

  if (windowStartIndex === -1) {
    return [];
  }

  const windowEndOffset = points
    .slice(windowStartIndex + 1)
    .findIndex(
      (point, index) =>
        points[windowStartIndex + index].altitudeM > windowBottomM &&
        point.altitudeM <= windowBottomM
    );

  if (windowEndOffset === -1) {
    return [];
  }

  const windowEndIndex = windowStartIndex + 1 + windowEndOffset;

  return points.slice(windowStartIndex, windowEndIndex + 1);
}

export function getLast800mWindowPoints(points: GpsTrackPoint[]) {
  return points.filter(
    (point) => point.altitudeM <= 2300 && point.altitudeM >= 1500
  );
}

export function getTrackDistanceM(points: GpsTrackPoint[]) {
  if (points.length < 2) {
    return 0;
  }

  return points.slice(1).reduce((total, point, index) => {
    const previousPoint = points[index];

    return (
      total +
      distanceBetweenPointsM(
        previousPoint.lat,
        previousPoint.lon,
        point.lat,
        point.lon
      )
    );
  }, 0);
}

function kmhToMetresPerSecond(value: number) {
  return value / 3.6;
}

function isReliableGpsPoint(point: GpsTrackPoint) {
  if (point.hAccM !== undefined && point.hAccM !== null && point.hAccM > 80) {
    return false;
  }

  if (point.vAccM !== undefined && point.vAccM !== null && point.vAccM > 150) {
    return false;
  }

  if (
    point.speedAccuracyMps !== undefined &&
    point.speedAccuracyMps !== null &&
    point.speedAccuracyMps > 8
  ) {
    return false;
  }

  if (point.numSV !== undefined && point.numSV !== null && point.numSV < 4) {
    return false;
  }

  return true;
}

function hasContinuousTiming(points: GpsTrackPoint[], maxGapSeconds = 1) {
  for (let index = 1; index < points.length; index += 1) {
    const previousTimestamp = points[index - 1].timestampMs;
    const currentTimestamp = points[index].timestampMs;

    if (previousTimestamp === null || currentTimestamp === null) {
      continue;
    }

    const gapSeconds = (currentTimestamp - previousTimestamp) / 1000;

    if (gapSeconds > maxGapSeconds) {
      return false;
    }
  }

  return true;
}

function isReliableExitWindow(points: GpsTrackPoint[]) {
  // Exit detection must not treat GPS acquisition drift as a jump. The
  // general track-quality limits are too permissive for this transition.
  return points.every(point =>
    isReliableGpsPoint(point) &&
    (point.hAccM == null || point.hAccM <= 20) &&
    (point.vAccM == null || point.vAccM <= 30) &&
    (point.speedAccuracyMps == null || point.speedAccuracyMps <= 3)
  ) && hasContinuousTiming(points);
}

function findDetectedExitIndex(points: GpsTrackPoint[]) {
  const triggerMps = kmhToMetresPerSecond(EXIT_VERTICAL_SPEED_TRIGGER_KMH);

  const confirmationSeconds = 10;
  const confirmationSamples = Math.round(
    confirmationSeconds / GPS_SAMPLE_PERIOD_SECONDS
  );

  const baselineSeconds = 1.5;
  const baselineSamples = Math.round(
    baselineSeconds / GPS_SAMPLE_PERIOD_SECONDS
  );

  const transitionSeconds = 1;
  const transitionSamples = Math.round(
    transitionSeconds / GPS_SAMPLE_PERIOD_SECONDS
  );

  const getDiveAngleDeg = (point: GpsTrackPoint) =>
    Math.atan2(
      point.verticalSpeedMps,
      Math.max(point.horizontalSpeedMps, 0.01)
    ) *
    (180 / Math.PI);

  for (
    let index = baselineSamples;
    index < points.length - Math.max(confirmationSamples, transitionSamples);
    index += 1
  ) {
    const exitCandidate = points[index];

    const baselinePoints = points.slice(index - baselineSamples, index);

    const transitionPoints = points.slice(
      index,
      index + transitionSamples + 1
    );

    const confirmationPoints = points.slice(
      index,
      index + confirmationSamples + 1
    );

    if (
      !isReliableExitWindow(baselinePoints) ||
      !isReliableExitWindow(transitionPoints) ||
      !isReliableExitWindow(confirmationPoints)
    ) {
      continue;
    }

    const baselineVerticalSpeedMps =
      baselinePoints.reduce(
        (total, point) => total + point.verticalSpeedMps,
        0
      ) / baselinePoints.length;

    const finalConfirmationPoint =
      confirmationPoints[confirmationPoints.length - 1];

    const altitudeLossM =
      exitCandidate.altitudeM - finalConfirmationPoint.altitudeM;

    const peakVerticalSpeedMps = Math.max(
      ...confirmationPoints.map((point) => point.verticalSpeedMps)
    );

    const descendingPointRatio =
      confirmationPoints.filter((point) => point.verticalSpeedMps > triggerMps)
        .length / confirmationPoints.length;

    const acceleratedFromAircraft =
      peakVerticalSpeedMps >= baselineVerticalSpeedMps + 7;

    const reachedJumpVerticalSpeed = peakVerticalSpeedMps >= 12;

    const accelerationExitDetected =
      altitudeLossM >= EXIT_CONFIRMATION_ALTITUDE_LOSS_M &&
      descendingPointRatio >= 0.6 &&
      acceleratedFromAircraft &&
      reachedJumpVerticalSpeed;

    const baselineGlideRatio = medianNumber(
      baselinePoints
        .map((point) => point.glideRatio)
        .filter(
          (value): value is number =>
            value !== null && Number.isFinite(value) && value > 0
        )
    );

    const transitionGlideRatio = medianNumber(
      transitionPoints
        .map((point) => point.glideRatio)
        .filter(
          (value): value is number =>
            value !== null && Number.isFinite(value) && value > 0
        )
    );

    const baselineDiveAngleDeg = medianNumber(
      baselinePoints.map(getDiveAngleDeg)
    );

    const transitionDiveAngleDeg = medianNumber(
      transitionPoints.map(getDiveAngleDeg)
    );

    const glideRatioDrop =
      baselineGlideRatio !== null && transitionGlideRatio !== null
        ? baselineGlideRatio - transitionGlideRatio
        : 0;

    const glideRatioDropRatio =
      baselineGlideRatio !== null &&
      transitionGlideRatio !== null &&
      baselineGlideRatio > 0
        ? transitionGlideRatio / baselineGlideRatio
        : 1;

    const diveAngleIncreaseDeg =
      baselineDiveAngleDeg !== null && transitionDiveAngleDeg !== null
        ? transitionDiveAngleDeg - baselineDiveAngleDeg
        : 0;

    const aerodynamicExitDetected =
      baselineGlideRatio !== null &&
      transitionGlideRatio !== null &&
      baselineGlideRatio >= 8 &&
      glideRatioDrop >= 5 &&
      glideRatioDropRatio <= 0.55 &&
      diveAngleIncreaseDeg >= 5 &&
      exitCandidate.horizontalSpeedMps >= 20 &&
      altitudeLossM >= EXIT_CONFIRMATION_ALTITUDE_LOSS_M &&
      descendingPointRatio >= 0.5;

    if (accelerationExitDetected || aerodynamicExitDetected) {
      // GPS drift can resemble a descent despite good reported accuracy.
      // A sustained aircraft climb well above this candidate disproves exit.
      // Short wingsuit flares do not satisfy this 30-second climb check.
      const climbSamples = Math.round(30 / GPS_SAMPLE_PERIOD_SECONDS);
      const lookAheadSamples = Math.round(300 / GPS_SAMPLE_PERIOD_SECONDS);
      let aircraftClimbResumes = false;
      for (let start = index + confirmationSamples;
        start + climbSamples < Math.min(points.length, index + lookAheadSamples);
        start += Math.round(5 / GPS_SAMPLE_PERIOD_SECONDS)) {
        const climb = points.slice(start, start + climbSamples + 1);
        const last = climb[climb.length - 1];
        if (last.altitudeM > exitCandidate.altitudeM + 150 &&
          last.altitudeM - climb[0].altitudeM >= 100 &&
          climb.filter(point => point.verticalSpeedMps < -1).length / climb.length >= 0.9 &&
          isReliableExitWindow(climb)) {
          aircraftClimbResumes = true;
          break;
        }
      }
      if (!aircraftClimbResumes) return index;
    }
  }

  return -1;
}

function findFallbackExitIndex(points: GpsTrackPoint[]) {
  const baselineSamples = Math.round(2 / GPS_SAMPLE_PERIOD_SECONDS);
  const confirmationSamples = Math.round(5 / GPS_SAMPLE_PERIOD_SECONDS);

  for (
    let index = baselineSamples;
    index <= points.length - confirmationSamples;
    index += 1
  ) {
    const baselinePoints = points.slice(index - baselineSamples, index);
    const confirmationPoints = points.slice(
      index,
      index + confirmationSamples
    );
    const baselineMedianVerticalSpeedMps = medianNumber(
      baselinePoints.map((point) => point.verticalSpeedMps)
    );
    const descendingPointRatio =
      confirmationPoints.filter((point) => point.verticalSpeedMps > 3).length /
      confirmationPoints.length;
    const peakVerticalSpeedMps = Math.max(
      ...confirmationPoints.map((point) => point.verticalSpeedMps)
    );
    const altitudeLossM =
      confirmationPoints[0].altitudeM -
      confirmationPoints[confirmationPoints.length - 1].altitudeM;
    const medianTotalSpeedMps = medianNumber(
      confirmationPoints.map((point) => point.totalSpeedMps)
    );

    if (
      baselineMedianVerticalSpeedMps !== null &&
      baselineMedianVerticalSpeedMps <= 3 &&
      descendingPointRatio >= 0.7 &&
      peakVerticalSpeedMps >= 8 &&
      altitudeLossM >= 20 &&
      medianTotalSpeedMps !== null &&
      medianTotalSpeedMps >= 12
    ) {
      const descentStartOffset = confirmationPoints.findIndex(
        (point) => point.verticalSpeedMps > 3
      );

      return index + Math.max(0, descentStartOffset);
    }
  }

  return -1;
}

function refineExitByGlideRatio(
  points: GpsTrackPoint[],
  roughExitIndex: number
) {
  const searchSeconds = 15;
  const searchSamples = Math.round(searchSeconds / GPS_SAMPLE_PERIOD_SECONDS);

  const baselineSamples = Math.round(1 / GPS_SAMPLE_PERIOD_SECONDS);
  const transitionSamples = Math.round(0.8 / GPS_SAMPLE_PERIOD_SECONDS);

  const searchEndIndex = Math.min(
    points.length - transitionSamples - 1,
    roughExitIndex + searchSamples
  );

  for (
    let index = Math.max(roughExitIndex, baselineSamples);
    index <= searchEndIndex;
    index += 1
  ) {
    const beforePoints = points.slice(index - baselineSamples, index);

    const afterPoints = points.slice(index, index + transitionSamples + 1);

    const beforeRatios = beforePoints
      .map((point) => point.glideRatio)
      .filter(
        (value): value is number =>
          value !== null && Number.isFinite(value) && value > 0
      );

    const afterRatios = afterPoints
      .map((point) => point.glideRatio)
      .filter(
        (value): value is number =>
          value !== null && Number.isFinite(value) && value > 0
      );

    if (beforeRatios.length === 0 || afterRatios.length === 0) {
      continue;
    }

    const beforeGlideRatio =
      beforeRatios.reduce((sum, value) => sum + value, 0) /
      beforeRatios.length;

    const afterGlideRatio =
      afterRatios.reduce((sum, value) => sum + value, 0) / afterRatios.length;

    const beforeDiveAngle =
      beforePoints.reduce(
        (sum, point) =>
          sum +
          Math.atan2(
            point.verticalSpeedMps,
            Math.max(point.horizontalSpeedMps, 0.01)
          ) *
            (180 / Math.PI),
        0
      ) / beforePoints.length;

    const afterDiveAngle =
      afterPoints.reduce(
        (sum, point) =>
          sum +
          Math.atan2(
            point.verticalSpeedMps,
            Math.max(point.horizontalSpeedMps, 0.01)
          ) *
            (180 / Math.PI),
        0
      ) / afterPoints.length;

    const glideRatioCollapsed =
      beforeGlideRatio >= 8 &&
      afterGlideRatio <= beforeGlideRatio * 0.5 &&
      beforeGlideRatio - afterGlideRatio >= 5;

    const diveAngleIncreased = afterDiveAngle - beforeDiveAngle >= 5;

    if (glideRatioCollapsed && diveAngleIncreased) {
      return index;
    }
  }

  return roughExitIndex;
}

export function getDetectedJumpTrack(points: GpsTrackPoint[]) {
  const strictExitIndex = findDetectedExitIndex(points);
  const roughExitIndex =
    strictExitIndex === -1 ? findFallbackExitIndex(points) : strictExitIndex;

  if (roughExitIndex === -1) {
    return {
      isExitDetected: false,
      exitPoint: null,
      jumpPoints: [],
    };
  }

  const exitIndex = refineExitByGlideRatio(points, roughExitIndex);

  return {
    isExitDetected: true,
    exitPoint: points[exitIndex],
    jumpPoints: points.slice(exitIndex),
  };
}

export function getPointDiveAngleDeg(point: GpsTrackPoint) {
  if (point.horizontalSpeedMps <= 0) {
    return 0;
  }

  return (
    Math.atan2(Math.max(point.verticalSpeedMps, 0), point.horizontalSpeedMps) *
    (180 / Math.PI)
  );
}

function findCompetitionDiveStartIndex(
  points: GpsTrackPoint[],
  aircraftExitIndex: number,
  dzElevationM: number
) {
  const aircraftExitAltitudeAglM =
    points[aircraftExitIndex].altitudeM - dzElevationM;

  if (aircraftExitAltitudeAglM <= COMPETITION_MAX_EXIT_ALTITUDE_M) {
    return aircraftExitIndex;
  }

  const firstEligibleIndex = points.findIndex(
    (point, index) =>
      index >= aircraftExitIndex &&
      point.altitudeM - dzElevationM <= COMPETITION_MAX_EXIT_ALTITUDE_M
  );

  if (firstEligibleIndex === -1) {
    return aircraftExitIndex;
  }

  const maxLookbackSamples = Math.round(
    COMPETITION_DIVE_MAX_LOOKBACK_SECONDS / GPS_SAMPLE_PERIOD_SECONDS
  );
  const descentConfirmationSamples = Math.round(
    VALIDATION_DIVE_CONFIRMATION_SECONDS / GPS_SAMPLE_PERIOD_SECONDS
  );
  let renewedDescentIndex: number | null = null;

  for (let index = aircraftExitIndex + 1; index < points.length; index += 1) {
    const currentAltitudeAglM = points[index].altitudeM - dzElevationM;

    if (currentAltitudeAglM > COMPETITION_MAX_EXIT_ALTITUDE_M) {
      continue;
    }

    // A dive detected after the scoring window has already started cannot be
    // used as the beginning of the jump track. Doing so removes the 2,500 m
    // entry crossing and makes an otherwise complete track look incomplete.
    if (currentAltitudeAglM <= COMPETITION_WINDOW_TOP_M) {
      break;
    }

    const crossedVerticalSpeedTrigger =
      points[index - 1].verticalSpeedMps <
        VALIDATION_VERTICAL_SPEED_TRIGGER_MPS &&
      points[index].verticalSpeedMps >=
        VALIDATION_VERTICAL_SPEED_TRIGGER_MPS;

    if (crossedVerticalSpeedTrigger) {
      const confirmationEndIndex = Math.min(
        points.length - 1,
        index + descentConfirmationSamples - 1
      );
      const confirmationPoints = points.slice(
        index,
        confirmationEndIndex + 1
      );
      const descendingPointRatio =
        confirmationPoints.filter(
          (point) =>
            point.verticalSpeedMps >= VALIDATION_VERTICAL_SPEED_TRIGGER_MPS
        ).length / confirmationPoints.length;

      if (descendingPointRatio >= 0.8) {
        renewedDescentIndex = index;
      }
    }

    const previousAngleDeg = getPointDiveAngleDeg(points[index - 1]);
    const currentAngleDeg = getPointDiveAngleDeg(points[index]);

    const crossedDiveTrigger =
      previousAngleDeg < COMPETITION_DIVE_TRIGGER_DEG &&
      currentAngleDeg >= COMPETITION_DIVE_TRIGGER_DEG;

    if (!crossedDiveTrigger) {
      continue;
    }

    let diveStartIndex = index;
    const earliestLookbackIndex = Math.max(
      aircraftExitIndex,
      index - maxLookbackSamples
    );

    while (diveStartIndex > earliestLookbackIndex) {
      const earlierAngleDeg = getPointDiveAngleDeg(points[diveStartIndex - 1]);
      const laterAngleDeg = getPointDiveAngleDeg(points[diveStartIndex]);

      const stillIncreasing =
        earlierAngleDeg <=
        laterAngleDeg + COMPETITION_DIVE_ANGLE_TOLERANCE_DEG;

      if (!stillIncreasing) {
        break;
      }

      diveStartIndex -= 1;
    }

    const eligibleDiveStartIndex = Math.max(firstEligibleIndex, diveStartIndex);

    const sampleCount = index - eligibleDiveStartIndex;
    const angleIncreaseDeg =
      currentAngleDeg - getPointDiveAngleDeg(points[eligibleDiveStartIndex]);

    const sustainedDive =
      sampleCount >= COMPETITION_DIVE_MIN_SAMPLES &&
      angleIncreaseDeg >= COMPETITION_DIVE_MIN_RISE_DEG;

    if (sustainedDive) {
      // When the setup glide settles below 10 m/s before the competition dive,
      // the renewed sustained descent is the stronger boundary. It prevents
      // the angle lookback from pulling the effective exit into the earlier
      // high-altitude glide.
      return Math.max(
        eligibleDiveStartIndex,
        renewedDescentIndex ?? eligibleDiveStartIndex
      );
    }
  }

  // A confirmed aircraft exit above the competition maximum should never make
  // the high setup portion the effective competition jump. If the angle trigger
  // is inconclusive, retain the strongest later boundary available.
  return renewedDescentIndex ?? firstEligibleIndex;
}

export function getValidatedJumpTrack(
  points: GpsTrackPoint[],
  dzElevationM = 0
) {
  const roughAircraftExitIndex = findDetectedExitIndex(points);

  if (roughAircraftExitIndex === -1) {
    return {
      isValidJump: false,
      exitPoint: null,
      aircraftExitPoint: null,
      jumpPoints: [],
    };
  }

  const aircraftExitIndex = refineExitByGlideRatio(
    points,
    roughAircraftExitIndex
  );

  const effectiveExitIndex = findCompetitionDiveStartIndex(
    points,
    aircraftExitIndex,
    dzElevationM
  );

  return {
    isValidJump: true,
    exitPoint: points[effectiveExitIndex],
    aircraftExitPoint: points[aircraftExitIndex],
    jumpPoints: points.slice(effectiveExitIndex),
  };
}

export function getValidatedJumpTrackWithManualExit(
  points: GpsTrackPoint[],
  dzElevationM: number,
  manualExitTimestampMs: number | null,
) {
  const automaticTrack = getValidatedJumpTrack(points, dzElevationM);
  if (manualExitTimestampMs === null) return automaticTrack;

  const manualExitIndex = points.findIndex(
    (point) => point.timestampMs === manualExitTimestampMs,
  );
  if (manualExitIndex === -1) return automaticTrack;

  return {
    ...automaticTrack,
    isValidJump: true,
    exitPoint: points[manualExitIndex],
    jumpPoints: points.slice(manualExitIndex),
  };
}

export function trimTrackBeforeTakeoff(points: GpsTrackPoint[]) {
  const groundConfirmationSeconds = 8;
  const groundConfirmationSamples = Math.round(
    groundConfirmationSeconds / GPS_SAMPLE_PERIOD_SECONDS
  );
  const departureConfirmationSeconds = 8;
  const departureConfirmationSamples = Math.round(
    departureConfirmationSeconds / GPS_SAMPLE_PERIOD_SECONDS
  );
  const retainedGroundSeconds = 5;
  const retainedGroundSamples = Math.round(
    retainedGroundSeconds / GPS_SAMPLE_PERIOD_SECONDS
  );
  const scanStepSamples = Math.max(
    1,
    Math.round(1 / GPS_SAMPLE_PERIOD_SECONDS)
  );

  if (
    points.length <
    groundConfirmationSamples + departureConfirmationSamples
  ) {
    return points;
  }

  const initialGroundPoints = points.slice(0, groundConfirmationSamples);
  const initialStablePointRatio =
    initialGroundPoints.filter(
      (point) =>
        point.horizontalSpeedMps <= 8 &&
        Math.abs(point.verticalSpeedMps) <= 3
    ).length / initialGroundPoints.length;
  const initialMedianHorizontalSpeedMps = medianNumber(
    initialGroundPoints.map((point) => point.horizontalSpeedMps)
  );
  const initialMedianAbsoluteVerticalSpeedMps = medianNumber(
    initialGroundPoints.map((point) => Math.abs(point.verticalSpeedMps))
  );
  const initialAltitudes = initialGroundPoints.map(
    (point) => point.altitudeM
  );
  const initialAltitudeRangeM =
    Math.max(...initialAltitudes) - Math.min(...initialAltitudes);

  const startsStationary =
    initialStablePointRatio >= 0.85 &&
    initialMedianHorizontalSpeedMps !== null &&
    initialMedianHorizontalSpeedMps <= 4.5 &&
    initialMedianAbsoluteVerticalSpeedMps !== null &&
    initialMedianAbsoluteVerticalSpeedMps <= 1.5 &&
    initialAltitudeRangeM <= 15;

  if (!startsStationary) {
    return points;
  }

  for (
    let index = groundConfirmationSamples;
    index <= points.length - departureConfirmationSamples;
    index += scanStepSamples
  ) {
    const departurePoints = points.slice(
      index,
      index + departureConfirmationSamples
    );
    const activePointRatio =
      departurePoints.filter(
        (point) =>
          point.horizontalSpeedMps >= 8 || point.verticalSpeedMps <= -1.5
      ).length / departurePoints.length;
    const medianHorizontalSpeedMps = medianNumber(
      departurePoints.map((point) => point.horizontalSpeedMps)
    );
    const altitudeGainM =
      departurePoints[departurePoints.length - 1].altitudeM -
      departurePoints[0].altitudeM;
    const sustainedDeparture =
      activePointRatio >= 0.75 &&
      ((medianHorizontalSpeedMps !== null &&
        medianHorizontalSpeedMps >= 8) ||
        altitudeGainM >= 8);

    if (sustainedDeparture) {
      return points.slice(Math.max(0, index - retainedGroundSamples));
    }
  }

  return points;
}

export function trimTrackAfterLanding(points: GpsTrackPoint[]) {
  const detectedExitIndex = findDetectedExitIndex(points);
  const fallbackAirborneIndex = points.findIndex(
    (point) =>
      point.verticalSpeedMps > 3 &&
      point.totalSpeedMps > 8
  );
  const airborneStartIndex =
    detectedExitIndex === -1 ? fallbackAirborneIndex : detectedExitIndex;

  if (airborneStartIndex === -1) {
    return points;
  }

  const minimumAirborneSeconds = 10;
  const minimumAirborneSamples = Math.round(
    minimumAirborneSeconds / GPS_SAMPLE_PERIOD_SECONDS
  );
  const landingConfirmationSeconds = 8;
  const landingConfirmationSamples = Math.round(
    landingConfirmationSeconds / GPS_SAMPLE_PERIOD_SECONDS
  );
  const recentFlightSeconds = 60;
  const recentFlightSamples = Math.round(
    recentFlightSeconds / GPS_SAMPLE_PERIOD_SECONDS
  );
  const retainedGroundSeconds = 2;
  const retainedGroundSamples = Math.round(
    retainedGroundSeconds / GPS_SAMPLE_PERIOD_SECONDS
  );
  const scanStepSamples = Math.max(
    1,
    Math.round(1 / GPS_SAMPLE_PERIOD_SECONDS)
  );

  for (
    let index = airborneStartIndex + minimumAirborneSamples;
    index <= points.length - landingConfirmationSamples;
    index += scanStepSamples
  ) {
    const confirmationPoints = points.slice(
      index,
      index + landingConfirmationSamples
    );
    const stablePointRatio =
      confirmationPoints.filter(
        (point) =>
          point.horizontalSpeedMps <= 8 &&
          Math.abs(point.verticalSpeedMps) <= 3
      ).length / confirmationPoints.length;
    const medianHorizontalSpeedMps = medianNumber(
      confirmationPoints.map((point) => point.horizontalSpeedMps)
    );
    const medianAbsoluteVerticalSpeedMps = medianNumber(
      confirmationPoints.map((point) => Math.abs(point.verticalSpeedMps))
    );
    const confirmationAltitudes = confirmationPoints.map(
      (point) => point.altitudeM
    );
    const altitudeRangeM =
      Math.max(...confirmationAltitudes) - Math.min(...confirmationAltitudes);
    const recentFlightStartIndex = Math.max(
      airborneStartIndex,
      index - recentFlightSamples
    );
    const recentFlightPoints = points.slice(recentFlightStartIndex, index);
    const hadRecentDescent = recentFlightPoints.some(
      (point) => point.verticalSpeedMps > 3
    );

    if (
      hadRecentDescent &&
      stablePointRatio >= 0.85 &&
      medianHorizontalSpeedMps !== null &&
      medianHorizontalSpeedMps <= 4.5 &&
      medianAbsoluteVerticalSpeedMps !== null &&
      medianAbsoluteVerticalSpeedMps <= 1.5 &&
      altitudeRangeM <= 15
    ) {
      return points.slice(
        0,
        Math.min(points.length, index + retainedGroundSamples)
      );
    }
  }

  return points;
}

export function trimTrackForAnalysis(points: GpsTrackPoint[]) {
  return trimTrackAfterLanding(trimTrackBeforeTakeoff(points));
}

export function getTop100mFlareResult(
  points: GpsTrackPoint[],
  timeInWindowSeconds: number
) {
  if (timeInWindowSeconds <= 30) {
    return null;
  }

  const glideRatioFlareStartIndex = points.findIndex(
    (point) =>
      point.altitudeM <= 2550 &&
      point.altitudeM >= FLARE_TRIGGER_DEADLINE_M &&
      point.glideRatio !== null &&
      point.glideRatio >= FLARE_GLIDE_RATIO_TRIGGER
  );

  const windowStartIndex = points.findIndex(
    (point, index) =>
      index > 0 &&
      points[index - 1].altitudeM > COMPETITION_WINDOW_TOP_M &&
      point.altitudeM <= COMPETITION_WINDOW_TOP_M
  );

  const hasReachedFlareTriggerDeadline = points.some(
    (point) => point.altitudeM <= FLARE_TRIGGER_DEADLINE_M
  );

  // Slowing the descent can cross GR 3 before entry without starting the
  // climb. If the climb starts inside the window, measure from window entry.
  const windowEndIndex = points.findIndex(
    (point, index) => index > windowStartIndex && point.altitudeM <= 1500
  );
  const useWindowEntryForEarlyTrigger =
    windowStartIndex !== -1 &&
    glideRatioFlareStartIndex !== -1 &&
    glideRatioFlareStartIndex < windowStartIndex &&
    points.some(
      (point, index) =>
        index >= windowStartIndex &&
        (windowEndIndex === -1 || index < windowEndIndex) &&
        point.altitudeM <= COMPETITION_WINDOW_TOP_M &&
        point.verticalSpeedMps < 0 &&
        points[index - 1].verticalSpeedMps >= 0
    );

  const flareStartIndex =
    useWindowEntryForEarlyTrigger
      ? windowStartIndex
      : glideRatioFlareStartIndex !== -1
        ? glideRatioFlareStartIndex
        : hasReachedFlareTriggerDeadline
          ? windowStartIndex
          : -1;

  if (flareStartIndex === -1) {
    return null;
  }

  const flareStartPoint = points[flareStartIndex];
  const targetAltitudeM = flareStartPoint.altitudeM - 100;

  const flareEndOffset = points
    .slice(flareStartIndex)
    .findIndex((point) => point.altitudeM <= targetAltitudeM);

  if (flareEndOffset === -1) {
    return null;
  }

  const flareEndIndex = flareStartIndex + flareEndOffset;
  const flarePoints = points.slice(flareStartIndex, flareEndIndex + 1);

  const flareTimeSeconds =
    (flarePoints.length - 1) * GPS_SAMPLE_PERIOD_SECONDS;
  const flareDistanceM = getTrackDistanceM(flarePoints);
  // Vertical speed is positive downwards. Measure the first complete climb
  // in this flare from its first negative sample to its first positive sample.
  // Zero-speed samples belong to the same climb, not a new interval.
  const climbStartIndex = flarePoints.findIndex(
    (point, index) =>
      point.verticalSpeedMps < 0 &&
      (points[flareStartIndex + index - 1]?.verticalSpeedMps ?? -1) >= 0,
  );
  const climbEndIndex = climbStartIndex === -1
    ? -1
    : flarePoints.findIndex(
        (point, index) => index > climbStartIndex && point.verticalSpeedMps > 0,
      );
  const altitudeGainM = climbStartIndex === -1
    ? 0
    : climbEndIndex === -1
      ? null
      : Math.max(
          0,
          flarePoints[climbEndIndex].altitudeM - flarePoints[climbStartIndex].altitudeM,
        );

  return {
    startIndex: flareStartIndex,
    endIndex: flareEndIndex,
    startAltitudeM: flareStartPoint.altitudeM,
    altitudeGainM,
    endAltitudeM: points[flareEndIndex].altitudeM,
    timeSeconds: flareTimeSeconds,
    distanceM: flareDistanceM,
  };
}

export function metresPerSecondToKmh(value: number) {
  return value * 3.6;
}

export function formatNumber(value: number | null | undefined, decimals = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "â€”";
  }

  return value.toFixed(decimals);
}
