import { useEffect, useMemo, useRef, useState } from "react";
import type { supabase } from "./supabase";
import { COMPETITION_MAX_EXIT_ALTITUDE_M } from "./gpsAnalysis";
import type { GpsTrackPoint } from "./gpsAnalysis";
import type { LeagueCompRun } from "./leagueCompRun";
import { compRunWindow, LEAGUE_WINDOW_STEP_M } from "./leagueCompRun";
import InteractiveTrackChart from "./InteractiveTrackChart";
import LeagueFlightMap from "./LeagueFlightMap";
import "./LeagueCompRunViewer.css";

export default function LeagueCompRunViewer({client, entry, onClose}: {
  client:typeof supabase; entry:{id:string;name:string;task:string;attempt:number;score:number;unit:string}; onClose:()=>void;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const startedOnBackdrop=useRef(false);
  const [run,setRun]=useState<LeagueCompRun|null>(null);
  const [error,setError]=useState("");
  const [mode,setMode]=useState<"raw"|"corrected">("raw");
  const [windowOffsetM, setWindowOffsetM] = useState(0);
  useEffect(()=>{dialog.current?.showModal();},[]);
  useEffect(()=>{
    let active=true;
    void (async()=>{
      try {
        const response=await client.functions.invoke("league-flight",{body:{entry_id:entry.id}});
        if(response.error) {
          const detail=await (response.error as {context?:Response}).context?.json().catch(()=>null);
          throw new Error(detail?.error ?? response.error.message);
        }
        if(!response.data?.points?.length) throw new Error("Comp run is unavailable for this jump.");
        if(active){setRun(response.data);setMode(response.data.correctedAvailable?"corrected":"raw");}
      }catch(cause){if(active)setError(cause instanceof Error?cause.message:"Comp run could not load.");}
    })();
    return()=>{active=false;};
  },[client,entry.id]);
  const points = useMemo<GpsTrackPoint[]>(() => run?.points.map(point=>({time:"",timestampMs:point.seconds*1000,
    lat:0,lon:0,altitudeM:point.altitudeM,velNMps:point.horizontalSpeedMps,velEMps:0,
    horizontalSpeedMps:point.horizontalSpeedMps,verticalSpeedMps:point.verticalSpeedMps,
    totalSpeedMps:Math.hypot(point.horizontalSpeedMps,point.verticalSpeedMps),
    glideRatio:point.verticalSpeedMps>0?point.horizontalSpeedMps/point.verticalSpeedMps:null}))??[], [run]);
  const previews = run?.windowPreviews;
  const preview = previews?.[windowOffsetM];
  const baseline = previews?.[0];
  const scoreForTask = (scores: typeof preview) => {
    if (!scores) return null;
    if (entry.task === "time") return scores.time_s;
    return entry.task === "distance" ? scores.corrected_distance_m : scores.corrected_speed_kmh;
  };
  const taskScore = scoreForTask(preview);
  const baselineScore = scoreForTask(baseline);
  const taskDelta = taskScore !== null && baselineScore !== null ? taskScore - baselineScore : null;
  const scoreDigits = entry.task === "time" ? 2 : 1;
  const formattedDelta = taskDelta === null ? null : Number(taskDelta.toFixed(scoreDigits)).toLocaleString("en-AU", {
    signDisplay: "exceptZero", minimumFractionDigits: scoreDigits, maximumFractionDigits: scoreDigits,
  });
  const signedOffset = windowOffsetM > 0 ? `+${windowOffsetM}` : windowOffsetM;
  const previewDistance = mode === "corrected" ? preview?.corrected_distance_m : preview?.raw_distance_m;
  const previewSpeed = mode === "corrected" ? preview?.corrected_speed_kmh : preview?.raw_speed_kmh;
  const formatScore = (value: number | null | undefined, unit: string, digits: number) =>
    value == null ? "Unavailable" : `${value.toFixed(digits)} ${unit}`;
  const isBackdrop = (event: {target:EventTarget;currentTarget:HTMLDialogElement;clientX:number;clientY:number}) => {
    const bounds=event.currentTarget.getBoundingClientRect();
    return event.target===event.currentTarget &&
      (event.clientX<bounds.left || event.clientX>bounds.right || event.clientY<bounds.top || event.clientY>bounds.bottom);
  };
  return <dialog ref={dialog} className="league-comp-run" aria-labelledby="comp-run-title" onClose={onClose}
    onPointerDown={event=>{startedOnBackdrop.current=isBackdrop(event);}}
    onClick={event=>{if(startedOnBackdrop.current && isBackdrop(event))event.currentTarget.close();}}>
    <header><div><p>FULL COMP RUN</p><h2 id="comp-run-title">{entry.name} · {entry.task} · Jump {entry.attempt}</h2></div>
      <button type="button" onClick={()=>dialog.current?.close()}>Close graph</button></header>
    <p className="league-comp-run-score"><strong>Approved {entry.task === "time"?"time":`wind-corrected ${entry.task}`} score: {entry.score.toFixed(entry.task==="time"?2:1)} {entry.unit}</strong></p>
    {!run && !error && <p role="status">Loading comp run…</p>}
    {error && <p role="alert">{error}</p>}
    {run && <>
      <p>Flight graph: {Math.round(run.points[0].altitudeM).toLocaleString()} m AGL → 1,450 m AGL.</p>
      {!run.correctedAvailable && <p>Saved winds do not cover the entire comp run. Showing raw flight data; the approved score is unchanged.</p>}
      {run.map ? <section aria-label="Flight location">
        <h3>Flight towards {run.map.reference.name}</h3>
        <LeagueFlightMap map={run.map} />
      </section> : <p>A flight map will appear once the organiser adds this jump’s reference point.</p>}
      <InteractiveTrackChart points={points} recordedTimes={run.points.map(point=>point.seconds)} windowOffsetM={windowOffsetM}
        winds={[]} correctedHorizontalSpeedsMps={run.correctedAvailable?run.points.map(point=>point.airspeedMps!):undefined}
        graphView="comp" onGraphViewChange={()=>{}} scoreMode={mode} onScoreModeChange={setMode}
        altitudeDomain={[0, COMPETITION_MAX_EXIT_ALTITUDE_M]}
        altitudeTicks={[0, 1000, 1500, 2000, 2500, COMPETITION_MAX_EXIT_ALTITUDE_M]}
        showViewControls={false} showScoreModeControl hideAirspeedWithoutWinds competitionWindowTimes={preview ?? compRunWindow(run)}>
        <div className="league-graph-window">
          <div>
            <strong>Scoring window · {2500 + windowOffsetM}–{1500 + windowOffsetM} m AGL</strong>
            <div className="league-graph-window-buttons">
              <button type="button" aria-label="Raise scoring window by 10 metres"
                disabled={!previews?.[windowOffsetM + LEAGUE_WINDOW_STEP_M]}
                onClick={() => setWindowOffsetM(offset => previews?.[offset + LEAGUE_WINDOW_STEP_M] ? offset + LEAGUE_WINDOW_STEP_M : offset)}>↑ 10 m</button>
              <button type="button" aria-label="Lower scoring window by 10 metres"
                disabled={!previews?.[windowOffsetM - LEAGUE_WINDOW_STEP_M]}
                onClick={() => setWindowOffsetM(offset => previews?.[offset - LEAGUE_WINDOW_STEP_M] ? offset - LEAGUE_WINDOW_STEP_M : offset)}>↓ 10 m</button>
              <button type="button" disabled={windowOffsetM === 0} onClick={() => setWindowOffsetM(0)}>Reset</button>
            </div>
          </div>
          <div role="status" aria-atomic="true">
            {preview ? <>
              <strong>{mode === "corrected" ? "Wind-corrected" : "Raw"} preview{windowOffsetM !== 0 && ` · ${signedOffset} m`}</strong>
              <dl className="league-graph-window-scores">
                <div><dt>Time</dt><dd>{formatScore(preview.time_s, "s", 2)}</dd></div>
                <div><dt>Distance</dt><dd>{formatScore(previewDistance, "m", 1)}</dd></div>
                <div><dt>Speed</dt><dd>{formatScore(previewSpeed, "km/h", 1)}</dd></div>
              </dl>
              {windowOffsetM !== 0 && <p>League {entry.task} preview: {formatScore(taskScore, entry.unit, scoreDigits)}
                {formattedDelta !== null && ` (${formattedDelta} ${entry.unit} vs standard window)`}</p>}
            </> : <p>This recording has insufficient data to preview a complete scoring window.</p>}
          </div>
        </div>
      </InteractiveTrackChart>
    </>}
  </dialog>;
}
