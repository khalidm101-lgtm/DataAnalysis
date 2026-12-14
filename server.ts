import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_SOURCES = new Set(['forex_pk_interbank', 'forex_pk_open', 'yahoo']);
const ALLOWED_RANGES = new Set(['all', '1y', '2y', '5y', '10y']);
const ALLOWED_INTERVALS = new Set(['1d', '1wk', '1mo']);
const ALLOWED_RATE_SIDES = new Set(['buying', 'selling']);

const ALLOWED_AUDIO_MIME_MAP: Record<string, string> = {
  'audio/webm': 'audio/webm',
  'audio/mp4': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/ogg': 'audio/ogg',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/mpeg': 'audio/mp3',
  'audio/mp3': 'audio/mp3',
  'audio/aac': 'audio/aac',
  'audio/flac': 'audio/flac',
};

const MAX_AUDIO_BASE64_LENGTH = 16_000_000; // ~12 MB raw audio

const FOREX_PK_EARLIEST_DATE = '2006-01-14';
const CACHE_TTL_MS = 15 * 60 * 1000;

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          close?: Array<number | null>;
        }>;
      };
    }>;
    error?: {
      description?: string;
    } | null;
  };
}

interface ParsedExchangeRate {
  ExhDate: string;
  Dollar: number;
  Rupees: number;
}

interface HistoryPayload {
  source: string;
  sourceKey: string;
  rateSide: 'buying' | 'selling';
  range: string;
  interval: string;
  count: number;
  earliestDate: string | null;
  latestDate: string | null;
  liveBuying: number | null;
  liveSelling: number | null;
  liveDate: string | null;
  historicalBasis: string;
  rates: ParsedExchangeRate[];
}

const historyCache = new Map<string, { expiresAt: number; payload: HistoryPayload }>();

function getPktTodayIso(): string {
  const pktNow = new Date(Date.now() + 5 * 3600 * 1000);
  return pktNow.toISOString().slice(0, 10);
}

function addDaysIso(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function getStartDateForRange(range: string, endIso: string): string {
  if (range === 'all') return FOREX_PK_EARLIEST_DATE;
  const years =
    range === '10y' ? 10 : range === '5y' ? 5 : range === '2y' ? 2 : 1;
  const dt = new Date(`${endIso}T00:00:00Z`);
  dt.setUTCFullYear(dt.getUTCFullYear() - years);
  const candidate = dt.toISOString().slice(0, 10);
  return candidate < FOREX_PK_EARLIEST_DATE ? FOREX_PK_EARLIEST_DATE : candidate;
}

function parseForexPkPageDate(cleanText: string): string {
  const m = /(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,\s+([A-Za-z]+)\s+(\d{1,2})\s+(\d{4})/i.exec(
    cleanText
  );
  if (m) {
    const months: Record<string, string> = {
      jan: '01',
      feb: '02',
      mar: '03',
      apr: '04',
      may: '05',
      jun: '06',
      jul: '07',
      aug: '08',
      sep: '09',
      oct: '10',
      nov: '11',
      dec: '12',
    };
    const mm = months[m[1].slice(0, 3).toLowerCase()];
    if (mm) {
      return `${m[3]}-${mm}-${m[2].padStart(2, '0')}`;
    }
  }
  return getPktTodayIso();
}

async function fetchForexPkLive(market: 'interbank' | 'open'): Promise<{
  buying: number;
  selling: number;
  liveDate: string;
}> {
  const url =
    market === 'interbank'
      ? 'https://www.forex.pk/inter_bank_rates.asp'
      : 'https://www.forex.pk/open_market_rates.asp';

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; MeridianLedger/1.0)',
      Accept: 'text/html',
    },
  });
  if (!response.ok) {
    throw new Error(`Forex.pk live page returned HTTP ${response.status}`);
  }
  const html = await response.text();
  const clean = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');

  const match = /US Dollar\s+USD\s+([\d.]+)\s+([\d.]+)/i.exec(clean);
  if (!match) {
    throw new Error('Could not parse live USD/PKR buying and selling rates from Forex.pk.');
  }

  const buying = Number(match[1]);
  const selling = Number(match[2]);
  if (!Number.isFinite(buying) || !Number.isFinite(selling) || buying <= 0 || selling <= 0) {
    throw new Error('Invalid live USD/PKR rate values returned by Forex.pk.');
  }

  return {
    buying,
    selling,
    liveDate: parseForexPkPageDate(clean),
  };
}

function parseApexSeries(html: string): Array<{ date: string; rate: number }> {
  const catMatch = /categories:\s*\[([^\]]+)\]/.exec(html);
  const dataMatch = /data:\s*\[([^\]]+)\]/.exec(html);
  if (!catMatch || !dataMatch) return [];

  const dates = Array.from(catMatch[1].matchAll(/['"](\d{4}-\d{2}-\d{2})['"]/g)).map(
    (m) => m[1]
  );
  const values = dataMatch[1]
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);

  const out: Array<{ date: string; rate: number }> = [];
  const len = Math.min(dates.length, values.length);
  for (let i = 0; i < len; i++) {
    out.push({ date: dates[i], rate: values[i] });
  }
  return out;
}

async function fetchForexPkArchiveChunk(
  market: 'interbank' | 'open',
  fromIso: string,
  toIso: string
): Promise<Array<{ date: string; rate: number }>> {
  const [y1, m1, d1] = fromIso.split('-');
  const [y2, m2, d2] = toIso.split('-');
  const endpoint =
    market === 'interbank'
      ? 'https://www.forex.pk/currency-inter.php?send=Y'
      : 'https://www.forex.pk/currency-open.php?send=Y';

  const body = new URLSearchParams({
    base: 'pkr',
    curr: 'usd',
    day1: d1,
    month1: m1,
    year1: y1,
    day2: d2,
    month2: m2,
    year2: y2,
    btnShow2: 'Show',
  });

  const response = await fetch(endpoint, {
    method: 'POST',
    body: body.toString(),
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; MeridianLedger/1.0)',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
  });
  if (!response.ok) {
    throw new Error(`Forex.pk archive returned HTTP ${response.status}`);
  }
  const html = await response.text();
  return parseApexSeries(html);
}

