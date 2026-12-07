import { useEffect, useRef, useState } from 'react';
import { X, Palette, Gamepad2, UserRound, Gauge, Monitor } from 'lucide-react';
import RegionSelect from './RegionSelect';
import { SEARCH_REGIONS } from '../lib/constants';
import { useAuth } from '../hooks/useAuth';
import { authService } from '../services/authService';

// Theme files in src/themes (data-theme = file name); index.html applies the saved one on load.
// Swatch per theme: [page background, highlight], copied from its file, so the picker shows the theme before you pick it.
const SWATCH = {
    dark: ['#07080c', '#5ee1ff'], 'dark-ember': ['#0d0907', '#ff8a4c'], 'dark-jade': ['#050d0b', '#3ddc97'], 'dark-obsidian': ['#09090b', '#e8c26a'],
    'light-rose': ['#fff6f8', '#e11d48'], 'light-royal': ['#fdfcff', '#6d28d9'], 'light-blue': ['#f8fbff', '#0284c7'], 'light-teal': ['#f7fcfb', '#0f766e'],
};
const THEMES = [['dark', 'Dark'], ['dark-ember', 'Ember'], ['dark-jade', 'Jade'], ['dark-obsidian', 'Obsidian'], ['light-rose', 'Rose'], ['light-royal', 'Royal'], ['light-blue', 'Blue'], ['light-teal', 'Teal']];
const REGION_LIST = Object.keys(SEARCH_REGIONS);

const save = (key, value) => { try { localStorage.setItem(key, value); } catch { /* setting just won't persist */ } };

function Section({ icon: Icon, title, children }) {
    return (
        <section className="border-t border-fg/[0.08] py-5 first:border-t-0 first:pt-0">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-fg"><Icon size={15} className="text-accent" aria-hidden />{title}</h3>
            {children}
        </section>
    );
}

function RiotAccount() {
    const { user, activeSummoner, linkRiotAccount } = useAuth();
    const [riotId, setRiotId] = useState(activeSummoner?.name ?? '');
    const [region, setRegion] = useState(activeSummoner?.region ?? 'EUW');
    const [msg, setMsg] = useState(null); // { ok, text }

    const submit = async (e) => {
        e.preventDefault();
        setMsg(null);
        try {
            // Logged in: also link it to the boxi.gg account on the server (that saves it on disk too).
            if (user) await linkRiotAccount({ riotId: riotId.trim(), region });
            else await authService.setActiveSummoner(authService.riotAccountOf(riotId.trim(), region));
            setMsg({ ok: true, text: 'Saved on this PC.' });
        } catch (err) {
            setMsg({ ok: false, text: err.message || 'Could not save the Riot account.' });
        }
    };
    const remove = async () => {
        await authService.setActiveSummoner(null);
        setRiotId('');
        setMsg({ ok: true, text: 'Removed from this PC.' });
    };

    return (
        <form onSubmit={submit} className="space-y-3">
            <p className="text-xs text-fg/55">Saved on this PC, so the app opens your profile and live game without logging in.</p>
            <div className="flex items-center gap-2 rounded-xl border border-fg/10 bg-fg/[0.05] p-2 pl-3">
                <input value={riotId} onChange={(e) => setRiotId(e.target.value)} placeholder="e.g. Caps#EUW"
                       aria-label="Riot ID (Game Name#TAG)"
                       className="w-full bg-transparent text-sm text-fg outline-none placeholder:text-fg/30" />
                <RegionSelect value={region} onChange={setRegion} options={REGION_LIST} />
            </div>
            <div className="flex items-center justify-between gap-3">
                <span role="status" className={`text-xs ${msg?.ok ? 'text-win' : 'text-loss'}`}>{msg?.text}</span>
                <div className="flex shrink-0 gap-2">
                    {activeSummoner && (
                        <button type="button" onClick={remove} className="rounded-lg px-3 py-1.5 text-xs text-fg/55 hover:text-fg">Remove</button>
                    )}
                    <button type="submit" className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-ink hover:bg-fg">Save</button>
                </div>
            </div>
        </form>
    );
}

function Account({ onLogin }) {
    const { user, logout } = useAuth();
    if (!user) {
        return (
            <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-fg/55">Optional. Log in to keep your Riot account on every device.</p>
                <button type="button" onClick={onLogin} className="shrink-0 rounded-lg border border-fg/10 bg-fg/[0.05] px-3 py-1.5 text-xs font-semibold text-fg hover:bg-fg/[0.1]">Log in</button>
            </div>
        );
    }
    return (
        <div className="flex items-center justify-between gap-3">
            <p className="truncate text-xs text-fg/70">Signed in as <span className="font-semibold text-fg">{user.displayName || user.email}</span></p>
            <button type="button" onClick={logout} className="shrink-0 rounded-lg border border-loss/30 px-3 py-1.5 text-xs font-semibold text-loss hover:bg-loss/10">Log out</button>
        </div>
    );
}

