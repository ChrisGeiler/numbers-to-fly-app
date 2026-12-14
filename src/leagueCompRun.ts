import { COMPETITION_MAX_EXIT_ALTITUDE_M, getDetectedJumpTrack, getValidatedJumpTrack, parseFlySightCsv } from "./gpsAnalysis.ts";
import type { GpsTrackPoint } from "./gpsAnalysis.ts";
import { getLeagueWindowPoints, leagueWindAtPoint, measureLeagueWindow } from "./leagueScoring.ts";
import type { LeagueWindSnapshot } from "./leagueScoring.ts";
import {competitionLaneGeometry} from "./competitionLaneFlight.ts";
import {estimateLanePenalty} from "./competitionLaneMath.ts";
import type {LanePenaltyEstimate} from "./competitionLaneMath.ts";
import { validLeagueReference } from "./leagueReference.ts";
import type { LeagueReferencePoint } from "./leagueReference.ts";

const GRAPH_RANGE_VERSION = 3;
const GRAPH_START_DESCENT_MPS = 10 / 3.6;
export const LEAGUE_WINDOW_STEP_M = 10;

export type LeagueWindowPreview = ReturnType<typeof measureLeagueWindow> & {
  start: number;
  end: number;
};

export type LeagueCompRun = {
  version: 1;
  graphRangeVersion?: 1 | 2 | 3;
  windowPreviews?: Record<number, LeagueWindowPreview | undefined>;
  exitAltitudeM: number;
  adjustedExit: boolean;
  correctedAvailable: boolean;
  map?: { reference: LeagueReferencePoint; points: {lat:number;lon:number;altitudeM:number}[];
    lane?: {version:1;pointA:{lat:number;lon:number}|null;evaluationPoints:{lat:number;lon:number;altitudeM:number}[];
      windowPoints:{lat:number;lon:number;altitudeM:number}[];penalty:LanePenaltyEstimate|null;
      winds:{altitudeM:number;speedKt:string;directionFromDeg:string}[]}; };
  points: {seconds: number; altitudeM: number; horizontalSpeedMps: number; verticalSpeedMps: number; airspeedMps: number | null}[];
};

export function hasCurrentCompRunGraph(
  run: LeagueCompRun | null | undefined,
  hasReference: boolean,
) {
  return run?.graphRangeVersion === GRAPH_RANGE_VERSION &&
    (!hasReference || run.map?.lane?.version === 1);
}

export function compRunWindow(run: LeagueCompRun) {
  const crossing=(altitude:number, after:number)=>{
    for(let index=1;index<run.points.length;index++) {
      const a=run.points[index-1],b=run.points[index];
      if(b.seconds>after && a.altitudeM>altitude && b.altitudeM<=altitude)
        return a.seconds+(b.seconds-a.seconds)*(a.altitudeM-altitude)/(a.altitudeM-b.altitudeM);
    }
    return null;
  };
  const start=crossing(2500,-1);
  const end=start===null?null:crossing(1500,start);
  return start===null || end===null?undefined:{start,end};
}

function interpolateRunPoint(a: GpsTrackPoint, b: GpsTrackPoint, altitudeM: number): GpsTrackPoint {
  const fraction = (a.altitudeM - altitudeM) / (a.altitudeM - b.altitudeM);
  const lerp = (x: number, y: number) => x + (y - x) * fraction;
  return {
    ...a, altitudeM,
    timestampMs: a.timestampMs === null || b.timestampMs === null
      ? null : lerp(a.timestampMs, b.timestampMs),
    lat: lerp(a.lat, b.lat), lon: lerp(a.lon, b.lon),
    velNMps: lerp(a.velNMps, b.velNMps), velEMps: lerp(a.velEMps, b.velEMps),
    horizontalSpeedMps: lerp(a.horizontalSpeedMps, b.horizontalSpeedMps),
    verticalSpeedMps: lerp(a.verticalSpeedMps, b.verticalSpeedMps),
  };
}

