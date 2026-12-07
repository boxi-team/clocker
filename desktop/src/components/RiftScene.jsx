import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { CameraControls, Sparkles, Stars } from '@react-three/drei';
import * as THREE from 'three';
import { Tile, RankCrest } from './ui';
import { champIcon } from '../services/riotService';
import { playerKey } from '../lib/rift';
import { pitStates, stateLabel } from '../lib/objectives';
import { OBJECTIVE_ICONS } from './ObjectiveTimers';

// 3D Summoner's Rift for the Live Game page: the map on a tilted plane, one marker per player at the
// spot of their role in early laning. Lazy-loaded (React.lazy) so three.js never reaches other pages.
// The champion icons are plain DOM on top of the canvas, moved every frame to the projected marker
// position (one React root, no portals), so they stay crisp, clickable and keyboard reachable.

const SIZE = 10;                  // map plane: SIZE x SIZE world units, centred on the origin
const ROLE_ORDER = ['top', 'jungle', 'mid', 'adc', 'support'];

// Early-laning spot per role, as map fractions (u: left -> right, v: bottom -> top; blue base bottom-left).
const SPOTS = {
    blue: { top: [0.12, 0.66], jungle: [0.28, 0.45], mid: [0.43, 0.43], adc: [0.62, 0.075], support: [0.69, 0.075] },
    red: { top: [0.33, 0.88], jungle: [0.72, 0.55], mid: [0.57, 0.57], adc: [0.92, 0.38], support: [0.92, 0.31] },
};
const toWorld = ([u, v]) => [(u - 0.5) * SIZE, 0, -(v - 0.5) * SIZE];

// Game coordinates (0..14870 on both axes, blue base bottom-left) to map fractions.
const MAP_UNITS = 14870;
const g = (x, y) => [x / MAP_UNITS, y / MAP_UNITS];

// Structures at their in-game spots: outer, inner, inhibitor turret per lane (top, mid, bot), then the two nexus turrets.
const TURRETS = {
    blue: [[981, 10441], [1512, 6699], [1169, 4287], [5846, 6396], [5048, 4812], [3651, 3696],
        [10504, 1029], [6919, 1483], [4281, 1253], [1748, 2270], [2177, 1807]].map(([x, y]) => g(x, y)),
    red: [[4318, 13875], [7943, 13411], [10481, 13650], [8955, 8510], [9767, 10113], [11134, 11207],
        [13866, 4505], [13327, 8226], [13624, 10572], [12611, 13084], [13052, 12612]].map(([x, y]) => g(x, y)),
};
const INHIBITORS = {
    blue: [[1171, 3571], [3203, 3208], [3452, 1236]].map(([x, y]) => g(x, y)),
    red: [[11261, 13676], [11598, 11667], [13604, 11316]].map(([x, y]) => g(x, y)),
};
// Neutral objective pits in the river (Baron pit also hosts Voidgrubs and Rift Herald).
const PITS = {
    dragon: g(9866, 4414), top: g(5007, 10471),
    scuttleTop: g(4400, 9600), scuttleBot: g(10500, 5170),
};
const PIT_HEX = { dragon: '#ff8a3d', baron: '#b76bff', herald: '#b76bff', grubs: '#b76bff', scuttle: '#4fe0c0' };

// Camera presets: [position, target].
const VIEWS = {
    overview: [[0, 12.5, 10.5], [0, 0, 0.2]],
    blue: [[-8.5, 9, 8.5], [0.3, 0, -0.3]],
    red: [[8.5, 9, -8.5], [-0.3, 0, 0.3]],
};

const TEAM_HEX = { blue: '#5aa9ff', red: '#ff5d73' };   // --color-win / --color-loss of the dark theme

// Featured games carry no role: fall back to list order (Riot lists top..support for most games).
const roleOf = (p, i) => (ROLE_ORDER.includes(p.role) ? p.role : ROLE_ORDER[i] ?? 'mid');

function riftPlayers(match) {
    const out = [];
    for (const [side, team] of [['blue', match?.blueTeam], ['red', match?.redTeam]]) {
        (team?.players ?? []).forEach((p, i) => out.push({ key: playerKey(side, p, i), side, role: roleOf(p, i), p }));
    }
    return out;
}

const hasWebGL = () => {
    try {
        const c = document.createElement('canvas');
        return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
    } catch {
        return false;
    }
};

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const flatHeight = () => 0;

// ---- Terrain -------------------------------------------------------------------------------------
// The Riot map image is read as a height map: dark walls become forested ridges, the tan lanes stay
// at ground level, the blue river is carved below a water plane and the grey bases sit on a plateau.
const GRID = 256;   // samples per side read from the image
const SEG = 220;    // terrain mesh segments per side