function Theme() {
    const [theme, setTheme] = useState(document.documentElement.dataset.theme || 'dark');
    const pick = (id) => { document.documentElement.dataset.theme = id; save('theme', id); setTheme(id); };
    return (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Theme">
            {THEMES.map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={theme === id} onClick={() => pick(id)}
                        className={`flex items-center gap-2 rounded-lg border py-1.5 pl-1.5 pr-3 text-xs font-medium outline-none transition-[color,background-color,border-color,scale] duration-150 ease-snap focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97] ${theme === id ? 'border-accent/60 bg-accent/15 text-fg' : 'border-fg/10 bg-fg/[0.04] text-fg/60 hover:text-fg'}`}>
                    <span aria-hidden className="relative h-5 w-5 shrink-0 overflow-hidden rounded-md ring-1 ring-fg/15" style={{ background: SWATCH[id]?.[0] }}>
                        <span className="absolute bottom-0.5 right-0.5 h-2.5 w-2.5 rounded-full" style={{ background: SWATCH[id]?.[1] }} />
                    </span>
                    {label}
                </button>
            ))}
        </div>
    );
}

// Window size and scale (electron/main.cjs keeps them in window.json). Scale = how big everything in the app is,
// like the Windows display scaling setting but for this app only.
const SIZES = [[1280, 720], [1366, 768], [1440, 900], [1600, 900], [1920, 1080]];
const chip = (on) => `rounded-lg border px-3 py-1.5 text-xs font-medium tabular-nums outline-none transition-[color,background-color,border-color,scale] duration-150 ease-snap focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97] ${
    on ? 'border-accent/60 bg-accent/15 text-fg' : 'border-fg/10 bg-fg/[0.04] text-fg/60 hover:text-fg'}`;

function WindowPrefs() {
    const api = window.boxi?.window;
    const [st, setSt] = useState(() => api?.state());
    const [err, setErr] = useState('');
    if (!api || !st) return <p className="text-xs text-fg/55">Only in the desktop app.</p>;
    const run = async (p) => { setErr(''); try { await p; } catch { setErr('Could not change the window.'); } setSt(api.state()); };
    return (
        <div className="space-y-4">
            <div>
                <p className="mb-2 flex items-baseline justify-between text-xs text-fg/70">
                    <span>Window size</span>
                    <span className="tabular-nums text-fg/50">{st.maximized ? 'Maximized' : `Now ${st.width} × ${st.height}`}</span>
                </p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Window size">
                    {SIZES.map(([w, h]) => (
                        <button key={w + 'x' + h} type="button" onClick={() => run(api.setSize(w, h))}
                                aria-pressed={!st.maximized && st.width === w && st.height === h}
                                className={chip(!st.maximized && st.width === w && st.height === h)}>{w} × {h}</button>
                    ))}
                    <button type="button" onClick={() => { api.toggleMaximize(); setTimeout(() => setSt(api.state()), 150); }}
                            aria-pressed={st.maximized} className={chip(st.maximized)}>Maximized</button>
                </div>
            </div>
            <div>
                <p className="mb-2 text-xs text-fg/70">Scale<span className="block text-fg/45">How big text and everything else is in the app.</span></p>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Scale">
                    {st.scales.map((s) => (
                        <button key={s} type="button" role="radio" aria-checked={st.scale === s} onClick={() => run(api.setScale(s))}
                                className={chip(st.scale === s)}>{Math.round(s * 100)}%</button>
                    ))}
                </div>
            </div>
            {err && <p role="alert" className="text-xs text-loss">{err}</p>}
        </div>
    );
}

// Optimized mode: no animations, no blur (index.css, html[data-perf="lite"]). Helps on weak PCs and next to the game.
function Performance() {
    const [lite, setLite] = useState(document.documentElement.dataset.perf === 'lite');
    const toggle = () => {
        const next = !lite;
        if (next) document.documentElement.dataset.perf = 'lite'; else delete document.documentElement.dataset.perf;
        save('perf', next ? 'lite' : '');
        setLite(next);
    };
    return (
        <label className="flex cursor-pointer items-center justify-between gap-3">
            <span className="text-xs text-fg/70">Optimized mode<span className="block text-fg/45">Turns off animations and blur effects.</span></span>
            <input type="checkbox" checked={lite} onChange={toggle} className="h-4 w-4 accent-[var(--color-accent)]" />
        </label>
    );
}

/** Settings as a window over the app. Esc, the X or a click outside closes it. */
export default function Settings({ onClose, onNavigate }) {
    const panel = useRef(null);
    useEffect(() => {
        const key = (e) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('keydown', key);
        panel.current?.focus();
        return () => window.removeEventListener('keydown', key);
    }, [onClose]);

    return (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-black/65 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div className="animate-rise max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-fg/[0.1] bg-ink/95 p-6 shadow-[0_24px_60px_-12px_rgba(0,0,0,.7)]">
                <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="settings-title" className="outline-none">
                    <div className="mb-5 flex items-center justify-between">
                        <h2 id="settings-title" className="font-display text-xl font-bold">Settings</h2>
                        <button type="button" onClick={onClose} aria-label="Close settings" className="grid h-8 w-8 place-items-center rounded-lg text-fg/55 hover:bg-fg/[0.08] hover:text-fg">
                            <X size={16} aria-hidden />
                        </button>
                    </div>
                    <Section icon={Gamepad2} title="Riot account"><RiotAccount /></Section>
                    <Section icon={UserRound} title="boxi.gg account"><Account onLogin={() => { onClose(); onNavigate('login'); }} /></Section>
                    <Section icon={Palette} title="Theme"><Theme /></Section>
                    <Section icon={Monitor} title="Window"><WindowPrefs /></Section>
                    <Section icon={Gauge} title="Performance"><Performance /></Section>
                </div>
            </div>
        </div>
    );
}
