import { groupedLeagueRounds } from "./leagueRounds";
import type { LeagueRound } from "./leagueRounds";

export default function LeagueRoundPicker({ rounds, value, onChange, disabled = false, label = "Select round" }: {
  rounds: LeagueRound[]; value: string; onChange: (id: string) => void; disabled?: boolean; label?: string;
}) {
  return <label className="league-round-picker">{label}
    <select aria-label={label} disabled={disabled} value={value} onChange={event => onChange(event.target.value)}>
      {groupedLeagueRounds(rounds).map(group => <optgroup key={group.phase} label={group.label}>
        {group.rounds.map(round => <option key={round.id} value={round.id}>{round.title}</option>)}
      </optgroup>)}
    </select>
  </label>;
}