async function fetchForexPkUsdPkr(
  market: 'interbank' | 'open',
  rateSide: 'buying' | 'selling',
  range: string,
  interval: string
): Promise<HistoryPayload> {
  const live = await fetchForexPkLive(market);
  const startIso = getStartDateForRange(range, live.liveDate);

  // Forex.pk returns daily points for <=90-day windows and weekly points for 1-year windows.
  const chunkDays = interval === '1d' ? 85 : 360;
  const chunks: Array<[string, string]> = [];
  let cursor = startIso;
  while (cursor <= live.liveDate) {
    const nextEnd = addDaysIso(cursor, chunkDays);
    const to = nextEnd > live.liveDate ? live.liveDate : nextEnd;
    chunks.push([cursor, to]);
    cursor = addDaysIso(to, 1);
  }

  const archivedSellingByDate = new Map<string, number>();
  const BATCH_SIZE = 8;
  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    const batch = chunks.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(([from, to]) => fetchForexPkArchiveChunk(market, from, to))
    );
    for (const pts of results) {
      for (const pt of pts) {
        if (pt.date >= startIso && pt.date <= live.liveDate) {
          archivedSellingByDate.set(pt.date, pt.rate);
        }
      }
    }
  }

  // Forex.pk archives Interbank/Open Market Selling rates historically and exposes live Buying & Selling today.
  const spreadRatio = rateSide === 'buying' ? live.buying / live.selling : 1;
  const convertedByDate = new Map<string, number>();

  for (const [date, archivedSelling] of archivedSellingByDate.entries()) {
    const adjusted =
      rateSide === 'buying'
        ? Math.round(archivedSelling * spreadRatio * 100) / 100
        : Math.round(archivedSelling * 100) / 100;
    if (adjusted > 0) {
      convertedByDate.set(date, adjusted);
    }
  }

  // Always set exact live Buying or Selling rate on liveDate.
  convertedByDate.set(live.liveDate, rateSide === 'buying' ? live.buying : live.selling);

  let entries = Array.from(convertedByDate.entries()).sort((a, b) => a[0].localeCompare(b[0]));

  if (interval === '1mo') {
    const byMonth = new Map<string, [string, number]>();
    for (const entry of entries) {
      byMonth.set(entry[0].slice(0, 7), entry);
    }
    entries = Array.from(byMonth.values());
  }

  const rates: ParsedExchangeRate[] = entries
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([ExhDate, Rupees]) => ({
      ExhDate,
      Dollar: 1,
      Rupees,
    }));

  if (rates.length === 0) {
    throw new Error('No historical USD/PKR rate points returned by Forex.pk.');
  }

  const marketLabel = market === 'interbank' ? 'Interbank' : 'Open Market';
  const sideLabel = rateSide === 'buying' ? 'Buying' : 'Selling';
  const spreadPkr = Math.round((live.selling - live.buying) * 100) / 100;

  return {
    source: `Forex.pk ${marketLabel} (${sideLabel})`,
    sourceKey: market === 'interbank' ? 'forex_pk_interbank' : 'forex_pk_open',
    rateSide,
    range,
    interval,
    count: rates.length,
    earliestDate: rates[rates.length - 1]?.ExhDate ?? null,
    latestDate: rates[0]?.ExhDate ?? null,
    liveBuying: live.buying,
    liveSelling: live.selling,
    liveDate: live.liveDate,
    historicalBasis:
      rateSide === 'buying'
        ? `Exact live ${marketLabel} Buying (Rs ${live.buying}) on ${live.liveDate}; historical archive (since ${FOREX_PK_EARLIEST_DATE}) derived from Forex.pk ${marketLabel} Selling adjusted by live Buying/Selling spread (Rs ${spreadPkr}).`
        : `Forex.pk ${marketLabel} Selling archive (since ${FOREX_PK_EARLIEST_DATE}) with live rate Rs ${live.selling} on ${live.liveDate}.`,
    rates,
  };
}

async function fetchYahooUsdPkr(range: string, interval: string): Promise<HistoryPayload> {
  const yahooRange = range === 'all' ? 'max' : range;
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  let lastError: Error | null = null;

  for (const host of hosts) {
    const url = `https://${host}/v8/finance/chart/PKR=X?range=${encodeURIComponent(yahooRange)}&interval=${encodeURIComponent(interval)}`;
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; MeridianLedger/1.0)',
          Accept: 'application/json',
        },
      });
      if (!response.ok) {
        throw new Error(`Upstream returned HTTP ${response.status}`);
      }
      const data = (await response.json()) as YahooChartResponse;
      if (data.chart?.error) {
        throw new Error(data.chart.error.description ?? 'Upstream chart error');
      }

      const result = data.chart?.result?.[0];
      const timestamps = result?.timestamp ?? [];
      const closes = result?.indicators?.quote?.[0]?.close ?? [];

      const byDate = new Map<string, number>();
      for (let i = 0; i < timestamps.length; i++) {
        const ts = timestamps[i];
        const close = closes[i];
        if (typeof ts !== 'number' || typeof close !== 'number' || !Number.isFinite(close) || close <= 0) {
          continue;
        }
        const isoDate = new Date(ts * 1000).toISOString().slice(0, 10);
        const rounded = Math.round(close * 10000) / 10000;
        byDate.set(isoDate, rounded);
      }

      const rates: ParsedExchangeRate[] = Array.from(byDate.entries())
        .sort((a, b) => b[0].localeCompare(a[0]))
        .map(([ExhDate, Rupees]) => ({
          ExhDate,
          Dollar: 1,
          Rupees,
        }));

      if (rates.length === 0) {
        throw new Error('No historical USD/PKR rate points returned.');
      }

      return {
        source: 'Yahoo Finance (PKR=X)',
        sourceKey: 'yahoo',
        rateSide: 'buying',
        range,
        interval,
        count: rates.length,
        earliestDate: rates[rates.length - 1]?.ExhDate ?? null,
        latestDate: rates[0]?.ExhDate ?? null,
        liveBuying: null,
        liveSelling: null,
        liveDate: rates[0]?.ExhDate ?? null,
        historicalBasis: 'Yahoo Finance PKR=X market close series.',
        rates,
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError ?? new Error('Unable to fetch historical USD/PKR rates from online sources.');
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = date.getSeconds();
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | ((seconds >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function buildZipBuffer(files: Array<{ relPath: string; data: Buffer; mtime: Date }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.relPath, 'utf8');
    const crc = computeCrc32(file.data);
    const compressed = zlib.deflateRawSync(file.data, { level: 6 });
    const { dosTime, dosDate } = toDosDateTime(file.mtime);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // compression method: Deflate
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x031e, 4); // version made by: Unix / 3.0
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(8, 10); // compression method: Deflate
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // local header offset

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuffer, eocd]);
}

