import { useEffect, useRef, useState } from "react";
import type { supabase } from "./supabase";
import { COMPETITION_MAX_EXIT_ALTITUDE_M } from "./gpsAnalysis";
import type { GpsTrackPoint } from "./gpsAnalysis";
import type { LeagueCompRun } from "./leagueCompRun";
import { compRunWindow } from "./leagueCompRun";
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
  const points:GpsTrackPoint[]=run?.points.map(point=>({time:"",timestampMs:point.seconds*1000,
    lat:0,lon:0,altitudeM:point.altitudeM,velNMps:point.horizontalSpeedMps,velEMps:0,
    horizontalSpeedMps:point.horizontalSpeedMps,verticalSpeedMps:point.verticalSpeedMps,
    totalSpeedMps:Math.hypot(point.horizontalSpeedMps,point.verticalSpeedMps),
    glideRatio:point.verticalSpeedMps>0?point.horizontalSpeedMps/point.verticalSpeedMps:null}))??[];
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
      <InteractiveTrackChart points={points} recordedTimes={run.points.map(point=>point.seconds)} windowOffsetM={0}
        winds={[]} correctedHorizontalSpeedsMps={run.correctedAvailable?run.points.map(point=>point.airspeedMps!):undefined}
        graphView="comp" onGraphViewChange={()=>{}} scoreMode={mode} onScoreModeChange={setMode}
        altitudeDomain={[0, COMPETITION_MAX_EXIT_ALTITUDE_M]}
        altitudeTicks={[0, 1000, 1500, 2000, 2500, COMPETITION_MAX_EXIT_ALTITUDE_M]}
        showViewControls={false} showScoreModeControl hideAirspeedWithoutWinds competitionWindowTimes={compRunWindow(run)} />
    </>}
  </dialog>;
}
