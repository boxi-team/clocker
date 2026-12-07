// Last result of each data request, kept while the app is open (key -> data).
// Pages show it instantly when you come back and refresh it in the background (useRequest with a key);
// prefetch.js fills it for pages you haven't opened yet. Capped, oldest entries go first.
const store = new Map();
const MAX = 200;

export const memo = {
    has: (k) => store.has(k),
    get: (k) => store.get(k),
    set(k, v) {
        store.delete(k);
        store.set(k, v);
        if (store.size > MAX) store.delete(store.keys().next().value);
    },
};

// Runs the request once and keeps its result; resolves to the data (or the cached data if already there).
export function prime(key, fn) {
    if (store.has(key)) return Promise.resolve(store.get(key));
    return Promise.resolve().then(fn).then((v) => { memo.set(key, v); return v; });
}
