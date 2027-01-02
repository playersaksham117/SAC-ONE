import { useState } from 'react';
import { Platform, Text } from 'react-native';
import { gmailUrl, mailtoUrl, webWhatsAppUrl, type MailDraft } from '../domain/share';
import { downloadBlob, renderPdfOnce } from '../lib/webPdf';
import { useSession } from '../store/session';
import { notify } from './dialogs';
import { Button, Row, colors, font, space } from './components';

type Way = 'whatsapp' | 'gmail' | 'mail';
const NAME: Record<Way, string> = { whatsapp: 'WhatsApp', gmail: 'Gmail', mail: 'the email app' };

/**
 * SAC-POS web: send a document by WhatsApp or email. The PDF is downloaded and WhatsApp / Gmail /
 * the mail app opens with the message filled in; the user attaches the PDF and sends it
 * (browser links cannot carry a file). Not shown in the phone app, which has the share sheet.
 */
export function WebShareButtons({ html, size, fileName, text, mobile, mail }: {
  html: () => string;
  size: 'A4' | 'A5';
  fileName: string;
  text: string;
  /** 10-digit mobile of the customer; without it WhatsApp asks for the chat. */
  mobile?: string | null;
  mail: MailDraft;
}) {
  const [busy, setBusy] = useState<Way | null>(null);
  const [sent, setSent] = useState<{ way: Way; blocked: boolean } | null>(null);
  if (Platform.OS !== 'web') return null;

  const open = (way: Way): boolean => {
    if (way === 'mail') {
      const a = document.createElement('a');
      a.href = mailtoUrl(mail);
      a.click();
      return true;
    }
    const tab = window.open(way === 'gmail' ? gmailUrl(mail) : webWhatsAppUrl(text, mobile), '_blank');
    if (tab) tab.opener = null;
    return Boolean(tab);
  };

  const send = async (way: Way) => {
    if (!useSession.getState().currentUserId) { notify('Share', 'Unlock SAC-POS with your PIN first.'); return; }
    setBusy(way);
    setSent(null);
    try {
      // The PDF first: a tab in the background stops drawing, so it could not be made after WhatsApp opens.
      downloadBlob(await renderPdfOnce(html(), size), fileName);
      setSent({ way, blocked: !open(way) });
    } catch (e) {
      notify('Share', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Row gap={space.sm} style={{ flexWrap: 'wrap', marginTop: space.sm }}>
        <Button title="WhatsApp" icon="logo-whatsapp" variant="secondary" loading={busy === 'whatsapp'} disabled={Boolean(busy)} onPress={() => send('whatsapp')} testID="web-share-whatsapp" />
        <Button title="Gmail" icon="mail-outline" variant="secondary" loading={busy === 'gmail'} disabled={Boolean(busy)} onPress={() => send('gmail')} testID="web-share-gmail" />
        <Button title="Email app" icon="mail-open-outline" variant="secondary" loading={busy === 'mail'} disabled={Boolean(busy)} onPress={() => send('mail')} testID="web-share-mail" />
      </Row>
      {sent?.blocked ? (
        <Button title={`Open ${NAME[sent.way]}`} icon="open-outline" style={{ marginTop: space.sm }} onPress={() => setSent({ way: sent.way, blocked: !open(sent.way) })} testID="web-share-open" />
      ) : null}
      <Text style={{ color: colors.textMuted, fontSize: font.xs, marginTop: space.xs }}>
        {sent
          ? `${fileName} is in Downloads. ${sent.blocked ? `The browser stopped the new tab: press Open ${NAME[sent.way]}, then attach` : `Attach`} the PDF and send.`
          : 'Downloads the PDF and opens the message filled in; attach the PDF and send.'}
      </Text>
    </>
  );
}
