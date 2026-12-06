/**
 * CRON PUBLISH (/api/cron-publish) — ContentPlan
 *
 * PENTING — Vercel gratis TIDAK menjalankan Vercel Cron. Endpoint ini
 * SENGAJA dipicu dari LUAR (external trigger), misalnya layanan cron
 * eksternal yang memanggil URL endpoint ini tiap jam. JANGAN menambahkan
 * "crons" di vercel.json dengan harapan berjalan di paket gratis.
 * Lihat README bagian "Cron eksternal" untuk cara memicunya.
 *
 * KEAMANAN (perubahan Fase 2):
 * - Bila env CRON_SECRET diset, pemanggil WAJIB mengirimkannya lewat
 *   header `Authorization: Bearer <secret>` atau `x-cron-secret`.
 *   Bila secret tidak cocok / tidak ada -> 401, tidak ada yang diproses.
 *   Bila CRON_SECRET belum diset, endpoint tetap berjalan tetapi respons
 *   menyertakan peringatan agar secret segera diset (jangan dibiarkan
 *   terbuka tanpa secret di produksi).
 * - Endpoint ini TIDAK PERNAH menandai konten sebagai "Published" tanpa
 *   publikasi nyata yang berhasil.
 *
 * AUTO-PUBLISH YOUTUBE (4 Des 2026; keputusan Ferry 09:56 WIB — server
 * mengambil byte video privat dari Drive LEWAT GAS, tanpa service account):
 * - Dispatcher publishPost() merutekan platform "youtube" ke
 *   publishYouTube(); platform lain masih mengembalikan
 *   "publish_belum_diimplementasikan" seperti sebelumnya.
 * - Alur YouTube: cek idempotensi + batas attempt -> parse id file Drive
 *   dari video_url -> refresh token via api/lib/refreshToken.js ->
 *   minta sumber video ke GAS (action get_youtube_source, server-ke-server;
 *   token OAuth Apps Script hanya transit GAS -> Vercel, tidak pernah ke
 *   browser) -> buka sesi resumable upload ke YouTube -> streaming byte
 *   Drive ke sesi itu dalam chunk 8 MB (file TIDAK PERNAH dibuffer utuh
 *   di memori) -> tandai hasil per posting via mark_publish_result.
 * - Sesi resumable yang ditinggalkan (mis. budget waktu habis) TIDAK
 *   membuat video: YouTube baru membuat video saat chunk TERAKHIR
 *   diterima, jadi cron berikutnya mengulang upload dari nol dengan aman.
 * - Setelah SETIAP percobaan nyata, mark_publish_result dipanggil:
 *   Published (berhasil), Failed (permanen), atau Retry (bisa diulang,
 *   next_retry_at = +1 jam). Blok mark_published_by_cron lama sudah
 *   dihapus; GAS mempertahankannya hanya untuk kompatibilitas mundur.
 * - Token (access token YouTube, token Drive dari GAS, GAS_API_SECRET)
 *   TIDAK PERNAH ditulis ke log — log hanya content_id + reason.
 *
 * VIDEO BESAR / LARGE-VIDEO WORKER (4 Des 2026; keputusan Ferry 10:29 WIB):
 * - Video > 100 MB (LARGE_VIDEO_BYTES, sama dengan MAX_MEDIA_BYTES di
 *   Config.gs) TIDAK PERNAH diunggah dispatcher ini: fungsi Vercel
 *   max 60 dtk tidak akan pernah selesai mengunggah 1-5 GB.
 * - Setelah sumber video didapat (langkah 6) dan SEBELUM sesi resumable
 *   dibuka (langkah 7), publishYouTube memeriksa source.fileSize: bila
 *   > LARGE_VIDEO_BYTES, dispatcher menandai baris itu via
 *   mark_large_upload (GAS, best effort) lalu mengembalikan reason
 *   "large_video_queued" — handler menghitungnya sebagai skipped
 *   (BUKAN failed) dan TIDAK memanggil mark_publish_result untuknya.
 *   Worker GitHub Actions mengambil antrean itu via
 *   get_large_upload_queue di GAS dan mengunggahnya sendiri.
 * - Refresh token di langkah 5 SENGAJA tetap jalan SEBELUM pemeriksaan
 *   ukuran: cron tiap jam yang me-refresh token inilah yang menjaga
 *   token tetap segar untuk get_youtube_access_token worker.
 * - Video yang diantrekan tetap berstatus Ready dengan
 *   publish_attempts tidak berubah, jadi due_posts akan terus
 *   mengembalikannya tiap jam sampai worker mengklaimnya (status
 *   Uploading) — penanda large_upload=true yang membedakan jalur ini.
 */

