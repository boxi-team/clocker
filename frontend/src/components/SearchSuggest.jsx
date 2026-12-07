import { useEffect, useRef, useState } from 'react';
import { Tile } from './ui';
import { navigate } from '../hooks/useUrl';
import { getChampions, searchPlayers } from '../services/riotService';

const MAX = 5;
const DEBOUNCE_MS = 200;

// Search input with a suggestions dropdown: champions whose name starts with the text (filtered locally, optional)
// and up to 5 known players of the selected region (GET /players/search, debounced).
// Render it inside a `relative` form; Enter with nothing highlighted still submits the form as before.
export default function SearchSuggest({ value, onChange, region, onPickPlayer, champions = false, className = '', ...inputProps }) {
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(-1);
    const [champList, setChampList] = useState([]);
    const [players, setPlayers] = useState([]);
    const latest = useRef('');

    const name = value.split('#')[0].trim();

    useEffect(() => {
        if (!champions) return;
        getChampions().then((r) => setChampList(r.data)).catch(() => {}); // cached; no champions = only players shown
    }, [champions]);

    useEffect(() => {
        latest.current = `${region}|${name}`;
        if (!name) { setPlayers([]); return; }
        const key = latest.current;
        const t = setTimeout(() => {
            searchPlayers(name, region, MAX)
                .then((rows) => { if (latest.current === key) setPlayers(rows); })   // ignore answers to older text
                .catch(() => { if (latest.current === key) setPlayers([]); });
        }, DEBOUNCE_MS);
        return () => clearTimeout(t);
    }, [name, region]);

    const lower = name.toLowerCase();
    const champs = champions && lower
        ? champList.filter((c) => c.name.toLowerCase().startsWith(lower) || c.id.toLowerCase().startsWith(lower)).slice(0, MAX)
        : [];
    const items = [
        ...champs.map((c) => ({ type: 'champion', key: `c-${c.id}`, label: c.name, sub: c.title, icon: c.iconUrl, c })),
        ...players.map((p) => ({ type: 'player', key: `p-${p.gameName}#${p.tagLine}`, label: p.gameName, tag: p.tagLine,
            sub: p.summonerLevel ? `Level ${p.summonerLevel}` : '', icon: p.profileIconUrl, p })),
    ];
    const show = open && items.length > 0;

    const pick = (it) => {
        setOpen(false);
        setActive(-1);
        if (it.type === 'champion') navigate(`/champions/${encodeURIComponent(it.c.id)}`);
        else onPickPlayer(`${it.p.gameName}#${it.p.tagLine}`, region);
    };

    const onKeyDown = (e) => {
        if (!show) return;
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % items.length); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i <= 0 ? items.length : i) - 1); }
        else if (e.key === 'Escape') setOpen(false);
        else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(items[active]); }
    };

    return (
        <>
            <input {...inputProps} value={value} autoComplete="off" className={className}
                   role="combobox" aria-expanded={show} aria-controls={`${inputProps.id}-list`} aria-autocomplete="list"
                   aria-activedescendant={show && active >= 0 ? `${inputProps.id}-${active}` : undefined}
                   onChange={(e) => { onChange(e.target.value); setOpen(true); setActive(-1); }}
                   onFocus={() => setOpen(true)}
                   onBlur={() => setOpen(false)}
                   onKeyDown={onKeyDown} />
            {show && (
                <ul id={`${inputProps.id}-list`} role="listbox"
                    className="dropdown-in absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-xl border border-fg/[0.1] bg-ink/95 p-1.5 text-left text-sm shadow-[0_20px_50px_-12px_rgba(0,0,0,.6)] backdrop-blur-(--glass-blur)">
                    {items.map((it, i) => (
                        <li key={it.key} id={`${inputProps.id}-${i}`} role="option" aria-selected={i === active}
                            // mousedown + preventDefault: pick before the input's blur closes the list
                            onMouseDown={(e) => { e.preventDefault(); pick(it); }}
                            onMouseEnter={() => setActive(i)}
                            className={`flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 ${i === active ? 'bg-fg/[0.08]' : ''}`}>
                            <Tile label={it.label} src={it.icon} className={`h-8 w-8 ${it.type === 'player' ? '!rounded-full' : ''}`} />
                            <span className="min-w-0 flex-1 truncate">
                                <span className="font-medium">{it.label}</span>
                                {it.tag && <span className="text-fg/40"> #{it.tag}</span>}
                                {it.sub && <span className="block truncate text-xs text-fg/45">{it.sub}</span>}
                            </span>
                            <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-accent/80">
                                {it.type === 'champion' ? 'Champion' : 'Player'}
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </>
    );
}
