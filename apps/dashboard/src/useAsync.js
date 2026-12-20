import { useCallback, useEffect, useState } from 'react';
import { useLive } from './live.js';

// Loads data and exposes { data, error, loading, reload }.
// topics: live-update topics; when one changes, the data is re-read quietly (no loading flash).
export function useAsync(fn, deps, topics = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);
  const reload = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setState((s) => ({ ...s, loading: true }));
    try { const data = await run(); setState({ data, error: null, loading: false }); } catch (error) { if (!quiet) setState({ data: null, error, loading: false }); }
  }, [run]);
  useEffect(() => { reload(); }, [reload]);
  const quietReload = useCallback(() => reload({ quiet: true }), [reload]);
  useLive(topics, quietReload);
  return { ...state, reload };
}
