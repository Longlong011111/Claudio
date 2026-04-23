#!/usr/bin/env node
// apps/server/scripts/import-netease.mjs
//
// Phase A - Pull user's NCM history (liked playlist + weekly/alltime records
// + song_detail + lyric) into a single JSON file under data/import/.
//
// Usage: node apps/server/scripts/import-netease.mjs
// Requires: data/ncm_cookie.txt populated by scanning QR via the server.

import * as ncmNs from 'NeteaseCloudMusicApi';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCookie } from '../ncm_auth.js';

// CJS interop - same pattern as ncm_api.js / ncm_auth.js
const ncm = (typeof ncmNs.user_account === 'function') ? ncmNs : ncmNs.default;

const {
  user_account,
  user_playlist,
  playlist_detail,
  playlist_track_all,
  user_record,
  song_detail,
  lyric,
} = ncm;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../..');
const IMPORT_DIR = path.join(ROOT, 'data', 'import');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assertOk(resp, label) {
  const status = resp?.status;
  const code = resp?.body?.code;
  if (status && (status === 301 || status === 401)) {
    throw new Error(`[${label}] auth failed: status=${status}`);
  }
  if (code !== undefined && code !== 200) {
    throw new Error(`[${label}] body.code=${code} msg=${resp?.body?.message || resp?.body?.msg || ''}`);
  }
  return resp;
}

