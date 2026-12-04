export type LeagueRound = { id: string; title: string; opens_at: string; closes_at: string; published: boolean };
export function leagueRoundPhase(round: LeagueRound, now = Date.now()) {
  if (!round.published) return "draft";
  if (now >= Date.parse(round.closes_at)) return "past";
  return now < Date.parse(round.opens_at) ? "upcoming" : "current";
}
export function groupedLeagueRounds(rounds: LeagueRound[], now = Date.now()) {
  return ([['current', 'Current rounds'], ['past', 'Past rounds'], ['upcoming', 'Upcoming rounds'], ['draft', 'Draft rounds']] as const)
    .map(([phase, label]) => ({ phase, label, rounds: rounds.filter(round => leagueRoundPhase(round, now) === phase)
      .sort((a, b) => phase === 'upcoming' ? Date.parse(a.opens_at) - Date.parse(b.opens_at) : Date.parse(b.opens_at) - Date.parse(a.opens_at)) }))
    .filter(group => group.rounds.length > 0);
}
export function defaultLeagueRound(rounds: LeagueRound[], now = Date.now()) {
  return groupedLeagueRounds(rounds, now)[0]?.rounds[0]?.id ?? "";
}
