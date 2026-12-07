// Summoner's Rift neutral objectives for the Live Game timers (season 2025 rules: update the table when Riot
// changes them). The spectator API gives only the game clock, never objective kills, so first spawns are exact
// and a respawn countdown starts only when the user marks the objective as taken.
//   first   = first spawn (game seconds)
//   respawn = seconds from a kill to the next spawn (missing = spawns once)
//   until   = despawns at this time if nobody took it
export const OBJECTIVES = [
    { id: 'scuttle', name: 'Scuttle Crabs', first: 210, respawn: 150, color: '#4fe0c0' },
    { id: 'dragon', name: 'Dragon', first: 300, respawn: 300, color: '#ff8a3d' },
    { id: 'grubs', name: 'Voidgrubs', first: 480, until: 945, color: '#b76bff' },
    { id: 'herald', name: 'Rift Herald', first: 960, until: 1485, color: '#b76bff' },
    { id: 'baron', name: 'Baron Nashor', first: 1500, respawn: 360, color: '#b76bff' },
];

// Summoner's Rift only: other modes have no such objectives.
export const hasRiftObjectives = (match) => !!match && match.phase !== 'champ_select' && !/aram|arena/i.test(match.mode ?? '');

// State of one objective at game time t (seconds); takenAt = when the user marked it taken, or null.
//   pending: spawns in `left` seconds · up: alive · taken: killed, no respawn · gone: despawned untaken
export function objectiveState(o, t, takenAt) {
    if (takenAt != null) {
        if (!o.respawn) return { status: 'taken' };
        const next = takenAt + o.respawn;
        return t < next ? { status: 'pending', left: next - t, respawning: true } : { status: 'up' };
    }
    if (t < o.first) return { status: 'pending', left: o.first - t };
    if (o.until && t >= o.until) return { status: 'gone' };
    return { status: 'up' };
}

const BY_ID = Object.fromEntries(OBJECTIVES.map((o) => [o.id, o]));
// Objectives that share a pit on the map, in priority order (Baron pit hosts Voidgrubs and Rift Herald first).
const PIT_OBJECTIVES = { dragon: ['dragon'], top: ['baron', 'herald', 'grubs'], scuttle: ['scuttle'] };

// What each pit shows now: { o, st } of its alive objective, else of the next one to spawn; null when none is left.
export function pitStates(t, takenAt) {
    const out = {};
    for (const [pit, ids] of Object.entries(PIT_OBJECTIVES)) {
        const list = ids.map((id) => ({ o: BY_ID[id], st: objectiveState(BY_ID[id], t, takenAt[id] ?? null) }));
        out[pit] = list.find((x) => x.st.status === 'up')
            ?? list.filter((x) => x.st.status === 'pending').sort((a, b) => a.st.left - b.st.left)[0]
            ?? null;
    }
    return out;
}

// Short text for one objective state.
export function stateLabel(st) {
    if (st.status === 'pending') return st.respawning ? `Respawn ${clock(st.left)}` : clock(st.left);
    if (st.status === 'up') return 'Alive';
    if (st.status === 'taken') return 'Taken';
    return 'Despawned';
}

export function clock(sec) {
    const s = Math.max(0, Math.floor(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