const COLORS = {
    lane: new THREE.Color('#8f8160'), wall: new THREE.Color('#13291d'), wallTop: new THREE.Color('#24472f'),
    river: new THREE.Color('#0d3a55'), stone: new THREE.Color('#5a6b7e'), rim: new THREE.Color('#1a2029'),
    blueBase: new THREE.Color('#41639a'), redBase: new THREE.Color('#8a4a5c'),
};

// Small deterministic RNG so the forest is the same on every load.
function rng(seed) {
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const ripple = (u, v) => 0.5 + 0.25 * Math.sin(u * 41 + v * 7) * Math.sin(v * 37 - u * 5) + 0.25 * Math.sin(u * 97 + v * 83);

// Separable box blur of a GRID x GRID layer.
function blur(a, passes = 2, r = 2) {
    let src = a;
    const tmp = new Float32Array(a.length);
    for (let p = 0; p < passes; p++) {
        for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
            let s = 0, n = 0;
            for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < GRID) { s += src[y * GRID + xx]; n++; } }
            tmp[y * GRID + x] = s / n;
        }
        const out = new Float32Array(a.length);
        for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
            let s = 0, n = 0;
            for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < GRID) { s += tmp[yy * GRID + x]; n++; } }
            out[y * GRID + x] = s / n;
        }
        src = out;
    }
    return src;
}

// Bilinear sample of a GRID x GRID layer at map fraction (u right, v up).
function sample(layer, u, v) {
    const x = THREE.MathUtils.clamp(u, 0, 1) * (GRID - 1), y = THREE.MathUtils.clamp(1 - v, 0, 1) * (GRID - 1);
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, GRID - 1), y1 = Math.min(y0 + 1, GRID - 1);
    const fx = x - x0, fy = y - y0;
    const a = layer[y0 * GRID + x0] * (1 - fx) + layer[y0 * GRID + x1] * fx;
    const b = layer[y1 * GRID + x0] * (1 - fx) + layer[y1 * GRID + x1] * fx;
    return a * (1 - fy) + b * fy;
}

// The walls round the edge of the map are kept low (35% of the inner jungle walls), so the lanes stay in view.
const outerScale = (u, v) => 1 - 0.65 * THREE.MathUtils.smoothstep(Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)), 0.41, 0.47);

function buildRift(data) {
    const n = GRID * GRID;
    const wall = new Float32Array(n), river = new Float32Array(n), base = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const r = data[i * 4] / 255, g = data[i * 4 + 1] / 255, b = data[i * 4 + 2] / 255;
        const lum = 0.3 * r + 0.59 * g + 0.11 * b;
        const cu = (i % GRID) / GRID, cv = 1 - Math.floor(i / GRID) / GRID;
        if (b > 0.5 && b - r > 0.3 && cu + cv > 0.35 && cu + cv < 1.65) river[i] = 1;   // not the blue nexus disc
        else if (lum < 0.17) wall[i] = 1;
        else if (b > r) base[i] = 1;
    }
    // light blur, then sharpen the walls back so ridges keep steep sides
    const W = blur(wall, 2, 1).map((w) => THREE.MathUtils.smoothstep(w, 0.15, 0.7)), R = blur(river, 2, 2), B = blur(base, 2, 2);
    const height = (u, v) => {
        const w = sample(W, u, v), edge = Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5));
        const rim = THREE.MathUtils.smoothstep(edge, 0.46, 0.5) * 0.08;   // thin lip round the map
        return w * ((0.42 + 0.22 * ripple(u, v)) * outerScale(u, v) + rim) + sample(B, u, v) * 0.14 - sample(R, u, v) * 0.3;
    };

    const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color(), wc = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
        const u = pos.getX(i) / SIZE + 0.5, v = pos.getY(i) / SIZE + 0.5;
        const border = u <= 0.001 || u >= 0.999 || v <= 0.001 || v >= 0.999;
        pos.setZ(i, border ? -0.55 : height(u, v));
        const w = sample(W, u, v), rv = sample(R, u, v), bs = sample(B, u, v);
        c.copy(COLORS.lane).lerp(u + v < 1 ? COLORS.blueBase : COLORS.redBase, bs * 0.35).lerp(COLORS.stone, bs * 0.55);
        c.lerp(COLORS.river, rv);
        c.lerp(wc.copy(COLORS.wall).lerp(COLORS.wallTop, ripple(u * 3, v * 3)), w);
        if (border) c.copy(COLORS.rim);
        c.toArray(col, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();

    // Trees on the walls: [u, v, scale, shade]
    const rand = rng(11), trees = [];
    for (let k = 0; k < 12000 && trees.length < 2200; k++) {
        const u = 0.02 + rand() * 0.96, v = 0.02 + rand() * 0.96;
        if (sample(W, u, v) > 0.9) trees.push([u, v, (0.45 + rand() * 0.6) * outerScale(u, v), rand()]);
    }
    return { geo, height, trees };
}

