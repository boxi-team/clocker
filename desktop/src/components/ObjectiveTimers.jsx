import { Flame, Bug, Eye, Skull, Shell, RotateCcw } from 'lucide-react';
import { OBJECTIVES, objectiveState, stateLabel as label } from '../lib/objectives';

export const OBJECTIVE_ICONS = { scuttle: Shell, dragon: Flame, grubs: Bug, herald: Eye, baron: Skull };
const ICONS = OBJECTIVE_ICONS;

// One card per neutral objective. Click an objective that is up to mark it taken (starts its respawn
// countdown); click again to undo. The spectator API does not report kills, so this is the user's call.
export default function ObjectiveTimers({ seconds, taken, onToggle }) {
    return (
        <section aria-label="Objective timers" className="rounded-2xl border border-fg/[0.1] bg-fg/[0.03] p-3">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 px-1">
                <h3 className="font-display text-sm font-bold uppercase tracking-wider text-fg/80">Objective timers</h3>
                <p className="text-[11px] text-fg/45">First spawns are exact. Click an objective when it dies to start its respawn timer.</p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {OBJECTIVES.map((o) => {
                    const st = objectiveState(o, seconds, taken[o.id] ?? null);
                    const Icon = ICONS[o.id];
                    const marked = taken[o.id] != null;
                    const canToggle = marked || st.status === 'up';
                    const up = st.status === 'up';
                    const soon = st.status === 'pending' && st.left <= 60;
                    return (
                        <button key={o.id} type="button" disabled={!canToggle} onClick={() => onToggle(o.id)}
                                aria-label={`${o.name}: ${label(st)}${canToggle ? (marked ? ', click to undo' : ', click to mark taken') : ''}`}
                                className={`group relative flex items-center gap-2.5 overflow-hidden rounded-xl border px-2.5 py-2 text-left outline-none transition-[background-color,border-color,scale] duration-150 ease-snap focus-visible:ring-2 focus-visible:ring-accent/60 enabled:cursor-pointer enabled:active:scale-[0.97] ${
                                    up ? 'border-fg/25 bg-fg/[0.07] enabled:hover:bg-fg/[0.11]' : 'border-fg/[0.08] bg-black/20 enabled:hover:bg-fg/[0.06]'
                                } ${st.status === 'taken' || st.status === 'gone' ? 'opacity-50' : ''}`}
                                style={up ? { boxShadow: `inset 0 0 0 1px ${o.color}55, 0 0 18px -6px ${o.color}` } : undefined}>
                            <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-lg" style={{ background: `${o.color}22`, color: o.color }}>
                                <Icon size={16} aria-hidden />
                                {up && <span className="absolute inset-0 animate-ping rounded-lg motion-reduce:animate-none" style={{ background: `${o.color}30` }} />}
                            </span>
                            <span className="min-w-0">
                                <span className="block truncate text-xs font-semibold text-fg/85">{o.name}</span>
                                <span className={`block text-sm font-bold tabular-nums ${up ? '' : soon ? 'text-amber-300' : 'text-fg/70'}`}
                                      style={up ? { color: o.color } : undefined}>
                                    {label(st)}
                                </span>
                            </span>
                            {marked && <RotateCcw size={12} aria-hidden className="absolute right-2 top-2 text-fg/40 opacity-0 transition-opacity group-hover:opacity-100" />}
                        </button>
                    );
                })}
            </div>
        </section>
    );
}
