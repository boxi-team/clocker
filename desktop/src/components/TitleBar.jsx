import { useEffect, useState } from 'react';
import { Minus, Square, Copy, X } from 'lucide-react';
import Logo from './Logo';

// The app's own title bar (the window has no Windows frame: electron/main.cjs, frame: false).
// The bar drags the window and a double-click maximizes it (app-region: drag); the buttons opt out of dragging.
// Height lives in --titlebar-h (index.css), which the rest of the layout offsets by.
const win = typeof window !== 'undefined' ? window.boxi?.window : undefined;

function WinButton({ label, onClick, danger = false, children }) {
    return (
        <button type="button" onClick={onClick} aria-label={label} title={label}
                style={{ WebkitAppRegion: 'no-drag' }}
                className={`grid h-full w-12 place-items-center text-fg/60 outline-none transition-colors duration-150 focus-visible:bg-fg/[0.1] focus-visible:text-fg ${
                    danger ? 'hover:bg-[#e5484d] hover:text-white active:bg-[#c93a3f]' : 'hover:bg-fg/[0.08] hover:text-fg active:bg-fg/[0.12]'
                }`}>
            {children}
        </button>
    );
}

export default function TitleBar() {
    const [maximized, setMaximized] = useState(() => win?.state().maximized ?? false);
    useEffect(() => win?.onMaximized(setMaximized), []);
    if (!win) return null;   // plain browser (vite preview): the browser draws its own frame

    return (
        <div style={{ WebkitAppRegion: 'drag' }}
             className="fixed inset-x-0 top-0 z-[80] flex h-(--titlebar-h) select-none items-center bg-ink/80 backdrop-blur-xl">
            <div className="pointer-events-none flex items-center gap-2 pl-4">
                <Logo className="h-5 w-5" />
                <span className="font-display text-[13px] font-bold tracking-tight text-fg/80">boxi<span className="text-accent">.gg</span></span>
            </div>
            <div className="ml-auto flex h-full">
                <WinButton label="Minimize" onClick={win.minimize}><Minus size={15} aria-hidden /></WinButton>
                <WinButton label={maximized ? 'Restore' : 'Maximize'} onClick={win.toggleMaximize}>
                    {maximized ? <Copy size={12} className="-scale-x-100" aria-hidden /> : <Square size={12} aria-hidden />}
                </WinButton>
                <WinButton label="Close" onClick={win.close} danger><X size={16} aria-hidden /></WinButton>
            </div>
        </div>
    );
}