// Reads the map image into a terrain: null while loading, false when it cannot be read (offline, no CORS).
function useRift(url) {
    const [rift, setRift] = useState(null);
    useEffect(() => {
        let alive = true;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            if (!alive) return;
            try {
                const cv = document.createElement('canvas');
                cv.width = cv.height = GRID;
                const ctx = cv.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, GRID, GRID);
                setRift(buildRift(ctx.getImageData(0, 0, GRID, GRID).data));
            } catch (e) { console.warn('Rift terrain unavailable:', e); setRift(false); }
        };
        img.onerror = () => alive && setRift(false);
        img.src = url;
        return () => { alive = false; };
    }, [url]);
    return rift;
}

function Terrain({ rift }) {
    if (!rift) {
        return (
            <group>
                <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
                    <planeGeometry args={[SIZE, SIZE]} />
                    <meshStandardMaterial color="#121826" roughness={1} />
                </mesh>
                <gridHelper args={[SIZE, 20, '#2a3346', '#1a2131']} position={[0, 0.01, 0]} />
            </group>
        );
    }
    return (
        <group>
            <mesh geometry={rift.geo} rotation={[-Math.PI / 2, 0, 0]} receiveShadow castShadow>
                <meshStandardMaterial vertexColors roughness={0.92} metalness={0.02} />
            </mesh>
            {/* Plinth under the terrain: the map reads as a carved block */}
            <mesh position={[0, -0.85, 0]}>
                <boxGeometry args={[SIZE, 0.6, SIZE]} />
                <meshStandardMaterial color="#0b0f16" roughness={1} />
            </mesh>
            <Forest rift={rift} />
        </group>
    );
}

function Forest({ rift }) {
    const ref = useRef(null);
    const geo = useMemo(() => new THREE.ConeGeometry(0.11, 0.42, 6).translate(0, 0.21, 0), []);
    useEffect(() => {
        const mesh = ref.current;
        if (!mesh) return;
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
        const dark = new THREE.Color('#14301f'), light = new THREE.Color('#2f6b45'), c = new THREE.Color();
        rift.trees.forEach(([u, v, k, shade], i) => {
            const [x, , z] = toWorld([u, v]);
            p.set(x, rift.height(u, v) - 0.02, z);
            q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, shade * 6.28);
            s.set(k, k * (0.8 + shade * 0.5), k);
            mesh.setMatrixAt(i, m.compose(p, q, s));
            mesh.setColorAt(i, c.copy(dark).lerp(light, shade));
        });
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }, [rift]);
    return (
        <instancedMesh ref={ref} args={[geo, undefined, rift.trees.length]} castShadow receiveShadow>
            <meshStandardMaterial roughness={0.8} flatShading />
        </instancedMesh>
    );
}

// River surface: a glowing translucent sheet just under lane level, so it only shows in the carved bed.
function Water({ still }) {
    const mat = useRef(null);
    useFrame(({ clock }) => {
        if (mat.current && !still) mat.current.emissiveIntensity = 0.55 + Math.sin(clock.elapsedTime * 1.3) * 0.15;
    });
    return (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.11, 0]}>
            <planeGeometry args={[SIZE - 0.3, SIZE - 0.3]} />
            <meshStandardMaterial ref={mat} color="#1593d6" emissive="#0a6fb8" emissiveIntensity={0.55}
                                  transparent opacity={0.78} roughness={0.08} metalness={0.4} />
        </mesh>
    );
}

// Team nexus: a spinning crystal over each base with a light beam into the sky.
const NEXUS = { blue: g(1551, 1659), red: g(13180, 12990) };
function Nexus({ side, rift, still }) {
    const gem = useRef(null);
    const [x, , z] = toWorld(NEXUS[side]);
    const y = (rift ? rift.height(...NEXUS[side]) : 0) + 0.75;
    const color = TEAM_HEX[side];
    useFrame(({ clock }, dt) => {
        if (!gem.current || still) return;
        gem.current.rotation.y += dt * 0.8;
        gem.current.position.y = y + Math.sin(clock.elapsedTime * 1.4) * 0.06;
    });
    return (
        <group position={[x, 0, z]}>
            <mesh ref={gem} position={[0, y, 0]} castShadow>
                <octahedronGeometry args={[0.26, 0]} />
                <meshStandardMaterial color={color} emissive={color} emissiveIntensity={2.2} roughness={0.2} metalness={0.3} flatShading />
            </mesh>
            <mesh position={[0, y + 1.4, 0]}>
                <cylinderGeometry args={[0.04, 0.1, 2.8, 12, 1, true]} />
                <meshBasicMaterial color={color} transparent opacity={0.22} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
            </mesh>
            <pointLight position={[0, y + 0.3, 0]} color={color} intensity={3} distance={3} />
        </group>
    );
}