import { ensureFreshToken } from "./lib/refreshToken.js";

/* Ukuran chunk streaming upload (8 MB): paling banyak satu chunk yang
 * ditahan di memori pada satu waktu. */
const CHUNK_SIZE = 8 * 1024 * 1024;
/* Ambang video besar (100 MB, sama dengan MAX_MEDIA_BYTES di Config.gs):
 * video di atas ambang ini TIDAK PERNAH diunggah dispatcher — dispatcher
 * menandainya via mark_large_upload dan mengantrekannya ke worker
 * GitHub Actions (lihat publishYouTube langkah 6b). */
const LARGE_VIDEO_BYTES = 100 * 1024 * 1024;
/* Timeout: resolve sumber dari GAS 10 dtk, buka sesi + tiap chunk 20 dtk. */
const GAS_TIMEOUT_MS = 10000;
const UPLOAD_TIMEOUT_MS = 20000;
/* Budget waktu per posting (env YT_PUBLISH_BUDGET_MS, default 45 dtk):
 * di bawah maxDuration 60 dtk di vercel.json supaya masih ada waktu
 * untuk menandai hasil + menjawab respons. */
const DEFAULT_PUBLISH_BUDGET_MS = 45000;

function checkCronSecret(req) {
  const expected = process.env.CRON_SECRET;
  if (!expected) return { ok: true, configured: false };
  const auth = req.headers.authorization || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const headerSecret = req.headers["x-cron-secret"] || "";
  const provided = bearer || headerSecret;
  if (!provided || provided !== expected) return { ok: false, configured: true };
  return { ok: true, configured: true };
}

function truncate(str, max) {
  const s = String(str == null ? "" : str);
  return s.length > max ? s.slice(0, max) : s;
}

/* Alasan yang TIDAK BOLEH di-retry: percobaan ulang tidak akan mengubah
 * hasilnya (token dicabut, kuota habis, metadata ditolak, dst.). Semua
 * alasan lain dianggap retryable, begitu juga HTTP 5xx / 429 / 408
 * apa pun alasannya. */
const PERMANENT_REASONS = new Set([
  "already_published",
  "max_attempts_reached",
  "video_tidak_ditemukan",
  "token_dicabut",
  "kuota_youtube_habis",
  "youtube_menolak_metadata",
  "youtube_menolak_upload",
  "publish_belum_diimplementasikan"
]);

function isRetryable(reason, httpStatus) {
  if (typeof httpStatus === "number" && (httpStatus >= 500 || httpStatus === 429 || httpStatus === 408)) return true;
  return !PERMANENT_REASONS.has(reason);
}

/* Ambil id file Drive dari video_url. Menerima:
 * - https://drive.google.com/file/d/<id>/view (dan /file/d/<id> apa pun)
 * - uc?id=<id> / open?id=<id>
 * - id mentah (bare id). */
