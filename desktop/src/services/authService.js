const API = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

// Authentication & Account Linking Service for boxi.gg
const STORAGE_KEY = 'boxi_auth_user';
const ACTIVE_SUMMONER_KEY = 'boxi_active_summoner';
const TOKEN_KEY = 'boxi_token';
const OFFLINE = 'Could not reach the server. Please try again in a moment.';

// Desktop app: the player's Riot account is saved in a file on disk by the Electron main process
// (window.boxi from electron/preload.cjs). Plain browser (vite dev without Electron): localStorage.
const disk = window.boxi?.riotAccount;
const readActive = () => {
    if (disk) return disk.get();
    const raw = localStorage.getItem(ACTIVE_SUMMONER_KEY);
    return raw ? JSON.parse(raw) : null;
};
const writeActive = (summoner) => {
    if (disk) return disk.save(summoner ?? null);
    if (summoner) localStorage.setItem(ACTIVE_SUMMONER_KEY, JSON.stringify(summoner));
    else localStorage.removeItem(ACTIVE_SUMMONER_KEY);
};

const parseRiotId = (raw, defaultRegion = 'EUW') => {
    if (!raw) return { name: '', tag: defaultRegion };
    const parts = raw.split('#');
    const name = parts[0].trim();
    const tag = (parts[1] || defaultRegion).trim();
    return { name, tag };
};

export const authService = {
    getUser() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    },

    getActiveSummoner() {
        try {
            const saved = readActive();
            if (saved) return saved;
            const user = this.getUser();
            return user?.riotAccount || null;
        } catch {
            return null;
        }
    },

    saveUser(user) {
        if (!user) {
            localStorage.removeItem(STORAGE_KEY);
        } else {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
            if (user.riotAccount) writeActive(user.riotAccount);
        }
        window.dispatchEvent(new CustomEvent('boxi_auth_change', { detail: user }));
    },

    // Saves the Riot account of this PC (no login needed). null removes it.
    async setActiveSummoner(summoner) {
        await writeActive(summoner);
        window.dispatchEvent(new CustomEvent('boxi_auth_change'));
    },

    // "Name#TAG" + region -> the same shape the backend returns for a linked account.
    riotAccountOf(riotId, region = 'EUW') {
        const { name, tag } = parseRiotId(riotId, region);
        if (!name) throw new Error('Please enter a valid Riot ID (Name#TAG)');
        return { name: `${name}#${tag}`, rawName: name, tag, region };
    },

    // Email/password login & register (backend API calls)
    async loginWithEmail({ email, password }) {
        if (!email || !password) throw new Error('Email and password are required.');

        let res;
        try {
            res = await fetch(`${API}/v1/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: email.trim(), password }),
            });
        } catch {
            throw new Error(OFFLINE);
        }

        const body = await res.json().catch(() => ({}));
        // Unverified account: the Auth page switches to the code screen instead of showing an error.
        const code = body.error?.code ?? body.data?.status;
        if (code === 'EMAIL_NOT_VERIFIED' || code === 'NEEDS_VERIFICATION') {
            return { status: 'NEEDS_VERIFICATION' };
        }
        if (!res.ok) {
            throw new Error(body.error?.message || 'Invalid email or password.');
        }

        const user = body.data?.user || body.data;
        if (body.data?.token) {
            localStorage.setItem(TOKEN_KEY, body.data.token);
        }
        this.saveUser(user);
        return { status: 'SUCCESS', user };
    },

    async registerWithEmail({ username, email, password, riotId = null, region = 'EUW' }) {
        if (!email || !password) throw new Error('Email and password are required.');
        if (password.length < 6) throw new Error('Password must be at least 6 characters.');

        let res;
        try {
            res = await fetch(`${API}/v1/auth/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username: username.trim(),
                    email: email.trim(),
                    password,
                    riotId: riotId?.trim() || null,
                    region,
                }),
            });
        } catch {
            throw new Error(OFFLINE);
        }

        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(body.error?.message || 'Error creating account on backend.');
        }

        return {
            status: 'PENDING_VERIFICATION',
            email: email.trim(),
            username: username.trim(),
        };
    },

    async verifyEmailAndLogin({ email, code }) {
        if (!email || !code) throw new Error('Email and code are required.');

        let res;
        try {
            res = await fetch(`${API}/v1/auth/verify-email`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: email.trim(), code: String(code).trim() }),
            });
        } catch {
            throw new Error(OFFLINE);
        }

        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(body.error?.message || 'Verification code is invalid or has expired.');
        }

        const user = body.data?.user || body.data;
        if (body.data?.token) {
            localStorage.setItem(TOKEN_KEY, body.data.token);
        }
        this.saveUser(user);
        return user;
    },

    async resendVerificationEmail({ email }) {
        let res;
        try {
            res = await fetch(`${API}/v1/auth/resend-code`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: email.trim() }),
            });
        } catch {
            throw new Error(OFFLINE);
        }

        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(body.error?.message || 'Error resending verification code.');
        }

        return body.data;
    },

    // Link or change the Riot ID of the logged-in user. Saved on the server, so it follows the account to other devices.
    async linkRiotAccount({ riotId, region = 'EUW' }) {
        const { name } = parseRiotId(riotId, region);
        if (!name) throw new Error('Summoner name is required');
        const token = localStorage.getItem(TOKEN_KEY);
        if (!token || !this.getUser()) throw new Error('Please log in first.');
        let res;
        try {
            res = await fetch(`${API}/v1/auth/riot-account`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ riotId: riotId.trim(), region }),
            });
        } catch {
            throw new Error(OFFLINE);
        }
        const body = await res.json().catch(() => ({}));
        if (res.status === 401) { this.logout(); throw new Error('Your session expired. Please log in again.'); }
        if (!res.ok) throw new Error(body.error?.message || 'Could not link the Riot account.');
        this.saveUser(body.data);
        return body.data;
    },

    // Drops a stored email login whose backend session expired or was revoked. Network errors keep the user.
    async checkSession() {
        const token = localStorage.getItem(TOKEN_KEY);
        if (!token) return;
        try {
            const res = await fetch(`${API}/v1/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
            if (res.status === 401) this.logout();
        } catch {
            // backend offline: keep the local user
        }
    },

    logout() {
        const token = localStorage.getItem(TOKEN_KEY);
        if (token) {
            fetch(`${API}/v1/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
        }
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(STORAGE_KEY);
        // The Riot account on disk stays: it belongs to this PC, not to the boxi.gg login. Settings can remove it.
        window.dispatchEvent(new CustomEvent('boxi_auth_change', { detail: null }));
    },
};
