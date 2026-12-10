import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { parseCheckinQr, setPendingCode } from '../lib/checkinQr';
import { Button, Card, Message, Screen } from '../ui/kit';

/** Scan the check-in QR a manager shows in the ERP; back on Today the check-in goes through. */
export default function ScanCheckin() {
  const [permission, requestPermission] = useCameraPermissions();
  const [problem, setProblem] = useState('');
  const done = useRef(false);
  const cooldown = useRef(0);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)'));

  const onScan = ({ data }: { data: string }) => {
    if (done.current || Date.now() < cooldown.current) return;
    cooldown.current = Date.now() + 1500;
    try {
      setPendingCode(parseCheckinQr(data));
      done.current = true;
      close();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  if (!permission) return <Screen title="Scan check-in QR"><Text>…</Text></Screen>;
  if (!permission.granted) {
    return (
      <Screen title="Scan check-in QR">
        <Card>
          <Text style={{ marginBottom: 12 }}>Allow the camera to scan the check-in QR your manager shows, or go back and type the code.</Text>
          <Button label="Allow camera" onPress={requestPermission} />
          <View style={{ height: 8 }} />
          <Button label="Back" tone="light" onPress={close} />
        </Card>
      </Screen>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={onScan} />
      <View style={{ position: 'absolute', top: '25%', left: '15%', right: '15%', aspectRatio: 1, borderWidth: 3, borderColor: '#fff', borderRadius: 24, opacity: 0.85 }} />
      <View style={{ position: 'absolute', left: 16, right: 16, bottom: 40, gap: 12 }}>
        {problem ? <Message text={problem} /> : <Text style={{ color: '#fff', textAlign: 'center', fontSize: 16 }}>Point at the check-in QR in the ERP</Text>}
        <Button label="Cancel" tone="light" onPress={close} />
      </View>
    </View>
  );
}