function parseDriveFileId(value) {
  const s = String(value || "").trim();
  if (!s) return "";
  let m = s.match(/\/file\/d\/([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  m = s.match(/[?&]id=([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{10,}$/.test(s)) return s;
  return "";
}

/* Metadata YouTube dari baris CONTENTS. Kolom hashtag di Sheet bernama
 * "hashtag" (singular); "hashtags" diterima sebagai fallback. */
function buildYouTubeMetadata(post) {
  const caption = String(post.caption || "");
  const rawTitle = String(post.content_title || "").trim();
  const firstLine = caption.split(/\r?\n/)[0].trim();
  const title = (rawTitle || firstLine || "Video ContentPlan").slice(0, 100);

  const hashtagStr = String(post.hashtag || post.hashtags || "").trim();
  let description = caption;
  if (hashtagStr && !caption.includes(hashtagStr)) {
    description = (description ? description + "\n\n" : "") + hashtagStr;
  }
  description = description.slice(0, 5000);

  /* Tag: buang "#", pisah spasi/koma; total (termasuk pemisah) <= 500 karakter. */
  const tags = [];
  let total = 0;
  for (const raw of hashtagStr.split(/[\s,]+/)) {
    const tag = raw.replace(/^#+/, "").trim();
    if (!tag) continue;
    const add = (tags.length ? 1 : 0) + tag.length;
    if (total + add > 500) break;
    tags.push(tag);
    total += add;
  }

  const privacyRaw = String(post.youtube_privacy || "").toLowerCase();
  const privacyStatus = ["private", "unlisted", "public"].includes(privacyRaw) ? privacyRaw : "private";
  const madeForKids = post.made_for_kids === true || post.made_for_kids === "true";
  return { title, description, tags, privacyStatus, madeForKids };
}

/* fetch + parse JSON (toleran terhadap respons bukan JSON -> data null). */
async function fetchJsonWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    return { res, text, data };
  } finally {
    clearTimeout(timer);
  }
}

/* Ambil SEMUA koneksi OAuth sekali per cron run; yang dipakai dispatcher
 * hanya YouTube, diindeks "brand_name|youtube" (brand dinormalisasi
 * trim + lowercase supaya cocok dengan post.brand_name apa pun kapitalnya). */
async function fetchYouTubeTokens(gasUrl, apiSecret) {
  const url = `${gasUrl}?api=oauth_tokens&secret=${encodeURIComponent(apiSecret)}`;
  const { res, data } = await fetchJsonWithTimeout(url, { redirect: "follow" }, GAS_TIMEOUT_MS);
  if (!res.ok || !data || data.success === false || !Array.isArray(data.connections)) {
    throw new Error("oauth_tokens gagal: HTTP " + res.status);
  }
  const map = new Map();
  for (const conn of data.connections) {
    if (String(conn.platform || "").toLowerCase() !== "youtube") continue;
    const key = String(conn.brand_name || "").trim().toLowerCase() + "|youtube";
    if (!map.has(key)) map.set(key, conn);
  }
  return map;
}

/* Tandai hasil SATU posting ke GAS. Gagal menandai TIDAK menggagalkan
 * cron dan TIDAK ada jalur penanda lain — hanya dicatat ke log. */
async function markPublishResult(gasUrl, apiSecret, payload) {
  try {
    const { res, data } = await fetchJsonWithTimeout(gasUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: apiSecret, action: "mark_publish_result", ...payload })
    }, GAS_TIMEOUT_MS);
    if (!res.ok || !data || data.success === false) {
      console.error(`cron-publish mark gagal ${payload.content_id}:`, "HTTP " + res.status);
    }
  } catch (e) {
    console.error(`cron-publish mark gagal ${payload.content_id}:`, e.message);
  }
}

/* Tandai SATU posting sebagai video besar (large_upload=true) supaya
 * worker GitHub Actions mengambilnya dari antrean GAS. Best effort:
 * gagal menandai TIDAK menggagalkan cron dan TIDAK PERNAH throw —
 * hanya dicatat ke log (mirip markPublishResult). */
async function markLargeUpload(gasUrl, apiSecret, contentId) {
  try {
    const { res, data } = await fetchJsonWithTimeout(gasUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: apiSecret, action: "mark_large_upload", content_id: contentId })
    }, GAS_TIMEOUT_MS);
    if (!res.ok || !data || data.success === false) {
      console.error(`cron-publish mark_large_upload gagal ${contentId}:`, "HTTP " + res.status);
    }
  } catch (e) {
    console.error(`cron-publish mark_large_upload gagal ${contentId}:`, e.message);
  }
}

/* Minta sumber video privat ke GAS (server-ke-server). GAS mengembalikan
 * downloadUrl + accessToken OAuth Apps Script + fileSize + mimeType. */
async function resolveYouTubeSource(gasUrl, apiSecret, fileId) {
  const fail = (detail) => ({ ok: false, reason: "gagal_mengambil_video_dari_drive", detail: truncate(detail, 300), retryable: true });
  let out;
  try {
    out = await fetchJsonWithTimeout(gasUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: apiSecret, action: "get_youtube_source", fileId })
    }, GAS_TIMEOUT_MS);
  } catch (e) {
    return fail(e.name === "AbortError" ? "timeout " + (GAS_TIMEOUT_MS / 1000) + " detik" : e.message);
  }
  const { res, data } = out;
  if (!res.ok || !data || data.success === false) {
    return fail((data && data.error) ? String(data.error) : ("HTTP " + res.status));
  }
  const fileSize = Number(data.fileSize || 0);
  if (!fileSize || !isFinite(fileSize) || fileSize <= 0 || !data.downloadUrl || !data.accessToken) {
    return fail("GAS tidak mengembalikan sumber video yang valid (fileSize/downloadUrl/accessToken).");
  }
  return {
    ok: true,
    downloadUrl: data.downloadUrl,
    accessToken: data.accessToken,
    mimeType: data.mimeType || "video/mp4",
    fileName: data.fileName || "",
    fileSize
  };
}