const AUTH_STORE_PATH = path.resolve(__dirname, '.meridian-auth-store.json');
const LEGACY_CAR_AUTH_STORE_PATH = path.resolve(__dirname, '.meridian-car-auth-store.json');
const CAR_SEED_DB_PATH = path.resolve(__dirname, '.meridian-car-business-seed.db');
const CAR_SEED_META_PATH = path.resolve(__dirname, '.meridian-car-business-seed.meta.json');
const CAR_EXTRACTS_PATH = path.resolve(__dirname, '.meridian-car-extracts.json');
const SESSION_SECRET_PATH = path.resolve(__dirname, '.meridian-session-secret');
const MAX_CAR_SEED_BYTES = 25 * 1024 * 1024;
const MAX_CAR_EXTRACT_BYTES = 16 * 1024 * 1024;
const MAX_STORED_EXTRACTS = 25;

function loadOrCreateSessionSigningSecret(): string {
  const envSecret = process.env.LEDGER_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  try {
    if (fs.existsSync(SESSION_SECRET_PATH)) {
      const existing = fs.readFileSync(SESSION_SECRET_PATH, 'utf8').trim();
      if (/^[0-9a-f]{64,}$/i.test(existing)) {
        return existing;
      }
    }
  } catch {
    // Fall through to generate a new secret
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(SESSION_SECRET_PATH, generated, { mode: 0o600 });
  } catch {
    // Ignore write failure in read-only runtimes
  }
  return generated;
}

const SESSION_SIGNING_SECRET = loadOrCreateSessionSigningSecret();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 8;

interface StoredCredentialRecord {
  version: number;
  salt: string;
  hash: string;
  updatedAt: string;
}

interface CarSeedMetadata {
  fileName: string;
  publishedAt: string;
  txCount: number;
  payeeCount: number;
  categoryCount: number;
  byteLength: number;
}

interface StoredCarExtractRecord {
  id: string;
  createdAt: string;
  label: string;
  importedAt: string | null;
  summary: {
    newCount: number;
    modifiedCount: number;
    unchangedCount: number;
    totalCount: number;
  };
  payload: Record<string, unknown>;
}

let cachedClaimedCredential: StoredCredentialRecord | null | undefined;
const failedLoginTracker = new Map<string, { count: number; resetAt: number }>();

function getEnvAccessPassword(): string {
  return (
    process.env.LEDGER_ACCESS_PASSWORD?.trim() ||
    process.env.CAR_LEDGER_ACCESS_PASSWORD?.trim() ||
    ''
  );
}

function readCredentialFile(filePath: string): StoredCredentialRecord | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredCredentialRecord>;
    if (
      typeof parsed.salt === 'string' &&
      typeof parsed.hash === 'string' &&
      parsed.salt.length >= 16 &&
      parsed.hash.length >= 64
    ) {
      return {
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        salt: parsed.salt,
        hash: parsed.hash,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      };
    }
  } catch {
    // Ignore malformed file and treat as unclaimed
  }
  return null;
}

function loadClaimedCredential(): StoredCredentialRecord | null {
  if (cachedClaimedCredential !== undefined) {
    return cachedClaimedCredential;
  }
  const primary = readCredentialFile(AUTH_STORE_PATH);
  if (primary) {
    cachedClaimedCredential = primary;
    return primary;
  }
  // One-time migration fallback if only legacy car auth store exists
  const legacyCar = readCredentialFile(LEGACY_CAR_AUTH_STORE_PATH);
  if (legacyCar) {
    try {
      fs.writeFileSync(AUTH_STORE_PATH, JSON.stringify(legacyCar), { mode: 0o600 });
    } catch {
      // Ignore write error on fallback read
    }
    cachedClaimedCredential = legacyCar;
    return legacyCar;
  }
  cachedClaimedCredential = null;
  return null;
}

function saveClaimedCredential(password: string, nextVersion: number): StoredCredentialRecord {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  const record: StoredCredentialRecord = {
    version: nextVersion,
    salt,
    hash,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(AUTH_STORE_PATH, JSON.stringify(record), { mode: 0o600 });
  if (fs.existsSync(LEGACY_CAR_AUTH_STORE_PATH)) {
    try {
      fs.unlinkSync(LEGACY_CAR_AUTH_STORE_PATH);
    } catch {
      // Ignore cleanup failure
    }
  }
  cachedClaimedCredential = record;
  return record;
}

function getCurrentCredentialVersion(): string {
  const envPass = getEnvAccessPassword();
  if (envPass) {
    return crypto
      .createHmac('sha256', SESSION_SIGNING_SECRET)
      .update(`unified:${envPass}`)
      .digest('hex')
      .slice(0, 16);
  }
  const claimed = loadClaimedCredential();
  return claimed ? `claimed-${claimed.version}-${claimed.updatedAt}` : 'unconfigured';
}

function verifyPasswordAgainstServer(candidate: string): boolean {
  const envPass = getEnvAccessPassword();
  if (envPass) {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(envPass).digest();
    return crypto.timingSafeEqual(a, b);
  }
  const claimed = loadClaimedCredential();
  if (!claimed) return false;
  try {
    const derived = crypto.scryptSync(candidate, claimed.salt, 64);
    const stored = Buffer.from(claimed.hash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

function issueSessionToken(): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = {
    sub: 'meridian-ledger-user',
    scope: 'unified',
    iat: Date.now(),
    exp: expiresAt,
    v: getCurrentCredentialVersion(),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return { token: `${payloadB64}.${sig}`, expiresAt };
}

function verifySessionToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      exp?: number;
      v?: string;
    };
    if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
      return false;
    }
    if (payload.v !== getCurrentCredentialVersion()) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function requireSessionAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Password unlock required.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || !verifySessionToken(token)) {
    res.status(401).json({ error: 'Session expired or invalid. Please unlock the ledger again.' });
    return;
  }
  next();
}

