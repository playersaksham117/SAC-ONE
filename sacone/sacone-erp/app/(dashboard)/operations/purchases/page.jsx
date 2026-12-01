'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Purchases now lives in Sales & Purchase; a ?tab= in old links is kept. */
export default function Page() {
  const router = useRouter();
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    router.replace(`/operations/sales?view=purchases${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`);
  }, [router]);
  return null;
}