/* Buka sesi resumable upload YouTube. SENGAAJA tanpa categoryId. */
async function initiateYouTubeUpload(accessToken, meta, mimeType, fileSize) {
  let res;
  let text = "";
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
    try {
      res = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + accessToken,
          "Content-Type": "application/json",
          "X-Upload-Content-Type": mimeType,
          "X-Upload-Content-Length": String(fileSize)
        },
        body: JSON.stringify({
          snippet: { title: meta.title, description: meta.description, tags: meta.tags },
          status: { privacyStatus: meta.privacyStatus, selfDeclaredMadeForKids: meta.madeForKids }
        }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    return { ok: false, reason: "gagal_memulai_upload_youtube", detail: truncate(e.name === "AbortError" ? "timeout " + (UPLOAD_TIMEOUT_MS / 1000) + " detik" : e.message, 300), retryable: true };
  }
  try {
    text = await res.text();
  } catch (e) {
    return { ok: false, reason: "gagal_memulai_upload_youtube", detail: truncate(e.message, 300), retryable: true };
  }
  if (res.status === 200) {
    const sessionUri = res.headers.get("location");
    if (!sessionUri) {
      return { ok: false, reason: "gagal_memulai_upload_youtube", detail: "Google tidak mengembalikan session URI.", retryable: true };
    }
    return { ok: true, sessionUri };
  }
  if ((res.status === 400 || res.status === 403) && text.includes("quotaExceeded")) {
    return { ok: false, reason: "kuota_youtube_habis", detail: truncate(text, 300), retryable: false };
  }
  if (res.status === 401) {
    return { ok: false, reason: "token_youtube_ditolak", detail: truncate(text, 300), retryable: true };
  }
  if (isRetryable("gagal_memulai_upload_youtube", res.status)) {
    return { ok: false, reason: "gagal_memulai_upload_youtube", detail: truncate("HTTP " + res.status + " " + text, 300), retryable: true };
  }
  return { ok: false, reason: "youtube_menolak_metadata", detail: truncate("HTTP " + res.status + " " + text, 300), retryable: false };
}

/* PUT satu chunk ke session URI. Menangani 308 Resume Incomplete:
 * - Ada header Range "bytes=0-N" -> lanjut dari N+1; bila N+1 masih di
 *   dalam chunk yang sama, kirim ulang hanya ekor yang belum diterima
 *   (maks 3x kirim ulang per chunk).
 * - Tanpa header Range -> chunk dianggap diterima penuh (sesuai spek).
 * 200/201 = selesai, parse id video dari JSON. */
