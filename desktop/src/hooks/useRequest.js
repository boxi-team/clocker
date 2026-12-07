import { useEffect, useState } from 'react';
import { memo } from '../lib/memo';

// Like useAsync, but also returns { error, loading, retry }. Keeps the previous data while refetching.
// With a key (lib/queries.js), the last result is kept for the whole session: coming back to a page shows it
// at once (loading stays false) and it is refreshed quietly in the background; a failed refresh keeps it.
export function useRequest(fn, deps = [], key = null) {
    const [s, setS] = useState(() => (key != null && memo.has(key)
        ? { data: memo.get(key), error: null, loading: false }
        : { data: null, error: null, loading: true }));
    const [tick, setTick] = useState(0);
    useEffect(() => {
        let alive = true;
        const hit = key != null && memo.has(key);
        setS((p) => (hit ? { data: memo.get(key), error: null, loading: false } : { data: p.data, error: null, loading: true }));
        Promise.resolve()
            .then(fn)
            .then((data) => { if (key != null) memo.set(key, data); if (alive) setS({ data, error: null, loading: false }); },
                  (error) => alive && setS((p) => (hit ? { data: p.data, error: null, loading: false } : { data: null, error, loading: false })));
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [...deps, key, tick]);
    return { ...s, retry: () => setTick((t) => t + 1) };
}

// useRequest for a [key, fn] pair from lib/queries.js; refetches when the key changes.
export const useQuery = ([key, fn], deps = []) => useRequest(fn, deps, key);
