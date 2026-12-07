import { useCallback, useEffect, useState } from 'react';

// Shared pieces of the skin viewer (SkinAccordion.jsx): rarity look, price line, art URLs and the selected-skin state.

// Skin rarity as the client shows it (backend: SkinShop, from Meraki). NoRarity = no gem.
export const RARITY = {
    Epic:         { label: 'Epic',         color: '#3fb6e8' },
    Legendary:    { label: 'Legendary',    color: '#e8473c' },
    Mythic:       { label: 'Mythic',       color: '#c66ff0' },
    Ultimate:     { label: 'Ultimate',     color: '#f2a43a' },
    Transcendent: { label: 'Transcendent', color: '#a99bff' },
    Exalted:      { label: 'Exalted',      color: '#ff7ab8' },
};
// Skins that can't be bought from the store right now
const NOT_IN_STORE = { Legacy: 'Legacy', Limited: 'Limited', Rare: 'Rare' };

export const loadingUrl = (s) => s.splashUrl.replace('/splash/', '/loading/');  // tall loading-screen art
export const skinLabel = (s, champName) => (s.num === 0 ? `Default ${champName}` : s.name);
export const rarityColor = (s) => RARITY[s.rarity]?.color;

// Strong ease-in-out (Emil Kowalski) for things moving on screen
export const EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)';

// Rarity gem: a small rotated square in the rarity colour
export const Gem = ({ color, className = 'h-2.5 w-2.5' }) => (
    <span aria-hidden className={`inline-block shrink-0 rotate-45 rounded-[2px] ${className}`}
          style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
);

// Rarity · price · store status. The default skin comes with the champion: RP and Blue Essence.
// A skin without an RP price (Prestige, Mythic, event) shows "Special".
export function SkinMeta({ skin, className = '' }) {
    const r = RARITY[skin.rarity];
    const status = NOT_IN_STORE[skin.availability];
    const items = [];
    if (r) items.push(<span key="r" className="inline-flex items-center gap-1.5 font-semibold" style={{ color: r.color }}><Gem color={r.color} />{r.label}</span>);
    if (skin.cost != null) items.push(<span key="rp" className="font-semibold tabular-nums text-amber-300">{skin.cost.toLocaleString()} RP</span>);
    else if (skin.rarity && skin.num !== 0) items.push(<span key="sp" className="font-semibold text-amber-300">Special</span>);
    if (skin.blueEssence != null) items.push(<span key="be" className="font-semibold tabular-nums text-[#7fd3f7]">{skin.blueEssence.toLocaleString()} BE</span>);
    if (status) items.push(<span key="st" className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white/75">{status}</span>);
    if (!items.length) return null;
    return <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-sm ${className}`}>{items}</div>;
}

// Selected skin + the previous one (for the crossfades). Arrow keys step; the neighbours' splash is preloaded.
export function useSkinIndex(skins) {
    const n = skins?.length ?? 0;
    const [s, setS] = useState({ i: 0, prev: null });
    const go = useCallback((d) => setS((p) => (n ? { i: (((p.i + d) % n) + n) % n, prev: p.i } : p)), [n]);
    const show = useCallback((k) => setS((p) => (k === p.i ? p : { i: k, prev: p.i })), []);
    useEffect(() => { setS({ i: 0, prev: null }); }, [skins]);
    useEffect(() => {
        if (n < 2) return;
        [skins[(s.i + 1) % n], skins[(s.i - 1 + n) % n]].forEach((k) => { new Image().src = k.splashUrl; });
    }, [s.i, n, skins]);
    const onKey = (e) => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
        if (e.key === 'ArrowRight') { e.preventDefault(); go(1); }
    };
    return { n, ...s, go, show, onKey };
}
