// Win chance of the game running on this PC (electron/winchance). Renders nothing outside a game or in a browser.
import { useEffect, useState } from 'react';
import { Glass } from './ui';

const api = window.boxi?.winChance;

const signed = (n) => `${n > 0 ? '+' : ''}${n.toLocaleString('en-US')}`;

function Fact({ label, value, lead }) {
    const color = lead > 0 ? 'text-win' : lead < 0 ? 'text-loss' : 'text-fg';
    return (
        <div>
            <dt className="text-xs text-fg/45">{label}</dt>
            <dd className={`font-display text-lg font-bold tabular-nums ${color}`}>{value}</dd>
        </div>
    );
}

export default function WinChance() {
    const [game, setGame] = useState(() => api?.get() ?? null);
    useEffect(() => api?.onUpdate(setGame), []);
    if (!game) return null;

    const us = Math.round(game.chance * 100);
    const [ourDragons, theirDragons] = game.dragons;
    return (
        <Glass className="mx-auto mb-8 max-w-2xl p-5">
            <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-lg font-bold text-fg">
                    {game.spectating ? 'Blue side win chance' : 'Your team’s win chance'}
                </h2>
                <span className="text-xs text-fg/45">minute {game.minute}</span>
            </div>

            <div className="mt-2 flex items-end justify-between font-display font-bold tabular-nums">
                <span className="text-4xl text-win">{us}%</span>
                <span className="text-xl text-loss">{100 - us}%</span>
            </div>
            <div role="meter" aria-label="Win chance" aria-valuenow={us} aria-valuemin={0} aria-valuemax={100}
                 className="mt-1.5 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
                <div className="bg-win transition-[width] duration-700" style={{ width: `${us}%` }} />
                <div className="flex-1 bg-loss" />
            </div>

            <dl className="mt-4 grid grid-cols-4 gap-3">
                <Fact label="Item gold" value={signed(game.itemGold)} lead={game.itemGold} />
                <Fact label="Kills" value={signed(game.kills)} lead={game.kills} />
                <Fact label="Towers" value={signed(game.towers)} lead={game.towers} />
                <Fact label="Dragons" value={`${ourDragons} : ${theirDragons}`} lead={ourDragons - theirDragons} />
            </dl>

            <p className="mt-4 text-xs leading-relaxed text-fg/45">
                An estimate from the state of the game: items, levels, kills, towers and objectives. Champion picks and
                players are not taken into account.
            </p>
        </Glass>
    );
}
