import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { supabase } from "./supabase";
import { leagueTasks, leagueTaskUnit, leagueTaskValue, rankLeagueScoreboard } from "./leagueScoreboardModel";
import type { LeagueScoreboardEntry, LeagueTask } from "./leagueScoreboardModel";
import type { LeagueReplayData } from "./leagueReplay";
import { leagueCategories } from "./leagueCategories";
import type { LeagueCategory } from "./leagueCategories";
const LeagueReplay = lazy(() => import("./LeagueTrackReplay"));
const LeagueCompRunViewer = lazy(() => import("./LeagueCompRunViewer"));
export type ReplayTrack = { id: string; public_name: string; discipline: LeagueTask; attempt: number; replay: LeagueReplayData };

export default function LeagueScoreboard({ client, rows, roundTitle, onRefresh, isRefreshing = false, scoreboardError = "", pastRound = false }: {
  client: typeof supabase; rows: LeagueScoreboardEntry[]; roundTitle: string; onRefresh: () => void;
  isRefreshing?: boolean; scoreboardError?: string; pastRound?: boolean;
}) {
  const [task, setTask] = useState<LeagueTask | "overall">("overall");
  const [category, setCategory] = useState<LeagueCategory>("open");
  const [selected, setSelected] = useState<string[]>([]);
  const [replay, setReplay] = useState<ReplayTrack[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [detail,setDetail]=useState<{id:string;name:string;task:string;attempt:number;score:number;unit:string}|null>(null);
  const sequence = useRef(0);
  const ranked = useMemo(() => rankLeagueScoreboard(rows, task, category).rows, [rows, task, category]);
  const tasks = task === "overall" ? [...leagueTasks] : [task];
  const selectedKey = selected.join("|");
  useEffect(() => {
    sequence.current++;
    setReplay([]);
    setLoading(false);
    setError("");
  }, [selectedKey]);
  useEffect(() => {
    const bestEntries = ranked.flatMap(pilot => Object.values(pilot.bestEntries));
    const allowed = new Set(bestEntries.filter(entry => entry.replay_available).map(entry => entry.id));
    setSelected(current => current.every(id => allowed.has(id)) ? current : current.filter(id => allowed.has(id)));
    setDetail(current => current && !bestEntries.some(entry => entry.id === current.id) ? null : current);
  }, [ranked]);
  useEffect(() => () => { sequence.current++; }, []);
  function toggle(id: string) {
    setSelected(current => current.includes(id) ? current.filter(value => value !== id)
      : current.length < 4 ? [...current, id] : current);
  }
  async function openReplay() {
    const request = ++sequence.current;
    setLoading(true); setError(""); setReplay([]);
    try {
      const response = await client.rpc("league_replay_tracks", { entry_ids: selected });
      if (request !== sequence.current) return;
      if (response.error) throw response.error;
      const tracks = response.data as ReplayTrack[];
      if (!Array.isArray(tracks) || tracks.length !== selected.length || tracks.length > 4)
        throw new Error("One or more selected tracks are no longer available for replay. Refresh the scoreboard.");
      setReplay(selected.map(id => tracks.find(track => track.id === id)!));
    } catch (cause) {
      if (request === sequence.current) setError((cause as {message?: string}).message ?? "Replay could not load. Please retry.");
    } finally { if (request === sequence.current) setLoading(false); }
  }
  return <>
    <div className="league-section-top">
      <div><p className="league-eyebrow">THE NATIONAL PICTURE</p><h2>Round scoreboard</h2><p>{roundTitle}{pastRound ? " · Past round" : ""}</p></div>
      <button className="league-secondary" onClick={onRefresh} disabled={isRefreshing}>Refresh scoreboard ↻</button>
    </div>
    <div className="league-tabs league-category-tabs" role="tablist" aria-label="Competition category">
      {leagueCategories.map(value => <button key={value.value} role="tab" aria-selected={category === value.value}
        className={category === value.value ? "active" : ""} onClick={() => {
          sequence.current++; setCategory(value.value); setSelected([]); setReplay([]); setDetail(null); setLoading(false); setError("");
        }}>{value.label}</button>)}
    </div>
    <p className="league-caption">{leagueCategories.find(value => value.value === category)!.description} Rankings and points are calculated within this category only.</p>
    <div className="league-tabs" role="tablist" aria-label="Scoreboard task">
      {(["overall", ...leagueTasks] as const).map(value => <button key={value} role="tab" aria-selected={task === value}
        className={task === value ? "active" : ""} onClick={() => setTask(value)}>{value === "overall" ? "Scoreboard" : value}</button>)}
    </div>
    <div className="league-replay-selection">
      <div><strong>{selected.length} / 4 tracks selected</strong><p className="league-caption">Click a score to view its full comp run. Select up to four flights to replay together.</p></div>
      <div className="league-review-actions">
        <button className="league-button" disabled={!selected.length || loading} onClick={() => void openReplay()}>{loading ? "Loading replay…" : `Replay selected (${selected.length}) ▶`}</button>
        <button className="league-secondary" disabled={!selected.length} onClick={() => setSelected([])}>Clear selection</button>
      </div>
    </div>
    {isRefreshing ? <p role="status">Loading scoreboard…</p> : scoreboardError ? <p className="league-notice" role="alert">{scoreboardError}</p> : !ranked.length ? <div className="league-empty"><h3>{pastRound ? "No approved results in this category." : "A fresh scoreboard."}</h3><p>{pastRound ? "No scores have been published for this category in this round." : "Approved scores will appear here for this round."}</p></div> :
      <div className="league-table-scroll" tabIndex={0} role="region" aria-label="Best scores by task">
        <table className={`league-scoreboard-table${task === "overall" ? " league-scoreboard-overall" : ""}`}>
          <caption className="league-caption">Wind-corrected speed and distance · measured time · approved entries only</caption>
          <thead>
            <tr><th scope="col">Rank</th><th scope="col" className="league-scoreboard-name">Competitor</th>
              {tasks.map(d => <th key={d} scope="col" className="league-task-score-heading">Best {d} <span>({leagueTaskUnit(d)})</span></th>)}
              <th scope="col">{task === "overall" ? "Round points" : "Task points"}</th></tr>
          </thead>
          <tbody>{ranked.map(pilot => <tr key={pilot.id}>
            <td>{pilot.rank}</td><th scope="row" className="league-scoreboard-name">{pilot.name}<small>{[...new Set(pilot.entries.map(entry => entry.suit_name).filter(Boolean))].join(" / ")}</small><small>{pilot.region}</small></th>
            {tasks.map(d => {
              const entry = pilot.bestEntries[d];
              if (!entry) return <td key={d} className="league-no-score">—</td>;
              const value = leagueTaskValue(entry);
              return <td key={d}><div className={`league-score-pick ${selected.includes(entry.id) ? "selected" : ""}`}>
                <input type="checkbox" checked={selected.includes(entry.id)} disabled={!entry.replay_available || (selected.length >= 4 && !selected.includes(entry.id))}
                  onChange={() => toggle(entry.id)} aria-label={`Replay ${pilot.name}, ${d}, jump ${entry.attempt}`} />
                <button type="button" className="league-comp-score" onClick={()=>setDetail({id:entry.id,name:pilot.name,task:d,attempt:entry.attempt,score:value,unit:leagueTaskUnit(d)})}
                  aria-label={`View ${pilot.name}, ${d}, jump ${entry.attempt} comp run`}><b>{value.toFixed(d === "time" ? 2 : 1)}</b><small>{pilot.points[d].toFixed(1)}%</small></button>
              </div></td>;
            })}
            <td className="league-round-total">{(task === "overall" ? pilot.total : pilot.points[task]).toFixed(1)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    <p className="league-caption">The best approved jump per task earns up to 100 points, for a round total of up to 300. Missing tasks earn zero points. Tied scores share rank.</p>
    {error && <p className="league-notice" role="alert">{error}</p>}
    {replay.length > 0 && <Suspense fallback={<p>Opening replay…</p>}><LeagueReplay key={replay.map(r => r.id).join("|")} tracks={replay} /></Suspense>}
    {detail && <Suspense fallback={<p role="status">Opening comp run…</p>}><LeagueCompRunViewer key={detail.id} client={client} entry={detail} onClose={()=>setDetail(null)} /></Suspense>}
  </>;
}
