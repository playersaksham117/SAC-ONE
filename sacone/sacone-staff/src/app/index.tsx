import { Redirect } from 'expo-router';
import { useSession } from '../lib/session';
import { Loading } from '../ui/kit';

/** Where to start: server address → sign in → firm → the app. */
export default function Start() {
  const { ready, baseUrl, token, info } = useSession();
  if (!ready) return <Loading />;
  if (!baseUrl) return <Redirect href="/server" />;
  if (!token) return <Redirect href="/login" />;
  if (info && !info.firm) return <Redirect href="/firm" />;
  return <Redirect href="/(tabs)" />;
}
