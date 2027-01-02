import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppError } from '../core/http.js';
import { API_ROOT } from '../cloud/snapshot.js';
import { authService } from './index.js';

/**
 * App updates for SAC-POS and the SACONE Staff app (one updater each, same method).
 *
 * GitHub Actions builds the APK and publishes a release tagged `<app>-v<version>-b<build>` with two
 * assets: `<app>.apk` and `<app>.json` ({ versionName, versionCode, sha256, size, notes, commit,
 * publishedAt }). This server copies the newest release into data/app-releases/ (checked at start
 * and every 30 minutes, or on demand from the ERP), verifies its SHA-256, and serves it to phones
 * over the shop network, so phones need no internet of their own to update.
 */

const REPO = process.env.SAC_POS_RELEASE_REPO || 'playersaksham117/SAC-ONE';
const CHECK_EVERY_MS = 30 * 60 * 1000;
const KEEP = 2;
const RELEASES = path.join(API_ROOT, 'data', 'app-releases');

async function getJson(url) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'sacone-api' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${url}`);
  return res.json();
}

/** Build number from a tag like sac-pos-v1.1.10-b4400 (0 when the tag has none). */
export function releaseBuild(tag) {
  const m = String(tag).match(/-b(\d+)$/);
  return m ? Number(m[1]) : 0;
}

/**
 * Newest published release of an app (tag `<app>-v*`) with both assets: the highest build
 * number, else the latest published. GitHub's list order is not by version (1.1.9 can come
 * before 1.1.10), so the first one listed is not necessarily the newest.
 */
export function pickNewest(releases, app = 'sac-pos') {
  let best = null;
  for (const r of releases || []) {
    if (r.draft || r.prerelease || !String(r.tag_name).startsWith(`${app}-v`)) continue;
    const apk = (r.assets || []).find((a) => a.name === `${app}.apk`);
    const meta = (r.assets || []).find((a) => a.name === `${app}.json`);
    if (!apk || !meta) continue;
    const key = [releaseBuild(r.tag_name), Date.parse(r.published_at || r.created_at || 0) || 0];
    if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && key[1] > best.key[1])) best = { key, release: r, apk, meta };
  }
  return best ? { release: best.release, apk: best.apk, meta: best.meta } : null;
}

async function download(url, file) {
  const res = await fetch(url, { headers: { 'User-Agent': 'sacone-api' }, redirect: 'follow', signal: AbortSignal.timeout(15 * 60 * 1000) });
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status})`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
  });
}

function publicMeta(m) {
  return m ? {
    versionName: m.versionName, versionCode: m.versionCode, size: m.size, sha256: m.sha256,
    notes: m.notes, publishedAt: m.publishedAt, tag: m.tag,
  } : null;
}

/**
 *   app:    'sac-pos' | 'sacone-staff'
 *   dir:    where this server keeps the copied APKs and latest.json
 *   label:  start of the downloaded file name ("SAC-POS-1.1.27.apk")
 *   perms:  [view, edit] permission keys for the ERP status card
 *   offEnv: environment variable that switches the automatic check off ('off')
 */
