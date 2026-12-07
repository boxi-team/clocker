// Shared by the Live Game page and the lazy 3D map (kept out of RiftScene so the page does not pull three.js).

// Stable key for one player, used by the team lists and the 3D markers so hover syncs both ways.
export const playerKey = (side, p, i) => `${side}-${i}-${p?.name ?? ''}-${p?.champ ?? ''}`;

// Is this the player the user searched for ("Name" or "Name#TAG", any case)?
export function isSearchedPlayer(p, query) {
    if (!p) return false;
    if (p.isYou) return true;
    if (!query) return false;
    const q = query.toLowerCase().trim();
    const name = (p.name || '').toLowerCase().trim();
    return name === q.split('#')[0].trim() || `${name}#${(p.tag || '').toLowerCase()}` === q;
}

// Map image of Summoner's Rift; used when the patch assets could not load.
export const RIFT_MAP_FALLBACK = 'https://ddragon.leagueoflegends.com/cdn/15.23.1/img/map/map11.png';