function hasContinuousRunSamples(track: GpsTrackPoint[]) {
  return track.every((point, index) => {
    const previousTime = track[index - 1]?.timestampMs;
    return point.timestampMs !== null && Number.isFinite(point.timestampMs) &&
      (index === 0 || (previousTime != null && point.timestampMs > previousTime &&
        point.timestampMs - previousTime <= 2000)) &&
      [point.altitudeM, point.horizontalSpeedMps, point.verticalSpeedMps].every(Number.isFinite);
  });
}

function getLeagueGraphPoints(flight: GpsTrackPoint[], ceilingM: number) {
  const startIndex = flight.findIndex((point) =>
    point.altitudeM <= ceilingM && point.verticalSpeedMps > GRAPH_START_DESCENT_MPS,
  );
  if (startIndex === -1) return [];

  const track = flight.slice(startIndex);
  const before = flight[startIndex - 1];
  const first = track[0];
  if (before?.altitudeM > ceilingM && first.altitudeM < ceilingM &&
    hasContinuousRunSamples([before, first])) {
    const crossing = interpolateRunPoint(before, first, ceilingM);
    if (crossing.verticalSpeedMps > GRAPH_START_DESCENT_MPS) track.unshift(crossing);
  }

  if (track.length > 10000 || !hasContinuousRunSamples(track)) return [];
  return track.filter((point) => point.altitudeM <= ceilingM);
}

function buildWindowPreviews(
  graphPoints: GpsTrackPoint[],
  ground: number,
  windAt: (point: GpsTrackPoint) => { north: number; east: number } | null,
) {
  const origin = graphPoints[0].timestampMs!;
  const previews: NonNullable<LeagueCompRun["windowPreviews"]> = {};

  function add(offset: number) {
    try {
      const points = getLeagueWindowPoints(graphPoints, ground + 2500 + offset, ground + 1500 + offset);
      previews[offset] = {
        ...measureLeagueWindow(points, windAt),
        start: (points[0].timestampMs! - origin) / 1000,
        end: (points.at(-1)!.timestampMs! - origin) / 1000,
      };
      return true;
    } catch {
      // An incomplete or invalid recording cannot support this window.
      return false;
    }
  }

  if (add(0)) {
    for (const step of [-LEAGUE_WINDOW_STEP_M, LEAGUE_WINDOW_STEP_M]) {
      for (let offset = step; add(offset); offset += step) {
        // Stop when the next window is outside the recorded flight.
      }
    }
  }
  return previews;
}