function createUpdater({ app, dir, label, perms: [VIEW, EDIT], offEnv }) {
  const LATEST = path.join(dir, 'latest.json');
  const isApk = (f) => f.startsWith(`${app}-`) && /^\d+\.apk$/.test(f.slice(app.length + 1));
  const state = { checking: null, lastCheckAt: null, lastError: null };

  function readLatest() {
    try {
      const meta = JSON.parse(fs.readFileSync(LATEST, 'utf8'));
      return fs.existsSync(path.join(dir, meta.file)) ? meta : null;
    } catch {
      return null;
    }
  }

  async function check() {
    state.lastCheckAt = new Date().toISOString();
    try {
      const found = pickNewest(await getJson(`https://api.github.com/repos/${REPO}/releases?per_page=30`), app);
      if (!found) { state.lastError = null; return readLatest(); }
      const meta = await (await fetch(found.meta.browser_download_url, { redirect: 'follow', signal: AbortSignal.timeout(30000) })).json();
      const versionCode = Number(meta.versionCode);
      if (!Number.isInteger(versionCode) || versionCode < 1 || !/^[0-9a-f]{64}$/i.test(String(meta.sha256))) {
        throw new Error(`Release ${found.release.tag_name}: ${app}.json is incomplete`);
      }
      const current = readLatest();
      if (current && current.versionCode >= versionCode) { state.lastError = null; return current; }

      fs.mkdirSync(dir, { recursive: true });
      const name = `${app}-${versionCode}.apk`;
      const partial = path.join(dir, `${name}.part`);
      await download(found.apk.browser_download_url, partial);
      const digest = await sha256(partial);
      if (digest.toLowerCase() !== String(meta.sha256).toLowerCase()) {
        fs.rmSync(partial, { force: true });
        throw new Error(`Release ${found.release.tag_name}: APK checksum does not match`);
      }
      fs.renameSync(partial, path.join(dir, name));
      const latest = {
        versionName: String(meta.versionName || ''),
        versionCode,
        sha256: digest,
        size: fs.statSync(path.join(dir, name)).size,
        notes: String(meta.notes || '').slice(0, 2000),
        commit: meta.commit || null,
        publishedAt: meta.publishedAt || found.release.published_at,
        tag: found.release.tag_name,
        file: name,
        fetchedAt: new Date().toISOString(),
      };
      fs.writeFileSync(LATEST, JSON.stringify(latest, null, 2));
      // keep the newest few APKs only
      const code = (f) => Number(f.slice(app.length + 1, -4));
      const apks = fs.readdirSync(dir).filter(isApk).sort((a, b) => code(b) - code(a));
      for (const old of apks.slice(KEEP)) fs.rmSync(path.join(dir, old), { force: true });
      state.lastError = null;
      return latest;
    } catch (e) {
      state.lastError = e.message;
      return readLatest();
    }
  }

  return {
    /** Check now unless a check is already running (shared promise). */
    refresh() {
      state.checking ??= check().finally(() => { state.checking = null; });
      return state.checking;
    },

    start() {
      if (process.env[offEnv] === 'off') return;
      setTimeout(() => this.refresh().catch(() => undefined), 10_000).unref();
      setInterval(() => this.refresh().catch(() => undefined), CHECK_EVERY_MS).unref();
    },

    /** For phones: the newest app this server holds. */
    latest() {
      return { latest: publicMeta(readLatest()) };
    },

    /** Absolute path of a held APK, for streaming to a phone. */
    apkFile(versionCode) {
      const m = readLatest();
      if (!m || (versionCode && Number(versionCode) !== m.versionCode)) throw new AppError('That app version is not available on this server', 404, 'APP_NOT_FOUND');
      return { file: path.join(dir, m.file), name: `${label}-${m.versionName || m.versionCode}.apk`, size: m.size };
    },

    /** ERP status card: what phones will be offered, and the last check. */
    status(actor) {
      authService.checkPermission(actor.permissions, VIEW);
      return { repo: REPO, latest: publicMeta(readLatest()), lastCheckAt: state.lastCheckAt, lastError: state.lastError, checking: Boolean(state.checking) };
    },

    async checkNow(actor) {
      authService.checkPermission(actor.permissions, EDIT);
      await this.refresh();
      return this.status(actor);
    },
  };
}

/** SAC-POS: data/app-releases/ (as before), offered to paired phones and in ERP → POS Devices. */
export const appUpdateService = createUpdater({
  app: 'sac-pos', dir: RELEASES, label: 'SAC-POS', perms: ['pos.devices.view', 'pos.devices.edit'], offEnv: 'SAC_POS_UPDATES',
});

/** SACONE Staff: data/app-releases/staff/, offered in the Staff app and in ERP → Employees & Payroll. */
export const staffAppUpdateService = createUpdater({
  app: 'sacone-staff', dir: path.join(RELEASES, 'staff'), label: 'SACONE-Staff', perms: ['hr.employees.view', 'hr.employees.edit'], offEnv: 'STAFF_APP_UPDATES',
});
