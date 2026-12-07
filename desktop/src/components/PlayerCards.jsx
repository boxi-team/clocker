import { Tile, RankCrest } from './ui';
import RoleIcon from './RoleIcon';
import { champId } from '../services/riotService';

// Live Game "Cards" view: one tall card per player, the searched player's team on the top row and the
// enemy team below (5 per row). Champion loading-screen art fills each card; the stats sit at the bottom.
// Sizing: each row is a flex row of equal cards (width follows the window); a card's height follows the window
// height, so both rows fit on one screen of the app at any size or scale (--card-h).

const loadingArt = (champ) => `https://ddragon.leagueoflegends.com/cdn/img/champion/loading/${champId(champ)}_0.jpg`;

function PlayerCard({ player, isBlue, isTarget, icons, hot, onHover, onInspectPlayer, onInspectRunes, onOpenProfile }) {
    const p = player;
    const team = isBlue ? 'var(--color-win)' : 'var(--color-loss)';
    const highlight = isTarget || p.isYou;
    return (
        <div onMouseEnter={onHover ? () => onHover(true) : undefined} onMouseLeave={onHover ? () => onHover(false) : undefined}
             className={`surface-media group relative flex h-(--card-h) min-w-0 flex-1 basis-0 flex-col overflow-hidden rounded-2xl border transition-[border-color,translate,box-shadow] duration-200 ease-snap focus-within:ring-2 focus-within:ring-accent hover:-translate-y-0.5 ${
                    highlight ? 'border-accent shadow-[0_0_28px_-6px_var(--color-accent)]' : hot ? 'border-fg/30' : 'border-fg/[0.1]'
                }`}>
            {/* champion art */}
            <img src={loadingArt(p.champ)} alt="" loading="lazy"
                 className="absolute inset-0 h-full w-full object-cover object-top transition-transform duration-500 ease-snap group-hover:scale-[1.04]"
                 onError={(e) => { e.currentTarget.style.display = 'none'; }} />
            <div className="absolute inset-0 bg-gradient-to-b from-scrim/10 via-scrim/25 to-scrim/95" />
            <span className="absolute inset-x-0 top-0 h-1" style={{ background: team }} />
            {/* the whole card opens the player; the rune button sits above it */}
            <button type="button" onClick={() => onInspectPlayer?.(p)}
                    onFocus={onHover ? () => onHover(true) : undefined} onBlur={onHover ? () => onHover(false) : undefined}
                    aria-label={`${p.name || 'Unknown'}, ${p.champ}, ${p.rank || 'unranked'}`}
                    className="absolute inset-0 z-[1] cursor-pointer outline-none" />

            {/* top: role + tag */}
            <div className="pointer-events-none relative flex items-start justify-between p-2">
                <span className="grid h-6 w-6 place-items-center rounded-lg border border-white/15 bg-black/55 backdrop-blur-sm" title={p.role ? `Role: ${p.role}` : undefined}>
                    <RoleIcon role={p.role} className="h-3.5 w-3.5" />
                </span>
                {highlight && (
                    <span className="rounded-md bg-accent px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-ink">
                        {p.isYou ? 'You' : 'Searched'}
                    </span>
                )}
            </div>

            {/* bottom: who, rank, win rate, loadout */}
            <div className="pointer-events-none relative mt-auto space-y-1.5 p-2.5 text-white">
                <div className="min-w-0">
                    <p className="truncate font-display text-base font-bold leading-tight">{p.champ}</p>
                    {onOpenProfile && p.name && p.tag ? (
                        <button type="button" onClick={() => onOpenProfile(p)} title={`Open ${p.name}#${p.tag}'s profile`}
                                className="pointer-events-auto relative z-[2] block max-w-full truncate rounded text-left text-xs text-white/75 outline-none transition-colors hover:text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent">
                            {p.name}<span className="text-white/40"> #{p.tag}</span>
                        </button>
                    ) : (
                        <p className="truncate text-xs text-white/70" title={p.tag ? `${p.name}#${p.tag}` : p.name}>
                            {p.name || 'Unknown'}{p.tag && <span className="text-white/40"> #{p.tag}</span>}
                        </p>
                    )}
                </div>

                <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-300">
                    <RankCrest tier={p.rank} className="h-4 w-4 shrink-0" />
                    <span className="truncate">{p.rank || 'Unranked'}{p.lp != null && p.rank ? ` · ${p.lp} LP` : ''}</span>
                </div>

                <div title="Ranked win rate this season (all champions)">
                    <div className="flex items-baseline justify-between gap-1 text-[11px]">
                        <span className={`font-bold tabular-nums ${!p.games ? 'text-white/45' : p.wr >= 50 ? 'text-win' : 'text-loss'}`}>
                            {p.games ? `${p.wr}% WR` : 'No ranked games'}
                        </span>
                        {p.games > 0 && <span className="truncate tabular-nums text-white/50">{p.games}g</span>}
                    </div>
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/15">
                        <div className={`h-full rounded-full ${p.wr >= 50 ? 'bg-win' : 'bg-loss'}`} style={{ width: p.games ? `${p.wr}%` : 0 }} />
                    </div>
                </div>

                <div className="flex items-center gap-1 border-t border-white/10 pt-1.5">
                    {(p.spells ?? []).map((sp, i) => (
                        <Tile key={i} label={sp} src={icons.spell[sp]} className="h-5 w-5 !rounded text-[0px]" />
                    ))}
                    <button type="button" disabled={!p.runePage} onClick={() => onInspectRunes?.(p)}
                          aria-label={p.runePage ? `Rune page of ${p.name || p.champ}: ${p.rune}` : 'Runes unavailable'}
                          title={p.runePage ? `Rune page (${p.rune})` : 'Runes unavailable'}
                          className={`pointer-events-auto relative z-[2] ml-auto grid h-7 w-7 place-items-center rounded-full border border-white/20 bg-black/60 outline-none transition-[scale,border-color] duration-150 ease-snap focus-visible:ring-2 focus-visible:ring-accent ${p.runePage ? 'cursor-pointer hover:scale-110 hover:border-accent' : 'opacity-40'}`}>
                        {p.runePage
                            ? <Tile label={p.rune} src={icons.rune[p.rune]} className="h-5 w-5 !rounded-full !border-0 text-[0px]" />
                            : <span className="text-[10px] text-white/50">?</span>}
                    </button>
                </div>
            </div>
        </div>
    );
}

// rows: [{ team, isBlue, label, tag, side }]; hoverProps(side, player, i) syncs hover with the rest of the page.
export default function PlayerCards({ rows, icons, isSearched, hoverProps, onInspectPlayer, onInspectRunes, onOpenProfile }) {
    return (
        // --card-h: half of what is left of the window after the title bar, the game header and the timers; 10-20rem.
        <div className="space-y-3 [--card-h:clamp(10rem,calc((100dvh-var(--titlebar-h)-19rem)/2),20rem)]">
            {rows.map((row) => (
                <section key={row.side} aria-label={row.label}>
                    <div className={`mb-2 flex items-center gap-2 border-b pb-1.5 ${row.isBlue ? 'border-win/25' : 'border-loss/25'}`}>
                        <span className={`h-2.5 w-2.5 rounded-full ${row.isBlue ? 'bg-win' : 'bg-loss'}`} />
                        <span className={`font-display text-sm font-bold uppercase tracking-wider ${row.isBlue ? 'text-win' : 'text-loss'}`}>{row.label}</span>
                        {row.tag && <span className="rounded bg-fg/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-fg/55">{row.tag}</span>}
                    </div>
                    <div className="flex gap-2.5">
                        {(row.team?.players ?? []).map((p, i) => (
                            <PlayerCard key={i} {...hoverProps(row.side, p, i)} player={p} isBlue={row.isBlue}
                                        isTarget={isSearched(p)} icons={icons}
                                        onInspectPlayer={onInspectPlayer} onInspectRunes={onInspectRunes} onOpenProfile={onOpenProfile} />
                        ))}
                    </div>
                </section>
            ))}
        </div>
    );
}
