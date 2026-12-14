import { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { Radio, Search, Clock, AlertCircle, Sparkles, ExternalLink, RefreshCw, Loader2, Play, SkipForward, Map as MapIcon, LayoutGrid } from 'lucide-react';
import { Glass, Tile, RankCrest } from '../components/ui';
import RoleIcon from '../components/RoleIcon';
import RegionSelect from '../components/RegionSelect';
import { SEARCH_REGIONS } from '../lib/constants';
import { playerKey, isSearchedPlayer, RIFT_MAP_FALLBACK } from '../lib/rift';
import { champIcon, champId, loadAssets, getPlayerLiveGame, getFeaturedLiveGames } from '../services/riotService';
import { navigate } from '../hooks/useUrl';
import ObjectiveTimers from '../components/ObjectiveTimers';
import PlayerCards from '../components/PlayerCards';
import WinChance from '../components/WinChance';
import { hasRiftObjectives } from '../lib/objectives';

// three.js only loads when a map is on screen (its own chunk), never on the other pages.
const RiftScene = lazy(() => import('../components/RiftScene'));

const REGION_LIST = Object.keys(SEARCH_REGIONS);

// Stat shards are not in Data Dragon's runesReforged.json, so their icons stay here (names come from the backend).
const SHARD_CDN = 'https://ddragon.leagueoflegends.com/cdn/img/perk-images/StatMods/';
const SHARD_ICONS = {
    'Adaptive Force': 'StatModsAdaptiveForceIcon.png', 'Attack Speed': 'StatModsAttackSpeedIcon.png',
    'Ability Haste': 'StatModsCDRScalingIcon.png', 'Move Speed': 'StatModsMovementSpeedIcon.png',
    'Scaling Health': 'StatModsHealthScalingIcon.png', 'Health': 'StatModsHealthPlusIcon.png',
    'Armor': 'StatModsArmorIcon.png', 'Magic Resist': 'StatModsMagicResIcon.png', 'Tenacity': 'StatModsTenacityIcon.png',
};
const shardIcon = (name) => (SHARD_ICONS[name] ? SHARD_CDN + SHARD_ICONS[name] : undefined);

const STYLE_COLORS = {
    Precision: { text: 'text-amber-400', border: 'border-amber-400/40', bg: 'bg-amber-400/[0.04]' },
    Domination: { text: 'text-rose-500', border: 'border-rose-400/40', bg: 'bg-rose-400/[0.04]' },
    Sorcery: { text: 'text-indigo-500', border: 'border-indigo-400/40', bg: 'bg-indigo-400/[0.04]' },
    Resolve: { text: 'text-emerald-500', border: 'border-emerald-400/40', bg: 'bg-emerald-400/[0.04]' },
    Inspiration: { text: 'text-sky-500', border: 'border-sky-400/40', bg: 'bg-sky-400/[0.04]' },
};

// Name -> icon url from the current patch's Data Dragon assets (spells; runes and rune styles share runeMap).
const byName = (map) => Object.fromEntries(Object.values(map ?? {}).map((v) => [v.name, v.img]));

function formatDuration(sec) {
    if (!sec) return '00:00';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
}

// ── Compact Player Row Component for Split Screen (No empty items) ──
function PlayerRow({ player, isBlue, isTarget, icons, onInspectPlayer, onInspectRunes, onOpenProfile, hot, onHover }) {
    const champImgUrl = champIcon(player.champ);

    return (
        <div
            onClick={() => onInspectPlayer?.(player)}
            onMouseEnter={onHover ? () => onHover(true) : undefined}
            onMouseLeave={onHover ? () => onHover(false) : undefined}
            className={`group relative flex items-center justify-between gap-3 rounded-2xl border p-2.5 sm:px-3.5 sm:py-2.5 transition duration-150 cursor-pointer ${
                isTarget || player.isYou
                    ? 'border-accent bg-accent/[0.09] shadow-[0_0_24px_color-mix(in_oklab,var(--color-accent)_20%,transparent)] ring-1 ring-accent/60'
                    : hot ? 'border-fg/25 bg-fg/[0.07]'
                    : 'border-fg/[0.07] bg-fg/[0.02] hover:border-fg/20 hover:bg-fg/[0.05]'
            }`}
        >
            {/* Section 1: Role & Champion Avatar */}
            <div className="flex items-center gap-2.5 shrink-0">
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-black/50 border border-fg/10" title={`Role: ${player.role}`}>
                    <RoleIcon role={player.role} className="h-4 w-4" />
                </div>

                <div
                    className="relative shrink-0 cursor-pointer group/champ"
                    onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/champions/${encodeURIComponent(champId(player.champ))}`);
                    }}
                    title={`Go to champion page for ${player.champ}`}
                >
                    <Tile label={player.champ} src={champImgUrl} className="h-11 w-11 !rounded-xl border border-fg/15 transition group-hover/champ:scale-105 group-hover/champ:border-accent" />
                    <span className={`absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded text-[9px] font-bold text-ink shadow ${isBlue ? 'bg-win' : 'bg-loss'}`}>
                        {player.role ? player.role[0].toUpperCase() : '?'}
                    </span>
                </div>
            </div>

            {/* Section 2: Player Details & Rank */}
            <div className="min-w-0 flex-1 truncate">
                <div className="flex items-center gap-1.5 truncate">
                    {onOpenProfile && player.name && player.tag ? (
                        <button type="button" onClick={(e) => { e.stopPropagation(); onOpenProfile(player); }}
                                title={`Open ${player.name}#${player.tag}'s profile`}
                                className={`truncate rounded text-sm font-bold outline-none transition-colors hover:text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent/60 ${isTarget || player.isYou ? 'text-accent' : 'text-fg'}`}>
                            {player.name}
                        </button>
                    ) : (
                        <span className={`text-sm font-bold truncate ${isTarget || player.isYou ? 'text-accent' : 'text-fg'}`} title={player.name}>
                            {player.name}
                        </span>
                    )}
                    <span className="text-[11px] text-fg/40 shrink-0">#{player.tag}</span>
                    {(isTarget || player.isYou) && (
                        <span className="rounded bg-accent/25 px-1.5 py-0.2 text-[8px] font-bold uppercase text-accent tracking-wider shrink-0">
                            {player.isYou ? 'YOU' : 'SEARCHED'}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-fg/50 mt-0.5 truncate">
                    <span
                        onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/champions/${encodeURIComponent(champId(player.champ))}`);
                        }}
                        className="font-semibold text-fg/85 transition hover:text-accent hover:underline cursor-pointer"
                        title={`Go to champion page for ${player.champ}`}
                    >
                        {player.champ}
                    </span>
                    <span>·</span>
                    <span className="flex min-w-0 items-center gap-1 font-medium text-amber-300"><RankCrest tier={player.rank} className="h-4 w-4" /><span className="truncate">{player.rank} {player.lp ? `(${player.lp} LP)` : ''}</span></span>
                </div>
            </div>

            {/* Section 3: Summoner Spells & Keystone */}
            <div className="flex shrink-0 items-center justify-center gap-1.5">
                <div className="flex flex-col gap-1 items-center justify-center">
                    {(player.spells ?? []).map((sp, idx) => (
                        <Tile key={idx} label={sp} src={icons.spell[sp]} className="h-4.5 w-4.5 !rounded text-[0px] shadow-sm transition hover:scale-110" />
                    ))}
                </div>
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        onInspectRunes?.(player);
                    }}
                    disabled={!player.runePage}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-fg/20 bg-black/60 p-1 shadow-inner transition enabled:cursor-pointer enabled:hover:scale-110 enabled:hover:border-accent enabled:hover:shadow-[0_0_12px_color-mix(in_oklab,var(--color-accent)_40%,transparent)] disabled:opacity-40"
                    title={player.runePage ? `Click to inspect full rune page (${player.rune})` : 'Runes unavailable'}
                >
                    {player.runePage
                        ? <Tile label={player.rune} src={icons.rune[player.rune]} className="h-6 w-6 !rounded-full !border-0 text-[0px] object-contain drop-shadow" />
                        : <span className="text-[10px] text-fg/50">?</span>}
                </button>
            </div>

            {/* Section 4: Win rate & Performance */}
            <div className="w-16 shrink-0 text-right">
                <p className={`text-xs font-bold tabular-nums ${!player.games ? 'text-fg/40' : player.wr >= 50 ? 'text-win' : 'text-loss'}`}
                   title="Ranked win rate this season (all champions)">
                    {player.games ? `${player.wr}% WR` : '–'}
                </p>
                <p className="text-[10px] text-fg/40 tabular-nums">
                    {player.games ? `${player.games}g` : 'unranked'}
                </p>
            </div>
        </div>
    );
}

// ── Live Game View (Split Screen Layout) ──
function LiveGameView({ match, seconds, view = 'map', icons, searchedQuery, onInspectPlayer, onInspectRunes, onOpenProfile, onRefresh, isRefreshing, hotKey, onHotKey }) {
    // Check which team the searched player is on so their team is ALWAYS on the LEFT
    const isSearched = (p) => isSearchedPlayer(p, searchedQuery);
    // Row props that sync hover with the 3D map (same key as its marker).
    const hoverProps = (side, p, i) => {
        const k = playerKey(side, p, i);
        return { hot: hotKey === k, onHover: onHotKey ? (on) => onHotKey(on ? k : null) : undefined };
    };

    const searchedInBlue = match.blueTeam?.players?.some(isSearched);
    const searchedInRed = match.redTeam?.players?.some(isSearched);

    // If the searched player is in Red Team, Red is on the Left! Otherwise Blue is on the Left.
    const leftTeam = searchedInRed ? match.redTeam : match.blueTeam;
    const rightTeam = searchedInRed ? match.blueTeam : match.redTeam;
    const leftIsBlue = !searchedInRed;
    const rightIsBlue = searchedInRed;

    return (
        <Glass className="overflow-hidden border border-fg/15 p-5 sm:p-6 shadow-2xl">
            {/* Match Header Bar */}
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-fg/10 pb-5">
                <div className="flex items-center gap-3">
                    <span className="relative flex h-3.5 w-3.5">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                        <span className="relative inline-flex h-3.5 w-3.5 rounded-full bg-emerald-500 shadow-[0_0_12px_#10b981]" />
                    </span>
                    <div>
                        <h2 className="font-display text-xl font-bold tracking-tight text-fg flex items-center gap-2">
                            <span>{match.mode || 'Ranked Solo/Duo'}</span>
                            <span className="rounded-md border border-fg/15 bg-fg/[0.06] px-2 py-0.5 text-xs font-semibold text-fg/70">
                                {match.region || 'EUW'}
                            </span>
                        </h2>
                        {match.tier && (
                            <p className="text-xs text-fg/50">
                                Average rank: <span className="font-semibold text-amber-300">{match.tier}{match.avgLp != null ? ` (${match.avgLp} LP)` : ''}</span>
                            </p>
                        )}
                    </div>
                </div>

                <div className="flex items-center gap-4">
                    <div className="flex items-center gap-2 rounded-xl border border-fg/10 bg-black/40 px-3.5 py-1.5 text-sm font-semibold tabular-nums text-fg">
                        <Clock size={15} className="text-accent" />
                        <span>{match.phase === 'champ_select' ? 'Champ Select' : formatDuration(seconds)}</span>
                    </div>

                    {onRefresh && (
                        <button onClick={onRefresh} disabled={isRefreshing}
                                className="flex items-center gap-1.5 rounded-xl border border-fg/10 bg-fg/[0.04] px-3 py-1.5 text-xs font-semibold text-fg/80 transition hover:bg-fg/10 hover:text-fg disabled:opacity-50">
                            <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
                            <span>Refresh</span>
                        </button>
                    )}
                </div>
            </div>

            {view === 'cards' ? (
                <PlayerCards
                    rows={[
                        { side: leftIsBlue ? 'blue' : 'red', team: leftTeam, isBlue: leftIsBlue, label: leftIsBlue ? 'Blue Team' : 'Red Team', tag: (searchedInBlue || searchedInRed) ? 'Your Team' : null },
                        { side: rightIsBlue ? 'blue' : 'red', team: rightTeam, isBlue: rightIsBlue, label: rightIsBlue ? 'Blue Team' : 'Red Team', tag: (searchedInBlue || searchedInRed) ? 'Enemy Team' : null },
                    ]}
                    icons={icons} isSearched={isSearched} hoverProps={hoverProps}
                    onInspectPlayer={onInspectPlayer} onInspectRunes={onInspectRunes} onOpenProfile={onOpenProfile} />
            ) : (
            /* Split Screen Grid (Left: Searched Player Team / Right: Enemy Team) */
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {/* LEFT TEAM: Searched Player's Team */}
                <div className="space-y-3">
                    <div className={`flex items-center justify-between border-b pb-2 ${leftIsBlue ? 'border-win/25' : 'border-loss/25'}`}>
                        <div className="flex items-center gap-2">
                            <span className={`h-2.5 w-2.5 rounded-full ${leftIsBlue ? 'bg-win shadow-[0_0_8px_var(--color-win)]' : 'bg-loss shadow-[0_0_8px_var(--color-loss)]'}`} />
                            <span className={`font-display text-sm font-bold uppercase tracking-wider ${leftIsBlue ? 'text-win' : 'text-loss'}`}>
                                {leftIsBlue ? 'Blue Team' : 'Red Team'}
                            </span>
                            {(searchedInBlue || searchedInRed) && (
                                <span className="rounded bg-accent/20 px-2 py-0.5 text-[10px] font-bold text-accent uppercase tracking-wider">
                                    Your Team
                                </span>
                            )}
                        </div>
                        <span className="text-xs text-fg/40">5 Champions</span>
                    </div>

                    <div className="space-y-2">
                        {leftTeam?.players?.map((p, i) => (
                            <PlayerRow
                                key={i}
                                {...hoverProps(leftIsBlue ? 'blue' : 'red', p, i)}
                                player={p}
                                isBlue={leftIsBlue}
                                isTarget={isSearched(p)}
                                icons={icons}
                                onInspectPlayer={onInspectPlayer}
                                onOpenProfile={onOpenProfile}
                                onInspectRunes={onInspectRunes}
                            />
                        ))}
                    </div>
                </div>

                {/* RIGHT TEAM: Opposing Team */}
                <div className="space-y-3">
                    <div className={`flex items-center justify-between border-b pb-2 ${rightIsBlue ? 'border-win/25' : 'border-loss/25'}`}>
                        <div className="flex items-center gap-2">
                            <span className={`h-2.5 w-2.5 rounded-full ${rightIsBlue ? 'bg-win shadow-[0_0_8px_var(--color-win)]' : 'bg-loss shadow-[0_0_8px_var(--color-loss)]'}`} />
                            <span className={`font-display text-sm font-bold uppercase tracking-wider ${rightIsBlue ? 'text-win' : 'text-loss'}`}>
                                {rightIsBlue ? 'Blue Team' : 'Red Team'}
                            </span>
                            <span className="rounded bg-fg/10 px-2 py-0.5 text-[10px] font-bold text-fg/50 uppercase tracking-wider">
                                Enemy Team
                            </span>
                        </div>
                        <span className="text-xs text-fg/40">5 Champions</span>
                    </div>

                    <div className="space-y-2">
                        {rightTeam?.players?.map((p, i) => (
                            <PlayerRow
                                key={i}
                                {...hoverProps(rightIsBlue ? 'blue' : 'red', p, i)}
                                player={p}
                                isBlue={rightIsBlue}
                                isTarget={isSearched(p)}
                                icons={icons}
                                onInspectPlayer={onInspectPlayer}
                                onOpenProfile={onOpenProfile}
                                onInspectRunes={onInspectRunes}
                            />
                        ))}
                    </div>
                </div>
            </div>
            )}
        </Glass>
    );
}

// ── Player Inspect Modal ──
function PlayerModal({ player, icons, onClose, onSearchProfile, onInspectRunes }) {
    if (!player) return null;
    return (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4 backdrop-blur-sm" onClick={onClose}>
            <div className="w-full max-w-lg rounded-2xl border border-fg/15 bg-ink p-6 shadow-2xl animate-rise" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-3 border-b border-fg/10 pb-4">
                    <div className="cursor-pointer group/av"
                         onClick={() => { navigate(`/champions/${encodeURIComponent(champId(player.champ))}`); onClose(); }}
                         title={`Go to champion page for ${player.champ}`}>
                        <Tile label={player.champ} src={champIcon(player.champ)} className="h-14 w-14 !rounded-xl transition group-hover/av:scale-105 group-hover/av:border-accent" />
                    </div>
                    <div>
                        <h3 className="font-display text-xl font-bold text-fg flex items-center gap-2">
                            {player.name} <span className="text-sm font-normal text-fg/40">#{player.tag}</span>
                        </h3>
                        <p className="text-xs text-fg/50">
                            <span className="font-semibold text-accent cursor-pointer hover:underline"
                                  onClick={() => { navigate(`/champions/${encodeURIComponent(champId(player.champ))}`); onClose(); }}
                                  title={`Go to champion page for ${player.champ}`}>
                                {player.champ}
                            </span>
                            <span> · {player.rank}{player.lp != null ? ` (${player.lp} LP)` : ''}</span>
                        </p>
                    </div>
                    <button onClick={onClose} className="ml-auto rounded-lg bg-fg/10 px-2.5 py-1 text-xs hover:bg-fg/20">✕</button>
                </div>

                <div className="mt-4 space-y-4">
                    {/* Spells & Runes */}
                    <div>
                        <div className="mb-2 flex items-center justify-between">
                            <p className="text-xs font-semibold uppercase tracking-wider text-fg/40">Spells & Keystone</p>
                            {player.runePage && (
                                <button onClick={() => { onClose(); onInspectRunes?.(player); }}
                                        className="text-[11px] font-semibold text-accent hover:underline flex items-center gap-1">
                                    <Sparkles size={12} /> View Full Rune Page →
                                </button>
                            )}
                        </div>
                        <div className="flex items-center gap-3">
                            <div className="flex gap-1.5">
                                {player.spells?.map((sp, i) => (
                                    <div key={i} className="flex items-center gap-1.5 rounded-lg border border-fg/10 bg-fg/[0.04] p-1.5">
                                        <Tile label={sp} src={icons.spell[sp]} className="h-6 w-6 !rounded text-[0px]" />
                                        <span className="text-xs text-fg/80 font-medium">{sp}</span>
                                    </div>
                                ))}
                            </div>
                            {player.runePage ? (
                                <div onClick={() => { onClose(); onInspectRunes?.(player); }}
                                     className="flex items-center gap-1.5 rounded-lg border border-fg/10 bg-fg/[0.04] p-1.5 cursor-pointer hover:border-accent hover:bg-accent/10 transition group"
                                     title="Click to view full rune page">
                                    <Tile label={player.rune} src={icons.rune[player.rune]} className="h-6 w-6 !rounded-full text-[0px]" />
                                    <span className="text-xs text-fg/80 font-medium">{player.rune}</span>
                                    <span className="text-[10px] text-accent font-semibold ml-1">Runes ↗</span>
                                </div>
                            ) : <span className="text-xs text-fg/45">Runes unavailable</span>}
                        </div>
                    </div>

                    {/* Champion Mastery / Winrate */}
                    <div className="rounded-xl border border-fg/10 bg-fg/[0.03] p-3 flex items-center justify-between">
                        <div>
                            <p className="text-xs text-fg/40">Ranked win rate (season, all champions)</p>
                            <p className="text-base font-bold text-fg">{player.games ? `${player.wr}%` : '–'}</p>
                        </div>
                        <div className="text-right">
                            <p className="text-xs text-fg/40">Ranked games</p>
                            <p className="text-base font-bold text-fg">{player.games ?? 0}</p>
                        </div>
                    </div>

                    <button onClick={() => { onSearchProfile?.(player); onClose(); }}
                            className="flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2.5 font-semibold text-ink transition hover:bg-fg">
                        <ExternalLink size={16} /> View Full Profile History
                    </button>
                </div>
            </div>
        </div>
    );
}

// ── Complete League of Legends Rune Page Modal ──
function RunePageModal({ player, icons, onClose }) {
    const runePage = player?.runePage;
    if (!runePage) return null;
    const primColor = STYLE_COLORS[runePage.primaryStyle] || STYLE_COLORS.Precision;
    const secColor = STYLE_COLORS[runePage.secondaryStyle] || STYLE_COLORS.Resolve;

    return (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-4 backdrop-blur-md" onClick={onClose}>
            <div className="w-full max-w-2xl rounded-3xl border border-fg/15 bg-ink p-6 shadow-2xl animate-rise"
                 onClick={(e) => e.stopPropagation()}>
                {/* Modal Header */}
                <div className="flex items-center justify-between border-b border-fg/10 pb-4">
                    <div className="flex items-center gap-3.5">
                        <div className="cursor-pointer group/av"
                             onClick={() => { navigate(`/champions/${encodeURIComponent(champId(player.champ))}`); onClose(); }}
                             title={`Go to champion page for ${player.champ}`}>
                            <Tile label={player.champ} src={champIcon(player.champ)} className="h-14 w-14 !rounded-2xl border border-fg/20 transition group-hover/av:scale-105 group-hover/av:border-accent" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h3 className="font-display text-xl font-bold text-fg">
                                    {player.name}
                                </h3>
                                <span className="text-xs text-fg/40">#{player.tag}</span>
                            </div>
                            <p className="text-xs text-fg/60 mt-0.5 flex items-center gap-2">
                                <span className="cursor-pointer font-semibold text-accent hover:underline"
                                      onClick={() => { navigate(`/champions/${encodeURIComponent(champId(player.champ))}`); onClose(); }}
                                      title={`Go to champion page for ${player.champ}`}>
                                    {player.champ}
                                </span>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 font-medium text-amber-300"><RankCrest tier={player.rank} className="h-4 w-4" />{player.rank}</span>
                                <span>·</span>
                                <span className="text-fg/85 font-medium">Full Rune Page</span>
                            </p>
                        </div>
                    </div>
                    <button onClick={onClose} className="rounded-xl bg-fg/10 p-2 text-fg/60 hover:bg-fg/20 hover:text-fg transition">
                        ✕
                    </button>
                </div>

                {/* Rune Page Content (2-Column Trees) */}
                <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-5">
                    {/* Primary Tree */}
                    <div className={`rounded-2xl border ${primColor.border} ${primColor.bg} p-4.5 space-y-4`}>
                        <div className="flex items-center gap-2.5 border-b border-fg/10 pb-2.5">
                            <Tile label={runePage.primaryStyle ?? '?'} src={icons.rune[runePage.primaryStyle]} className="h-7 w-7 !rounded-full !border-0 text-[0px] object-contain" />
                            <div>
                                <span className="text-[10px] font-bold uppercase tracking-wider text-fg/50">Primary Path</span>
                                <h4 className={`text-base font-bold ${primColor.text}`}>{runePage.primaryStyle}</h4>
                            </div>
                        </div>

                        {/* Keystone */}
                        <div className="flex items-center gap-3.5 rounded-xl border border-fg/15 bg-black/40 p-3">
                            <div className="relative grid h-14 w-14 shrink-0 place-items-center rounded-full border-2 border-amber-400/60 bg-black/70 shadow-[0_0_15px_rgba(251,191,36,0.25)]">
                                <Tile label={runePage.keystone ?? '?'} src={icons.rune[runePage.keystone]} className="h-10 w-10 !rounded-full !border-0 object-contain drop-shadow" />
                            </div>
                            <div>
                                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">Keystone Rune</span>
                                <p className="text-base font-bold text-fg">{runePage.keystone}</p>
                            </div>
                        </div>

                        {/* Minor Runes */}
                        <div className="space-y-2">
                            {runePage.primaryRunes.map((runeName, idx) => (
                                <div key={idx} className="flex items-center gap-3 rounded-xl border border-fg/[0.08] bg-fg/[0.03] px-3 py-2">
                                    <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-black/50 border border-fg/15">
                                        <Tile label={runeName} src={icons.rune[runeName]} className="h-6 w-6 !rounded-full !border-0 text-[0px] object-contain" />
                                    </div>
                                    <div>
                                        <span className="text-[9px] uppercase tracking-wider text-fg/40">Slot {idx + 1}</span>
                                        <p className="text-sm font-semibold text-fg/90">{runeName}</p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Secondary Tree & Stat Shards */}
                    <div className="space-y-4">
                        <div className={`rounded-2xl border ${secColor.border} ${secColor.bg} p-4.5 space-y-3`}>
                            <div className="flex items-center gap-2.5 border-b border-fg/10 pb-2">
                                <Tile label={runePage.secondaryStyle ?? '?'} src={icons.rune[runePage.secondaryStyle]} className="h-6 w-6 !rounded-full !border-0 text-[0px] object-contain" />
                                <div>
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-fg/50">Secondary Path</span>
                                    <h4 className={`text-sm font-bold ${secColor.text}`}>{runePage.secondaryStyle}</h4>
                                </div>
                            </div>

                            <div className="space-y-2">
                                {runePage.secondaryRunes.map((runeName, idx) => (
                                    <div key={idx} className="flex items-center gap-3 rounded-xl border border-fg/[0.08] bg-fg/[0.03] px-3 py-2">
                                        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-black/50 border border-fg/15">
                                            <Tile label={runeName} src={icons.rune[runeName]} className="h-5 w-5 !rounded-full !border-0 text-[0px] object-contain" />
                                        </div>
                                        <div>
                                            <span className="text-[9px] uppercase tracking-wider text-fg/40">Secondary {idx + 1}</span>
                                            <p className="text-xs font-semibold text-fg/90">{runeName}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Stat Shards */}
                        <div className="rounded-2xl border border-fg/10 bg-fg/[0.02] p-4.5">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-fg/40 mb-2 block">Stat Shards</span>
                            <div className="grid grid-cols-3 gap-2">
                                {runePage.shards.map((shard, idx) => (
                                    <div key={idx} className="flex flex-col items-center gap-1 rounded-xl border border-fg/[0.08] bg-black/40 p-2 text-center"
                                         title={shard}>
                                        <Tile label={shard} src={shardIcon(shard)} className="h-6 w-6 !rounded-full !border-0 text-[0px] object-contain" />
                                        <span className="text-[10px] font-medium text-fg/70 line-clamp-1">{shard}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Footer Actions */}
                <div className="mt-5 flex items-center justify-between border-t border-fg/10 pt-4">
                    <button onClick={() => { navigate(`/champions/${encodeURIComponent(champId(player.champ))}`); onClose(); }}
                            className="flex items-center gap-2 text-xs font-semibold text-accent hover:underline">
                        <Sparkles size={14} /> View all builds and popular runes for {player.champ}
                    </button>
                    <button onClick={onClose}
                            className="rounded-xl bg-fg/10 px-4 py-2 text-xs font-semibold text-fg hover:bg-fg/20 transition">
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}

// Game clock: starts at the server's game time and ticks every second; restarts when new data arrives.
function useGameClock(match) {
    const [seconds, setSeconds] = useState(match?.gameTimeSeconds || 0);
    useEffect(() => {
        setSeconds(match?.gameTimeSeconds || 0);
        const id = setInterval(() => setSeconds((s) => s + 1), 1000);
        return () => clearInterval(id);
    }, [match]);
    return seconds;
}

// Live Game layouts: the 3D map over the team lists, or ten player cards (2 rows of 5). Remembered between visits.
const VIEWS = [['map', 'Live map', MapIcon], ['cards', 'Cards', LayoutGrid]];
const VIEW_KEY = 'boxi.liveView';
function useLiveView() {
    const [view, setView] = useState(() => (localStorage.getItem(VIEW_KEY) === 'cards' ? 'cards' : 'map'));
    const choose = (v) => { setView(v); localStorage.setItem(VIEW_KEY, v); };
    return [view, choose];
}

function ViewToggle({ view, onChange }) {
    return (
        <div role="group" aria-label="Live game layout" className="flex w-fit gap-1 rounded-xl border border-fg/[0.1] bg-fg/[0.04] p-1">
            {VIEWS.map(([id, label, Icon]) => (
                <button key={id} type="button" onClick={() => onChange(id)} aria-pressed={view === id}
                        className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent/60 ${view === id ? 'bg-fg/[0.12] text-fg' : 'text-fg/60 hover:text-fg'}`}>
                    <Icon size={14} aria-hidden /> {label}
                </button>
            ))}
        </div>
    );
}

