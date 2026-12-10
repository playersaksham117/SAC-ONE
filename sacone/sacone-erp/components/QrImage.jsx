'use client';

import { useEffect, useState } from 'react';

/** A QR code for a link or text, drawn in the browser (qrcode, loaded on first use). */
export default function QrImage({ link, size = 160, alt = 'QR code' }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let alive = true;
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(link, { margin: 1, width: 280, errorCorrectionLevel: 'M' }))
      .then((url) => { if (alive) setSrc(url); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [link]);
  if (!src) return <div className="animate-pulse rounded-xl bg-slate-100" style={{ width: size, height: size }} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} width={size} height={size} className="rounded-xl bg-white p-2 ring-1 ring-slate-200" />;
}
