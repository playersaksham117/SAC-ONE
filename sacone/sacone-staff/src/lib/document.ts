import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

/** Android's HTML → PDF enlarges text ("font boosting"); the payslip sets its own @page margins. */
const NO_TEXT_BOOST = '<style>html,body{-webkit-text-size-adjust:100%!important;text-size-adjust:100%!important}</style>';
const forNative = (html: string) => (html.includes('</head>') ? html.replace('</head>', `${NO_TEXT_BOOST}</head>`) : NO_TEXT_BOOST + html);
const A4 = { width: 595, height: 842 };

/** Web: print the document alone from a hidden frame (the dialog's "Save as PDF" gives the file). */
function printOnWeb(html: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
  document.body.appendChild(frame);
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60000);
  };
  frame.srcdoc = html;
}

/** Save the payslip as a PDF and open the share sheet (Files, WhatsApp, Drive …). */
export async function sharePdf(html: string, title: string): Promise<void> {
  if (Platform.OS === 'web') { printOnWeb(html); return; }
  const { uri } = await Print.printToFileAsync({ html: forNative(html), ...A4 });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: title, UTI: 'com.adobe.pdf' });
  } else {
    await Print.printAsync({ uri });
  }
}

export async function printHtml(html: string): Promise<void> {
  if (Platform.OS === 'web') { printOnWeb(html); return; }
  await Print.printAsync({ html: forNative(html), ...A4 });
}
