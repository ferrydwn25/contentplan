// ContentPlan — js/composer.js
// Dipecah dari public/index.html baris 1333-1533, dipindah VERBATIM tanpa perubahan
// nama fungsi, id elemen, urutan, atau endpoint. Script klasik (bukan ES module)
// supaya fungsi global tetap bisa dipanggil inline onclick di index.html.
        function renderComposerQueue() {
            const container = document.getElementById('composer-queue-list');
            if (!container) return;
            /* Grup A: antrean memakai post ternormalisasi (core.js) — status
             * tampil = status Sheet yang sebenarnya (sebelumnya status
             * tidak ditampilkan sama sekali di antrean), tanggal tampil =
             * scheduled_date Sheet yang sebenarnya, dan post tanpa tanggal
             * tampil sebagai 'Belum dijadwalkan' (sebelumnya tampil
             * harfiah 'undefined'). Post contoh diberi badge 'Contoh'. */
            const list = getNormalizedContents().filter(c => c.content_status !== 'Published');
            container.innerHTML = list.length === 0 ? `<p class="text-xs text-gray-400 text-center py-6">Antrean kosong.</p>` : '';
            list.forEach(c => {
                container.innerHTML += `
                    <div class="p-3 rounded-xl border border-gray-100 hover:border-blue-400 bg-gray-50 flex items-start justify-between gap-2 group">
                        <div onclick="editPostInComposer('${c.content_id}')" class="flex-1 min-w-0 cursor-pointer">
                            <div class="flex justify-between text-[10px] font-bold text-gray-400 mb-1"><span>${esc(c.platform)}${isSampleContent(c) ? ' <span class="bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full">Contoh</span>' : ''}</span><span>${esc(c.scheduleLabel)}</span></div>
                            <p class="text-xs font-bold text-gray-900 line-clamp-2">${esc(c.content_title)}</p>
                            <div class="flex gap-1 mt-1.5"><span class="text-[9px] font-bold ${c.content_status === 'Ready' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'} px-1.5 py-0.5 rounded-full">${esc(c.content_status)}</span>${c.isExample ? '<span class="text-[9px] font-bold bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full">Contoh</span>' : ''}</div>
                        </div>
                        <button type="button" onclick="deletePostById('${c.content_id}')" class="text-gray-400 hover:text-red-600 p-1 cursor-pointer" title="Hapus post"><i class="ph ph-trash text-sm"></i></button>
                    </div>
                `;
            });
        }

        /* Grup D (29 Nov 2026) — Bug 7/8: deteksi post contoh + metrik pratinjau asli.
         * Post contoh dikenali dari judul "Konten contoh ..." atau deskripsi
         * "Data contoh dari setup awal ..." (kolom content_description di Sheets).
         * Fungsi isSampleContent yang sama (definisi identik) juga ada di feeds.js
         * supaya tiap file tetap benar bila dimuat sendiri. */
        function isSampleContent(c) {
            if (!c) return false;
            const title = String(c.content_title || c.title || '');
            const desc = String(c.content_description || c.description || '');
            return title.indexOf('Konten contoh') === 0 || desc.indexOf('Data contoh dari setup awal') !== -1;
        }

        /* Metrik pratinjau ASLI untuk post yang sedang diedit: likes/komentar
         * dari CONTENT_METRICS (Sheet), dicocokkan lewat content_id — pola yang
         * sama dipakai analytics.js (anPlatformTopRows). Post baru / tanpa baris
         * metrik -> null: rail menampilkan 0 + label "Contoh", dan TIDAK PERNAH
         * angka hardcode. */
        function previewRealMetrics() {
            const idEl = document.getElementById('comp-id');
            const id = idEl ? idEl.value : '';
            if (!id) return null;
            const row = (state.contentMetrics || []).find(m => String(m.content_id || '') === String(id));
            if (!row) return null;
            const likes = Number(row.likes);
            const comments = Number(row.comments);
            if (!Number.isFinite(likes) && !Number.isFinite(comments)) return null;
            return { likes: Number.isFinite(likes) ? likes : 0, comments: Number.isFinite(comments) ? comments : 0 };
        }

        /* Thumbnail pratinjau gagal dimuat (mis. URL CDN bertanda tangan sudah
         * kedaluwarsa): sembunyikan <img>, tampilkan placeholder + pesan yang
         * menjelaskan penyebabnya. Dipanggil dari onerror #prev-bg-img di index.html. */
        function prevThumbFailed(img) {
            img.classList.add('hidden');
            const emptyEl = document.getElementById('prev-empty-media');
            if (emptyEl) emptyEl.classList.remove('hidden');
            const txt = document.getElementById('prev-empty-media-text');
            if (txt) txt.innerText = 'Thumbnail tidak dapat dimuat — URL gambar mungkin sudah kedaluwarsa. Unggah ulang gambarnya dari Perpustakaan Aset.';
        }

        function openNewComposerPost() {
            document.getElementById('comp-mode-title').innerText = "Buat post";
            document.getElementById('comp-id').value = "";
            document.getElementById('btn-comp-delete').classList.add('hidden');
            document.getElementById('comp-title').value = "";
            document.getElementById('comp-caption').value = "";
            document.getElementById('comp-thumb-url').value = "";
            /* Fondasi auto-publish YouTube (4 Des 2026): reset picker video +
             * metadata YouTube ke default aman (tanpa video, Private). */
            setComposerVideo("");
            document.getElementById('comp-youtube-privacy').value = "private";
            document.getElementById('comp-made-for-kids').checked = false;
            /* Multi-channel YouTube (8 Des 2026): post baru selalu
             * mulai dari channel pertama — reset pilihan supaya tidak
             * mewarisi channel postingan sebelumnya. */
            const ytSelNew = document.getElementById('comp-youtube-conn');
            if (ytSelNew) ytSelNew.value = "";
            document.getElementById('comp-status').value = "Ready";
            document.getElementById('comp-date').value = localDateStr(new Date());
            document.getElementById('comp-time').value = "19:00";
            if (state.activeBrand !== 'ALL') document.getElementById('comp-brand').value = state.activeBrand;
            updateLivePreview();
            navigate('composer');
        }

        function openComposerForSlot(dateStr, timeStr, slotId) {
            openNewComposerPost();
            document.getElementById('comp-date').value = dateStr;
            document.getElementById('comp-time').value = cleanTimeStr(timeStr, "19:00");
            /* Brand diambil dari state lewat slot_id — nama brand tidak
             * disisipkan ke string onclick (bisa mengandung '). */
            const slot = state.slots.find(s => s.slot_id === slotId);
            if (slot && slot.brand_name) document.getElementById('comp-brand').value = slot.brand_name;
            updateLivePreview();
        }

        function editPostInComposer(contentId) {
            const c = state.contents.find(x => x.content_id === contentId);
            if (!c) return;
            document.getElementById('comp-mode-title').innerText = "Edit post";
            document.getElementById('comp-id').value = c.content_id;
            document.getElementById('btn-comp-delete').classList.remove('hidden');
            if (c.brand_name) document.getElementById('comp-brand').value = c.brand_name;
            document.getElementById('comp-platform').value = c.platform || "YouTube";
            document.getElementById('comp-pillar').value = c.content_pillar || "Edukasi";
            /* Grup A: status form = status Sheet yang sebenarnya (normalisasi
             * core.js; kosong -> 'Draft'). Sebelumnya fallback 'Ready'
             * membuat post Draft/Idea tampak Ready begitu dibuka di form. */
            document.getElementById('comp-status').value = normalizePost(c).content_status;
            document.getElementById('comp-title').value = c.content_title || "";
            document.getElementById('comp-caption').value = c.caption || "";
            document.getElementById('comp-thumb-url').value = c.thumbnail_url || "";
            /* Fondasi auto-publish YouTube: video_url / youtube_privacy /
             * made_for_kids dibaca dari baris post bila ada (kolom GAS
             * belum ada — sampai GAS di-deploy, nilainya default). */
            setComposerVideo(c.video_url || "");
            document.getElementById('comp-youtube-privacy').value = c.youtube_privacy || "private";
            document.getElementById('comp-made-for-kids').checked = c.made_for_kids === true || c.made_for_kids === "true";
            /* Multi-channel YouTube (8 Des 2026): pulihkan pilihan
             * channel tersimpan. Refresh dulu supaya opsi sudah ada,
             * lalu set nilainya (updateLivePreview di bawah akan
             * mempertahankannya; bila koneksinya sudah tidak ada,
             * opsi "koneksi tidak ditemukan" yang tampil). */
            refreshComposerYouTubeChannelPicker();
            const ytSel = document.getElementById('comp-youtube-conn');
            if (ytSel && c.youtube_conn_id) ytSel.value = c.youtube_conn_id;
            /* Grup A: tanggal/jam form = nilai Sheet yang sebenarnya. Post
             * tanpa tanggal -> form tanggal kosong (sebelumnya terisi
             * harfiah 'undefined'); tanpa jam -> jam kosong (sebelumnya
             * default 19:00 seolah sudah terjadwal jam itu). */
            const _nc = normalizePost(c);
            document.getElementById('comp-date').value = _nc.scheduled_date;
            document.getElementById('comp-time').value = _nc.scheduled_time;
            updateLivePreview();
            navigate('composer');
        }

        async function deletePostById(contentId) {
            if (!contentId) return;
            const target = state.contents.find(x => x.content_id === contentId);
            const label = target ? target.content_title : contentId;
            if (!await confirmDialog(`Hapus post "${label}"? Jadwal ini akan dihapus permanen dari Sheets.`)) return;
            const res = await apiPost('delete_post', { contentId });
            if (res.success) {
                showToast("Postingan berhasil dihapus!");
                if (document.getElementById('comp-id').value === contentId) openNewComposerPost();
                bootstrapApp();
            } else {
                showToast("Gagal menghapus post: " + (res.error || "Error"), true);
            }
        }

        function deleteCurrentComposerPost() {
            const id = document.getElementById('comp-id').value;
            if (id) deletePostById(id);
        }

        function updateLivePreview() {
            /* Multi-channel YouTube (8 Des 2026): segarkan dropdown
             * channel setiap kali pratinjau diperbarui (brand/platform
             * bisa berubah) — pilihan yang sudah ada dipertahankan. */
            refreshComposerYouTubeChannelPicker();
            const brand = document.getElementById('comp-brand').value || "Brand";
            const platform = document.getElementById('comp-platform').value || "YouTube";
            const title = document.getElementById('comp-title').value || "Judul / Hook konten...";
            const caption = document.getElementById('comp-caption').value || "Caption postingan...";
            const imgUrl = document.getElementById('comp-thumb-url').value.trim();
            const username = "@" + brand.replace(/\s+/g, '');
            const initial = brand.charAt(0).toUpperCase();
            /* Bug 7: angka rail pratinjau = metrik ASLI post ini (bila ada di
             * CONTENT_METRICS), kalau tidak ada -> 0 + label "Contoh". Angka
             * hardcode "12K / 342" dihapus — jangan pernah tampilkan angka
             * contoh seolah-olah metrik asli. */
            const realMetrics = previewRealMetrics();
            const railLikes = realMetrics ? realMetrics.likes.toLocaleString('id-ID') : '0';
            const railComments = realMetrics ? realMetrics.comments.toLocaleString('id-ID') : '0';
            const railSampleTag = realMetrics ? '' : '<div><span class="text-[9px] font-bold bg-white/25 backdrop-blur-sm px-1.5 py-0.5 rounded-full">Contoh</span></div>';

            const phone = document.getElementById('prev-phone');
            const videoEl = document.getElementById('prev-video');
            const threadsEl = document.getElementById('prev-threads');

            if (platform === 'Threads') {
                /* Threads = timeline teks dulu, bukan video fullscreen:
                 * latar putih, avatar + username + waktu, judul + caption
                 * sebagai isi post; media hanya lampiran kecil bila ada.
                 * Mengikuti chrome Threads di feeds.js (phone sim). */
                if (phone) phone.classList.add('prev-threads-mode');
                if (videoEl) videoEl.classList.add('hidden');
                if (threadsEl) { threadsEl.classList.remove('hidden'); threadsEl.classList.add('flex'); }
                document.getElementById('prev-th-avatar').innerText = initial;
                document.getElementById('prev-th-username').innerText = username;
                document.getElementById('prev-th-time').innerText = document.getElementById('comp-date').value || 'Sekarang';
                document.getElementById('prev-th-title').innerText = title;
                document.getElementById('prev-th-caption').innerText = caption;
                const thImg = document.getElementById('prev-th-img');
                if (imgUrl) { thImg.src = imgUrl; thImg.classList.remove('hidden'); }
                else { thImg.classList.add('hidden'); thImg.removeAttribute('src'); }
                return;
            }

            /* TikTok / YouTube Shorts / Instagram Reels: video fullscreen.
             * Ketiganya dibedakan: TikTok = tab "Mengikuti | Untuk Anda" +
             * rail ♥/💬/Bagikan; YouTube Shorts = badge merah "▶ Shorts" +
             * rail 👍/👎/💬/Bagikan + tombol Subscribe; Instagram Reels =
             * badge gradien + rail ♥/💬/Kirim + bottom nav Reels. */
            if (phone) phone.classList.remove('prev-threads-mode');
            if (threadsEl) { threadsEl.classList.add('hidden'); threadsEl.classList.remove('flex'); }
            if (videoEl) videoEl.classList.remove('hidden');

            const badge = document.getElementById('prev-platform-badge');
            const tabs = document.getElementById('prev-tiktok-tabs');
            const subscribe = document.getElementById('prev-subscribe');
            const reelsNav = document.getElementById('prev-reels-nav');
            const rail = document.getElementById('prev-rail');
            const badgeBase = 'px-2.5 py-1 rounded-full';
            if (platform === 'TikTok') {
                badge.innerText = 'TikTok';
                badge.className = badgeBase + ' bg-black/60 backdrop-blur-md';
                tabs.classList.remove('hidden');
                subscribe.classList.add('hidden');
                reelsNav.classList.add('hidden'); reelsNav.classList.remove('flex');
                rail.innerHTML = `<div><i class="ph-fill ph-heart text-2xl"></i><span class="text-[10px] block">${railLikes}</span></div><div><i class="ph-fill ph-chat-circle-dots text-2xl"></i><span class="text-[10px] block">${railComments}</span></div><div><i class="ph-fill ph-share-fat text-2xl"></i><span class="text-[10px] block">Bagikan</span></div>` + railSampleTag;
            } else if (platform === 'Instagram') {
                badge.innerText = 'Instagram Reels';
                badge.className = badgeBase + ' bg-gradient-to-r from-purple-600 via-pink-500 to-orange-400';
                tabs.classList.add('hidden');
                subscribe.classList.add('hidden');
                reelsNav.classList.remove('hidden'); reelsNav.classList.add('flex');
                document.getElementById('prev-reels-avatar').innerText = initial;
                rail.innerHTML = `<div><i class="ph-fill ph-heart text-2xl"></i><span class="text-[10px] block">${railLikes}</span></div><div><i class="ph-fill ph-chat-circle-dots text-2xl"></i><span class="text-[10px] block">${railComments}</span></div><div><i class="ph-fill ph-paper-plane-tilt text-2xl"></i><span class="text-[10px] block">Kirim</span></div>` + railSampleTag;
            } else { /* YouTube (default) */
                badge.innerText = '▶ Shorts';
                badge.className = badgeBase + ' bg-red-600';
                tabs.classList.add('hidden');
                subscribe.classList.remove('hidden');
                reelsNav.classList.add('hidden'); reelsNav.classList.remove('flex');
                rail.innerHTML = `<div><i class="ph-fill ph-thumbs-up text-2xl"></i><span class="text-[10px] block">${railLikes}</span></div><div><i class="ph-fill ph-thumbs-down text-2xl"></i><span class="text-[10px] block">Tidak suka</span></div><div><i class="ph-fill ph-chat-circle-dots text-2xl"></i><span class="text-[10px] block">${railComments}</span></div><div><i class="ph-fill ph-share-fat text-2xl"></i><span class="text-[10px] block">Bagikan</span></div>` + railSampleTag;
            }

            /* Post contoh yang sedang diedit: tandai di badge platform pratinjau. */
            const editingId = (document.getElementById('comp-id') || {}).value || '';
            const editingPost = editingId ? state.contents.find(x => String(x.content_id) === String(editingId)) : null;
            if (editingPost && isSampleContent(editingPost) && badge) badge.innerText = badge.innerText + ' \u2022 Contoh';

            document.getElementById('prev-avatar').innerText = initial;
            document.getElementById('prev-username').innerText = username;
            document.getElementById('prev-title').innerText = title;
            document.getElementById('prev-caption').innerText = caption;

            const imgEl = document.getElementById('prev-bg-img');
            const emptyEl = document.getElementById('prev-empty-media');
            if (imgUrl) {
                imgEl.src = imgUrl;
                imgEl.classList.remove('hidden');
                emptyEl.classList.add('hidden');
                const emptyTxt = document.getElementById('prev-empty-media-text');
                if (emptyTxt) emptyTxt.innerText = 'Tambah foto atau pilih dari Perpustakaan Aset';
            } else {
                imgEl.classList.add('hidden');
                emptyEl.classList.remove('hidden');
            }
        }

        async function runComposerAI() {
            const prompt = document.getElementById('comp-ai-prompt').value.trim();
            if (!prompt) return showToast("Ceritain dulu ide post yang kamu mau!", true);
            const btn = document.getElementById('btn-comp-ai');
            btn.innerText = "Meracik...";
            btn.disabled = true;
            const res = await apiPost('ai_caption', {
                prompt,
                brandName: document.getElementById('comp-brand').value,
                platform: document.getElementById('comp-platform').value
            });
            btn.innerText = "Buat";
            btn.disabled = false;
            if (res.success) {
                document.getElementById('comp-title').value = res.title;
                document.getElementById('comp-caption').value = res.caption;
                updateLivePreview();
                showToast("Draft hook & caption diracik dari Brand DNA!");
            } else {
                showToast("Gagal generate: " + res.error, true);
            }
        }

        async function submitComposerPost(autoQueue) {
            const payload = {
                content_id: document.getElementById('comp-id').value,
                brand_name: document.getElementById('comp-brand').value,
                platform: document.getElementById('comp-platform').value,
                content_pillar: document.getElementById('comp-pillar').value,
                content_status: document.getElementById('comp-status').value,
                content_title: document.getElementById('comp-title').value.trim(),
                caption: document.getElementById('comp-caption').value,
                thumbnail_url: document.getElementById('comp-thumb-url').value,
                /* Fondasi auto-publish YouTube: video_url = URL tampilan
                 * Drive (https://drive.google.com/file/d/<id>/view) dari
                 * picker video di bawah; dispatcher nanti mengekstrak
                 * <id> dari URL ini. youtube_privacy default private
                 * (aman untuk uji pertama). GAS save_composer_post saat
                 * ini belum menyimpan kolom ini — perlu aksi GAS. */
                video_url: selectedComposerVideoUrl(),
                youtube_privacy: document.getElementById('comp-youtube-privacy').value || "private",
                made_for_kids: document.getElementById('comp-made-for-kids').checked,
                scheduled_date: document.getElementById('comp-date').value,
                scheduled_time: document.getElementById('comp-time').value
            };
            /* Multi-channel YouTube (8 Des 2026): kirim conn_id channel
             * yang dipilih HANYA bila dropdown tampil (brand >1 channel).
             * Brand 1 channel: field tidak dikirim, perilaku lama. */
            const ytConnId = selectedComposerYouTubeConnId();
            if (ytConnId) payload.youtube_conn_id = ytConnId;
            if (!payload.brand_name) return showToast("Pilih atau buat brand dulu!", true);
            if (!payload.content_title) return showToast("Judul / Hook tidak boleh kosong!", true);

            const btn = document.getElementById(autoQueue ? 'btn-save-queue' : 'btn-save-manual');
            const origText = btn.innerHTML;
            btn.innerText = "Menyimpan...";
            btn.disabled = true;

            /* (8 Des 2026) Jangan biarkan Terbitkan Sekarang ditekan
             * sebelum simpan + sinkronisasi selesai — comp-id baru
             * terisi setelah itu, dan klik yang terlalu cepat itulah
             * yang ditolak ("Simpan postingan dulu") pada tes 8 Des
             * 01:12 WIB. */
            const publishBtn = document.getElementById('btn-publish-now');
            if (publishBtn) publishBtn.disabled = true;

            const res = await apiPost('save_composer_post', { payload, autoQueue });
            btn.innerHTML = origText;
            btn.disabled = false;

            if (res.success) {
                /* Isi comp-id secepatnya dari respons GAS supaya tombol
                 * publish bisa dipakai begitu simpan selesai. */
                const quickId = (res.data && res.data.content_id) || res.content_id || payload.content_id || "";
                if (quickId) document.getElementById('comp-id').value = quickId;
                if (autoQueue) {
                    if (res.autoQueued) {
                        showToast(`Dijadwalkan ke slot berikutnya: ${res.scheduled_date} jam ${res.scheduled_time}`);
                    } else {
                        /* GAS lama (sebelum deploy v11) belum mengenal autoQueue:
                         * post tersimpan di jadwal form, bukan slot berikutnya.
                         * Pakai jadwal FORM (bukan field respons yang mungkin
                         * tidak ada) supaya toast tidak pernah menampilkan
                         * "undefined jam undefined". */
                        showToast(`Tersimpan di jadwal form — auto-queue belum aktif di GAS (perlu deploy v11). Jadwal: ${payload.scheduled_date} jam ${payload.scheduled_time}`, true);
                    }
                } else {
                    showToast(`Tersimpan! Jadwal: ${res.scheduled_date || payload.scheduled_date} jam ${res.scheduled_time || payload.scheduled_time}`);
                }
                await bootstrapApp();
                /* (8 Des 2026) Terbitkan Sekarang: JANGAN reset form +
                 * pindah ke kalender setelah simpan — tombol publish butuh
                 * comp-id postingan yang baru disimpan, dan reset itulah
                 * yang membuat klik pertama gagal ("Simpan postingan
                 * dulu"). Pulihkan comp-id dari respons GAS
                 * (data.content_id) atau dari data lokal yang baru
                 * disinkronkan, lalu biarkan composer tetap menampilkan
                 * postingan tersimpan itu (brand dikembalikan ke brand
                 * yang disimpan karena bootstrapApp membangun ulang
                 * dropdown brand). Bila comp-id tidak ketemu, pakai
                 * perilaku lama (reset + kalender). */
                const savedBrand = payload.brand_name;
                let savedId = (res.data && res.data.content_id) || res.content_id || payload.content_id || "";
                if (!savedId) {
                    const found = getNormalizedContents().find(c =>
                        String(c.brand_name || "") === savedBrand &&
                        String(c.content_title || "").trim() === (payload.content_title || "") &&
                        String(c.scheduled_date || "") === (payload.scheduled_date || ""));
                    if (found) savedId = String(found.content_id || "");
                }
                if (savedId) {
                    document.getElementById('comp-id').value = savedId;
                    document.getElementById('comp-brand').value = savedBrand;
                } else {
                    openNewComposerPost();
                    navigate('calendar');
                }
                if (publishBtn) publishBtn.disabled = false;
            } else {
                if (publishBtn) publishBtn.disabled = false;
                showToast("Gagal menyimpan: " + (res.error || "Error"), true);
            }
        }

        /* Terbitkan Sekarang (7 Des 2026) - tombol publish manual dari
         * dashboard: mengirim postingan tersimpan ke /api/publish tanpa
         * menunggu cron. Postingan HARUS sudah tersimpan dulu (comp-id
         * terisi) supaya hasilnya bisa ditandai di Sheet dan cron tidak
         * menerbitkan duplikat. Bila belum tersimpan, minta simpan dulu. */
        async function publishNowFromComposer() {
            const contentId = document.getElementById('comp-id').value;
            if (!contentId) return showToast("Simpan postingan dulu (Simpan Jadwal Ini), lalu tekan Terbitkan Sekarang.", true);
            const platform = document.getElementById('comp-platform').value;
            /* Idempotensi: kirim platform_post_id + publish_attempts yang
             * tersimpan supaya klik kedua tidak menerbitkan duplikat. */
            const savedPost = getNormalizedContents().find(c => String(c.content_id) === String(contentId)) || {};
            const payload = {
                content_id: contentId,
                platform_post_id: savedPost.platform_post_id || "",
                publish_attempts: savedPost.publish_attempts || 0,
                brand_name: document.getElementById('comp-brand').value,
                platform: platform,
                content_title: document.getElementById('comp-title').value.trim(),
                caption: document.getElementById('comp-caption').value,
                thumbnail_url: document.getElementById('comp-thumb-url').value,
                video_url: selectedComposerVideoUrl(),
                youtube_privacy: document.getElementById('comp-youtube-privacy').value || "private",
                made_for_kids: document.getElementById('comp-made-for-kids').checked
            };
            /* Multi-channel YouTube (8 Des 2026): teruskan pilihan
             * channel — dari dropdown bila tampil, kalau tidak dari
             * nilai tersimpan di postingan. */
            const ytConnId = selectedComposerYouTubeConnId() || String(savedPost.youtube_conn_id || "");
            if (ytConnId) payload.youtube_conn_id = ytConnId;
            if (!payload.brand_name) return showToast("Pilih atau buat brand dulu!", true);
            if (platform === "YouTube" && !payload.video_url) return showToast("Pilih video dulu untuk YouTube!", true);
            if (platform === "Threads" && !payload.caption.trim()) return showToast("Caption tidak boleh kosong untuk Threads!", true);
            if (platform === "TikTok" && !payload.video_url) return showToast("Pilih video dulu untuk TikTok!", true);
            if (platform === "Instagram" && !payload.thumbnail_url && !payload.video_url) return showToast("Pilih gambar atau video dulu untuk Instagram!", true);

            const btn = document.getElementById('btn-publish-now');
            const origText = btn.innerHTML;
            btn.innerText = "Menerbitkan...";
            btn.disabled = true;
            let res;
            try {
                const r = await fetch('/api/publish', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ...payload, session_token: getSessionToken() })
                });
                res = await r.json();
            } catch (e) {
                res = { success: false, error: "gagal_menghubungi_server" };
            }
            btn.innerHTML = origText;
            btn.disabled = false;

            if (res.success && res.status === "Published") {
                showToast(`Terbit di ${platform}!`);
                await bootstrapApp();
            } else if (res.success && res.status === "Queued") {
                showToast("Video lebih dari 100 MB, masuk antrean worker dan diterbitkan di sana.");
                await bootstrapApp();
            } else if (res.success && res.status === "Processing") {
                showToast("Video masih diproses TikTok, cek lagi beberapa saat lagi.");
                await bootstrapApp();
            } else {
                showToast("Gagal menerbitkan: " + (res.publish_error || res.error || "Error"), true);
            }
        }

        function populateComposerAssetDropdown() {
            const sel = document.getElementById('comp-asset-select');
            if (!sel) return;
            sel.innerHTML = '<option value="">-- Pilih dari Perpustakaan Aset --</option>';
            state.assets.forEach(a => {
                sel.innerHTML += `<option value="${esc(a.file_url)}">${esc(a.file_name)}</option>`;
            });
            populateComposerVideoDropdown();
        }

        /* Fondasi auto-publish YouTube (4 Des 2026) — picker video + metadata.
         * Dropdown video hanya berisi file video dari Perpustakaan Aset.
         * Nilai tiap opsi = file_url Drive
         * (https://drive.google.com/file/d/<id>/view) — format yang sama
         * dengan file_url thumbnail, supaya dispatcher nanti cukup
         * mengekstrak <id> dari video_url. Opsi "__upload__" membuka
         * pemilih file Drive yang sudah ada (handleDriveFileUpload);
         * setelah unggah selesai, video baru muncul di dropdown ini
         * karena bootstrapApp() memanggil populateComposerAssetDropdown().
         * Pilihan saat ini dipertahankan bila dropdown dibangun ulang
         * (mis. setelah bootstrapApp); bila URL video tidak ada di
         * Perpustakaan Aset (mis. file dihapus), tetap ditampilkan
         * sebagai opsi "Video terpilih" supaya nilai edit tidak hilang.
         * PERBAIKAN 4 Des 2026 (dropdown kosong): filter lama hanya
         * menerima mime_type "video/...", padahal objek aset dari
         * bootstrap tidak membawa mime_type itu — kolom live
         * MEDIA_LIBRARY bernama "type" dan isinya label "Video"/"Image".
         * isVideoAsset_() menerima ketiganya: mime_type video/...,
         * label type "Video", atau ekstensi file video. */
        function isVideoAsset_(a) {
            var mt = String((a && a.mime_type) || '');
            if (mt.indexOf('video/') === 0) return true;
            var t = String((a && a.type) || '').toLowerCase();
            if (t === 'video' || t.indexOf('video/') === 0) return true;
            var n = String((a && a.file_name) || '').toLowerCase();
            return /\.(mp4|mov|webm|mkv|avi|m4v)$/.test(n);
        }

        function populateComposerVideoDropdown() {
            const sel = document.getElementById('comp-video-select');
            if (!sel) return;
            const current = sel.value;
            sel.innerHTML = '<option value="">-- Tanpa video --</option>';
            (state.assets || []).forEach(a => {
                if (isVideoAsset_(a)) {
                    sel.innerHTML += `<option value="${esc(a.file_url)}">${esc(a.file_name)}</option>`;
                }
            });
            if (current && current !== '__upload__' && !Array.from(sel.options).some(o => o.value === current)) {
                sel.innerHTML += `<option value="${esc(current)}">Video terpilih (di luar Perpustakaan Aset)</option>`;
            }
            sel.innerHTML += '<option value="__upload__">+ Unggah video baru...</option>';
            if (current) sel.value = current;
            /* Ingat pilihan video terakhir (bukan "__upload__") supaya
             * selectVideoForComposer() bisa mengembalikannya bila pengguna
             * membatalkan dialog unggah. */
            sel.dataset.prevVideo = (current && current !== '__upload__') ? current : (sel.dataset.prevVideo || "");
        }

        function selectedComposerVideoUrl() {
            const sel = document.getElementById('comp-video-select');
            if (!sel) return "";
            const v = sel.value || "";
            return v === '__upload__' ? "" : v;
        }

        /* Pemilih channel YouTube (8 Des 2026, multi-channel): brand
         * dengan >1 koneksi YouTube di state.connections menampilkan
         * dropdown #comp-youtube-conn; brand dengan 1 koneksi (atau
         * platform bukan YouTube) menyembunyikannya dan perilaku lama
         * berlaku (tanpa field youtube_conn_id di payload). Label opsi
         * = username koneksi (judul channel asli dari API YouTube).
         * Pilihan dipertahankan bila dropdown dibangun ulang (mis.
         * setelah bootstrapApp). */
        function getComposerYouTubeConns() {
            const brand = (document.getElementById('comp-brand') || {}).value || "";
            return (state.connections || []).filter(c =>
                String(c.platform || "") === "YouTube" &&
                String(c.brand_name || "") === brand);
        }

        function refreshComposerYouTubeChannelPicker() {
            const row = document.getElementById('comp-channel-row');
            const sel = document.getElementById('comp-youtube-conn');
            if (!row || !sel) return;
            const platform = (document.getElementById('comp-platform') || {}).value || "YouTube";
            const conns = getComposerYouTubeConns();
            const prev = sel.value || "";
            if (platform !== "YouTube" || conns.length <= 1) {
                row.classList.add('hidden');
                sel.innerHTML = '';
                return;
            }
            row.classList.remove('hidden');
            sel.innerHTML = '';
            conns.forEach(c => {
                const opt = document.createElement('option');
                opt.value = c.conn_id || "";
                opt.textContent = c.username || c.platform_user_id || "Channel YouTube";
                sel.appendChild(opt);
            });
            /* Pilihan tersimpan yang koneksinya sudah tidak ada (mis.
             * diputus di Pengaturan): pertahankan sebagai opsi supaya
             * pilihan tidak hilang diam-diam — publish akan gagal
             * dengan pesan jelas dan pengguna memilih ulang. */
            if (prev && !conns.some(c => String(c.conn_id) === prev)) {
                const opt = document.createElement('option');
                opt.value = prev;
                opt.textContent = "Channel terpilih (koneksi tidak ditemukan)";
                sel.appendChild(opt);
            }
            if (prev && Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;
        }

        function selectedComposerYouTubeConnId() {
            const row = document.getElementById('comp-channel-row');
            const sel = document.getElementById('comp-youtube-conn');
            if (!row || row.classList.contains('hidden') || !sel) return "";
            return sel.value || "";
        }

        function setComposerVideo(url) {
            const sel = document.getElementById('comp-video-select');
            if (!sel) return;
            if (url && !Array.from(sel.options).some(o => o.value === url)) {
                const opt = document.createElement('option');
                opt.value = url;
                opt.textContent = 'Video terpilih (di luar Perpustakaan Aset)';
                sel.insertBefore(opt, sel.lastChild);
            }
            sel.value = url || "";
        }

        function selectVideoForComposer() {
            const sel = document.getElementById('comp-video-select');
            if (!sel) return;
            if (sel.value === '__upload__') {
                /* Kembalikan ke pilihan video sebelumnya, lalu buka pemilih
                 * file Drive yang sudah ada (accept image/*,video/*) —
                 * unggahan ditangani handleDriveFileUpload seperti dari
                 * halaman Aset. */
                sel.value = sel.dataset.prevVideo || "";
                const input = document.getElementById('drive-file-input');
                if (input) input.click();
                else showToast("Buka halaman Aset untuk mengunggah video dulu.", true);
            }
        }

        function selectAssetForComposer() {
            document.getElementById('comp-thumb-url').value = document.getElementById('comp-asset-select').value;
            updateLivePreview();
        }

        /* Opsi C — upload resumable langsung ke Google Drive (4 Des 2026).
         * Masalah: body Vercel Functions maks 4,5 MB (efektif ~3,3 MB file
         * asli setelah base64) — video 56 MB gagal cepat dengan
         * FUNCTION_PAYLOAD_TOO_LARGE, padahal MAX_MEDIA_BYTES GAS 25 MB.
         * Routing berdasarkan ukuran (ambang 3 MB, di bawah dinding Vercel
         * dengan margin untuk overhead base64 + JSON):
         *  - file <= 3 MB: jalur base64 lama (upload_asset) — PERILAKU
         *    TIDAK DIUBAH, sudah terbukti jalan (video 2,7 MB OK).
         *  - file > 3 MB: jalur resumable baru, melewati Vercel sepenuhnya:
         *    (a) init_drive_upload via GAS -> session URI + fileId;
         *    (b) chunk 8 MB, PUT langsung ke session URI googleapis.com
         *    (tanpa header Authorization — session URI sendiri yang
         *    mengotorisasi sesi itu; token OAuth GAS TIDAK PERNAH dikirim
         *    ke browser); 308 Resume Incomplete -> lanjut dari byte
         *    terakhir menurut header Range; (c) finalize_drive_upload
         *    via GAS -> tulis baris MEDIA_LIBRARY; (d) sukses -> toast +
         *    bootstrapApp() seperti jalur lama.
         *  Progress: teks persentase ditulis ke <p> di dalam
         *  #upload-loading-state yang sudah ada (TIDAK perlu ubah
         *  index.html). Error: toast memakai pesan persis dari server /
         *  status HTTP chunk, BUKAN pesan generik.
         *  CATATAN: fileId BARU diketahui setelah chunk terakhir (Drive
         *  mengembalikannya di respons PUT final) — init hanya memberi
         *  session URI; placeholder kosong dibuat GAS di init supaya
         *  fileId sudah dikenal di depan dan file langsung lahir di
         *  folder ContentPlan_Assets. Bila upload dibatalkan/gagal di
         *  tengah jalan, placeholder kosong itu tetap ada di Drive
         *  (tanpa baris MEDIA_LIBRARY) — hapus manual bila mengganggu.
         *  RISIKO LIVE YANG BELUM TERUJI: PUT chunk lintas origin ke
         *  googleapis.com memakai header Content-Range (preflight CORS).
         *  Bila preflight ditolak browser, jalur ini gagal total dan
         *  fallback-nya adalah chunk via GAS (lihat DEPLOY-NOTES.md). */
        const DRIVE_UPLOAD_SMALL_MAX_BYTES = 3 * 1024 * 1024; /* 3 MB */
        const DRIVE_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024; /* 8 MB per PUT */

        function setUploadProgressText(text) {
            const box = document.getElementById('upload-loading-state');
            if (!box) return;
            const p = box.querySelector('p');
            if (p) p.innerText = text;
        }

        function showUploadLoading(show) {
            const idle = document.getElementById('upload-idle-state');
            const loading = document.getElementById('upload-loading-state');
            if (idle) idle.classList.toggle('hidden', show);
            if (loading) loading.classList.toggle('hidden', !show);
        }

        /* Jalur lama, TIDAK DIUBAH perilakunya: FileReader -> base64 ->
         * apiPost('upload_asset'). Dipisah jadi fungsi supaya jalur
         * <= 3 MB di handleDriveFileUpload tetap terbaca sebagai kode
         * lama yang sama. */
        function uploadAssetLegacy(file, brandName) {
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onerror = function() { reject(new Error('Gagal membaca file di browser.')); };
                reader.onload = async function(e) {
                    try {
                        const res = await apiPost('upload_asset', {
                            base64Data: e.target.result,
                            fileName: file.name,
                            mimeType: file.type,
                            brandName: brandName
                        });
                        resolve(res);
                    } catch (err) {
                        reject(err);
                    }
                };
                reader.readAsDataURL(file);
            });
        }

        /* Satu chunk PUT ke session URI. Mengembalikan { done, fileId,
         * nextOffset }. 200/201 = chunk terakhir, body JSON berisi id
         * file. 308 = belum selesai, header Range 'bytes=0-N' menandai
         * byte terakhir yang sudah tersimpan. Status lain = throw
         * dengan status HTTP + badan respons persis. */
        async function putDriveChunk(uploadUrl, file, start, end) {
            const res = await fetch(uploadUrl, {
                method: 'PUT',
                headers: { 'Content-Range': 'bytes ' + start + '-' + (end - 1) + '/' + file.size },
                body: file.slice(start, end)
            });
            if (res.status === 200 || res.status === 201) {
                let data = {};
                try { data = await res.json(); } catch (e) { /* badan kosong: fileId diambil dari init/finalize */ }
                return { done: true, fileId: data.id || '', nextOffset: file.size };
            }
            if (res.status === 308) {
                const range = res.headers.get('Range') || res.headers.get('range') || '';
                const m = range.match(/bytes=0-(\d+)/);
                /* Tanpa header Range, anggap chunk ini tersimpan penuh
                 * (perilaku standar Google bila chunk diterima utuh
                 * namun respons 308 tetap dikirim). */
                const nextOffset = m ? (parseInt(m[1], 10) + 1) : end;
                return { done: false, fileId: '', nextOffset: nextOffset };
            }
            let bodyText = '';
            try { bodyText = await res.text(); } catch (e) { /* abaikan */ }
            throw new Error('HTTP ' + res.status + (bodyText ? ': ' + bodyText.slice(0, 200) : ''));
        }

        /* PERBAIKAN 4 Des 2026 (init "Failed to fetch"): panggilan ke GAS
         * bisa melebihi batas ~10 detik fungsi Vercel saat GAS cold start
         * (init = validate_session + init_drive_upload, 2 panggilan GAS
         * berurutan; finalize juga 2). Percobaan pertama menghangatkan
         * GAS walau responsnya hilang, jadi ulangi sampai 3x dengan jeda
         * 2 detik HANYA bila gagal di tingkat jaringan (fetch/timeout/
         * 502/503/504) — error aplikasi GAS (mis. file tidak ditemukan)
         * langsung dilempar tanpa retry. Setiap init membuat satu file
         * placeholder kosong di Drive; yang tidak terpakai dibersihkan
         * manual berkala. */
        async function apiPostWithRetry_(action, body, tries) {
            const maxTries = tries || 3;
            let last = null;
            for (let i = 0; i < maxTries; i++) {
                const res = await apiPost(action, body);
                if (res.success) return res;
                last = res;
                const msg = String(res.error || '');
                if (!/Failed to fetch|timeout|NetworkError|network|502|503|504/i.test(msg)) break;
                if (i < maxTries - 1) await new Promise(r => setTimeout(r, 2000));
            }
            return last;
        }

        async function uploadAssetResumable(file, brandName) {
            setUploadProgressText('Memulai sesi upload...');
            const init = await apiPostWithRetry_('init_drive_upload', {
                fileName: file.name,
                mimeType: file.type,
                fileSize: file.size
            });
            /* apiPost hanya mengembalikan JSON (tanpa status HTTP) —
             * pesan error GAS/proxy ditampilkan verbatim di sini. */
            if (!init.success) throw new Error(init.error || 'init_drive_upload gagal tanpa pesan error.');
            if (!init.uploadUrl || !init.fileId) {
                throw new Error('init_drive_upload tidak mengembalikan uploadUrl/fileId.');
            }
            let fileId = init.fileId;
            let offset = 0;
            while (offset < file.size) {
                const end = Math.min(offset + DRIVE_UPLOAD_CHUNK_BYTES, file.size);
                const step = await putDriveChunk(init.uploadUrl, file, offset, end);
                offset = step.nextOffset;
                if (step.done && step.fileId) fileId = step.fileId;
                setUploadProgressText('Mengunggah ke Google Drive... ' + Math.round(offset / file.size * 100) + '%');
            }
            setUploadProgressText('Menyimpan ke Perpustakaan Aset...');
            const fin = await apiPostWithRetry_('finalize_drive_upload', {
                fileId: fileId,
                fileName: file.name,
                mimeType: file.type,
                brandName: brandName
            });
            if (!fin.success) throw new Error(fin.error || 'finalize_drive_upload gagal tanpa pesan error.');
            return fin;
        }

        async function handleDriveFileUpload(event) {
            const input = event.target;
            const file = input.files && input.files[0];
            if (!file) return;
            showUploadLoading(true);
            setUploadProgressText('Mengunggah ke Google Drive...');
            try {
                const brandName = state.activeBrand === 'ALL' ? 'General' : state.activeBrand;
                let res;
                if (file.size <= DRIVE_UPLOAD_SMALL_MAX_BYTES) {
                    /* Jalur lama (base64 via Vercel) — perilaku sama
                     * persis seperti sebelum Opsi C. */
                    res = await uploadAssetLegacy(file, brandName);
                } else {
                    /* Jalur baru: resumable langsung ke Drive,
                     * melewati batas body Vercel. */
                    res = await uploadAssetResumable(file, brandName);
                }
                if (res.success) {
                    showToast("Aset berhasil diunggah ke Google Drive!");
                    bootstrapApp();
                } else {
                    showToast("Gagal upload: " + (res.error || "Error"), true);
                }
            } catch (err) {
                /* Pesan persis (status HTTP chunk / error GAS), bukan
                 * pesan generik — supaya diagnosis live bisa dibaca
                 * langsung dari toast. */
                showToast("Gagal upload: " + (err && err.message ? err.message : String(err)), true);
            } finally {
                showUploadLoading(false);
                setUploadProgressText('Mengunggah ke Google Drive...');
                /* Supaya file yang sama bisa dipilih lagi setelah
                 * gagal/berhasil (tanpa ini, change tidak terpicu
                 * untuk file yang sama). */
                if (input) input.value = '';
            }
        }