// Relative time/AGL metrics; optional approved-location map is clipped to this run.
// Never expose absolute timestamps, originals, account details or weather payloads.
export function buildLeagueCompRun(csv: string, ground: number, winds: LeagueWindSnapshot, reference?: LeagueReferencePoint | null): LeagueCompRun {
  if (!Number.isFinite(ground)) throw new Error("Invalid DZ elevation.");
  const all = parseFlySightCsv(csv);
  const validated = getValidatedJumpTrack(all, ground);
  const track = validated.isValidJump ? validated.jumpPoints : getDetectedJumpTrack(all).jumpPoints;
  if (track.length < 2 || track[0].timestampMs === null) throw new Error("A valid exit could not be detected.");
  const end = track.findIndex((point,index) => index > 0 && point.altitudeM-ground <= 1450 && track[index-1].altitudeM-ground > 1450);
  if (end < 1) throw new Error("This original track does not reach 1,450 m AGL after exit.");
  const boundary = interpolateRunPoint(track[end - 1], track[end], ground + 1450);
  const clipped=[...track.slice(0,end),boundary];
  if (clipped.length>10000) throw new Error("Comp run contains too many GPS samples.");
  if (!hasContinuousRunSamples(clipped))
    throw new Error("Comp run contains missing timestamps, invalid samples or GPS gaps.");

  // The graph can include flight before the effective scoring exit. The map
  // and lane use the same effective-exit slice as the individual analyser.
  const aircraftExitIndex = all.indexOf(validated.aircraftExitPoint ?? track[0]);
  const effectiveExitIndex = all.indexOf(track[0]);
  const flight = [...all.slice(aircraftExitIndex, effectiveExitIndex), ...clipped];
  const graphTop = ground + COMPETITION_MAX_EXIT_ALTITUDE_M;
  const graphTrack = getLeagueGraphPoints(flight, graphTop);
  const graphPoints = graphTrack.length >= 2 ? graphTrack : getLeagueGraphPoints(clipped, graphTop);
  if (graphPoints.length < 2)
    throw new Error("The comp run needs recorded descent over 10 km/h at or below 3,353 m AGL.");
  const origin = graphPoints[0].timestampMs!;
  const graphWinds = new Map<GpsTrackPoint, { north: number; east: number } | null>();
  const windAt = (point: GpsTrackPoint) => {
    if (graphWinds.has(point)) return graphWinds.get(point) ?? null;
    try { return leagueWindAtPoint(point, winds); } catch { return null; }
  };
  const points = graphPoints.map((point) => {
    const wind = windAt(point);
    graphWinds.set(point, wind);
    const airspeedMps = wind ? Math.hypot(point.velNMps - wind.north, point.velEMps - wind.east) : null;
    return {seconds:(point.timestampMs!-origin)/1000,altitudeM:point.altitudeM-ground,
      horizontalSpeedMps:point.horizontalSpeedMps,verticalSpeedMps:point.verticalSpeedMps,airspeedMps};
  });
  const agl=clipped.map(point=>({...point,altitudeM:point.altitudeM-ground}));
  const geometry=competitionLaneGeometry(agl);
  const project=(source:GpsTrackPoint[])=>{
    const step=Math.max(1,Math.ceil(source.length/2000));
    return source.filter((_,i)=>i%step===0 || i===source.length-1).map(point=>({lat:point.lat,lon:point.lon,altitudeM:point.altitudeM}));
  };
  const laneWinds:{altitudeM:number;speedKt:string;directionFromDeg:string}[]=[];
  if(reference)for(const altitudeM of [2500,2250,2000,1750,1500]) {
    const index=clipped.findIndex((p,i)=>i>0 && clipped[i-1].altitudeM-ground>altitudeM && p.altitudeM-ground<=altitudeM);
    if(index<1)continue;
    const a=clipped[index-1],b=clipped[index];const fraction=(a.altitudeM-ground-altitudeM)/(a.altitudeM-b.altitudeM);
    const point={...a,altitudeM:ground+altitudeM,timestampMs:a.timestampMs!+(b.timestampMs!-a.timestampMs!)*fraction};
    try {const wind=leagueWindAtPoint(point,winds);laneWinds.push({altitudeM,
      speedKt:String(Math.hypot(wind.north,wind.east)/0.514444),
      directionFromDeg:String((Math.atan2(-wind.east,-wind.north)*180/Math.PI+360)%360)});}catch { /* Never invent missing winds. */ }
  }
  const step = Math.max(1, Math.ceil(clipped.length / 2000));
  const map = validLeagueReference(reference) ? {reference, lane:{version:1 as const,
    pointA:geometry.pointA?{lat:geometry.pointA.lat,lon:geometry.pointA.lon}:null,
    evaluationPoints:project(geometry.evaluationPoints),windowPoints:project(geometry.windowPoints),
    penalty:geometry.pointA?estimateLanePenalty(geometry.evaluationPoints,geometry.pointA,reference):null,winds:laneWinds}, points: clipped
    .filter((_, index) => index % step === 0 || index === clipped.length - 1)
    .map(point => {
      if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon) || Math.abs(point.lat)>90 || Math.abs(point.lon)>180) throw new Error("Invalid flight coordinates.");
      return {lat:point.lat,lon:point.lon,altitudeM:point.altitudeM-ground};
    })} : undefined;
  return {version:1,graphRangeVersion:GRAPH_RANGE_VERSION,exitAltitudeM:clipped[0].altitudeM-ground,
    windowPreviews:buildWindowPreviews(graphPoints,ground,windAt),
    ...(map ? {map} : {}),
    adjustedExit:validated.isValidJump && validated.exitPoint!==validated.aircraftExitPoint,
    correctedAvailable:points.every(point=>point.airspeedMps!==null),points};
}
