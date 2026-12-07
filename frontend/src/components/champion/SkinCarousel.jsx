import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState } from './common';

// Skins: one large splash with its name, rarity and price on it, and a strip of thumbnails below to jump to any skin.
// Arrows, swipe and the keyboard (left / right) step through them. The splash is not clickable.

// Skin rarity as the client shows it (backend: SkinShop, from Meraki). NoRarity = no gem.
const RARITY = {
    Epic:         { label: 'Epic',         color: '#3fb6e8' },
    Legendary:    { label: 'Legendary',    color: '#e8473c' },
    Mythic:       { label: 'Mythic',       color: '#c66ff0' },
    Ultimate:     { label: 'Ultimate',     color: '#f2a43a' },
    Transcendent: { label: 'Transcendent', color: '#a99bff' },
    Exalted:      { label: 'Exalted',      color: '#ff7ab8' },
};
// Skins that can't be bought from the store right now
const NOT_IN_STORE = { Legacy: 'Legacy', Limited: 'Limited', Rare: 'Rare' };

const tileUrl = (splash) => splash.replace('/splash/', '/tiles/');   // small square crop of the same art

// Rarity gem: a small rotated square in the rarity colour
const Gem = ({ color, className = 'h-2.5 w-2.5' }) => (
    <span aria-hidden className={`inline-block shrink-0 rotate-45 rounded-[2px] ${className}`}
          style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
);

// Rarity · price · store status. The default skin comes with the champion: RP and Blue Essence.
// A skin without an RP price (Prestige, Mythic, event) shows "Special".
function SkinMeta({ skin }) {
    const r = RARITY[skin.rarity];
    const status = NOT_IN_STORE[skin.availability];
    const items = [];
    if (r) items.push(<span key="r" className="inline-flex items-center gap-1.5 font-semibold" style={{ color: r.color }}><Gem color={r.color} />{r.label}</span>);
    if (skin.cost != null) items.push(<span key="rp" className="font-semibold tabular-nums text-amber-300">{skin.cost.toLocaleString()} RP</span>);
    else if (skin.rarity && skin.num !== 0) items.push(<span key="sp" className="font-semibold text-amber-300">Special</span>);
    if (skin.blueEssence != null) items.push(<span key="be" className="font-semibold tabular-nums text-[#7fd3f7]">{skin.blueEssence.toLocaleString()} BE</span>);
    if (status) items.push(<span key="st" className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white/75">{status}</span>);
    if (!items.length) return null;
    return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">{items}</div>;
}

export default function SkinCarousel({ skins, champName }) {
    const n = skins?.length ?? 0;
    const [{ i, prev }, setPos] = useState({ i: 0, prev: null });
    const strip = useRef(null);
    const thumbs = useRef([]);
    const start = useRef(null);

    const show = useCallback((k) => setPos((p) => (k === p.i ? p : { i: k, prev: p.i })), []);
    const go = useCallback((d) => setPos((p) => ({ i: (p.i + d + n) % n, prev: p.i })), [n]);

    useEffect(() => { setPos({ i: 0, prev: null }); }, [skins]);

    // Keep the selected thumbnail in view (scrolls the strip only, never the page)
    useEffect(() => {
        const s = strip.current, t = thumbs.current[i];
        if (!s || !t) return;
        s.scrollTo({ left: t.offsetLeft - (s.clientWidth - t.clientWidth) / 2, behavior: 'smooth' });
    }, [i]);

    // Load the neighbours' splash ahead, so stepping is instant
    useEffect(() => {
        if (n < 2) return;
        [skins[(i + 1) % n], skins[(i - 1 + n) % n]].forEach((s) => { new Image().src = s.splashUrl; });
    }, [i, n, skins]);

    if (!n) return <EmptyState>No skins available.</EmptyState>;
    const cur = skins[i];
    const label = cur.num === 0 ? `Default ${champName}` : cur.name;
    const under = prev != null && skins[prev] ? skins[prev] : null;

    const onKey = (e) => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
        if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    };
    const onDown = (e) => { if (e.pointerType !== 'mouse') start.current = e.clientX; };
    const onUp = (e) => {
        if (start.current == null) return;
        const dx = e.clientX - start.current;
        start.current = null;
        if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
    };

    const Arrow = ({ d }) => (
        <button type="button" onClick={() => go(d)} aria-label={d < 0 ? 'Previous skin' : 'Next skin'}
                className={`absolute top-1/2 z-10 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white/15 bg-black/45 text-white backdrop-blur-md outline-none transition-[opacity,scale,background-color] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-black/70 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent active:scale-[0.94] [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 ${d < 0 ? 'left-3' : 'right-3'}`}>
            {d < 0 ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
        </button>
    );

    return (
        <div role="region" aria-roledescription="carousel" aria-label={`${champName} skins`} onKeyDown={onKey} className="space-y-3">
            {/* stage: as wide as the column, never taller than ~60% of the window */}
            <div className="group relative mx-auto aspect-[1215/717] w-full max-w-[calc(min(60vh,560px)*1215/717)] select-none overflow-hidden rounded-2xl border border-fg/10 bg-black"
                 style={{ touchAction: 'pan-y' }} onPointerDown={onDown} onPointerUp={onUp} onPointerCancel={() => { start.current = null; }}>
                {under && <img src={under.splashUrl} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />}
                <img key={cur.num} src={cur.splashUrl} alt={label} draggable={false}
                     className={`absolute inset-0 h-full w-full object-cover ${under ? 'skin-in' : ''}`} />

                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />
                <span className="absolute right-3 top-3 rounded-full bg-black/50 px-2.5 py-1 text-xs font-semibold tabular-nums text-white/80 backdrop-blur-md">
                    {i + 1} / {n}
                </span>

                <div key={`t${cur.num}`} aria-live="polite" className={`absolute inset-x-0 bottom-0 space-y-1 p-4 sm:p-5 ${under ? 'skin-text-in' : ''}`}>
                    <p className="font-display text-xl font-bold leading-tight text-white sm:text-2xl">{label}</p>
                    <SkinMeta skin={cur} />
                </div>

                {n > 1 && <><Arrow d={-1} /><Arrow d={1} /></>}
            </div>

            {/* thumbnails */}
            {n > 1 && (
                <div ref={strip} className="no-scrollbar relative mx-auto flex w-fit max-w-full gap-2 overflow-x-auto px-6 py-1.5 [mask-image:linear-gradient(90deg,transparent,#000_24px,#000_calc(100%-24px),transparent)]">
                    {skins.map((s, k) => {
                        const r = RARITY[s.rarity];
                        const on = k === i;
                        const name = s.num === 0 ? `Default ${champName}` : s.name;
                        return (
                            <button key={s.num} ref={(el) => { thumbs.current[k] = el; }} type="button" onClick={() => show(k)}
                                    aria-label={name} aria-current={on} title={name}
                                    className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border outline-none transition-[opacity,scale,border-color] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] focus-visible:ring-2 focus-visible:ring-accent active:scale-[0.95] sm:h-16 sm:w-16 ${
                                        on ? 'border-accent opacity-100 shadow-[0_0_16px_-4px_var(--color-accent)]' : 'border-fg/10 opacity-55 hover:opacity-90'
                                    }`}>
                                <img src={tileUrl(s.splashUrl)} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover"
                                     onError={(e) => { if (!e.currentTarget.dataset.fb) { e.currentTarget.dataset.fb = 1; e.currentTarget.src = s.splashUrl; } }} />
                                {r && <span className="absolute bottom-1 right-1 grid h-4 w-4 place-items-center rounded bg-black/60"><Gem color={r.color} className="h-2 w-2" /></span>}
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
