import zlib from 'zlib';

/**
 * Gzip API replies (JSON, CSV, text) of 1 KB or more for clients that accept it. Product lists
 * and the SAC-POS product download shrink about 10–15×, so screens and phone syncs load faster
 * on slow Wi-Fi / mobile data. Only res.send / res.json bodies are compressed: the real-time
 * event stream (res.write) and file downloads (streams) pass through untouched.
 */
const MIN_BYTES = 1024;
/** Bigger replies (full product lists, reports) are compressed off the main thread. */
const ASYNC_BYTES = 64 * 1024;
const COMPRESSIBLE = /json|text|csv|javascript|xml/i;

export function compressReplies() {
  return (req, res, next) => {
    if (!/\bgzip\b/i.test(String(req.headers['accept-encoding'] || '')) || req.method === 'HEAD') return next();
    const send = res.send.bind(res);
    res.send = (body) => {
      if (res.getHeader('Content-Encoding') || (typeof body !== 'string' && !Buffer.isBuffer(body))) return send(body);
      const type = String(res.getHeader('Content-Type') || (typeof body === 'string' ? 'text/html; charset=utf-8' : ''));
      const raw = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
      if (raw.length < MIN_BYTES || !COMPRESSIBLE.test(type) || res.statusCode === 204 || res.statusCode === 304) return send(body);
      res.setHeader('Content-Type', type);
      res.setHeader('Content-Encoding', 'gzip');
      res.append('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      if (raw.length < ASYNC_BYTES) return send(zlib.gzipSync(raw, { level: 6 }));
      zlib.gzip(raw, { level: 6 }, (err, zipped) => {
        if (err) {
          res.removeHeader('Content-Encoding');
          send(body);
        } else {
          send(zipped);
        }
      });
      return res;
    };
    next();
  };
}