// ---- Structures ------------------------------------------------------------------------------------
// Shared geometry and materials: 22 turrets and 6 inhibitors cost a handful of GPU objects, no extra lights.
const GEO = {
    base: new THREE.CylinderGeometry(0.12, 0.15, 0.08, 6),
    pillar: new THREE.CylinderGeometry(0.05, 0.09, 0.42, 6),
    cap: new THREE.CylinderGeometry(0.11, 0.06, 0.08, 6),
    gem: new THREE.OctahedronGeometry(0.065, 0),
    halo: new THREE.RingGeometry(0.15, 0.2, 32),
    inhibRing: new THREE.TorusGeometry(0.17, 0.035, 8, 32),
    inhibGem: new THREE.IcosahedronGeometry(0.1, 0),
};
const STONE = new THREE.MeshStandardMaterial({ color: '#6d7689', roughness: 0.75, metalness: 0.15, flatShading: true });
const TEAM_MAT = Object.fromEntries(Object.entries(TEAM_HEX).map(([side, hex]) => [side, {
    trim: new THREE.MeshStandardMaterial({ color: hex, roughness: 0.35, metalness: 0.7, flatShading: true }),
    glow: new THREE.MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 2.6, roughness: 0.2, flatShading: true }),
    halo: new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }),
}]));

function Turret({ side, at, ground, still, phase }) {
    const gem = useRef(null);
    const [x, , z] = toWorld(at);
    const y = Math.max(0, ground(...at));
    const m = TEAM_MAT[side];
    useFrame(({ clock }) => {
        if (!gem.current || still) return;
        const t = clock.elapsedTime + phase;
        gem.current.rotation.y = t * 1.6;
        gem.current.position.y = 0.68 + Math.sin(t * 2.2) * 0.025;
    });
    return (
        <group position={[x, y, z]}>
            <mesh geometry={GEO.halo} material={m.halo} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]} />
            <mesh geometry={GEO.base} material={STONE} position={[0, 0.04, 0]} castShadow receiveShadow />
            <mesh geometry={GEO.pillar} material={STONE} position={[0, 0.29, 0]} castShadow />
            <mesh geometry={GEO.cap} material={m.trim} position={[0, 0.54, 0]} castShadow />
            <mesh ref={gem} geometry={GEO.gem} material={m.glow} position={[0, 0.68, 0]} />
        </group>
    );
}

function Inhibitor({ side, at, ground, still, phase }) {
    const gem = useRef(null);
    const [x, , z] = toWorld(at);
    const y = Math.max(0, ground(...at));
    const m = TEAM_MAT[side];
    useFrame(({ clock }, dt) => {
        if (!gem.current || still) return;
        gem.current.rotation.y += dt * 0.9;
        gem.current.rotation.x += dt * 0.4;
        gem.current.position.y = 0.32 + Math.sin(clock.elapsedTime * 1.8 + phase) * 0.04;
    });
    return (
        <group position={[x, y, z]}>
            <mesh geometry={GEO.inhibRing} material={m.trim} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.05, 0]} castShadow />
            <mesh ref={gem} geometry={GEO.inhibGem} material={m.glow} position={[0, 0.32, 0]} />
        </group>
    );
}

function Structures({ ground, still }) {
    return (
        <group>
            {Object.entries(TURRETS).flatMap(([side, list]) => list.map((at, i) => (
                <Turret key={`t-${side}-${i}`} side={side} at={at} ground={ground} still={still} phase={i * 0.7} />
            )))}
            {Object.entries(INHIBITORS).flatMap(([side, list]) => list.map((at, i) => (
                <Inhibitor key={`i-${side}-${i}`} side={side} at={at} ground={ground} still={still} phase={i * 1.3} />
            )))}
        </group>
    );
}

// Fountain wall: a stone arc round each team's corner platform, with a glowing gate toward the base.
const FOUNTAIN = { blue: { corner: [0, 0], from: 0 }, red: { corner: [1, 1], from: Math.PI } };
const FOUNTAIN_R = 0.095;   // map fractions
const GATE = 0.32;          // half-width of the gate, radians round the arc's middle
const WALL_H = 0.26;
const WALL_STEP = 0.055;