// One game: layout toggle, the 3D map or the cards, the objective timers; hover and clicks are shared.
function GameBlock({ match, query, mapUrl, icons, hotKey, onHotKey, onInspectPlayer, onInspectRunes, onOpenProfile, extra }) {
    const seconds = useGameClock(match);
    const [view, setView] = useLiveView();
    const gameKey = match.gameId ?? match.id;
    // Objectives the user marked taken: id -> game second. Kept across refreshes of the same game.
    const [taken, setTaken] = useState({ game: gameKey, at: {} });
    const takenAt = taken.game === gameKey ? taken.at : {};
    const toggleTaken = (id) => {
        const at = { ...takenAt };
        if (at[id] != null) delete at[id]; else at[id] = seconds;
        setTaken({ game: gameKey, at });
    };
    const timers = hasRiftObjectives(match);


    const target = (() => {
        for (const [side, team] of [['blue', match.blueTeam], ['red', match.redTeam]]) {
            const i = (team?.players ?? []).findIndex((p) => isSearchedPlayer(p, query));
            if (i >= 0) return playerKey(side, team.players[i], i);
        }
        return null;
    })();

    return (
        <div className="space-y-4">
            <ViewToggle view={view} onChange={setView} />
            {view === 'map' && (
            <Suspense fallback={<div className="skeleton h-[400px] sm:h-[560px]" />}>
                <RiftScene match={match} mapUrl={mapUrl} hotKey={hotKey} targetKey={target}
                           timers={timers} seconds={seconds} taken={takenAt} onToggle={toggleTaken}
                           onHover={onHotKey} onSelect={onInspectPlayer} />
            </Suspense>
            )}
            {timers && <ObjectiveTimers seconds={seconds} taken={takenAt} onToggle={toggleTaken} />}
            <LiveGameView match={match} seconds={seconds} view={view} icons={icons} searchedQuery={query}
                          onInspectPlayer={onInspectPlayer} onInspectRunes={onInspectRunes} onOpenProfile={onOpenProfile}
                          hotKey={hotKey} onHotKey={onHotKey} {...extra} />
        </div>
    );
}

