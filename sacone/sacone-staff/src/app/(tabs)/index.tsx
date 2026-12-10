import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import type { AttendanceRecord, MyAttendance, Profile } from '../../lib/api';
import { dateLabel, hours, inr, time12 } from '../../lib/format';
import { formatSize, useAppUpdate } from '../../lib/appUpdate';
import { confirmBiometric } from '../../lib/biometric';
import { takePendingCode } from '../../lib/checkinQr';
import { currentPosition } from '../../lib/location';
import { can, useSession } from '../../lib/session';
import { Button, Card, Field, Loading, Message, Pill, Row, Screen, s } from '../../ui/kit';
import { STATUS, colors } from '../../ui/theme';

function useTicker(active: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, [active]);
}

const mapLink = (p: { lat: number; lng: number }) => `https://www.google.com/maps?q=${p.lat},${p.lng}`;

/** Today: check in / out with the phone's location, and my profile. */
export default function Today() {
  const { api, info, logout, firms, baseUrl } = useSession();
  const update = useAppUpdate(baseUrl);
  const [att, setAtt] = useState<MyAttendance | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [code, setCode] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [a, p] = await Promise.all([api<MyAttendance>('/api/me/attendance'), api<Profile>('/api/me/profile')]);
      setAtt(a);
      setProfile(p);
    } catch (e) { setError((e as Error).message); }
  }, [api]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const today = att?.today ?? null;
  useTicker(Boolean(today?.checkIn && !today.checkOut));
  const worked = !today?.checkIn ? 0 : today.checkOut ? today.minutes : Math.round((Date.now() - Date.parse(today.checkIn)) / 60000);

  const method = profile?.employee?.checkinMethod ?? 'app';
  const needsBiometric = method === 'biometric' || method === 'biometric_code';
  const needsCode = method === 'code' || method === 'biometric_code';

  const punch = async (action: 'check-in' | 'check-out', scanned?: string) => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const withCode = action === 'check-in' && needsCode;
      const useCode = scanned ?? code;
      if (withCode && !/^\d{6}$/.test(useCode)) throw new Error('Enter the 6-digit check-in code from your manager, or scan its QR.');
      if (needsBiometric) await confirmBiometric(action === 'check-in' ? 'check in' : 'check out');
      const where = await currentPosition();
      const rec = await api<AttendanceRecord>(`/api/me/attendance/${action}`, {
        method: 'POST',
        body: { location: where.point, ...(needsBiometric ? { biometric: true } : {}), ...(withCode ? { code: useCode } : {}) },
      });
      setCode('');
      setNote(where.note ?? (where.point ? `Location recorded (±${Math.round(where.point.accuracy ?? 0)} m).` : ''));
      setAtt((a) => (a ? { ...a, today: rec } : a));
      load();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const canPunch = can(info, 'attendance.self.create');

  // Back from "Scan QR" (or opened from the QR with the phone camera): check in with the scanned code.
  const notCheckedIn = Boolean(att && profile && !today?.checkIn);
  useFocusEffect(useCallback(() => {
    if (!notCheckedIn || !needsCode || busy) return;
    const scanned = takePendingCode();
    if (scanned) { setCode(scanned); punch('check-in', scanned); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notCheckedIn, needsCode]));
  const emp = profile?.employee;
  return (
    <Screen
      title={`Hello, ${info?.user.fullName.split(' ')[0] ?? ''}`}
      subtitle={info?.firm?.name}
      refreshing={refreshing}
      onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }}
    >
      <Message text={error} />
      {update.available ? (
        <Card style={{ backgroundColor: colors.blueSoft, borderColor: colors.blueSoft }}>
          <Text style={s.h2}>New version {update.available.versionName} (build {update.available.versionCode})</Text>
          <Text style={[s.muted, { marginBottom: 10 }]}>
            {formatSize(update.available.size)} · you have {update.installed.name} (build {update.installed.code}). Downloads from the shop server.
          </Text>
          <Button
            label={update.phase === 'downloading' ? `Downloading… ${Math.round(update.progress * 100)}%` : update.phase === 'installing' ? 'Opening installer…' : 'Update now'}
            busy={update.phase === 'downloading' || update.phase === 'installing'}
            onPress={update.install}
          />
          <Message text={update.error} />
          <Text style={[s.muted, { marginTop: 6, fontSize: 12 }]}>If Android asks, allow “Install unknown apps” for SACONE Staff, then tap Install.</Text>
        </Card>
      ) : null}
      {!att ? <Loading /> : (
        <Card style={{ alignItems: 'center', paddingVertical: 20 }}>
          <Text style={s.muted}>{dateLabel(att.date)}</Text>
          <Text style={{ fontSize: 40, fontWeight: '700', color: colors.text, marginTop: 8 }}>{hours(worked)}</Text>
          <Text style={s.muted}>worked today</Text>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
            <Card style={{ minWidth: 110, alignItems: 'center', padding: 10 }}><Text style={s.muted}>In</Text><Text style={s.h2}>{time12(today?.inTime ?? null)}</Text></Card>
            <Card style={{ minWidth: 110, alignItems: 'center', padding: 10 }}><Text style={s.muted}>Out</Text><Text style={s.h2}>{time12(today?.outTime ?? null)}</Text></Card>
          </View>
          {today?.late ? <Text style={{ color: colors.amber, marginTop: 8 }}>Late arrival (office opens {time12(att.settings.startTime)})</Text> : null}
          {today && !today.checkIn ? <View style={{ marginTop: 8 }}><Pill text={STATUS[today.status]?.label ?? today.status} bg={colors.blueSoft} fg={colors.blue} /></View> : null}
          <View style={{ alignSelf: 'stretch', marginTop: 16 }}>
            {!canPunch ? <Message tone="info" text="Your role does not include check-in." />
              : method === 'machine' ? <Message tone="info" text="Your attendance is marked on the fingerprint machine. Punch there when you come in and when you leave." />
              : !today?.checkIn
                ? (
                  <View style={{ gap: 10 }}>
                    {needsCode ? (
                      <>
                        <Button label="📷 Scan check-in QR" tone="light" disabled={busy} onPress={() => router.push('/scan-checkin')} />
                        <Field label="…or type the code from your manager" value={code} keyboardType="number-pad" maxLength={6} placeholder="6 digits"
                          onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} />
                      </>
                    ) : null}
                    <Button label={needsBiometric ? 'Check in with fingerprint' : 'Check in'} tone="green" busy={busy}
                      disabled={needsCode && code.length !== 6} onPress={() => punch('check-in')} />
                  </View>
                )
                : !today.checkOut
                  ? <Button label={needsBiometric ? 'Check out with fingerprint' : 'Check out'} busy={busy} onPress={() => punch('check-out')} />
                  : <Message tone="ok" text={`Day complete · ${STATUS[today.status]?.label ?? ''}`} />}
          </View>
          {today?.inLocation ? (
            <Pressable onPress={() => Linking.openURL(mapLink(today.inLocation!))}><Text style={{ color: colors.blue, marginTop: 8, fontSize: 13 }}>📍 Check-in location</Text></Pressable>
          ) : null}
          <Message tone="info" text={note} />
        </Card>
      )}

      <Card>
        <Text style={s.h2}>Me</Text>
        {!profile ? <Loading /> : !emp ? (
          <Text style={s.muted}>No employee profile yet: ask HR to add you to Employees & Payroll. Attendance and leave still work.</Text>
        ) : (
          <View>
            <Row label="Code" value={emp.code} />
            <Row label="Designation" value={[emp.designation, emp.department].filter(Boolean).join(' · ') || '—'} />
            <Row label="Joined" value={dateLabel(emp.joiningDate)} />
            <Row label="Pay" value={`${inr(emp.salary)} ${emp.payType === 'monthly' ? 'per month' : 'per day'}`} />
            <Row label="Paid to" value={emp.accountNumber ? `${emp.bankName ?? 'Bank'} ${emp.accountNumber}` : emp.upiId ?? '—'} />
            <Row label="Advance due" value={inr(profile.advanceBalance)} />
          </View>
        )}
      </Card>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        {firms.length > 1 ? <View style={{ flex: 1 }}><Button label="Switch firm" tone="light" onPress={() => router.push('/firm')} /></View> : null}
        <View style={{ flex: 1 }}><Button label="Sign out" tone="danger" onPress={async () => { await logout(); router.replace('/'); }} /></View>
      </View>
      <Text style={[s.muted, { textAlign: 'center' }]}>{info?.user.email} · {info?.user.roleName}</Text>
      <Pressable onPress={() => update.check(true)}>
        <Text style={[s.muted, { textAlign: 'center', fontSize: 12 }]}>
          SACONE Staff {update.installed.name} (build {update.installed.code}) · {update.phase === 'checking' ? 'checking…' : update.available ? 'update available' : update.latest ? 'up to date · tap to check again' : 'tap to check for updates'}
        </Text>
      </Pressable>
      {!update.available && update.error ? <Message text={update.error} /> : null}
    </Screen>
  );
}
