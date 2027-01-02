'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '../lib/auth-context';
import { LoadingState } from '../components/ui';

/** Entry: the dashboard is the home page. */
export default function OwnerIndex() {
  const { session, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading) router.replace(session ? '/dashboard' : '/login');
  }, [loading, session, router]);

  return <LoadingState />;
}
