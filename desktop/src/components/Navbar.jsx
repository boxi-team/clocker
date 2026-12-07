import { useLayoutEffect, useEffect, useRef, useState } from 'react';
import { Home, Radio, ListOrdered, Trophy, User, Search, Settings as Gear } from 'lucide-react';
import Logo from './Logo';
import SearchSuggest from './SearchSuggest';
import { useAuth } from '../hooks/useAuth';

// Profile este ULTIMUL element din navbar, exact cum a cerut userul
const TABS = [
  ['home', 'Home', Home],
  ['live', 'Live Game', Radio],
  ['tiers', 'Tier Lists', ListOrdered],
  ['leaders', 'Leaderboards', Trophy],
  ['profile', 'Profile', User],
];

// ---- Tab indicator animation: square -> circle -> slides to the next tab -> unfolds ----
const DUR = 300;     // total ms
const RADIUS = 8;    // px, same as rounded-lg
const isTab = (id) => TABS.some(([t]) => t === id);
const frame = (r, o = {}) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.w}px`, height: `${r.h}px`, borderRadius: `${r.rad ?? RADIUS}px`, opacity: 1, ...o });
const dot = (r, o = {}) => frame({ left: r.left + r.w / 2 - r.h / 2, top: r.top, w: r.h, h: r.h, rad: r.h / 2 }, o);

// viewing: Riot ID of another player whose profile is open (null = own profile)
export default function Navbar({ page, onNavigate, onSearch, onSettings, viewing = null }) {
  const [q, setQ] = useState('');
  const navRef = useRef(null);
  const tabRefs = useRef({});
  const indRef = useRef(null);
  const shown = useRef(null);      // rect the indicator rests on (null = hidden)
  const anim = useRef(null);
  const lastPage = useRef(undefined);
  const [lit, setLit] = useState(isTab(page) ? page : null); // which tab looks selected (text/icon)

  const { user, activeSummoner } = useAuth();

  const rectOf = (id) => {
    const el = tabRefs.current[id];
    return el ? { left: el.offsetLeft, top: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight } : null;
  };
  const rest = (r) => {
    const s = indRef.current?.style;
    if (!s) return;
    shown.current = r;
    if (!r) { s.opacity = '0'; return; }
    Object.assign(s, { opacity: '1', left: `${r.left}px`, top: `${r.top}px`, width: `${r.w}px`, height: `${r.h}px`, borderRadius: `${RADIUS}px` });
  };

  useLayoutEffect(() => {
    const el = indRef.current;
    if (!el) return;
    const to = isTab(page) ? rectOf(page) : null;
    if (lastPage.current === undefined) { lastPage.current = page; rest(to); return; } // first paint: no animation
    if (lastPage.current === page) return;
    lastPage.current = page;

    // Start from where the indicator is right now (it may be mid-animation)
    let from = shown.current;
    if (anim.current) {
      const c = getComputedStyle(el);
      from = Number(c.opacity) > 0 ? { left: parseFloat(c.left), top: parseFloat(c.top), w: parseFloat(c.width), h: parseFloat(c.height), rad: parseFloat(c.borderTopLeftRadius) } : null;
      anim.current.cancel();
      anim.current = null;
    }

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || (!from && !to)) {
      rest(to); setLit(to ? page : null); return;
    }

    let kf;
    if (from && to) {
      kf = [
        { ...frame(from), offset: 0, easing: 'cubic-bezier(.5,0,.3,1)' },                  // 1. the square collapses...
        { ...dot(from), offset: 0.24, easing: 'cubic-bezier(.65,0,.35,1)' },                // ...into a circle
        { ...dot(to), offset: 0.68, easing: 'cubic-bezier(.2,.9,.25,1.15)' },               // 2. the circle travels to the new tab
        { ...frame(to), offset: 1 },                                                        // 3. and unfolds
      ];
    } else if (to) {
      kf = [{ ...dot(to, { opacity: 0 }), offset: 0 }, { ...dot(to), offset: 0.3, easing: 'cubic-bezier(.2,.9,.25,1.15)' }, { ...frame(to), offset: 1 }];
    } else {
      kf = [{ ...frame(from), offset: 0, easing: 'cubic-bezier(.5,0,.3,1)' }, { ...dot(from), offset: 0.5 }, { ...dot(from, { opacity: 0 }), offset: 1 }];
    }

    const a = el.animate(kf, { duration: DUR, fill: 'forwards' });
    anim.current = a;
    a.onfinish = () => { rest(to); a.cancel(); if (anim.current === a) anim.current = null; };

    setLit(null); // the old tab is deselected right away...
    const t = setTimeout(() => setLit(to ? page : null), DUR * 0.62); // ...the new one lights up when the circle arrives
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  // Keep the indicator glued to its tab when the layout changes (resize, fonts loading)
  useEffect(() => {
    const fit = () => { if (!anim.current && indRef.current) rest(isTab(page) ? rectOf(page) : null); };
    const ro = new ResizeObserver(fit);
    if (navRef.current) ro.observe(navRef.current);
    document.fonts?.ready.then(fit);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  // After picking a page or a player the navbar closes, even with the mouse still on it; it opens again once the
  // mouse leaves and comes back (or on the next key press, for keyboard users).
  const [shut, setShut] = useState(false);
  const pick = (fn) => (...args) => { setShut(true); fn?.(...args); };

  const searchRegion = activeSummoner?.region || 'EUW';
  // blur: the sidebar stays open while the search box has focus, so let it slide away after a search
  const submit = (e) => { e.preventDefault(); if (q.trim()) { setShut(true); onSearch(q.trim(), searchRegion); setQ(''); document.activeElement?.blur(); } };

  return (
      // Desktop app: floating icon rail on the left (no divider). Closed it shows only the icons (w-16); it opens to
      // w-60 over the page on hover, on keyboard focus and while typing in the search box. Labels fade in as it opens.
      <>
      <header onMouseLeave={() => setShut(false)} onKeyDown={() => setShut(false)}
              className={`peer group fixed bottom-3 left-3 top-[calc(var(--titlebar-h)+0.75rem)] z-50 w-16 overflow-hidden rounded-2xl bg-ink/70 shadow-[0_16px_48px_-12px_rgba(0,0,0,.7),inset_0_1px_0_rgba(255,255,255,.06)] ring-1 ring-fg/[0.06] backdrop-blur-xl transition-[width] duration-200 ease-snap hover:w-60 has-[:focus-visible]:w-60 has-[input:focus]:w-60 ${shut ? 'w-16! [&_.nav-lbl]:opacity-0!' : ''}`}>
        <div className="flex h-full w-full flex-col gap-4 px-1.5 py-3">
          {/* Logo */}
          <button
              onClick={pick(() => onNavigate('home'))}
              style={{ cursor: 'pointer' }}
              className="flex items-center gap-2.5 whitespace-nowrap rounded-lg px-2 font-display text-lg font-bold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <Logo className="h-9 w-9 shrink-0" />
            <span style={{ cursor: 'pointer' }} className="nav-lbl whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 group-has-[input:focus]:opacity-100">boxi<span className="text-accent-shine">.gg</span></span>
          </button>

          {/* Search bar */}
          <form onSubmit={submit} role="search"
                className="relative mx-1 flex items-center gap-2 overflow-hidden rounded-lg border border-fg/[0.08] bg-fg/[0.04] px-[14px] py-2.5 transition focus-within:border-accent/50 focus-within:bg-fg/[0.06]">
            <Search size={14} className="shrink-0 text-fg/50" aria-hidden />
            <label htmlFor="nav-search" className="sr-only">Search Riot ID</label>
            <SearchSuggest id="nav-search" value={q} onChange={setQ} region={searchRegion}
                           onPickPlayer={(id, region) => { setShut(true); onSearch(id, region); setQ(''); document.activeElement?.blur(); }}
                           placeholder="Search Riot ID"
                           className="w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-fg/35 nav-lbl whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 group-has-[input:focus]:opacity-100" />
            <kbd className="shrink-0 nav-lbl whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 group-has-[input:focus]:opacity-100 rounded border border-fg/10 px-1.5 font-sans text-[10px] text-fg/35">{searchRegion}</kbd>
          </form>

          {/* Navigation: Home, Live Game, Tier Lists, Leaderboards, and PROFILE as the last item */}
          <nav ref={navRef} aria-label="Main" className="relative flex flex-col gap-1 p-1">
            <span ref={indRef} aria-hidden className="pointer-events-none absolute opacity-0 bg-fg/[0.1] shadow-[inset_0_1px_0_rgba(255,255,255,.08)]" />
            {TABS.map(([id, label, Icon]) => {
              const active = page === id;
              const on = lit === id;
              // If logged in and on profile tab, display summoner name or custom badge
              const tabLabel = id !== 'profile' ? label
                  : viewing ? viewing.split('#')[0]
                  : activeSummoner?.rawName || user?.displayName || label;

              return (
                  <button key={id} ref={(el) => { tabRefs.current[id] = el; }} onClick={pick(() => onNavigate(id))} aria-current={active ? 'page' : undefined}
                          className={`relative z-10 flex min-w-0 items-center gap-3 overflow-hidden whitespace-nowrap rounded-lg px-[13.5px] py-2.5 text-left text-sm font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-accent/60 ${on ? 'text-fg' : 'text-fg/55 hover:bg-fg/[0.05] hover:text-fg/90'}`}>
                    <Icon size={17} className={`shrink-0 ${on ? 'text-accent' : ''}`} aria-hidden />
                    {/* key: a new name remounts the span, so it plays the rise animation */}
                    <span key={tabLabel} className={`truncate nav-lbl whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 group-has-[input:focus]:opacity-100 ${id === 'profile' ? 'animate-rise' : ''}`}>{tabLabel}</span>
                  </button>
              );
            })}
          </nav>
          <button type="button" onClick={pick(onSettings)} aria-label="Settings"
                  className="mx-1 mt-auto flex items-center gap-3 overflow-hidden whitespace-nowrap rounded-lg px-[13.5px] py-2.5 text-sm font-medium text-fg/55 outline-none transition hover:bg-fg/[0.05] hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/60">
            <Gear size={17} className="shrink-0" aria-hidden /><span className="nav-lbl whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 group-has-[input:focus]:opacity-100">Settings</span>
          </button>
        </div>
      </header>
      {/* Light blur over the page that fades in while the navbar is open. It never takes the pointer. */}
      <div aria-hidden
           className={`pointer-events-none fixed inset-0 z-40 bg-black/10 opacity-0 backdrop-blur-[3px] transition-opacity duration-300 ease-out peer-hover:opacity-100 peer-has-[:focus-visible]:opacity-100 peer-has-[input:focus]:opacity-100 motion-reduce:transition-none ${shut ? 'opacity-0!' : ''}`} />
      </>
  );
}