function FountainWall({ side, ground, still }) {
    const { corner, from } = FOUNTAIN[side];
    const gate = useRef(null);
    const segs = useMemo(() => {
        const out = [];
        for (let a = WALL_STEP / 2; a < Math.PI / 2; a += WALL_STEP) {
            if (Math.abs(a - Math.PI / 4) < GATE) continue;
            const th = from + a;
            const uv = [corner[0] + Math.cos(th) * FOUNTAIN_R, corner[1] + Math.sin(th) * FOUNTAIN_R];
            const [x, , z] = toWorld(uv);
            out.push({ x, z, y: Math.max(0, ground(...uv)), rot: Math.atan2(Math.cos(th), -Math.sin(th)) });
        }
        return out;
    }, [corner, from, ground]);
    const [cx, , cz] = toWorld(corner);
    const mid = from + Math.PI / 4;
    const gy = Math.max(0, ground(corner[0] + Math.cos(mid) * FOUNTAIN_R, corner[1] + Math.sin(mid) * FOUNTAIN_R));
    const len = WALL_STEP * FOUNTAIN_R * SIZE * 1.08;
    const m = TEAM_MAT[side];
    useFrame(({ clock }) => {
        if (gate.current && !still) gate.current.opacity = 0.22 + Math.sin(clock.elapsedTime * 3) * 0.08;
    });
    return (
        <group>
            {segs.map((sg, i) => (
                <group key={i} position={[sg.x, sg.y, sg.z]} rotation={[0, sg.rot, 0]}>
                    <mesh material={STONE} position={[0, WALL_H / 2, 0]} castShadow receiveShadow>
                        <boxGeometry args={[len, WALL_H, 0.09]} />
                    </mesh>
                    <mesh material={m.glow} position={[0, WALL_H + 0.012, 0]}>
                        <boxGeometry args={[len, 0.024, 0.05]} />
                    </mesh>
                </group>
            ))}
            {/* energy gate across the opening */}
            <mesh position={[cx, gy + WALL_H / 2, cz]}>
                <cylinderGeometry args={[FOUNTAIN_R * SIZE, FOUNTAIN_R * SIZE, WALL_H, 24, 1, true, mid - GATE + Math.PI / 2, GATE * 2]} />
                <meshBasicMaterial ref={gate} color={TEAM_HEX[side]} transparent opacity={0.22} blending={THREE.AdditiveBlending}
                                   depthWrite={false} side={THREE.DoubleSide} />
            </mesh>
        </group>
    );
}

// Objective pit on the river: a dim rune circle while empty, a pulsing ring and light beam while the objective is alive.
function Pit({ at, color, alive, still, small = false, anchorKey, heads }) {
    const ring = useRef(null);
    const beam = useRef(null);
    const anchor = useRef(null);   // the timer label on the DOM layer follows this point
    useEffect(() => {
        heads.current.set(anchorKey, anchor.current);
        return () => heads.current.delete(anchorKey);
    }, [heads, anchorKey]);
    const [x, , z] = toWorld(at);
    const r = small ? 0.22 : 0.42;
    useFrame(({ clock }) => {
        if (still || !alive) return;
        const k = (clock.elapsedTime * 0.7) % 1;
        if (ring.current) { ring.current.scale.setScalar(1 + k * 0.9); ring.current.material.opacity = 0.8 * (1 - k); }
        if (beam.current) beam.current.material.opacity = 0.16 + Math.sin(clock.elapsedTime * 2.4) * 0.06;
    });
    return (
        <group position={[x, -0.09, z]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[r * 0.82, r, 48]} />
                <meshBasicMaterial color={color} transparent opacity={alive ? 0.9 : 0.22} depthWrite={false} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, Math.PI / 4]}>
                <ringGeometry args={[r * 0.45, r * 0.52, 4]} />
                <meshBasicMaterial color={color} transparent opacity={alive ? 0.7 : 0.15} depthWrite={false} />
            </mesh>
            <group ref={anchor} position={[0, small ? 0.55 : 0.9, 0]} />
            {alive && (
                <>
                    <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
                        <ringGeometry args={[r * 0.9, r, 48]} />
                        <meshBasicMaterial color={color} transparent opacity={0.8} depthWrite={false} />
                    </mesh>
                    <mesh ref={beam} position={[0, small ? 0.6 : 1.4, 0]}>
                        <cylinderGeometry args={[r * 0.35, r * 0.7, small ? 1.2 : 2.8, 20, 1, true]} />
                        <meshBasicMaterial color={color} transparent opacity={0.18} blending={THREE.AdditiveBlending}
                                           depthWrite={false} side={THREE.DoubleSide} />
                    </mesh>
                </>
            )}
        </group>
    );
}

function Pits({ pits, still, heads }) {
    // Without timers (champ select, other modes) the pits stay as dim circles.
    const p = pits ?? {};
    return (
        <group>
            <Pit at={PITS.dragon} color={PIT_HEX.dragon} alive={!!p.dragon} still={still} anchorKey="pit-dragon" heads={heads} />
            <Pit at={PITS.top} color={PIT_HEX[p.top] ?? PIT_HEX.baron} alive={!!p.top} still={still} anchorKey="pit-top" heads={heads} />
            <Pit at={PITS.scuttleTop} color={PIT_HEX.scuttle} alive={!!p.scuttle} still={still} small anchorKey="pit-scuttleTop" heads={heads} />
            <Pit at={PITS.scuttleBot} color={PIT_HEX.scuttle} alive={!!p.scuttle} still={still} small anchorKey="pit-scuttleBot" heads={heads} />
        </group>
    );
}

