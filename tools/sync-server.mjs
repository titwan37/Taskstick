// tools/sync-server.mjs
// Zero-dependency Node ESM Local Sync Relay for Taskstick v3 (LAN / Tailscale)
// Usage: npm run sync-server  (or: TASKSTICK_SYNC_PORT=8787 node tools/sync-server.mjs)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.TASKSTICK_SYNC_PORT || 8787);
const HOST = process.env.TASKSTICK_SYNC_HOST || '0.0.0.0';
const DATA_DIR = path.join(__dirname, '.sync-data');
const VAULT_FILE = path.join(DATA_DIR, 'vault.json');

function createEmptyVault() {
  return {
    version: 3,
    deviceId: 'sync-relay',
    syncedAt: Date.now(),
    boards: [],
    notes: [],
    edges: [],
    zones: [],
    userKb: {
      profile: { role: '', tonePreferences: [], languages: ['FR', 'EN'] },
      facts: []
    },
    deletedIds: []
  };
}

function loadVault() {
  try {
    if (fs.existsSync(VAULT_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf-8'));
      return { ...createEmptyVault(), ...parsed };
    }
  } catch (err) {
    console.warn('[TaskstickSync] Could not read vault.json, starting fresh:', err.message);
  }
  return createEmptyVault();
}

function saveVault(vault) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${VAULT_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(vault, null, 2), 'utf-8');
  fs.renameSync(tmpFile, VAULT_FILE);
}

/** Deterministic Last-Write-Wins merge respecting tombstone deletedIds */
function mergeById(localArr = [], remoteArr = [], deletedSet, timeField = 'updatedAt') {
  const map = new Map();
  for (const item of localArr) {
    if (!item?.id || deletedSet.has(item.id)) continue;
    map.set(item.id, item);
  }
  for (const item of remoteArr) {
    if (!item?.id || deletedSet.has(item.id)) continue;
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, item);
    } else {
      const prevT = Number(prev[timeField] || 0);
      const nextT = Number(item[timeField] || 0);
      if (nextT >= prevT) {
        map.set(item.id, item);
      }
    }
  }
  return Array.from(map.values());
}

function mergeVaults(existing, incoming) {
  const deletedSet = new Set([
    ...(existing.deletedIds || []),
    ...(incoming.deletedIds || [])
  ]);

  const boards = mergeById(existing.boards, incoming.boards, deletedSet, 'updatedAt');
  const notes = mergeById(existing.notes, incoming.notes, deletedSet, 'updatedAt');
  const zones = mergeById(existing.zones, incoming.zones, deletedSet, 'updatedAt');

  const edgeMap = new Map();
  for (const e of [...(existing.edges || []), ...(incoming.edges || [])]) {
    if (!e?.id || deletedSet.has(e.id) || deletedSet.has(e.sourceId) || deletedSet.has(e.targetId)) continue;
    edgeMap.set(e.id, e);
  }

  const factMap = new Map();
  for (const f of [...(existing.userKb?.facts || []), ...(incoming.userKb?.facts || [])]) {
    if (!f?.id || deletedSet.has(f.id)) continue;
    const prev = factMap.get(f.id);
    if (!prev || String(f.updatedAt || '') >= String(prev.updatedAt || '')) {
      factMap.set(f.id, f);
    }
  }

  return {
    version: 3,
    deviceId: 'sync-relay',
    syncedAt: Date.now(),
    boards,
    notes,
    edges: Array.from(edgeMap.values()),
    zones,
    userKb: {
      profile: incoming.userKb?.profile?.role
        ? incoming.userKb.profile
        : (existing.userKb?.profile || { role: '', tonePreferences: [], languages: ['FR', 'EN'] }),
      facts: Array.from(factMap.values())
    },
    deletedIds: Array.from(deletedSet).slice(-5000)
  };
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(payload));
}

let vault = loadVault();

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }

  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/api/sync/health') {
    sendJson(res, 200, {
      ok: true,
      version: 3,
      syncedAt: vault.syncedAt,
      counts: {
        boards: vault.boards.length,
        notes: vault.notes.length,
        edges: vault.edges.length,
        zones: vault.zones.length,
        facts: vault.userKb?.facts?.length || 0
      }
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/sync/pull') {
    sendJson(res, 200, vault);
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/sync/push') {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}');
        vault = mergeVaults(vault, body);
        saveVault(vault);
        sendJson(res, 200, vault);
      } catch (err) {
        sendJson(res, 400, { error: 'Invalid sync payload', detail: err.message });
      }
    });
    return;
  }

  sendJson(res, 404, { error: 'Not Found' });
});

server.listen(PORT, HOST, () => {
  console.log(`Taskstick v3 Sync Relay listening on http://${HOST}:${PORT}`);
  console.log(`Vault file: ${VAULT_FILE}`);
});