const requireCarBusinessAuth = requireSessionAuth;
const requireAnySessionAuth = requireSessionAuth;

function readCarSeedMeta(): CarSeedMetadata | null {
  try {
    if (!fs.existsSync(CAR_SEED_DB_PATH) || !fs.existsSync(CAR_SEED_META_PATH)) {
      return null;
    }
    const raw = fs.readFileSync(CAR_SEED_META_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CarSeedMetadata>;
    if (typeof parsed.publishedAt === 'string' && typeof parsed.byteLength === 'number') {
      return {
        fileName: typeof parsed.fileName === 'string' ? parsed.fileName : 'Car_Business_Ledger.db',
        publishedAt: parsed.publishedAt,
        txCount: typeof parsed.txCount === 'number' ? parsed.txCount : 0,
        payeeCount: typeof parsed.payeeCount === 'number' ? parsed.payeeCount : 0,
        categoryCount: typeof parsed.categoryCount === 'number' ? parsed.categoryCount : 0,
        byteLength: parsed.byteLength,
      };
    }
  } catch {
    // Ignore malformed metadata
  }
  return null;
}

function readStoredCarExtracts(): StoredCarExtractRecord[] {
  try {
    if (!fs.existsSync(CAR_EXTRACTS_PATH)) return [];
    const raw = fs.readFileSync(CAR_EXTRACTS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredCarExtractRecord[]) : [];
  } catch {
    return [];
  }
}

function writeStoredCarExtracts(records: StoredCarExtractRecord[]): void {
  fs.writeFileSync(CAR_EXTRACTS_PATH, JSON.stringify(records.slice(0, MAX_STORED_EXTRACTS)), {
    mode: 0o600,
  });
}

function getClientRateLimitKey(req: Request): string {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  return `unified:${ip}`;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '35mb' }));

  const isStandaloneCarEdition = (): boolean => {
    if (process.env.VITE_APP_EDITION === 'car_business') return true;
    try {
      const editionPath = path.resolve(__dirname, 'src', 'config', 'appEdition.ts');
      if (fs.existsSync(editionPath)) {
        const src = fs.readFileSync(editionPath, 'utf8');
        return /DEFAULT_APP_EDITION\s*(?::\s*AppEdition\s*)?=\s*['"]car_business['"]/.test(src);
      }
    } catch {
      // ignore read errors
    }
    return false;
  };

  app.get('/car-business.webmanifest', (_req, res) => {
    const standalone = isStandaloneCarEdition();
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.json({
      id: standalone ? '/' : '/car-business',
      name: standalone ? 'Car Business Ledger' : 'Meridian Car Business Ledger',
      short_name: 'Car Ledger',
      description: 'Dedicated Car Business SQLite ledger for desktop, iPhone, and Android.',
      theme_color: '#0f172a',
      background_color: '#f8fafc',
      display: 'standalone',
      start_url: standalone ? '/' : '/car-business',
      scope: '/',
      icons: [
        {
          src: '/pwa-192x192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-maskable-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    });
  });

  const handleAuthStatus = (_req: Request, res: Response): void => {
    const envManaged = getEnvAccessPassword().length > 0;
    const configured = envManaged || loadClaimedCredential() !== null;
    const seedMeta = readCarSeedMeta();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured,
      envManaged,
      hasSeed: seedMeta !== null,
      seedMeta,
    });
  };

  const handleAuthSetup = (req: Request, res: Response): void => {
    const envManaged = getEnvAccessPassword().length > 0;
    if (envManaged || loadClaimedCredential() !== null) {
      res.status(403).json({ error: 'Password has already been configured for Meridian Ledger.' });
      return;
    }
    const body = req.body as { password?: unknown } | undefined;
    const password = typeof body?.password === 'string' ? body.password : '';
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }
    saveClaimedCredential(password, 1);
    const { token, expiresAt } = issueSessionToken();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ token, expiresAt, envManaged: false });
  };

  const handleAuthLogin = (req: Request, res: Response): void => {
    const envManaged = getEnvAccessPassword().length > 0;
    const configured = envManaged || loadClaimedCredential() !== null;
    if (!configured) {
      res.status(409).json({ error: 'No password has been set yet. Complete first-time setup first.' });
      return;
    }

    const rateKey = getClientRateLimitKey(req);
    const now = Date.now();
    const existingLimit = failedLoginTracker.get(rateKey);
    if (existingLimit && existingLimit.resetAt > now && existingLimit.count >= MAX_FAILED_ATTEMPTS) {
      const waitMins = Math.max(1, Math.ceil((existingLimit.resetAt - now) / 60000));
      res.status(429).json({ error: `Too many failed attempts. Try again in ${waitMins} minute(s).` });
      return;
    }

    const body = req.body as { password?: unknown } | undefined;
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!password || password.length > 128) {
      res.status(400).json({ error: 'Please enter your password.' });
      return;
    }

    if (!verifyPasswordAgainstServer(password)) {
      const nextCount = existingLimit && existingLimit.resetAt > now ? existingLimit.count + 1 : 1;
      failedLoginTracker.set(rateKey, {
        count: nextCount,
        resetAt: existingLimit && existingLimit.resetAt > now ? existingLimit.resetAt : now + LOGIN_WINDOW_MS,
      });
      res.status(401).json({ error: 'Incorrect password. Please try again.' });
      return;
    }

    failedLoginTracker.delete(rateKey);
    const { token, expiresAt } = issueSessionToken();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ token, expiresAt, envManaged });
  };

  const handleChangePassword = (req: Request, res: Response): void => {
    if (getEnvAccessPassword().length > 0) {
      res.status(400).json({
        error: 'Password is controlled by the server LEDGER_ACCESS_PASSWORD secret. Update it in Settings → Secrets.',
      });
      return;
    }
    const body = req.body as { currentPassword?: unknown; newPassword?: unknown } | undefined;
    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
    if (!currentPassword || !verifyPasswordAgainstServer(currentPassword)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'New password must be between 6 and 128 characters.' });
      return;
    }
    const existing = loadClaimedCredential();
    saveClaimedCredential(newPassword, (existing?.version ?? 1) + 1);
    const { token, expiresAt } = issueSessionToken();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ token, expiresAt });
  };

  // Unified auth routes (single password & session token for both Main Ledger and Car Business Ledger)
  app.get('/api/auth/status', handleAuthStatus);
  app.get('/api/auth/verify', requireSessionAuth, (_req, res) => {
    const envManaged = getEnvAccessPassword().length > 0;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ valid: true, envManaged });
  });
  app.post('/api/auth/setup', handleAuthSetup);
  app.post('/api/auth/login', handleAuthLogin);
  app.post('/api/auth/change-password', requireSessionAuth, handleChangePassword);

  // Backward-compatible aliases pointing to the exact same unified auth
  app.get('/api/car-business/auth/status', handleAuthStatus);
  app.post('/api/car-business/auth/setup', handleAuthSetup);
  app.post('/api/car-business/auth/login', handleAuthLogin);
  app.post('/api/car-business/auth/change-password', requireSessionAuth, handleChangePassword);

  app.post('/api/car-business/publish-seed', requireSessionAuth, (req, res) => {
    try {
      const body = req.body as
        | {
            dbBase64?: unknown;
            fileName?: unknown;
            txCount?: unknown;
            payeeCount?: unknown;
            categoryCount?: unknown;
          }
        | undefined;
      if (!body || typeof body.dbBase64 !== 'string' || !body.dbBase64.trim()) {
        res.status(400).json({ error: 'Missing Car Business SQLite database payload.' });
        return;
      }
      const cleanBase64 = body.dbBase64.replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
        res.status(400).json({ error: 'Invalid base64 SQLite payload.' });
        return;
      }
      const dbBuffer = Buffer.from(cleanBase64, 'base64');
      if (dbBuffer.byteLength < 100 || dbBuffer.byteLength > MAX_CAR_SEED_BYTES) {
        res.status(400).json({ error: 'Car Business SQLite database exceeds the 25 MB limit or is empty.' });
        return;
      }
      const sqliteMagic = dbBuffer.subarray(0, 16).toString('utf8');
      if (sqliteMagic !== 'SQLite format 3\0') {
        res.status(400).json({ error: 'Uploaded data is not a valid SQLite 3 database.' });
        return;
      }

      const rawName = typeof body.fileName === 'string' ? body.fileName.trim() : '';
      const safeName = rawName.replace(/[^a-zA-Z0-9._ -]/g, '').slice(0, 80) || 'Car_Business_Ledger.db';
      const meta: CarSeedMetadata = {
        fileName: safeName,
        publishedAt: new Date().toISOString(),
        txCount: typeof body.txCount === 'number' && Number.isFinite(body.txCount) ? Math.trunc(body.txCount) : 0,
        payeeCount: typeof body.payeeCount === 'number' && Number.isFinite(body.payeeCount) ? Math.trunc(body.payeeCount) : 0,
        categoryCount:
          typeof body.categoryCount === 'number' && Number.isFinite(body.categoryCount)
            ? Math.trunc(body.categoryCount)
            : 0,
        byteLength: dbBuffer.byteLength,
      };

      fs.writeFileSync(CAR_SEED_DB_PATH, dbBuffer, { mode: 0o600 });
      fs.writeFileSync(CAR_SEED_META_PATH, JSON.stringify(meta), { mode: 0o600 });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, meta });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to publish Car Business database.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/car-business/seed-db', requireCarBusinessAuth, (_req, res) => {
    try {
      const meta = readCarSeedMeta();
      if (!meta || !fs.existsSync(CAR_SEED_DB_PATH)) {
        res.status(404).json({ error: 'No Car Business data has been published by the owner yet.' });
        return;
      }
      const bytes = fs.readFileSync(CAR_SEED_DB_PATH);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        dbBase64: bytes.toString('base64'),
        meta,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load Car Business seed database.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/car-business/extracts', requireCarBusinessAuth, (req, res) => {
    try {
      const body = req.body as { label?: unknown; payload?: unknown } | undefined;
      if (!body || !body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload)) {
        res.status(400).json({ error: 'Invalid Car Business extract payload.' });
        return;
      }
      const payload = body.payload as Record<string, unknown>;
      if (
        payload.format !== 'meridian-car-business-extract-v1' ||
        payload.version !== 1 ||
        !Array.isArray(payload.transactions)
      ) {
        res.status(400).json({ error: 'Unrecognized Car Business extract format.' });
        return;
      }
      const rawJson = JSON.stringify(payload);
      if (Buffer.byteLength(rawJson, 'utf8') > MAX_CAR_EXTRACT_BYTES) {
        res.status(400).json({ error: 'Extract bundle exceeds the 16 MB limit.' });
        return;
      }

      const txs = payload.transactions as Array<{ status?: unknown }>;
      let newCount = 0;
      let modifiedCount = 0;
      let unchangedCount = 0;
      for (const tx of txs) {
        if (tx?.status === 'new') newCount += 1;
        else if (tx?.status === 'modified') modifiedCount += 1;
        else unchangedCount += 1;
      }

      const rawLabel = typeof body.label === 'string' ? body.label.trim() : '';
      const safeLabel =
        rawLabel.slice(0, 80) ||
        `Car Business Extract (${newCount} new, ${modifiedCount} updated)`;

      const record: StoredCarExtractRecord = {
        id: `carext_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        createdAt: new Date().toISOString(),
        label: safeLabel,
        importedAt: null,
        summary: {
          newCount,
          modifiedCount,
          unchangedCount,
          totalCount: txs.length,
        },
        payload,
      };

      const existing = readStoredCarExtracts();
      writeStoredCarExtracts([record, ...existing]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        extract: {
          id: record.id,
          createdAt: record.createdAt,
          label: record.label,
          summary: record.summary,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to store Car Business extract.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/car-business/extracts', requireSessionAuth, (_req, res) => {
    const records = readStoredCarExtracts();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ extracts: records });
  });

  app.post('/api/car-business/extracts/:id/mark-imported', requireSessionAuth, (req, res) => {
    const targetId = String(req.params.id ?? '').trim();
    const records = readStoredCarExtracts();
    let found = false;
    const updated = records.map((rec) => {
      if (rec.id !== targetId) return rec;
      found = true;
      return { ...rec, importedAt: new Date().toISOString() };
    });
    if (!found) {
      res.status(404).json({ error: 'Extract not found.' });
      return;
    }
    writeStoredCarExtracts(updated);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.delete('/api/car-business/extracts/:id', requireSessionAuth, (req, res) => {
    const targetId = String(req.params.id ?? '').trim();
    const records = readStoredCarExtracts();
    const next = records.filter((rec) => rec.id !== targetId);
    writeStoredCarExtracts(next);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.post('/api/transcribe-audio', requireAnySessionAuth, async (req, res) => {
    try {
      const body = req.body as { audioBase64?: unknown; mimeType?: unknown } | undefined;
      if (!body || typeof body.audioBase64 !== 'string' || typeof body.mimeType !== 'string') {
        res.status(400).json({ error: 'Missing audioBase64 or mimeType in request body.' });
        return;
      }

      const rawMime = body.mimeType.split(';')[0].trim().toLowerCase();
      const normalizedMimeType = ALLOWED_AUDIO_MIME_MAP[rawMime];
      if (!normalizedMimeType) {
        res.status(400).json({ error: `Unsupported audio MIME type: ${rawMime || 'unknown'}.` });
        return;
      }

      const cleanBase64 = body.audioBase64.replace(/\s+/g, '');
      if (!cleanBase64 || cleanBase64.length > MAX_AUDIO_BASE64_LENGTH) {
        res.status(400).json({ error: 'Audio recording is empty or exceeds the 12 MB limit.' });
        return;
      }
      if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
        res.status(400).json({ error: 'Invalid base64 audio payload.' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(503).json({
          error: 'Audio transcription requires GEMINI_API_KEY to be configured on the server.',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const audioPart = {
        inlineData: {
          mimeType: normalizedMimeType,
          data: cleanBase64,
        },
      };

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            audioPart,
            {
              text: 'Transcribe this audio accurately into plain text for a financial ledger note. Output only the spoken words without commentary or markdown.',
            },
          ],
        },
      });

      const text = (response.text ?? '').trim();
      res.json({ text });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to transcribe audio.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/exchange-rates/history', requireAnySessionAuth, async (req, res) => {
    const rawSource = typeof req.query.source === 'string' ? req.query.source : 'forex_pk_interbank';
    const rawRange = typeof req.query.range === 'string' ? req.query.range : 'all';
    const rawInterval = typeof req.query.interval === 'string' ? req.query.interval : '1d';
    const rawSide = typeof req.query.rateSide === 'string' ? req.query.rateSide : 'buying';

    const source = ALLOWED_SOURCES.has(rawSource) ? rawSource : 'forex_pk_interbank';
    const range = ALLOWED_RANGES.has(rawRange) ? rawRange : 'all';
    const interval = ALLOWED_INTERVALS.has(rawInterval) ? rawInterval : '1d';
    const rateSide = (ALLOWED_RATE_SIDES.has(rawSide) ? rawSide : 'buying') as 'buying' | 'selling';

    const cacheKey = `${source}|${rateSide}|${range}|${interval}`;
    const cached = historyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.payload);
      return;
    }

    try {
      let payload: HistoryPayload;
      if (source === 'forex_pk_interbank') {
        payload = await fetchForexPkUsdPkr('interbank', rateSide, range, interval);
      } else if (source === 'forex_pk_open') {
        payload = await fetchForexPkUsdPkr('open', rateSide, range, interval);
      } else {
        payload = await fetchYahooUsdPkr(range, interval);
      }

      historyCache.set(cacheKey, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        payload,
      });

      res.json(payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch exchange rates';
      res.status(502).json({ error: message });
    }
  });

  const collectAllowlistedProjectFiles = (
    projectRoot: string
  ): Array<{ relPath: string; data: Buffer; mtime: Date }> => {
    const allowlistedRootFiles = [
      'package.json',
      'package-lock.json',
      'bun.lock',
      'tsconfig.json',
      'vite.config.ts',
      'index.html',
      'server.ts',
      '.env.example',
      '.gitignore',
      'metadata.json',
      'README.md',
    ];
    const allowlistedDirs = ['src', 'public'];
    const MAX_FILES = 2000;
    const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

    const collected: Array<{ relPath: string; data: Buffer; mtime: Date }> = [];
    let totalBytes = 0;

    const isBlockedName = (name: string): boolean => {
      const lower = name.toLowerCase();
      if (
        lower === 'node_modules' ||
        lower === 'dist' ||
        lower === '.git' ||
        lower === '.aistudio' ||
        lower.startsWith('.meridian-')
      ) {
        return true;
      }
      if (lower.startsWith('.env') && lower !== '.env.example') return true;
      if (
        lower.endsWith('.db') ||
        lower.endsWith('.sqlite') ||
        lower.endsWith('.sqlite3') ||
        lower.endsWith('.pem') ||
        lower.endsWith('.key')
      ) {
        return true;
      }
      return false;
    };

    const addFileIfSafe = (absPath: string, relPath: string) => {
      if (collected.length >= MAX_FILES) {
        throw new Error('Project backup exceeded maximum file count.');
      }
      const resolved = path.resolve(absPath);
      if (!resolved.startsWith(projectRoot + path.sep)) return;
      const stat = fs.lstatSync(resolved);
      if (!stat.isFile() || stat.isSymbolicLink()) return;
      if (totalBytes + stat.size > MAX_TOTAL_BYTES) {
        throw new Error('Project backup exceeded maximum archive size.');
      }
      const data = fs.readFileSync(resolved);
      totalBytes += data.length;
      collected.push({
        relPath: relPath.split(path.sep).join('/'),
        data,
        mtime: stat.mtime,
      });
    };

    for (const fileName of allowlistedRootFiles) {
      if (isBlockedName(fileName)) continue;
      const abs = path.resolve(projectRoot, fileName);
      if (abs.startsWith(projectRoot + path.sep) && fs.existsSync(abs)) {
        addFileIfSafe(abs, fileName);
      }
    }

    const walkDir = (absDir: string, relDir: string) => {
      const resolvedDir = path.resolve(absDir);
      if (!resolvedDir.startsWith(projectRoot + path.sep) || !fs.existsSync(resolvedDir)) return;
      const dirStat = fs.lstatSync(resolvedDir);
      if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) return;

      const entries = fs.readdirSync(resolvedDir, { withFileTypes: true });
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.isSymbolicLink() || isBlockedName(entry.name)) continue;
        const childAbs = path.resolve(resolvedDir, entry.name);
        if (!childAbs.startsWith(projectRoot + path.sep)) continue;
        const childRel = path.posix.join(relDir, entry.name);
        if (entry.isDirectory()) {
          walkDir(childAbs, childRel);
        } else if (entry.isFile()) {
          addFileIfSafe(childAbs, childRel);
        }
      }
    };

    for (const dirName of allowlistedDirs) {
      walkDir(path.resolve(projectRoot, dirName), dirName);
    }

    return collected;
  };

  app.get('/api/backup-source', requireSessionAuth, (_req, res) => {
    try {
      const projectRoot = path.resolve(__dirname);
      const collected = collectAllowlistedProjectFiles(projectRoot);

      if (collected.length === 0) {
        res.status(404).json({ error: 'Source files are not available in this runtime environment.' });
        return;
      }

      const restoreGuide = Buffer.from(
        [
          'Meridian Ledger - Local Backup & Restore Guide',
          '==============================================',
          '',
          '1. Install Node.js (LTS 20+ or 22+) on your PC.',
          '2. Unzip this archive into a folder on your PC.',
          '3. Open a terminal / Command Prompt inside that folder and run:',
          '     npm install',
          '     npm run dev',
          '4. Open http://localhost:3000 in your browser.',
          '5. Use Drive Sync or Import CSV in the app to load your data.',
          '',
          'Note: Secret keys (such as GEMINI_API_KEY in .env) are intentionally excluded from this archive.',
          '      Copy .env.example to .env if you want audio transcription locally.',
          '',
        ].join('\n'),
        'utf8'
      );
      collected.push({
        relPath: 'BACKUP_RESTORE_GUIDE.txt',
        data: restoreGuide,
        mtime: new Date(),
      });

      const zipBuffer = buildZipBuffer(collected);
      const dateStamp = getPktTodayIso();
      const fileName = `meridian-ledger-source-backup-${dateStamp}.zip`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.send(zipBuffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create source code backup.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/export-copy-zip', requireSessionAuth, (_req, res) => {
    try {
      const projectRoot = path.resolve(__dirname);
      const collected = collectAllowlistedProjectFiles(projectRoot);

      if (collected.length === 0) {
        res.status(404).json({ error: 'Source files are not available in this runtime environment.' });
        return;
      }

      const now = new Date();
      const copyEditionTs = [
        "export type AppEdition = 'main' | 'car_business';",
        '',
        '/**',
        ' * Clean copy of Meridian Ledger configured to start with a blank database for a new dataset.',
        ' */',
        "export const DEFAULT_APP_EDITION: AppEdition = 'main';",
        'export const START_WITH_BLANK_DATABASE: boolean = true;',
        '',
      ].join('\n');

      let updatedEdition = false;
      for (const entry of collected) {
        if (entry.relPath === 'src/config/appEdition.ts') {
          entry.data = Buffer.from(copyEditionTs, 'utf8');
          entry.mtime = now;
          updatedEdition = true;
        } else if (entry.relPath === 'package.json') {
          try {
            const parsed = JSON.parse(entry.data.toString('utf8')) as Record<string, unknown>;
            parsed.name = 'meridian-ledger-copy';
            entry.data = Buffer.from(`${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
            entry.mtime = now;
          } catch {
            // keep original
          }
        }
      }

      if (!updatedEdition) {
        collected.push({
          relPath: 'src/config/appEdition.ts',
          data: Buffer.from(copyEditionTs, 'utf8'),
          mtime: now,
        });
      }

      const copyGuide = Buffer.from(
        [
          'Meridian Ledger - Clean Copy Guide (For a New Dataset)',
          '====================================================',
          '',
          'This archive is an independent copy of Meridian Ledger configured to start',
          'with a clean, blank database so you can use it for a completely different',
          'set of data without affecting your original Meridian Ledger.',
          '',
          'Option A — Open as a Separate App in Google AI Studio (via GitHub):',
          '  1. Unzip this archive and upload/push its files to a new GitHub repository.',
          '  2. Import that GitHub repository into Google AI Studio as a new app.',
          '  3. Open the new app, set its password on first launch, and start adding',
          '     entries, importing CSV files, or linking a separate Google Drive file.',
          '',
          'Option B — Run Locally on Windows / Mac / Linux:',
          '  1. Install Node.js (LTS 20+ or 22+).',
          '  2. Unzip this archive into a new folder, open a terminal inside it, and run:',
          '       npm install',
          '       npm run dev',
          '  3. Open http://localhost:3000 in your browser.',
          '',
          'Security Note: Your original data (.db), passwords, and private secrets (.env)',
          'are intentionally excluded from this copy.',
          '',
        ].join('\n'),
        'utf8'
      );
      collected.push({
        relPath: 'MERIDIAN_COPY_GUIDE.txt',
        data: copyGuide,
        mtime: now,
      });

      const zipBuffer = buildZipBuffer(collected);
      const dateStamp = getPktTodayIso();
      const fileName = `meridian-ledger-copy-${dateStamp}.zip`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.send(zipBuffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create Meridian Ledger copy.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/car-business/export-standalone-zip', requireSessionAuth, (_req, res) => {
    try {
      const projectRoot = path.resolve(__dirname);
      const collected = collectAllowlistedProjectFiles(projectRoot);

      if (collected.length === 0) {
        res.status(404).json({ error: 'Source files are not available in this runtime environment.' });
        return;
      }

      const now = new Date();
      const carEditionTs = [
        "export type AppEdition = 'main' | 'car_business';",
        '',
        '/**',
        ' * Standalone Car Business Ledger edition: opens directly in Car Business mode at "/".',
        ' */',
        "export const DEFAULT_APP_EDITION: AppEdition = 'car_business';",
        'export const START_WITH_BLANK_DATABASE: boolean = false;',
        '',
      ].join('\n');

      let updatedEdition = false;
      for (const entry of collected) {
        if (entry.relPath === 'src/config/appEdition.ts') {
          entry.data = Buffer.from(carEditionTs, 'utf8');
          entry.mtime = now;
          updatedEdition = true;
        } else if (entry.relPath === 'metadata.json') {
          try {
            const parsed = JSON.parse(entry.data.toString('utf8')) as Record<string, unknown>;
            parsed.name = 'Car Business Ledger';
            parsed.description =
              'Dedicated password-protected Car Business SQLite ledger with per-vehicle P&L, maintenance tracking, and extract sync.';
            entry.data = Buffer.from(`${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
            entry.mtime = now;
          } catch {
            // keep original if unparseable
          }
        } else if (entry.relPath === 'package.json') {
          try {
            const parsed = JSON.parse(entry.data.toString('utf8')) as Record<string, unknown>;
            parsed.name = 'car-business-ledger';
            entry.data = Buffer.from(`${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
            entry.mtime = now;
          } catch {
            // keep original if unparseable
          }
        } else if (entry.relPath === 'index.html') {
          let html = entry.data.toString('utf8');
          html = html
            .replace(/<title>[\s\S]*?<\/title>/i, '<title>Car Business Ledger — Fleet SQLite Ledger</title>')
            .replace(
              /<meta name="apple-mobile-web-app-title" content="[^"]*"\s*\/>/i,
              '<meta name="apple-mobile-web-app-title" content="Car Ledger" />'
            )
            .replace(
              /<meta\s+name="description"\s+content="[^"]*"\s*\/>/i,
              '<meta name="description" content="Dedicated password-protected Car Business SQLite ledger with per-vehicle analytics, maintenance tracking, and extract export." />'
            )
            .replace(
              /<meta property="og:title" content="[^"]*"\s*\/>/i,
              '<meta property="og:title" content="Car Business Ledger — Fleet SQLite Ledger" />'
            )
            .replace(
              /<meta\s+property="og:description"\s+content="[^"]*"\s*\/>/i,
              '<meta property="og:description" content="Dedicated password-protected Car Business SQLite ledger with per-vehicle analytics, maintenance tracking, and extract export." />'
            );
          entry.data = Buffer.from(html, 'utf8');
          entry.mtime = now;
        }
      }

      if (!updatedEdition) {
        collected.push({
          relPath: 'src/config/appEdition.ts',
          data: Buffer.from(carEditionTs, 'utf8'),
          mtime: now,
        });
      }

      const standaloneGuide = Buffer.from(
        [
          'Car Business Ledger - Standalone App Guide',
          '==========================================',
          '',
          'This archive is an independent copy of Car Business Ledger configured to open',
          'directly into Car Business mode at the root URL ("/"). Editing or deploying',
          'this copy will NOT affect your main Meridian Ledger application.',
          '',
          'Option A — Edit Independently in Google AI Studio (via GitHub):',
          '  1. Unzip this archive and push its contents to a new GitHub repository.',
          '  2. Import that GitHub repository into Google AI Studio as a separate app.',
          '  3. You now have an independent Car Business Ledger app with its own editor',
          '     and share URL. Set its password when opening it for the first time.',
          '',
          'Option B — Run Locally on Windows / Mac / Linux:',
          '  1. Install Node.js (LTS 20+ or 22+).',
          '  2. Unzip this archive into a folder, open a terminal inside it, and run:',
          '       npm install',
          '       npm run dev',
          '  3. Open http://localhost:3000 in your browser.',
          '',
          'Loading Your Car Data & Syncing Back to Meridian Ledger:',
          '  1. In Meridian Ledger -> Share Car Copy, click "Download Car-Only .db".',
          '  2. Open this standalone Car Business Ledger app, unlock it, and click',
          '     "Open .db" to load that Car-Only .db file.',
          '  3. When your friend adds or edits transactions, click "Extract New Data"',
          '     and choose "Download Extract (.json)" (or "Export .db").',
          '  4. In Meridian Ledger, click "Import Car Data" -> "Upload Extract (.json / .db)"',
          '     to review and merge the updates.',
          '',
          'Security Note: Passwords, auth stores, private .db files, and API secrets (.env)',
          'are intentionally excluded from this archive.',
          '',
        ].join('\n'),
        'utf8'
      );
      collected.push({
        relPath: 'STANDALONE_CAR_APP_GUIDE.txt',
        data: standaloneGuide,
        mtime: now,
      });

      const zipBuffer = buildZipBuffer(collected);
      const dateStamp = getPktTodayIso();
      const fileName = `car-business-ledger-standalone-${dateStamp}.zip`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(zipBuffer.length));
      res.send(zipBuffer);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create standalone Car Business archive.';
      res.status(500).json({ error: message });
    }
  });

  const distPath = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distPath);

  if (isProd) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Meridian Ledger server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