// Map pits on the DOM layer and the objective each one shows (both scuttle spots share the scuttle timer).
const PIT_LABELS = [['pit-dragon', 'dragon'], ['pit-top', 'top'], ['pit-scuttleTop', 'scuttle'], ['pit-scuttleBot', 'scuttle']];

// Timer chip over a pit. Click it when the objective dies to start its respawn timer, again to undo.
function PitLabel({ entry, onToggle, setRef }) {
    const { o, st } = entry;
    const Icon = OBJECTIVE_ICONS[o.id];
    const up = st.status === 'up';
    const canToggle = up || st.respawning;
    return (
        <button type="button" ref={setRef} disabled={!canToggle} onClick={() => onToggle?.(o.id)}
                aria-label={`${o.name}: ${stateLabel(st)}${canToggle ? (up ? ', click to mark taken' : ', click to undo') : ''}`}
                title={o.name}
                style={{ visibility: 'hidden', borderColor: up ? o.color : undefined, boxShadow: up ? `0 0 16px -4px ${o.color}` : undefined }}
                className="pointer-events-auto absolute left-0 top-0 flex items-center gap-1.5 whitespace-nowrap rounded-full border border-fg/[0.15] bg-ink/80 py-1 pl-1.5 pr-2.5 text-[11px] font-bold tabular-nums text-fg/85 outline-none backdrop-blur-md transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent enabled:cursor-pointer enabled:hover:bg-ink">
            <span className="grid h-5 w-5 place-items-center rounded-full" style={{ background: `${o.color}26`, color: o.color }}>
                <Icon size={11} aria-hidden />
            </span>
            <span style={up ? { color: o.color } : undefined}>{up ? o.name : stateLabel(st)}</span>
        </button>
    );
}

// One player in 3D: a ring on the map and a light pin. `heads` receives the pin top, which the DOM icon follows.
function Marker({ item, hot, target, still, heads, ground }) {
    const head = useRef(null);
    const spot = SPOTS[item.side][item.role] ?? [0.5, 0.5];
    const [x, , z] = toWorld(spot);
    const gy = Math.max(0, ground(...spot));
    const color = TEAM_HEX[item.side];
    const lift = hot ? 1.15 : 0.85;
    const pin = useRef(null);

    useEffect(() => {
        heads.current.set(item.key, head.current);
        return () => heads.current.delete(item.key);
    }, [heads, item.key]);

    useFrame((_, dt) => {
        if (!head.current) return;
        // Champions stand still; only the hover lift eases in.
        const y = THREE.MathUtils.damp(head.current.position.y, lift, still ? 1e3 : 10, dt);
        head.current.position.y = y;
        if (pin.current) { pin.current.scale.y = y; pin.current.position.y = y / 2; }
    });

    return (
        <group position={[x, gy, z]}>
            {/* soft light column so players read from far away */}
            <mesh position={[0, 0.9, 0]}>
                <cylinderGeometry args={[0.2, 0.28, 1.8, 20, 1, true]} />
                <meshBasicMaterial color={target ? '#5ee1ff' : color} transparent opacity={hot ? 0.2 : 0.1}
                                   blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
                <ringGeometry args={[0.24, hot || target ? 0.34 : 0.3, 40]} />
                <meshBasicMaterial color={target ? '#5ee1ff' : color} transparent opacity={hot ? 0.95 : 0.75} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]}>
                <circleGeometry args={[0.24, 32]} />
                <meshBasicMaterial color={color} transparent opacity={0.2} />
            </mesh>
            {/* unit-height cylinder, scaled to the head height every frame */}
            <mesh ref={pin} position={[0, lift / 2, 0]} scale={[1, lift, 1]}>
                <cylinderGeometry args={[0.014, 0.014, 1, 6]} />
                <meshBasicMaterial color={color} transparent opacity={0.65} />
            </mesh>
            <group ref={head} position={[0, lift, 0]} />
        </group>
    );
}