export default function LiveGame({ summoner, onSearch }) {
    const [searchName, setSearchName] = useState('');
    const [region, setRegion] = useState(summoner?.region || 'EUNE');
    const [assets, setAssets] = useState(null);
    const icons = useMemo(() => ({ spell: byName(assets?.spellMap), rune: byName(assets?.runeMap) }), [assets]);
    const [inspectingPlayer, setInspectingPlayer] = useState(null);
    const [inspectingRunePlayer, setInspectingRunePlayer] = useState(null);

    // ── Pure Lazy Single Live Match State ──
    const [searchedId, setSearchedId] = useState('');
    const [searchedRegion, setSearchedRegion] = useState('');
    const [liveMatch, setLiveMatch] = useState(null);
    const [loading, setLoading] = useState(false);
    const [hasSearched, setHasSearched] = useState(false);
    const [error, setError] = useState('');
    const reqId = useRef(0); // only the latest search may update the page
    const [hotKey, setHotKey] = useState(null); // player under the pointer, in the lists or on the 3D map

    // Before any search: a featured live game of the region, so the map always has something to show.
    const [featured, setFeatured] = useState(null); // null = loading, [] = none
    const [featuredIdx, setFeaturedIdx] = useState(0);

    useEffect(() => {
        loadAssets().then(setAssets).catch(() => {});
    }, []);

    useEffect(() => {
        if (hasSearched) return;
        let alive = true;
        setFeatured(null);
        setFeaturedIdx(0);
        getFeaturedLiveGames(region).then((list) => alive && setFeatured(list ?? []));
        return () => { alive = false; };
    }, [region, hasSearched]);

    const mapUrl = assets?.cdn ? `${assets.cdn}/map/map11.png` : RIFT_MAP_FALLBACK;

    // Player name -> their profile, in the region of the game on screen.
    const openProfile = (p) => onSearch(`${p.name}#${p.tag}`, liveMatch ? (searchedRegion || region) : region);
    const gameBlock = (match, query, extra) => (
        <GameBlock match={match} query={query} mapUrl={mapUrl} icons={icons} hotKey={hotKey} onHotKey={setHotKey}
                   onInspectPlayer={setInspectingPlayer} onInspectRunes={setInspectingRunePlayer} onOpenProfile={openProfile} extra={extra} />
    );

    // ── Single on-demand request: GET /v1/players/{region}/{name}/{tag}/live ──
    const searchLiveGame = async (riotIdToSearch, regToSearch) => {
        const targetId = (riotIdToSearch || searchName).trim();
        const targetReg = regToSearch || region;
        if (!targetId) return;

        setLoading(true);
        setError('');
        setHasSearched(true);
        setSearchedId(targetId);
        setSearchedRegion(targetReg);

        const id = ++reqId.current;
        try {
            const data = await getPlayerLiveGame(targetId, targetReg);
            if (id !== reqId.current) return;
            setLiveMatch(data);
        } catch (err) {
            if (id !== reqId.current) return;
            setLiveMatch(null);
            setError(err.message || 'Player not found or spectator data unavailable.');
        } finally {
            if (id === reqId.current) setLoading(false);
        }
    };

    const handleSearch = (e) => {
        e.preventDefault();
        searchLiveGame();
    };

    return (
        <div className="mx-auto max-w-7xl px-4 py-8">
            {/* Header */}
            <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-fg/[0.08] pb-6">
                <div>
                    <div className="flex items-center gap-2.5">
                        <Radio size={26} className="text-accent animate-pulse" />
                        <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
                            <span className="text-shine">Live</span> <span className="text-accent-shine">Spectator.</span>
                        </h1>
                    </div>
                    <p className="mt-1.5 text-sm text-fg/50">
                        Real-time active game spectator directly from Riot API. Split-team view with full runes and match stats.
                    </p>
                </div>

                {/* Quick chip for logged-in / active user */}
                {summoner?.name && (
                    <button
                        onClick={() => {
                            setSearchName(summoner.name);
                            setRegion(summoner.region || 'EUNE');
                            searchLiveGame(summoner.name, summoner.region || 'EUNE');
                        }}
                        className="flex items-center gap-2 rounded-xl border border-accent/30 bg-accent/10 px-4 py-2 text-xs font-semibold text-accent transition hover:bg-accent hover:text-ink shadow-sm"
                    >
                        <Play size={13} />
                        <span>Check My Game ({summoner.name})</span>
                    </button>
                )}
            </div>

            <WinChance />

            {/* Centered Search Hero Bar */}
            <div className="mb-8 mx-auto max-w-2xl">
                <form onSubmit={handleSearch}
                      className="flex items-center gap-2 rounded-2xl border border-fg/[0.12] bg-fg/[0.04] p-2 pl-4 shadow-xl backdrop-blur-md transition focus-within:border-accent/60 focus-within:shadow-[0_0_30px_color-mix(in_oklab,var(--color-accent)_15%,transparent)]">
                    <Search size={18} className="text-fg/40 shrink-0" />
                    <input
                        value={searchName}
                        onChange={(e) => setSearchName(e.target.value)}
                        placeholder="Search player's Riot ID (e.g. Lucaaaa#EUNE or Caps#EUW)"
                        className="min-w-0 flex-1 bg-transparent py-2 text-sm text-fg outline-none placeholder:text-fg/35"
                    />
                    <RegionSelect value={region} onChange={setRegion} options={REGION_LIST} />
                    <button
                        type="submit"
                        disabled={loading || !searchName.trim()}
                        className="flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-xs font-bold text-ink shadow-[0_0_20px_color-mix(in_oklab,var(--color-accent)_40%,transparent)] transition hover:bg-fg active:scale-95 disabled:opacity-40"
                    >
                        {loading ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
                        <span>Check Live Game</span>
                    </button>
                </form>
            </div>

            {/* Live Match Results */}
            {loading && !liveMatch ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-3xl border border-accent/20 bg-accent/[0.04] p-12 text-center">
                    <Loader2 className="animate-spin text-accent" size={32} />
                    <h3 className="font-display text-lg font-bold text-fg">Checking Riot Spectator API...</h3>
                    <p className="text-xs text-fg/50 max-w-md">
                        Fetching live active game for <strong className="text-fg">{searchedId || searchName}</strong> on server <strong className="text-accent">{searchedRegion || region}</strong>.
                    </p>
                </div>
            ) : liveMatch ? (
                gameBlock(liveMatch, searchedId, { onRefresh: () => searchLiveGame(searchedId, searchedRegion), isRefreshing: loading })
            ) : hasSearched ? (
                <Glass className="p-10 text-center border-dashed border-fg/15">
                    <AlertCircle size={36} className="mx-auto text-amber-400 mb-3" />
                    <h3 className="font-display text-xl font-bold text-fg">
                        {error ? 'Unable to Fetch Live Game' : 'No Active Game Found'}
                    </h3>
                    <p className="text-sm text-fg/55 max-w-md mx-auto mt-2">
                        {error
                            ? error
                            : <>Player <strong className="text-fg font-semibold">{searchedId}</strong> ({searchedRegion}) is not currently in an active game. Matches appear once the loading screen starts.</>
                        }
                    </p>
                    <div className="mt-5 flex justify-center gap-3">
                        <button
                            onClick={() => searchLiveGame(searchedId, searchedRegion)}
                            className="flex items-center gap-2 rounded-xl border border-fg/15 bg-fg/[0.05] px-4 py-2 text-xs font-semibold text-fg hover:bg-fg/10 transition"
                        >
                            <RefreshCw size={13} />
                            <span>Try Again</span>
                        </button>
                    </div>
                </Glass>
            ) : featured === null ? (
                <div className="skeleton h-[400px] sm:h-[560px]" />
            ) : featured.length > 0 ? (
                <section aria-label="Featured live game">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                        <p className="text-sm text-fg/60">
                            <span className="font-semibold text-fg">Featured live game</span> · {featuredIdx + 1} of {featured.length} on {region}
                        </p>
                        {featured.length > 1 && (
                            <button type="button" onClick={() => { setHotKey(null); setFeaturedIdx((i) => (i + 1) % featured.length); }}
                                    className="flex items-center gap-1.5 rounded-xl border border-fg/[0.12] bg-fg/[0.05] px-3 py-1.5 text-xs font-semibold text-fg/80 outline-none transition-[background-color,scale] duration-150 ease-snap hover:bg-fg/10 hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97]">
                                <SkipForward size={13} aria-hidden /> Next game
                            </button>
                        )}
                    </div>
                    {gameBlock(featured[featuredIdx], '')}
                </section>
            ) : (
                <Glass className="p-12 text-center border-dashed border-fg/15 max-w-2xl mx-auto">
                    <Clock size={40} className="mx-auto text-fg/20 mb-3" />
                    <h3 className="font-display text-xl font-bold text-fg">Enter a Riot ID to Spectate</h3>
                    <p className="text-sm text-fg/45 max-w-md mx-auto mt-2 leading-relaxed">
                        To save API requests and prevent rate-limiting, live game queries are loaded lazily on demand.
                        Enter any player currently in a League of Legends match above (e.g. <span className="text-accent font-semibold">Lucaaaa#EUNE</span>) to inspect their live runes, spells, and team matchup in split view.
                    </p>
                </Glass>
            )}

            {/* Player Details Modal */}
            {inspectingPlayer && (
                <PlayerModal
                    player={inspectingPlayer}
                    icons={icons}
                    onClose={() => setInspectingPlayer(null)}
                    onInspectRunes={setInspectingRunePlayer}
                    onSearchProfile={(p) => onSearch(`${p.name}#${p.tag}`, searchedRegion || region)}
                />
            )}

            {/* Full Rune Page Modal */}
            {inspectingRunePlayer && (
                <RunePageModal
                    player={inspectingRunePlayer}
                    icons={icons}
                    onClose={() => setInspectingRunePlayer(null)}
                />
            )}
        </div>
    );
}