async function uploadChunk(sessionUri, chunk, start, total) {
  let curStart = start;
  let curChunk = chunk;
  for (let attempt = 0; attempt < 4; attempt++) {
    const end = curStart + curChunk.length - 1;
    let res;
    let text = "";
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
      try {
        res = await fetch(sessionUri, {
          method: "PUT",
          headers: {
            "Content-Range": `bytes ${curStart}-${end}/${total}`,
            "Content-Length": String(curChunk.length)
          },
          body: curChunk,
          signal: controller.signal
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (e) {
      return { fail: { reason: "gagal_upload_video_youtube", detail: truncate(e.name === "AbortError" ? "timeout " + (UPLOAD_TIMEOUT_MS / 1000) + " detik per chunk" : e.message, 300), retryable: true } };
    }
    try {
      text = await res.text();
    } catch (e) {
      return { fail: { reason: "gagal_upload_video_youtube", detail: truncate(e.message, 300), retryable: true } };
    }
    if (res.status === 200 || res.status === 201) {
      let videoId = "";
      try { videoId = JSON.parse(text).id || ""; } catch (e) { videoId = ""; }
      if (!videoId) {
        return { fail: { reason: "gagal_upload_video_youtube", detail: "YouTube tidak mengembalikan id video.", retryable: true } };
      }
      return { done: true, videoId };
    }
    if (res.status === 308) {
      const rangeHeader = res.headers.get("range");
      const m = rangeHeader ? String(rangeHeader).match(/bytes=0-(\d+)/) : null;
      const next = m ? Number(m[1]) + 1 : end + 1;
      if (next >= total) {
        return { fail: { reason: "gagal_upload_video_youtube", detail: "Seluruh byte diterima server tapi YouTube tidak mengonfirmasi video.", retryable: true } };
      }
      if (next === end + 1) return { nextOffset: next };
      if (next <= curStart) {
        return { fail: { reason: "gagal_upload_video_youtube", detail: "Server tidak menerima chunk (Range tidak maju).", retryable: true } };
      }
      /* Parsial: kirim ulang hanya ekor chunk yang belum diterima. */
      curChunk = curChunk.subarray(next - curStart);
      curStart = next;
      continue;
    }
    if (res.status === 401) {
      return { fail: { reason: "token_youtube_ditolak", detail: truncate(text, 300), retryable: true } };
    }
    if ((res.status === 400 || res.status === 403) && text.includes("quotaExceeded")) {
      return { fail: { reason: "kuota_youtube_habis", detail: truncate(text, 300), retryable: false } };
    }
    if (isRetryable("gagal_upload_video_youtube", res.status)) {
      return { fail: { reason: "gagal_upload_video_youtube", detail: truncate("HTTP " + res.status + " " + text, 300), retryable: true } };
    }
    return { fail: { reason: "youtube_menolak_upload", detail: truncate("HTTP " + res.status + " " + text, 300), retryable: false } };
  }
  return { fail: { reason: "gagal_upload_video_youtube", detail: "Chunk ditolak berulang oleh server.", retryable: true } };
}

/* Baca satu read() dari stream dengan timeout sendiri — tanpa ini,
 * stream Drive yang macet bisa menggantung cron sampai maxDuration. */
function readWithTimeout(reader, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout membaca stream Drive (" + timeoutMs + " ms)")), timeoutMs);
    reader.read().then(
      (r) => { clearTimeout(timer); resolve(r); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

/* Ambil potongan n byte pertama dari daftar buffer, sisanya tetap di daftar. */
function takeBytes(buffers, n) {
  const out = Buffer.alloc(n);
  let filled = 0;
  while (filled < n && buffers.length > 0) {
    const b = buffers[0];
    const need = n - filled;
    if (b.length <= need) {
      b.copy(out, filled);
      filled += b.length;
      buffers.shift();
    } else {
      b.copy(out, filled, 0, need);
      buffers[0] = b.subarray(need);
      filled = n;
    }
  }
  return out;
}

/* Streaming upload: GET downloadUrl (Bearer token Drive dari GAS) lalu
 * PUT per chunk 8 MB ke session URI. File TIDAK PERNAH dibuffer utuh:
 * paling banyak satu chunk (+ satu read) yang ditahan di memori.
 * Budget dicek sebelum tiap chunk — bila habis, sesi ditinggalkan;
 * sesi yang ditinggalkan tidak membuat video (lihat komentar header),
 * jadi cron berikutnya mengulang upload dari nol dengan aman. */
async function streamUploadToYouTube(source, sessionUri, budgetMs) {
  const startedAt = Date.now();
  const fail = (reason, detail, retryable) => ({ ok: false, reason, detail: truncate(detail, 300), retryable });

  let downloadRes;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
    try {
      downloadRes = await fetch(source.downloadUrl, {
        headers: { Authorization: "Bearer " + source.accessToken },
        signal: controller.signal,
        redirect: "follow"
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    return fail("gagal_mengambil_video_dari_drive", e.name === "AbortError" ? "timeout " + (UPLOAD_TIMEOUT_MS / 1000) + " detik saat mengunduh dari Drive" : e.message, true);
  }
  if (!downloadRes.ok || !downloadRes.body) {
    return fail("gagal_mengambil_video_dari_drive", "Drive mengembalikan HTTP " + downloadRes.status, true);
  }

  const total = source.fileSize;
  const reader = downloadRes.body.getReader();
  const pending = [];
  let pendingLen = 0;
  let streamDone = false;
  let offset = 0;
  try {
    for (;;) {
      /* Budget per posting — dicek sebelum tiap chunk. */
      if (Date.now() - startedAt > budgetMs) {
        return fail("batas_waktu_publish", "Budget " + budgetMs + " ms terlampaui; upload dimulai ulang dari nol pada cron berikutnya.", true);
      }
      /* Isi pending sampai 1 chunk penuh atau stream habis. */
      while (pendingLen < CHUNK_SIZE && !streamDone) {
        let r;
        try {
          r = await readWithTimeout(reader, UPLOAD_TIMEOUT_MS);
        } catch (e) {
          return fail("gagal_mengambil_video_dari_drive", e.message, true);
        }
        if (r.done) {
          streamDone = true;
          break;
        }
        if (r.value && r.value.length > 0) {
          pending.push(Buffer.from(r.value));
          pendingLen += r.value.length;
        }
      }
      if (pendingLen === 0) {
        return fail("gagal_upload_video_youtube", "Stream Drive habis sebelum upload selesai.", true);
      }
      const take = Math.min(CHUNK_SIZE, pendingLen);
      const chunk = takeBytes(pending, take);
      pendingLen -= take;
      const result = await uploadChunk(sessionUri, chunk, offset, total);
      if (result.fail) return fail(result.fail.reason, result.fail.detail, result.fail.retryable);
      if (result.done) return { ok: true, platformPostId: result.videoId };
      offset = result.nextOffset;
      if (offset >= total) {
        return fail("gagal_upload_video_youtube", "Seluruh byte terkirim tapi YouTube tidak mengonfirmasi video.", true);
      }
    }
  } finally {
    try { await reader.cancel(); } catch (e) { /* stream sudah selesai / batal */ }
  }
}

/**
 * Publikasi nyata YouTube untuk satu posting.
 * Kembalikan { ok: true, platformPostId } HANYA bila API YouTube
 * benar-benar mengonfirmasi publikasi (mengembalikan id video).
 */
async function publishYouTube(post, ctx) {
  /* 1. Idempotensi: sudah punya id postingan platform -> lewati. */
  if (post.platform_post_id) {
    return { ok: false, reason: "already_published", detail: "Konten ini sudah punya platform_post_id.", retryable: false };
  }
  /* 2. Batas attempt: maks 1 retry = 2 attempt total. */
  const attempts = Number(post.publish_attempts || 0);
  if (attempts >= 2) {
    return { ok: false, reason: "max_attempts_reached", detail: "publish_attempts sudah " + attempts + " (maks 2).", retryable: false };
  }
  /* 3. Id file Drive dari video_url. */
  const fileId = parseDriveFileId(post.video_url);
  if (!fileId) {
    return { ok: false, reason: "video_tidak_ditemukan", detail: "video_url tidak berisi id file Drive yang bisa dibaca.", retryable: false };
  }
  /* 4. Metadata (dibangun sebelum koneksi dicari supaya gagal cepat
   * bila ada yang janggal — praktisnya selalu berhasil). */
  const meta = buildYouTubeMetadata(post);
  /* Token OAuth diambil sekali per cron run; bila pengambilannya gagal,
   * semua posting YouTube gagal retryable. */
  if (ctx.tokensFailed || !ctx.tokensByKey) {
    return { ok: false, reason: "token_fetch_failed", detail: "Daftar koneksi OAuth tidak bisa diambil dari GAS.", retryable: true };
  }
  /* 5. Koneksi YouTube untuk brand ini + refresh token bila perlu. */
  const key = String(post.brand_name || "").trim().toLowerCase() + "|youtube";
  const conn = ctx.tokensByKey.get(key);
  if (!conn) {
    return { ok: false, reason: "koneksi_youtube_tidak_ditemukan", detail: "Tidak ada koneksi YouTube untuk brand " + String(post.brand_name || "") + ".", retryable: true };
  }
  let accessToken;
  try {
    accessToken = await ensureFreshToken(conn, ctx.gasUrl, ctx.apiSecret);
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/invalid_grant/i.test(msg)) {
      return { ok: false, reason: "token_dicabut", detail: truncate(msg, 300), retryable: false };
    }
    return { ok: false, reason: "token_refresh_gagal", detail: truncate(msg, 300), retryable: true };
  }
  if (!accessToken) {
    return { ok: false, reason: "token_refresh_gagal", detail: "ensureFreshToken tidak mengembalikan access token.", retryable: true };
  }
  /* 6. Sumber video privat via GAS. */
  const source = await resolveYouTubeSource(ctx.gasUrl, ctx.apiSecret, fileId);
  if (!source.ok) {
    return { ok: false, reason: source.reason, detail: source.detail, retryable: source.retryable };
  }
  /* 6b. Video besar: JANGAN coba diunggah dispatcher (fungsi Vercel
   * max 60 dtk). Tandai large_upload (best effort) lalu antrekan ke
   * worker GitHub Actions. Refresh token di langkah 5 SENGAJA sudah
   * jalan sebelum pemeriksaan ini — cron tiap jam itulah yang menjaga
   * token tetap segar untuk get_youtube_access_token worker. */
  if (source.fileSize > LARGE_VIDEO_BYTES) {
    await markLargeUpload(ctx.gasUrl, ctx.apiSecret, post.content_id);
    const mb = (source.fileSize / (1024 * 1024)).toFixed(1);
    return { ok: false, reason: "large_video_queued", detail: `Video ${mb} MB (> 100 MB) diantrekan ke worker GitHub Actions.`, retryable: false };
  }
  /* 7. Buka sesi resumable upload. */
  const init = await initiateYouTubeUpload(accessToken, meta, source.mimeType, source.fileSize);
  if (!init.ok) {
    return { ok: false, reason: init.reason, detail: init.detail, retryable: init.retryable };
  }
  /* 8. Streaming upload per chunk 8 MB. */
  const budgetMs = Number(process.env.YT_PUBLISH_BUDGET_MS || DEFAULT_PUBLISH_BUDGET_MS);
  const up = await streamUploadToYouTube(source, init.sessionUri, budgetMs);
  if (!up.ok) {
    return { ok: false, reason: up.reason, detail: up.detail, retryable: up.retryable };
  }
  /* 9. Sukses. */
  return { ok: true, platformPostId: up.platformPostId };
}

/**
 * Dispatcher publikasi nyata.
 * Kembalikan { ok: true, platformPostId } HANYA bila API platform
 * benar-benar mengonfirmasi publikasi (mis. mengembalikan ID postingan).
 */
async function publishPost(post, ctx) {
  const platform = String(post.platform || "").toLowerCase();
  if (platform === "youtube") return publishYouTube(post, ctx);
  return {
    ok: false,
    reason: "publish_belum_diimplementasikan",
    detail: `Publikasi otomatis untuk ${post.platform || "platform tidak dikenal"} belum diimplementasikan di cron-publish.js.`
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method Not Allowed" });
  }

  const GAS_URL = process.env.GAS_WEB_APP_URL;
  const API_SECRET = process.env.GAS_API_SECRET;

  if (!GAS_URL || !API_SECRET) {
    return res.status(500).json({ success: false, error: "Missing GAS configuration" });
  }

  const cronCheck = checkCronSecret(req);
  if (!cronCheck.ok) {
    return res.status(401).json({ success: false, error: "Unauthorized: CRON_SECRET tidak cocok." });
  }

  try {
    // Hitung waktu sekarang dalam zona waktu WIB (Asia/Jakarta, UTC+7)
    const nowWIB = new Date(Date.now() + 7 * 3600 * 1000);
    const dateStr = nowWIB.toISOString().split("T")[0];
    const hourPrefix = nowWIB.toISOString().split("T")[1].substring(0, 2);

    // 1. Ambil daftar konten yang siap tayang di jam ini dari GAS
    //    PERBAIKAN 7 Des 2026: due_posts memakai timeout 10 detik
    //    (GAS_TIMEOUT_MS) + coba sekali lagi dengan jeda 2 detik —
    //    cerminan pola token-fetch di bawah (1b). Plain fetch tanpa
    //    timeout sebelumnya mati dengan error "terminated" saat koneksi
    //    ke GAS putus (cold start) dan tidak ada posting yang diproses.
    const checkUrl = `${GAS_URL}?api=due_posts&date=${dateStr}&hour=${hourPrefix}&secret=${encodeURIComponent(API_SECRET)}`;
    let dueText = null;
    let dueFetchError = null;
    for (let attempt = 0; attempt < 2 && dueText === null; attempt++) {
      try {
        const { text } = await fetchJsonWithTimeout(checkUrl, { redirect: "follow" }, GAS_TIMEOUT_MS);
        dueText = text;
      } catch (e) {
        dueFetchError = e;
        console.error(`cron-publish due_posts gagal (percobaan ${attempt + 1}/2):`, e.message);
        if (attempt === 0) await new Promise(r => setTimeout(r, 2000));
      }
    }
    if (dueText === null) {
      const detail = dueFetchError && dueFetchError.name === "AbortError"
        ? "timeout " + (GAS_TIMEOUT_MS / 1000) + " detik"
        : (dueFetchError ? dueFetchError.message : "tidak diketahui");
      return res.status(500).json({ success: false, error: "GAS tidak dapat dihubungi (due_posts gagal 2x): " + detail });
    }
    let dueData;
    try {
      dueData = JSON.parse(dueText);
    } catch (e) {
      return res.status(502).json({ success: false, error: "GAS mengembalikan respons bukan JSON." });
    }

    if (!dueData.success || !dueData.duePosts || dueData.duePosts.length === 0) {
      return res.status(200).json({
        success: true,
        checkedAt: `${dateStr} ${hourPrefix}:00 WIB`,
        dueCount: 0,
        publishedCount: 0,
        published: [],
        failed: [],
        skipped: [],
        message: `No due posts at ${dateStr} ${hourPrefix}:00 WIB`,
        warning: cronCheck.configured ? undefined : "CRON_SECRET belum diset di Vercel — segera set agar endpoint ini tidak bisa dipicu sembarang orang."
      });
    }

    // 1b. Ambil koneksi OAuth SEKALI untuk seluruh run ini (dipakai
    //     dispatcher YouTube). Bila gagal, semua posting YouTube gagal
    //     retryable dengan reason "token_fetch_failed".
    //     PERBAIKAN 4 Des 2026: fetchYouTubeTokens memakai timeout 10 detik
    //     (GAS_TIMEOUT_MS) dan GAS cold start sering melebihinya — percobaan
    //     pertama menghangatkan instance GAS, jadi coba sekali lagi dengan
    //     jeda 2 detik sebelum menyatakan gagal.
    let tokensByKey = null;
    let tokensFailed = false;
    for (let attempt = 0; attempt < 2 && !tokensByKey; attempt++) {
      try {
        tokensByKey = await fetchYouTubeTokens(GAS_URL, API_SECRET);
      } catch (e) {
        console.error(`cron-publish token fetch gagal (percobaan ${attempt + 1}/2):`, e.message);
        if (attempt === 0) await new Promise(r => setTimeout(r, 2000));
      }
    }
    if (!tokensByKey) tokensFailed = true;
    const ctx = { gasUrl: GAS_URL, apiSecret: API_SECRET, tokensByKey, tokensFailed };

    // 2. Coba publikasikan tiap konten. HANYA yang benar-benar berhasil
    //    yang ditandai Published — dan penandaannya terjadi langsung
    //    per posting via mark_publish_result (lihat bawah), bukan
    //    dikumpulkan di akhir.
    const published = [];
    const failed = [];
    const skipped = [];
    for (const post of dueData.duePosts) {
      const result = await publishPost(post, ctx);
      const isSkip = !result.ok && (result.reason === "already_published" || result.reason === "publish_belum_diimplementasikan" || result.reason === "large_video_queued");
      const retryable = result.ok ? false : (result.retryable === undefined ? isRetryable(result.reason) : !!result.retryable);
      if (result.ok) {
        published.push(post.content_id);
      } else if (isSkip) {
        skipped.push({ content_id: post.content_id, platform: post.platform || null, reason: result.reason });
        console.warn(`cron-publish skipped ${post.content_id}:`, result.reason);
      } else {
        failed.push({ content_id: post.content_id, platform: post.platform || null, reason: result.reason, retryable });
        console.warn(`cron-publish failed ${post.content_id}:`, result.reason, retryable ? "(retryable)" : "(permanent)");
      }

      // 3. Tandai hasil per posting SEGERA setelah percobaan — kecuali
      //    yang dilewati tanpa percobaan (already_published: GAS sudah
      //    punya platform_post_id-nya; belum diimplementasikan: tidak
      //    ada percobaan sama sekali; large_video_queued: video besar
      //    sudah ditandai large_upload=true oleh publishYouTube dan
      //    menjadi urusan worker — mark_publish_result TIDAK dipanggil
      //    supaya status tetap Ready dan publish_attempts tidak naik).
      //    Gagal menandai hanya dicatat ke log oleh markPublishResult;
      //    tidak ada jalur penanda lain.
      if (result.ok || !isSkip) {
        const status = result.ok ? "Published" : (retryable ? "Retry" : "Failed");
        const detail = result.detail ? String(result.detail) : "";
        const publishError = (result.reason + (detail ? ": " + detail : "")).slice(0, 500);
        await markPublishResult(GAS_URL, API_SECRET, {
          content_id: post.content_id,
          status,
          ...(result.ok ? { platform_post_id: result.platformPostId } : {}),
          ...(!result.ok ? { publish_error: publishError } : {}),
          ...(status === "Retry" ? { next_retry_at: new Date(Date.now() + 3600 * 1000).toISOString() } : {})
        });
      }
    }

    return res.status(200).json({
      success: true,
      checkedAt: `${dateStr} ${hourPrefix}:00 WIB`,
      dueCount: dueData.duePosts.length,
      publishedCount: published.length,
      published,
      failed,
      skipped,
      warning: cronCheck.configured ? undefined : "CRON_SECRET belum diset di Vercel — segera set agar endpoint ini tidak bisa dipicu sembarang orang."
    });
  } catch (err) {
    console.error("cron-publish error:", err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
}