// Moves each DOM icon to its pin top on screen; nearer markers draw above farther ones and scale up a little.
function Projector({ heads, icons }) {
    const { camera, size } = useThree();
    const v = useMemo(() => new THREE.Vector3(), []);
    useFrame(() => {
        for (const [key, obj] of heads.current) {
            const el = icons.current.get(key);
            if (!el || !obj) continue;
            obj.getWorldPosition(v);
            const dist = camera.position.distanceTo(v);
            v.project(camera);
            const visible = v.z < 1 && Math.abs(v.x) < 1.2 && Math.abs(v.y) < 1.2;
            const x = ((v.x + 1) / 2) * size.width;
            const y = ((1 - v.y) / 2) * size.height;
            const s = THREE.MathUtils.clamp(11 / dist, 0.65, 1.35);
            el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%) scale(${s})`;
            el.style.zIndex = String(Math.round((1 - v.z) * 10000));
            el.style.visibility = visible ? 'visible' : 'hidden';
        }
    });
    return null;
}

// Memoised: the page re-renders every second for the timers, the 3D scene only when its props change.
const Scene = memo(function Scene({ items, mapUrl, hotKey, targetKey, view, still, heads, icons, pits }) {
    const controls = useRef(null);
    const { size } = useThree();
    // Narrow (portrait) frames see less width at the same distance: pull the camera back so the whole map fits.
    const far = Math.max(1, 1.3 / (size.width / size.height));
    useEffect(() => {
        const [pos, tgt] = VIEWS[view] ?? VIEWS.overview;
        controls.current?.setLookAt(...pos.map((c) => c * far), ...tgt, !still);
    }, [view, still, far]);
    const rift = useRift(mapUrl);
    const ground = rift ? rift.height : flatHeight;
    return (
        <>
            <fog attach="fog" args={['#05070d', 18, 42]} />
            <hemisphereLight args={['#9db8ff', '#1b140a', 0.55]} />
            <directionalLight position={[-6, 9, 5]} intensity={1.8} color="#dfe8ff" castShadow
                              shadow-mapSize={[2048, 2048]} shadow-bias={-0.0005}
                              shadow-camera-left={-7} shadow-camera-right={7} shadow-camera-top={7} shadow-camera-bottom={-7} />
            <Terrain rift={rift} />
            {rift && <Water still={still} />}
            <Nexus side="blue" rift={rift} still={still} />
            <Nexus side="red" rift={rift} still={still} />
            {rift && <Structures ground={ground} still={still} />}
            {rift && <Pits pits={pits} still={still} heads={heads} />}
            {rift && <FountainWall side="blue" ground={ground} still={still} />}
            {rift && <FountainWall side="red" ground={ground} still={still} />}
            <Stars radius={50} depth={25} count={2500} factor={3} saturation={0.4} fade speed={still ? 0 : 0.5} />
            {/* fireflies over the jungle */}
            <Sparkles count={140} scale={[SIZE, 1.4, SIZE]} position={[0, 0.9, 0]} size={2.4} speed={still ? 0 : 0.35} color="#bfe6ff" opacity={0.7} />
            {items.map((it) => (
                <Marker key={it.key} item={it} hot={hotKey === it.key} target={targetKey === it.key} still={still} heads={heads} ground={ground} />
            ))}
            <Projector heads={heads} icons={icons} />
            <CameraControls ref={controls} makeDefault smoothTime={still ? 0 : 0.6}
                            minDistance={6} maxDistance={30} minPolarAngle={0.15} maxPolarAngle={1.15}
                            dollySpeed={0.6} truckSpeed={0} />
        </>
    );
});

// Champion icon over the canvas; the Projector sets its position. Hover shows a small glass card.
function Icon({ item, hot, target, onHover, onSelect, setRef }) {
    const p = item.p;
    const color = TEAM_HEX[item.side];
    return (
        <button type="button" ref={setRef}
                onPointerEnter={() => onHover(item.key)} onPointerLeave={() => onHover(null)}
                onFocus={() => onHover(item.key)} onBlur={() => onHover(null)}
                onClick={() => onSelect(p)}
                aria-label={`${p.name || p.champ}, ${p.champ}, ${item.side} side ${item.role}`}
                style={{ visibility: 'hidden' }}
                className="pointer-events-auto absolute left-0 top-0 origin-bottom cursor-pointer select-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <span className={`block rounded-full p-[3px] transition-transform duration-200 ease-snap ${hot ? 'scale-110' : ''}`}
                  style={{ background: target ? 'var(--color-accent)' : color, boxShadow: `0 8px 20px -6px ${color}` }}>
                <Tile label={p.champ} src={champIcon(p.champ)} className="h-11 w-11 !rounded-full !border-0" />
            </span>
            {hot && (
                <span className="pointer-events-none absolute bottom-full left-1/2 mb-2 w-max max-w-[220px] -translate-x-1/2 rounded-xl border border-fg/[0.12] bg-ink/90 px-3 py-2 text-left shadow-[0_12px_30px_-10px_rgba(0,0,0,.8)] backdrop-blur-md">
                    <span className="block truncate text-sm font-semibold text-fg">{p.name || 'Unknown'}{p.tag && <span className="font-normal text-fg/50"> #{p.tag}</span>}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-xs text-fg/65">
                        <span className="font-medium text-fg/85">{p.champ}</span>
                        {p.rank && <><span>·</span><RankCrest tier={p.rank} className="h-3.5 w-3.5" />{p.rank}</>}
                    </span>
                </span>
            )}
        </button>
    );
}

// 2D fallback without WebGL: the map image with the same markers, seen from above.
function FlatRift({ items, mapUrl, hotKey, targetKey, onHover, onSelect }) {
    return (
        <div className="surface-media relative mx-auto aspect-square w-full max-w-[520px] overflow-hidden rounded-2xl border border-fg/[0.1] bg-[#121826]">
            <img src={mapUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-90" />
            {items.map((it) => {
                const [u, v] = SPOTS[it.side][it.role] ?? [0.5, 0.5];
                return (
                    <button key={it.key} type="button" onClick={() => onSelect(it.p)}
                            onPointerEnter={() => onHover(it.key)} onPointerLeave={() => onHover(null)}
                            aria-label={`${it.p.name || it.p.champ}, ${it.p.champ}, ${it.side} side`}
                            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent"
                            style={{ left: `${u * 100}%`, top: `${(1 - v) * 100}%` }}>
                        <span className={`block rounded-full p-[2px] ${hotKey === it.key ? 'scale-110' : ''}`}
                              style={{ background: targetKey === it.key ? 'var(--color-accent)' : TEAM_HEX[it.side] }}>
                            <Tile label={it.p.champ} src={champIcon(it.p.champ)} className="h-9 w-9 !rounded-full !border-0" />
                        </span>
                    </button>
                );
            })}
        </div>
    );
}

const VIEW_LABELS = [['overview', 'Overview'], ['blue', 'Blue side'], ['red', 'Red side']];

export default function RiftScene({ match, mapUrl, hotKey, targetKey, timers, seconds = 0, taken, onToggle, onHover, onSelect }) {
    const items = useMemo(() => riftPlayers(match), [match]);
    // Timers over the pits; the glow inputs go through a string key so the 3D scene re-renders only on a change.
    const pitNow = timers ? pitStates(seconds, taken ?? {}) : null;
    const glowKey = pitNow ? ['dragon', 'top', 'scuttle'].map((k) => (pitNow[k]?.st.status === 'up' ? pitNow[k].o.id : '')).join(',') : '';
    const pits = useMemo(() => {
        if (!glowKey) return null;
        const [dragon, top, scuttle] = glowKey.split(',');
        return { dragon: !!dragon, top: top || null, scuttle: !!scuttle };
    }, [glowKey]);
    const [view, setView] = useState('overview');
    const [gl] = useState(hasWebGL);
    const still = reducedMotion();
    const heads = useRef(new Map());   // key -> pin-top Object3D (filled by the markers)
    const icons = useRef(new Map());   // key -> DOM button (filled by the icons)

    if (!gl) return <FlatRift items={items} mapUrl={mapUrl} hotKey={hotKey} targetKey={targetKey} onHover={onHover} onSelect={onSelect} />;

    return (
        <div className="surface-media relative h-[400px] w-full overflow-hidden rounded-2xl border border-fg/[0.1] bg-[radial-gradient(ellipse_at_50%_40%,color-mix(in_oklab,var(--color-accent)_8%,transparent),transparent_70%)] sm:h-[560px]">
            {/* camera starts high and far; the first setLookAt flies it in (instant with reduced motion) */}
            <Canvas shadows dpr={[1, 2]} camera={{ fov: 40, position: [0, 26, 24] }} gl={{ antialias: true, alpha: true }}>
                <Scene items={items} mapUrl={mapUrl} hotKey={hotKey} targetKey={targetKey}
                       view={view} still={still} heads={heads} icons={icons} pits={pits} />
            </Canvas>
            {/* DOM layer for the icons: lets drags pass through to the canvas, only the icons take the pointer */}
            <div className="pointer-events-none absolute inset-0">
                {items.map((it) => (
                    <Icon key={it.key} item={it} hot={hotKey === it.key} target={targetKey === it.key}
                          onHover={onHover} onSelect={onSelect}
                          setRef={(el) => { if (el) icons.current.set(it.key, el); else icons.current.delete(it.key); }} />
                ))}
                {pitNow && PIT_LABELS.map(([key, pit]) => pitNow[pit] && (
                    <PitLabel key={key} entry={pitNow[pit]} onToggle={onToggle}
                              setRef={(el) => { if (el) icons.current.set(key, el); else icons.current.delete(key); }} />
                ))}
            </div>
            <div role="group" aria-label="Camera" className="absolute left-3 top-3 z-[20000] flex gap-1 rounded-xl border border-fg/[0.1] bg-ink/60 p-1 backdrop-blur-md">
                {VIEW_LABELS.map(([id, label]) => (
                    <button key={id} type="button" onClick={() => setView(id)} aria-pressed={view === id}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent/60 ${view === id ? 'bg-fg/[0.12] text-fg' : 'text-fg/60 hover:text-fg'}`}>
                        {label}
                    </button>
                ))}
            </div>
            <p className="pointer-events-none absolute bottom-3 right-4 z-[20000] text-[11px] text-fg/50">Drag to rotate · scroll or pinch to zoom</p>
        </div>
    );
}
