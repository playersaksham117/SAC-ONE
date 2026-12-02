import { LoadingState } from '../../components/ui';

/** Shown the moment you open another screen, until that screen is ready. */
export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-6 h-7 w-56 animate-pulse rounded bg-slate-200" aria-hidden />
      <LoadingState message="Opening…" rows={6} />
    </div>
  );
}
