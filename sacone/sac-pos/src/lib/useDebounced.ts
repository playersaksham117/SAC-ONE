import { useEffect, useState } from 'react';

/**
 * `value`, once it has stopped changing for `ms`. An empty value (a cleared search box) comes
 * through at once.
 */
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === '' || ms <= 0) { setSettled(value); return undefined; }
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}
