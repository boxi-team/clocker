import { useState } from 'react';
import { EASE_IN_OUT, Gem, SkinMeta, loadingUrl, rarityColor, skinLabel, useSkinIndex } from './shared';

// Variant 1: accordion of portraits. Every skin is a vertical slice of its loading-screen art; the selected one
// opens wide on its splash, with name, rarity and price. Hovering a slice widens it a little.
// Behind it all, a huge blurred copy of the selected splash lights the section in the skin's colours (ambient light).
export default function SkinAccordion({ skins, champName }) {
    const { n, i, prev, show, onKey } = useSkinIndex(skins);
    const [hot, setHot] = useState(null);
    if (!n) return null;

    return (
        <div className="relative isolate">
        {/* ambient light: the same art, blurred and enlarged behind the row; it crossfades when the skin changes */}
        <div aria-hidden className="pointer-events-none absolute -inset-x-[6%] -inset-y-[16%] -z-10 opacity-70 blur-[80px] saturate-150 [:root[data-theme^=light]_&]:opacity-45">
            {prev != null && skins[prev] && <img src={skins[prev].splashUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />}
            <img key={skins[i].num} src={skins[i].splashUrl} alt="" className={`absolute inset-0 h-full w-full object-cover ${prev != null ? 'skin-glow-in' : ''}`} />
        </div>
        <div role="region" aria-roledescription="carousel" aria-label={`${champName} skins`} onKeyDown={onKey}
             className="flex h-[clamp(320px,58vh,540px)] gap-1.5 overflow-hidden rounded-2xl shadow-[0_30px_80px_-30px_rgba(0,0,0,0.7)]">
            {skins.map((s, k) => {
                const on = k === i;
                const c = rarityColor(s);
                const label = skinLabel(s, champName);
                return (
                    <button key={s.num} type="button" onClick={() => show(k)} aria-label={label} aria-current={on}
                            onMouseEnter={() => setHot(k)} onMouseLeave={() => setHot(null)}
                            className="group/slice relative min-w-0 overflow-hidden rounded-xl bg-black outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
                            // open: a fixed share of the row (enough for the splash); slices share the rest
                            style={{ flex: on ? '0 0 min(68%, 960px)' : `${hot === k ? 2.2 : 1} 1 0%`, transition: `flex 560ms ${EASE_IN_OUT}` }}>
                        {/* slice: tall loading art; open: wide splash. Both stay mounted and crossfade. */}
                        <img src={loadingUrl(s)} alt="" loading="lazy" draggable={false}
                             className="absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-300"
                             style={{ opacity: on ? 0 : 1 }} />
                        <img src={s.splashUrl} alt="" loading={Math.abs(k - i) <= 1 ? 'eager' : 'lazy'} draggable={false}
                             className="absolute inset-0 h-full w-full object-cover transition-[opacity,scale] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)]"
                             style={{ opacity: on ? 1 : 0, scale: on ? 1 : 1.08 }} />
                        <span className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent transition-opacity duration-300"
                              style={{ opacity: on ? 1 : 0.55 }} />
                        {!on && <span className="absolute inset-0 bg-black/35 transition-opacity duration-200 group-hover/slice:opacity-0" />}
                        {c && <span className="absolute inset-x-0 top-0 h-0.5" style={{ background: c, boxShadow: `0 0 12px ${c}` }} />}

                        {on ? (
                            <span key={s.num} className="skin-text-in absolute inset-x-0 bottom-0 block space-y-1 p-5 text-left">
                                <span className="block font-display text-2xl font-bold leading-tight text-white">{label}</span>
                                <SkinMeta skin={s} />
                            </span>
                        ) : (
                            c && <span className="absolute bottom-3 left-1/2 -translate-x-1/2"><Gem color={c} /></span>
                        )}
                    </button>
                );
            })}
        </div>
        </div>
    );
}