function yearFromMs(ms) {
  if (!ms || typeof ms !== 'number') return null;
  try {
    return new Date(ms).getUTCFullYear();
  } catch {
    return null;
  }
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function main() {
  const t0 = Date.now();
  const cookie = loadCookie();
  if (!cookie || !cookie.trim()) {
    console.error('[import] data/ncm_cookie.txt empty; scan QR via server first.');
    process.exit(1);
  }

  // 1) uid
  console.log('[import] fetching user_account...');
  const accResp = assertOk(await user_account({ cookie }), 'user_account');
  const uid = accResp?.body?.account?.id;
  if (!uid) {
    console.error('[import] user_account returned no uid, cookie probably invalid.');
    process.exit(1);
  }
  console.log(`[import] uid=${uid}`);

  // 2) find "我喜欢的音乐" playlist
  console.log('[import] fetching user_playlist...');
  const plResp = assertOk(await user_playlist({ uid, limit: 1000, cookie }), 'user_playlist');
  const playlists = plResp?.body?.playlist || [];
  const likedPl = playlists.find((p) => p.specialType === 5);
  if (!likedPl) {
    console.error('[import] could not find specialType=5 playlist (liked songs).');
    process.exit(1);
  }
  const likedId = likedPl.id;
  const likedCountTotal = likedPl.trackCount;
  console.log(`[import] liked playlist id=${likedId} total=${likedCountTotal}`);

  // 3) playlist_detail -> trackIds with addTime
  console.log('[import] fetching playlist_detail (trackIds)...');
  const pdResp = assertOk(
    await playlist_detail({ id: likedId, cookie }),
    'playlist_detail',
  );
  const trackIds = pdResp?.body?.playlist?.trackIds || [];
  console.log(`[import] playlist_detail trackIds length=${trackIds.length}`);

  let likedSource;
  if (trackIds.length >= likedCountTotal * 0.95 && trackIds.length >= 1000) {
    // trackIds look complete
    likedSource = trackIds
      .slice()
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .slice(0, 1000)
      .map((t) => ({ song_id: t.id, add_time: t.at || 0 }));
  } else if (trackIds.length >= 1000) {
    likedSource = trackIds
      .slice()
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .slice(0, 1000)
      .map((t) => ({ song_id: t.id, add_time: t.at || 0 }));
  } else {
    // fallback: playlist_track_all
    console.log(`[import] trackIds too few (${trackIds.length}); falling back to playlist_track_all...`);
    const ptaResp = assertOk(
      await playlist_track_all({ id: likedId, limit: 1000, offset: 0, cookie }),
      'playlist_track_all',
    );
    const songs = ptaResp?.body?.songs || [];
    const privs = ptaResp?.body?.privileges || [];
    if (songs.length < 1000 && songs.length < likedCountTotal) {
      console.error(`[import] playlist_track_all returned ${songs.length}, expected >= 1000 or ${likedCountTotal}`);
      process.exit(1);
    }
    // playlist_track_all does not carry addTime directly per song in all versions;
    // preserve order from API (most-recent-first generally) with 0 addTime as unknown
    likedSource = songs.slice(0, 1000).map((s) => ({ song_id: s.id, add_time: 0 }));
  }
  if (likedSource.length < 1000 && likedSource.length < likedCountTotal) {
    console.error(`[import] exported liked count ${likedSource.length} < 1000 and < total ${likedCountTotal}; aborting`);
    process.exit(1);
  }
  console.log(`[import] liked exported=${likedSource.length}`);

  // 4) user_record weekly + alltime
  console.log('[import] fetching user_record type=1 (weekly)...');
  const wkResp = assertOk(await user_record({ uid, type: 1, cookie }), 'user_record type=1');
  const weekData = wkResp?.body?.weekData || [];
  const weeklySource = weekData.map((r) => ({
    song_id: r?.song?.id,
    play_count: r?.playCount ?? 0,
    score: r?.score ?? 0,
  })).filter((r) => r.song_id);
  console.log(`[import] weekly count=${weeklySource.length}`);

  console.log('[import] fetching user_record type=0 (alltime)...');
  const atResp = assertOk(await user_record({ uid, type: 0, cookie }), 'user_record type=0');
  const allData = atResp?.body?.allData || [];
  const alltimeSource = allData.map((r) => ({
    song_id: r?.song?.id,
    play_count: r?.playCount ?? 0,
    score: r?.score ?? 0,
  })).filter((r) => r.song_id);
  console.log(`[import] alltime count=${alltimeSource.length}`);

  // 5) aggregate unique ids
  const idSet = new Set();
  likedSource.forEach((x) => idSet.add(x.song_id));
  weeklySource.forEach((x) => idSet.add(x.song_id));
  alltimeSource.forEach((x) => idSet.add(x.song_id));
  const allIds = Array.from(idSet);
  console.log(`[import] unique tracks=${allIds.length}`);

  // 6) batch song_detail, 100 per batch
  console.log('[import] fetching song_detail batches...');
  const trackMap = new Map();
  const batches = chunk(allIds, 100);
  for (let i = 0; i < batches.length; i++) {
    const b = batches[i];
    const sdResp = assertOk(
      await song_detail({ ids: b.join(','), cookie }),
      `song_detail batch ${i + 1}`,
    );
    const songs = sdResp?.body?.songs || [];
    for (const s of songs) {
      trackMap.set(s.id, {
        id: s.id,
        name: s.name || '',
        artist: Array.isArray(s.ar) ? s.ar.map((a) => a.name).filter(Boolean).join(', ') : '',
        album: s?.al?.name || '',
        album_pic_url: s?.al?.picUrl || null,
        duration_ms: s.dt || 0,
        year: yearFromMs(s.publishTime),
        alias: Array.isArray(s.alia) ? s.alia : [],
        tns: Array.isArray(s.tns) ? s.tns : [],
        lyric: null,
        lyric_tr: null,
      });
    }
    console.log(`[import] song_detail ${Math.min((i + 1) * 100, allIds.length)}/${allIds.length}`);
    if (i < batches.length - 1) await sleep(200);
  }

  // 7) lyric per-song
  console.log('[import] fetching lyric per track...');
  let lyricHit = 0;
  let lyricFail = 0;
  let done = 0;
  for (const id of allIds) {
    done++;
    try {
      const lr = await lyric({ id, cookie });
      const code = lr?.body?.code;
      if (code !== undefined && code !== 200) {
        throw new Error(`code=${code}`);
      }
      const raw = lr?.body?.lrc?.lyric || '';
      const trans = lr?.body?.tlyric?.lyric || '';
      const t = trackMap.get(id);
      if (t) {
        t.lyric = raw || null;
        t.lyric_tr = trans || null;
        if (raw) lyricHit++;
      }
    } catch (e) {
      lyricFail++;
      const t = trackMap.get(id);
      if (t) t.lyric_error = String(e?.message || e);
    }
    if (done % 50 === 0) console.log(`[import] lyric ${done}/${allIds.length}`);
    await sleep(100);
  }
  console.log(`[import] lyric total=${allIds.length} hit=${lyricHit} fail=${lyricFail}`);
  if (lyricFail / allIds.length > 0.4) {
    console.error(`[import] lyric failure rate ${(lyricFail / allIds.length * 100).toFixed(1)}% > 40%; aborting`);
    process.exit(1);
  }

  // 8) write output
  fs.mkdirSync(IMPORT_DIR, { recursive: true });
  const tsSafe = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = path.join(IMPORT_DIR, `ncm-${tsSafe}.json`);
  const tracks = Array.from(trackMap.values());
  const payload = {
    meta: {
      fetched_at: Date.now(),
      uid,
      liked_playlist_id: likedId,
      liked_count_total: likedCountTotal,
      liked_count_exported: likedSource.length,
      weekly_count: weeklySource.length,
      alltime_count: alltimeSource.length,
      unique_tracks: allIds.length,
      lyric_hit_count: lyricHit,
    },
    tracks,
    sources: {
      liked: likedSource,
      weekly: weeklySource,
      alltime: alltimeSource,
    },
  };
  const json = JSON.stringify(payload, null, 2);
  fs.writeFileSync(outPath, json, 'utf-8');
  const size = fs.statSync(outPath).size;
  const dt = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`[import] elapsed ${dt}s`);
  console.log(`[import] wrote ${outPath} size: ${size}`);
}

main().catch((e) => {
  console.error('[import] FATAL', e?.stack || e);
  process.exit(1);
});
