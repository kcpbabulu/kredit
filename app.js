// =========================================================================
// BRIDGE PROXY: MENYULAP google.script.run MENJADI FETCH API OTOMATIS
// =========================================================================
const GAS_URL = "https://script.google.com/macros/s/AKfycbyck07bvRRtow084FWUkJc1MtNaOAofZLhGv2Q1iwpqAFA7lE2IK2NtmnMDwRa0MlfV/exec";

window.google = { script: { run: null } };

// Membuat objek palsu yang mencegat perintah google.script.run
// v1595 UX Helpers: Non-blocking Top Progress, Skeleton Shimmer & Data Freshness
window.__dakPendingReq = 0;
window.dakSetBusy = function(delta, label) {
    window.__dakPendingReq = Math.max(0, (window.__dakPendingReq || 0) + delta);
    const busy = window.__dakPendingReq > 0;
    const bar = document.getElementById('dak-top-progress');
    if (bar) bar.classList.toggle('is-active', busy);
    const pill = document.getElementById('dak-sync-pill');
    const txt = document.getElementById('dak-sync-pill-txt');
    if (pill) {
        if (busy && label && txt) txt.textContent = label;
        else if (busy && txt && !txt.dataset.locked) txt.textContent = 'Menyinkronkan data…';
        pill.hidden = !busy;
    }
    if (!busy && txt) delete txt.dataset.locked;
};
window.dakMarkFresh = function(ts) {
    try {
        const d = ts ? new Date(ts) : new Date();
        if (isNaN(d.getTime())) return;
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        if (!ts) localStorage.setItem('dak_last_fresh_ts', String(d.getTime()));
        const el = document.getElementById('dak-freshness');
        if (el) {
            el.textContent = 'Diperbarui ' + hh + ':' + mm;
            el.title = 'Data terakhir disinkronkan pukul ' + hh + ':' + mm;
            el.hidden = false;
        }
    } catch (e) {}
};
window.dakSyncOfflineBanner = function(justOnline) {
    const banner = document.getElementById('dak-offline-banner');
    const txt = document.getElementById('dak-offline-text');
    const retry = banner && banner.querySelector('.dak-offline-retry');
    if (!banner || !txt) return;
    if (!navigator.onLine) {
        banner.classList.remove('is-online');
        let lastTs = '';
        try {
            const saved = Number(localStorage.getItem('dak_last_fresh_ts') || 0);
            if (saved) {
                const d = new Date(saved);
                lastTs = ' (terakhir ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ')';
            }
        } catch (e) {}
        txt.textContent = 'Mode Offline — menampilkan data terakhir' + lastTs + '. Aksi simpan & sinkronisasi dijeda.';
        if (retry) retry.hidden = false;
        banner.hidden = false;
    } else if (justOnline) {
        banner.classList.add('is-online');
        txt.textContent = 'Kembali Online — koneksi pulih. Data siap disinkronkan.';
        if (retry) retry.hidden = true;
        banner.hidden = false;
        clearTimeout(window.__dakOnlineTimer);
        window.__dakOnlineTimer = setTimeout(() => { banner.hidden = true; banner.classList.remove('is-online'); }, 3200);
    } else {
        banner.hidden = true;
        banner.classList.remove('is-online');
    }
};

function createGasProxy(successHandler, failureHandler) {
    return new Proxy({}, {
        get: function(target, propName) {
            // Jika memanggil .withSuccessHandler
            if (propName === 'withSuccessHandler') {
                return function(cb) { return createGasProxy(cb, failureHandler); };
            }
            // Jika memanggil .withFailureHandler
            if (propName === 'withFailureHandler') {
                return function(cb) { return createGasProxy(successHandler, cb); };
            }
            
            // Jika bukan handler, berarti ini adalah NAMA FUNGSI (misal: getDashboardData)
            return function(...args) {
                // Eksekusi Fetch ke Google Apps Script
                const controller = new AbortController();
                // Timeout khusus berdasarkan beban proses backend.
                // manualTriggerSync menjalankan update harian, deduplikasi, dan update status arsip.
                // Beri waktu 4,5 menit, masih di bawah batas eksekusi Apps Script 6 menit.
                const REQUEST_TIMEOUTS = {
                    getFullReportData: 180000,
                    manualTriggerSync: 270000,
                    getArchiveList: 90000
                };
                const requestTimeoutMs = REQUEST_TIMEOUTS[propName] || 45000;
                let requestTimedOut = false;
                const timeoutId = setTimeout(() => {
                    requestTimedOut = true;
                    controller.abort();
                }, requestTimeoutMs);
                const __trackBusy = (propName !== 'authLogin');
                if (__trackBusy && window.dakSetBusy) window.dakSetBusy(1);
                fetch(GAS_URL, {
                    method: 'POST',
                    signal: controller.signal,
                    // Harus plain text agar terhindar dari CORS Preflight Error di browser
                    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                    body: JSON.stringify({ action: propName, args: args, token: (window.DAK_AUTH && window.DAK_AUTH.token) || localStorage.getItem('dakopen_token_v64') || '' })
                })
                .then(res => { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
                .then(res => {
                    // --- TAMBAHKAN 3 BARIS INI (AUTO-CLEANER) ---
                    document.querySelectorAll('.tab-view').forEach(el => {
                        el.classList.remove('opacity-50', 'pointer-events-none');
                    });
                    const globalLoader = document.getElementById('loader');
                    if (globalLoader && propName !== 'authLogin') globalLoader.style.display = 'none';
                    // -----------------
                    if (__trackBusy && window.dakSetBusy) window.dakSetBusy(-1);
                    clearTimeout(timeoutId);
                    if (res.status === 'success') {
                        if (propName !== 'authLogin' && window.dakMarkFresh) window.dakMarkFresh();
                        if (propName === 'authLogin' && res.data && res.data.token) window.dakApplySession(res.data);
                        if (successHandler) successHandler(res.data);
                    } else {
                        const apiError = new Error(res.message || 'Respons server tidak valid');
                        console.error('GAS API Error:', apiError);
                        if (failureHandler) failureHandler(apiError);
                        else showAppNotice('Permintaan gagal: ' + apiError.message, 'error');
                    }
                })
                .catch(err => {
                    if (__trackBusy && window.dakSetBusy) window.dakSetBusy(-1);
                    clearTimeout(timeoutId);
                    console.error("Fetch Error:", err);
                    const globalLoader = document.getElementById('loader');
                    if (globalLoader) globalLoader.style.display = 'none';
                    if (err && err.name === 'AbortError') {
                        const reason = requestTimedOut
                            ? 'melewati batas waktu ' + Math.round(requestTimeoutMs / 1000) + ' detik'
                            : 'dibatalkan oleh browser atau jaringan';
                        console.warn('Permintaan ' + propName + ' dihentikan: ' + reason + '.');
                        const timeoutError = new Error('Permintaan ' + propName + ' ' + reason + '. Proses server mungkin masih berjalan; periksa status arsip sebelum mencoba Sync kembali.');
                        timeoutError.name = requestTimedOut ? 'RequestTimeoutError' : 'AbortError';
                        timeoutError.action = propName;
                        if (failureHandler) failureHandler(timeoutError);
                        else showAppNotice(timeoutError.message, 'error');
                        return;
                    }
                    if (failureHandler) failureHandler(err);
                    else showAppNotice('Koneksi ke server gagal. Periksa internet Anda.', 'error');
                });
            };
        }
    });
}

// Terapkan Proxy
window.google.script.run = createGasProxy(null, null);

// UX & reliability helpers (V61)
window.showAppNotice = function(message, type='info') {
  let host = document.getElementById('dakopen-notice-host');
  if (!host) { host=document.createElement('div'); host.id='dakopen-notice-host'; host.className='dakopen-notice-host'; document.body.appendChild(host); }
  const item=document.createElement('div'); item.className='dakopen-notice dakopen-notice-'+type; item.textContent=String(message || 'Terjadi kesalahan'); item.setAttribute('role','status'); host.appendChild(item);
  window.setTimeout(()=>item.remove(), 5500);
};
window.parseKolektibilitas = function(value) { const v=String(value ?? '').trim().toUpperCase(); if (v==='E'||v==='HB'||v.includes('HAPUS')) return 5; const n=Number.parseInt(v,10); return Number.isFinite(n)&&n>=1&&n<=5?n:1; };
window.escapeHTML = function(value) { return String(value ?? '').replace(/[&<>\"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[ch])); };
function updateNetworkStatus() {
  let el=document.getElementById('network-status'); if(!el) return;
  const online=navigator.onLine; el.textContent=online?'Online':'Offline'; el.classList.toggle('is-offline',!online);
  el.setAttribute('aria-label',online?'Koneksi internet tersedia':'Koneksi internet tidak tersedia');
}
window.addEventListener('online',()=>{updateNetworkStatus();if(window.dakSyncOfflineBanner)window.dakSyncOfflineBanner(true);showAppNotice('Koneksi kembali tersedia. Muat ulang data untuk sinkronisasi.','success');});
window.addEventListener('offline',()=>{updateNetworkStatus();if(window.dakSyncOfflineBanner)window.dakSyncOfflineBanner(false);showAppNotice('Offline: hanya aset aplikasi yang tersimpan yang dapat dibuka. Data kredit belum tentu terbaru.','warning');});
document.addEventListener('DOMContentLoaded',()=>{updateNetworkStatus();if(window.dakSyncOfflineBanner)window.dakSyncOfflineBanner(false);try{const saved=Number(localStorage.getItem('dak_last_fresh_ts')||0);if(saved&&window.dakMarkFresh)window.dakMarkFresh(saved);}catch(e){}});

// ================= BATAS BRIDGE PROXY =================


// V120 · Unified Work Centers. Existing view IDs/renderers/endpoints remain the source of truth.
const DAK_UNIFIED_CENTERS = {
  ops:{title:'Credit Operations Center',subtitle:'Aktivitas, pemantauan, dan tindak lanjut seluruh fasilitas kredit.',tabs:[['Mutasi Kredit','view-mutasi','fa-arrow-right-arrow-left'],['Penagihan','view-collection','fa-phone'],['Early Warning','view-watchlist','fa-eye'],['Perubahan Kualitas','view-freshdrop','fa-arrow-trend-down'],['Jatuh Tempo','view-maturity','fa-calendar-days'],['Hapus Buku','view-writeoff','fa-file-circle-xmark']]},
  executive:{title:'Portfolio Intelligence Center',subtitle:'Analisis konsentrasi, kualitas, dan proyeksi risiko portofolio.',tabs:[['Konsentrasi Debitur','view-top','fa-ranking-star'],['Peta Risiko','view-risk','fa-border-all'],['Kualitas Vintage','view-vintage','fa-chart-line'],['Simulasi Risiko','view-stress','fa-gauge-high'],['Proyeksi CKPN','view-ckpn','fa-calculator'],['Proyeksi Bulanan','view-proyeksi','fa-calendar-check']]},
  data:{title:'Debtor & Portfolio Data Center',subtitle:'Pencarian, arsip, dan riwayat fasilitas dalam satu ruang kerja.',tabs:[['Master Kredit','view-kredit','fa-database'],['Arsip Kredit','view-archive','fa-box-archive'],['Riwayat Debitur','view-journey','fa-route']]}
};
const DAK_QUICK_KEY='dakopen_quick_views_v124';
function dakReadQuickViews(){try{return JSON.parse(localStorage.getItem(DAK_QUICK_KEY)||'{"favorites":[],"recent":[]}')}catch(e){return {favorites:[],recent:[]}}}
function dakWriteQuickViews(data){try{localStorage.setItem(DAK_QUICK_KEY,JSON.stringify({favorites:(data.favorites||[]).slice(0,12),recent:(data.recent||[]).slice(0,8)}))}catch(e){}}
function dakToggleFavoriteView(viewId){const q=dakReadQuickViews();q.favorites=q.favorites||[];q.favorites=q.favorites.includes(viewId)?q.favorites.filter(x=>x!==viewId):[viewId,...q.favorites];dakWriteQuickViews(q);const active=document.querySelector('.tab-view:not(.hidden)');if(active&&active.id)dakRenderUnifiedNav(active.id);}
function dakQuickLabel(viewId){for(const cfg of Object.values(DAK_UNIFIED_CENTERS)){const t=cfg.tabs.find(x=>x[1]===viewId);if(t)return t[0]}return viewId.replace('view-','').replace(/-/g,' ')}
function dakUnifiedCenterForView(viewId){return Object.keys(DAK_UNIFIED_CENTERS).find(k=>DAK_UNIFIED_CENTERS[k].tabs.some(t=>t[1]===viewId))||null;}
function dakRenderUnifiedNav(viewId){
 const group=dakUnifiedCenterForView(viewId); const host=document.getElementById('dak-unified-global-nav');
 if(!host)return;
 if(!group){host.classList.add('hidden');host.innerHTML='';document.querySelectorAll('[data-center-nav]').forEach(b=>b.classList.remove('is-center-active'));document.querySelectorAll('.dak-dock-item').forEach(b=>b.classList.toggle('is-active',b.dataset.dock==='home'&&viewId==='view-dash'));return;}
 const cfg=DAK_UNIFIED_CENTERS[group];
 const permMap={'view-collection':'collection','view-watchlist':'watchlist','view-freshdrop':'freshdrop','view-maturity':'maturity','view-writeoff':'writeoff','view-top':'top','view-risk':'risk','view-vintage':'vintage','view-stress':'stress','view-ckpn':'ckpn','view-proyeksi':'ckpn','view-kredit':'kredit','view-mutasi':'mutasi','view-archive':'archive','view-journey':'journey'};
 const user=window.DAK_AUTH&&window.DAK_AUTH.user;
 const tabs=cfg.tabs.filter(t=>!user||user.role==='admin'||(user.permissions&&user.permissions[permMap[t[1]]]));
 const quick=dakReadQuickViews();quick.recent=[viewId,...(quick.recent||[]).filter(x=>x!==viewId)].slice(0,8);dakWriteQuickViews(quick);
 const favorites=(quick.favorites||[]).filter(id=>Object.values(DAK_UNIFIED_CENTERS).some(c=>c.tabs.some(t=>t[1]===id)));
 const centers=[['ops','Operasional','fa-briefcase'],['executive','Portfolio','fa-chart-pie'],['data','Data Center','fa-database']];
 host.classList.remove('hidden');
 host.innerHTML=`<section class="dak-unified-header" aria-label="Navigasi pusat kerja">
  <div class="dak-center-switcher" role="navigation" aria-label="Pilih pusat kerja">${centers.map(([key,label,ic])=>`<button type="button" class="dak-center-chip ${key===group?'is-current':''}" data-center-switch="${key}" aria-current="${key===group?'page':'false'}"><i class="fas ${ic}"></i><span>${label}</span></button>`).join('')}</div>
  <div class="dak-unified-heading"><div class="dak-workspace-title"><span class="dak-unified-eyebrow"><i class="fas fa-layer-group"></i> ${cfg.title}</span><span class="dak-workspace-subtitle">${cfg.subtitle}</span></div><span class="dak-unified-count">${tabs.length} modul</span></div>
  <div class="dak-unified-tabs" role="tablist" aria-label="${cfg.title}">${tabs.map(([label,id,icon])=>`<button type="button" role="tab" aria-selected="${id===viewId?'true':'false'}" class="dak-unified-tab ${id===viewId?'is-active':''}" data-unified-view="${id}"><i class="fas ${icon}"></i><span>${label}</span></button>`).join('')}</div>
  <div class="dak-quick-access"><span class="dak-quick-caption"><i class="fas fa-clock-rotate-left"></i> Terakhir</span>${(quick.recent||[]).slice(0,3).map(id=>`<button type="button" data-quick-view="${id}">${dakQuickLabel(id)}</button>`).join('')}<span class="dak-quick-separator"></span><span class="dak-quick-caption"><i class="fas fa-star"></i> Favorit</span>${favorites.slice(0,3).map(id=>`<button type="button" data-quick-view="${id}">${dakQuickLabel(id)}</button>`).join('')||'<span class="dak-quick-empty">Belum ada</span>'}<button type="button" class="dak-favorite-current ${favorites.includes(viewId)?'is-saved':''}" data-favorite-current="1" title="${favorites.includes(viewId)?'Hapus dari favorit':'Simpan ke favorit'}"><i class="fas fa-star"></i><span>${favorites.includes(viewId)?'Tersimpan':'Favoritkan'}</span></button></div>
 </section>`;
 requestAnimationFrame(()=>{try{const act=host.querySelector('.dak-unified-tab.is-active');if(act&&typeof act.scrollIntoView==='function')act.scrollIntoView({behavior:'smooth',inline:'center',block:'nearest'});}catch(e){}});
 host.querySelectorAll('[data-center-switch]').forEach(btn=>btn.addEventListener('click',()=>{const key=btn.dataset.centerSwitch;const first=DAK_UNIFIED_CENTERS[key]?.tabs?.[0]?.[1];if(first)dakOpenUnifiedCenter(key,first);}));
 host.querySelectorAll('[data-unified-view]').forEach(btn=>btn.addEventListener('click',()=>{const v=btn.dataset.unifiedView;if(v==='view-archive'){window.app.loadArchiveData();return;}window.app.switchTab(v);if(v==='view-journey'&&window.app.state&&window.app.state.data&&window.app.state.data.npl_list)window.app.renderJourneyPage();}));
 host.querySelectorAll('[data-quick-view]').forEach(btn=>btn.addEventListener('click',()=>window.app.switchTab(btn.dataset.quickView)));
 const favBtn=host.querySelector('[data-favorite-current]');if(favBtn)favBtn.addEventListener('click',()=>dakToggleFavoriteView(viewId));
 document.querySelectorAll('[data-center-nav]').forEach(b=>b.classList.toggle('is-center-active',b.dataset.centerNav===group));
 document.querySelectorAll('.dak-dock-item').forEach(b=>b.classList.toggle('is-active',b.dataset.dock===group));
}
function dakOpenUnifiedCenter(group,initialView){const cfg=DAK_UNIFIED_CENTERS[group];if(!cfg)return;const permMap={'view-collection':'collection','view-watchlist':'watchlist','view-freshdrop':'freshdrop','view-maturity':'maturity','view-writeoff':'writeoff','view-top':'top','view-risk':'risk','view-vintage':'vintage','view-stress':'stress','view-ckpn':'ckpn','view-proyeksi':'ckpn','view-kredit':'kredit','view-mutasi':'mutasi','view-archive':'archive','view-journey':'journey'};const u=window.DAK_AUTH&&window.DAK_AUTH.user;const allowed=cfg.tabs.filter(t=>!u||u.role==='admin'||(u.permissions&&u.permissions[permMap[t[1]]]));if(!allowed.length){window.showAppNotice('Akun Anda tidak memiliki akses ke pusat kerja ini.','error');return;}const target=allowed.some(t=>t[1]===initialView)?initialView:allowed[0][1];if(group==='data'&&target==='view-archive'){window.app.loadArchiveData();return;}if(group==='data'&&target==='view-journey'){window.app.switchTab(target);if(window.app.state&&window.app.state.data&&window.app.state.data.npl_list)window.app.renderJourneyPage();return;}window.app.switchTab(target);}

window.app = (function() {
  var s = { 
    data: null, snaps: [], filter: { d:'', b:'ALL', c:'' }, 
    maturityList: [],
    sim: { f:[], b:[] }, 
    simKUR: { heal:[], crash:[] }, simKons: { heal:[], crash:[] }, sim4S: { heal:[], crash:[] }, simALL: { heal:[], crash:[] },
    krSort: {key:'os', asc:false}, kredit: null, kur: null, kons: null, fours: null, allnpl: null, watchlist: null, collection: null, freshDrops: null, ckpn: null, topObligor: null, vintage: null
  };
  var charts = {};
  var map = null;
  // --- KOORDINAT GPS DESA/KELURAHAN SE-PENAJAM PASER UTARA ---
const cityCoords = {
    // === KEC PENAJAM ===
    "KEL. PETUNG": [-1.2989, 116.7118],
    "DESA GIRI MUKTI": [-1.3250, 116.6800],
    "DESA SIDOREJO": [-1.3100, 116.6900],
    "KEL. NIPAH-NIPAH": [-1.2450, 116.7650], 
    "KEL. NENANG": [-1.2650, 116.7500],
    "KEL. PENAJAM": [-1.2523, 116.7725],      
    "KEL. GUNUNG SETELENG": [-1.2600, 116.7600],
    "KEL. SOTEK": [-1.3653, 116.5867],
    "KEL. RIKO": [-1.1500, 116.7000],
    "KEL. GERSIK": [-1.1800, 116.7500],
    "KEL. JENEBORA": [-1.1600, 116.7600],
    "KEL. PANTAI LANGO": [-1.1300, 116.7400],
    "KEL. SALOLOANG": [-1.3500, 116.6500],
    "KEL. KAMPUNG BARU": [-1.2300, 116.7700],
    "KEL. SESUMPU": [-1.2800, 116.7300],
    "KEL. TANJUNG TENGAH": [-1.3300, 116.6600],

    // === KEC WARU ===
    "DESA WARU": [-1.3965, 116.6340],
    "DESA SESULU": [-1.4100, 116.6200],
    "DESA BANGUN MULYA": [-1.4200, 116.6400],
    "DESA API-API": [-1.4500, 116.6000],

    // === KEC BABULU ===
    "DESA BABULU DARAT": [-1.5165, 116.4800],
    "DESA BABULU LAUT": [-1.5300, 116.4500],
    "DESA GUNUNG MAKMUR": [-1.5000, 116.5000],
    "DESA SEBAKUNG JAYA": [-1.5500, 116.4200],
    "DESA RAWA MULIA": [-1.5200, 116.5200],
    "DESA LABANGKA": [-1.5600, 116.5500],
    "DESA SUMBER SARI": [-1.4900, 116.5100],
    "DESA GUNUNG INTAN": [-1.4800, 116.5300],
    "DESA SRI RAHARJA": [-1.4700, 116.5400],
    "DESA RINTIK": [-1.5050, 116.4720],
    "DESA LABANGKA BARAT": [-1.5680, 116.5250],
    "DESA GUNUNG MULIA": [-1.4880, 116.4920],
    "DESA SEBAKUNG": [-1.5450, 116.4400],
    "DESA SEBAKUNG MAKMUR": [-1.5580, 116.4050],

    // === KEC SEPAKU (IKN) ===
    "DESA SEPAKU": [-0.9258, 116.7725],
    "DESA TENGIN BARU": [-0.9500, 116.7800],
    "DESA BUKIT RAYA": [-0.9700, 116.7600],
    "DESA SUKARAJA": [-0.9900, 116.7500],
    "DESA BUMI HARAPAN": [-0.9000, 116.7200],
    "KEL. PEMALUAN": [-1.0500, 116.8000],
    "KEL. MARIDAN": [-1.1000, 116.8200],
    "DESA SEMOI DUA": [-0.8500, 116.8500],
    "DESA ARGO MULYO": [-0.8800, 116.8800],
    "DESA MENTAWIR": [-1.0200, 116.8500],
    "DESA WONOSARI": [-0.9100, 116.7900],

    // === FALLBACK (Jika Desa Tidak Terdeteksi) ===
    "KEC. PENAJAM (UMUM)": [-1.2800, 116.7300],
    "KEC. WARU (UMUM)": [-1.4000, 116.6300],
    "KEC. BABULU (UMUM)": [-1.5100, 116.4900],
    "KEC. SEPAKU (UMUM)": [-0.9300, 116.7700],
    "KEC. PENAJAM (SOTEK AREA)": [-1.3600, 116.5800],
    "PENAJAM KOTA (UMUM)": [-1.2523, 116.7725],
    "DEFAULT": [-1.3093, 116.7274] // Fallback absolut
};

// --- VARIABEL GLOBAL PETA (LEAFLET VERSION) ---
var mapInstance = null;
var mapMarkers = [];

function renderMapPage(res) {
    if (document.getElementById('loader')) document.getElementById('loader').style.display = 'none';
    if (!res || res.error) {
        if (window.showToast) window.showToast((res && res.error) || 'Data peta belum tersedia.', 'error');
        if (typeof unlockMenu === 'function') unlockMenu();
        return;
    }

    window.__dakMapData = {
        regions: Array.isArray(res.regions) ? res.regions : [],
        points: Array.isArray(res.points) ? res.points : []
    };

    var container = document.getElementById('view-map');
    if (!container) return;

    const regs = window.__dakMapData.regions;
    const pts = window.__dakMapData.points;
    const totNplOs = regs.reduce((a, r) => a + (Number(r.npl) || 0), 0);
    const highRiskCnt = regs.filter(r => (Number(r.npl_pct) || 0) > 5).length;
    const fmtShort = v => {
        const n = Number(v) || 0, a = Math.abs(n);
        if (a >= 1e9) return 'Rp ' + (n / 1e9).toFixed(2).replace('.', ',') + ' M';
        if (a >= 1e6) return 'Rp ' + (n / 1e6).toFixed(1).replace('.', ',') + ' Jt';
        return 'Rp ' + Math.round(n).toLocaleString('id-ID');
    };

    container.innerHTML = `
    <!-- Layer Peta Latar Belakang -->
    <div class="absolute inset-0 z-0 bg-slate-100 dark:bg-slate-900">
        <div id="map_canvas" class="w-full h-full"></div>
    </div>

    <!-- Floating Map Controls (Kanan Atas: Basemap Switcher + Fit All + Reset) -->
    <div class="dak-map-topctrl">
        <div class="dak-map-basemap" role="group" aria-label="Gaya peta">
            <button type="button" class="is-on" data-bm="osm" onclick="window.dakMapSuite.setBasemap('osm')"><i class="fas fa-map"></i> Standar</button>
            <button type="button" data-bm="sat" onclick="window.dakMapSuite.setBasemap('sat')"><i class="fas fa-satellite"></i> Satelit</button>
            <button type="button" data-bm="dark" onclick="window.dakMapSuite.setBasemap('dark')"><i class="fas fa-moon"></i> Gelap</button>
        </div>
        <div class="dak-map-actbtns">
            <button type="button" class="dak-map-chipbtn" onclick="window.dakMapSuite.fitAll()" title="Tampilkan seluruh titik NPL"><i class="fas fa-expand-arrows-alt"></i> Fit Semua</button>
            <button type="button" id="dakMapClearRegionBtn" class="dak-map-chipbtn is-warn" hidden onclick="window.dakMapSuite.selectRegion('')"><i class="fas fa-times"></i> Semua Wilayah</button>
        </div>
    </div>

    <!-- Floating Glass Panel (Kiri: Sebaran Wilayah Interaktif) -->
    <div class="dak-map-panelwrap" id="dakMapPanelWrap">
        <div class="dak-map-panel glass-card">
            <div class="dak-map-panelhead" onclick="toggleMapList()">
                <div class="flex items-center gap-2.5 min-w-0">
                    <div class="dak-map-headico"><i class="fas fa-map-location-dot"></i></div>
                    <div class="min-w-0">
                        <h3 class="font-black text-xs sm:text-sm uppercase tracking-wider leading-none truncate">Sebaran Wilayah NPL</h3>
                        <div class="text-[10px] text-emerald-100/90 mt-1 font-bold truncate">${regs.length} Wilayah · ${pts.length} Titik NPL</div>
                    </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" class="dak-map-headbtn" onclick="event.stopPropagation();window.dakMapSuite.exportCSV()" title="Unduh CSV Sebaran Wilayah"><i class="fas fa-file-csv"></i></button>
                    <button type="button" class="dak-map-headbtn md:hidden" id="map-chevron" aria-label="Lipat panel"><i class="fas fa-chevron-up"></i></button>
                </div>
            </div>

            <div id="dakMapPanelBody" class="dak-map-panelbody">
                <!-- Summary KPI Strip -->
                <div class="dak-map-kpis">
                    <div><span>Wilayah Kritis</span><b class="text-rose-600 dark:text-rose-400">${highRiskCnt} Area</b></div>
                    <div><span>Total Titik NPL</span><b class="text-amber-600 dark:text-amber-400">${pts.length} Debitur</b></div>
                    <div><span>Eksposur NPL</span><b class="text-blue-600 dark:text-blue-400">${fmtShort(totNplOs)}</b></div>
                </div>

                <!-- Search + Filter + Sort -->
                <div class="dak-map-tools">
                    <div class="dak-ops-search"><i class="fas fa-magnifying-glass"></i><input type="search" id="dakMapSearch" placeholder="Cari desa, RT, atau nama debitur…" oninput="window.dakMapSuite.renderList()" autocomplete="off"/></div>
                    <div class="dak-map-filterrow">
                        <div class="dak-dc-pills is-compact">
                            <button type="button" class="dak-dc-pill is-on" data-mrisk="ALL" onclick="window.dakMapSuite.setRisk('ALL')">Semua</button>
                            <button type="button" class="dak-dc-pill" data-mrisk="HIGH" onclick="window.dakMapSuite.setRisk('HIGH')">&gt;5%</button>
                            <button type="button" class="dak-dc-pill" data-mrisk="MID" onclick="window.dakMapSuite.setRisk('MID')">2–5%</button>
                            <button type="button" class="dak-dc-pill" data-mrisk="LOW" onclick="window.dakMapSuite.setRisk('LOW')">Sehat</button>
                        </div>
                        <select id="dakMapSort" class="dak-ops-sel" onchange="window.dakMapSuite.renderList()" aria-label="Urutkan wilayah">
                            <option value="ratio">Rasio NPL</option>
                            <option value="npl">Nominal NPL</option>
                            <option value="os">OS Terbesar</option>
                            <option value="cnt">Debitur</option>
                        </select>
                    </div>
                </div>

                <!-- Daftar Kartu Wilayah -->
                <div id="map_region_list" class="dak-map-reglist custom-scrollbar"></div>

                <!-- Drawer Debitur Wilayah Terpilih -->
                <div id="dakMapRegionDrawer" class="dak-map-drawer" hidden></div>
            </div>
        </div>
    </div>

    <!-- Map Legend (Kiri Bawah Desktop) -->
    <div class="dak-map-legend hidden md:flex" aria-label="Legenda warna titik">
        <span><i style="background:#991b1b"></i>KOL 5</span>
        <span><i style="background:#ef4444"></i>KOL 4</span>
        <span><i style="background:#f97316"></i>KOL 3</span>
    </div>

    <!-- Map Loader -->
    <div id="map_loader" class="absolute inset-0 flex flex-col items-center justify-center bg-white/60 dark:bg-slate-900/60 z-[500] backdrop-blur-md transition-opacity duration-300">
        <div class="w-12 h-12 border-4 border-emerald-200 border-t-emerald-600 rounded-full animate-spin shadow-lg"></div>
        <span class="text-[10px] font-black uppercase tracking-[0.25em] text-emerald-800 dark:text-emerald-300 mt-3 bg-white/80 dark:bg-slate-800/80 px-3.5 py-1 rounded-full">Memuat Peta…</span>
    </div>
    `;

    setTimeout(function() {
        initLeafletMap(pts);
        if (window.dakMapSuite) window.dakMapSuite.renderList();
    }, 180);
    if (typeof unlockMenu === 'function') unlockMenu();
}

window.toggleMapList = function(forceCollapse) {
    if (window.innerWidth >= 768) return;
    var body = document.getElementById('dakMapPanelBody');
    var chevron = document.getElementById('map-chevron');
    if (!body) return;
    var isCollapsed = body.classList.contains('is-collapsed');
    var nextCollapsed = typeof forceCollapse === 'boolean' ? forceCollapse : !isCollapsed;
    body.classList.toggle('is-collapsed', nextCollapsed);
    if (chevron) chevron.style.transform = nextCollapsed ? 'rotate(180deg)' : 'rotate(0deg)';
};

var __dakMapTileLayer = null;
var __dakMapClusterGroup = null;
var __dakMapRiskFilter = 'ALL';
var __dakMapSelectedRegion = '';

function initLeafletMap(points) {
    if (mapInstance) { try { mapInstance.remove(); } catch (e) {} mapInstance = null; }

    var centerPPU = [-1.35, 116.65];
    mapInstance = L.map('map_canvas', { zoomControl: false }).setView(centerPPU, 10);
    L.control.zoom({ position: 'bottomright' }).addTo(mapInstance);

    window.dakMapSuite.setBasemap(document.documentElement.classList.contains('dark') ? 'dark' : 'osm');
    window.dakMapSuite.renderMarkers(points, true);

    var loader = document.getElementById('map_loader');
    if (loader) {
        loader.classList.add('opacity-0');
        setTimeout(() => { loader.style.display = 'none'; }, 320);
    }
}

window.dakMapSuite = {
    setBasemap(kind) {
        if (!mapInstance) return;
        const urls = {
            osm: ['https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', '&copy; OpenStreetMap'],
            sat: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', '&copy; Esri'],
            dark: ['https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', '&copy; CARTO']
        };
        const cfg = urls[kind] || urls.osm;
        if (__dakMapTileLayer) { try { mapInstance.removeLayer(__dakMapTileLayer); } catch (e) {} }
        __dakMapTileLayer = L.tileLayer(cfg[0], { maxZoom: 19, attribution: cfg[1] }).addTo(mapInstance);
        document.querySelectorAll('.dak-map-basemap [data-bm]').forEach(b => b.classList.toggle('is-on', b.dataset.bm === kind));
    },

    findLoanByName(nama) {
        const target = String(nama || '').trim().toUpperCase();
        const pool = (window.app && window.app.state && window.app.state.data && window.app.state.data.all_list) || [];
        const hit = pool.find(x => String(x.nama || '').trim().toUpperCase() === target);
        return hit ? String(hit.loan || hit.pk || '') : '';
    },

    openDebtorFromMap(nama) {
        const lid = this.findLoanByName(nama);
        if (lid && window.app && typeof window.app.fetchDetail === 'function') {
            window.app.fetchDetail(lid);
        } else if (window.app && typeof window.app.switchTab === 'function') {
            window.__dakPendingCreditQuery = nama;
            window.app.switchTab('view-kredit');
        }
    },

    renderMarkers(points, autoFit) {
        if (!mapInstance) return;
        if (__dakMapClusterGroup) { try { mapInstance.removeLayer(__dakMapClusterGroup); } catch (e) {} }
        __dakMapClusterGroup = L.markerClusterGroup({
            spiderfyOnMaxZoom: true,
            showCoverageOnHover: false,
            zoomToBoundsOnClick: true,
            maxClusterRadius: 42
        });

        const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));
        const fmtRp = v => 'Rp ' + Math.round(Number(v) || 0).toLocaleString('id-ID');
        const bounds = [];

        (points || []).forEach(function (p, idx) {
            var baseCoord = getCoordByRegion(p.area);
            // Deterministic micro-spread so markers don't jump randomly on re-render
            var angle = (idx * 137.5) * Math.PI / 180;
            var dist = 0.0012 + ((idx % 7) * 0.0007);
            var lat = baseCoord.lat + Math.cos(angle) * dist;
            var lng = baseCoord.lng + Math.sin(angle) * dist;
            bounds.push([lat, lng]);

            var k = parseInt(p.kol) || 3;
            var col = k >= 5 ? '#991b1b' : (k === 4 ? '#ef4444' : '#f97316');
            var targetRadius = (Number(p.os) || 0) > 500000000 ? 10 : ((Number(p.os) || 0) > 150000000 ? 8.5 : 7);

            var marker = L.circleMarker([lat, lng], {
                color: '#ffffff', weight: 2, fillColor: col, fillOpacity: 0.9, radius: targetRadius
            });

            var safeNama = String(p.nama || '').replace(/'/g, "\\'");
            var mapQuery = encodeURIComponent((p.address ? p.address + ', ' : '') + (p.area || '') + ', Penajam Paser Utara');
            var content = `
                <div class="dak-mpop">
                    <div class="dak-mpop-top">
                        <span class="dak-mpop-area"><i class="fas fa-map-pin"></i> ${esc(p.area || '-')}</span>
                        <span class="dak-mpop-kol" style="background:${col}">KOL ${k}</span>
                    </div>
                    <div class="dak-mpop-name">${esc(p.nama || '-')}</div>
                    ${p.address ? `<div class="dak-mpop-addr">${esc(p.address)}</div>` : ''}
                    <div class="dak-mpop-os"><span>Outstanding</span><b>${fmtRp(p.os)}</b></div>
                    <div class="dak-mpop-acts">
                        <button type="button" class="is-pri" onclick="window.dakMapSuite.openDebtorFromMap('${safeNama}')"><i class="fas fa-id-card"></i> Detail</button>
                        <a href="https://www.google.com/maps/search/?api=1&query=${mapQuery}" target="_blank" rel="noopener"><i class="fas fa-diamond-turn-right"></i> Rute</a>
                    </div>
                </div>`;
            marker.bindPopup(content, { className: 'playful-popup', maxWidth: 270 });
            __dakMapClusterGroup.addLayer(marker);
        });

        mapInstance.addLayer(__dakMapClusterGroup);
        if (autoFit && bounds.length) {
            try { mapInstance.fitBounds(bounds, { padding: [45, 45], maxZoom: 13 }); } catch (e) {}
        }
    },

    fitAll() {
        const pts = (__dakMapSelectedRegion
            ? (window.__dakMapData.points || []).filter(p => String(p.area || '').trim() === __dakMapSelectedRegion)
            : (window.__dakMapData.points || []));
        this.renderMarkers(pts, true);
    },

    setRisk(r) {
        __dakMapRiskFilter = r;
        document.querySelectorAll('#dakMapPanelBody [data-mrisk]').forEach(b => b.classList.toggle('is-on', b.dataset.mrisk === r));
        this.renderList();
    },

    selectRegion(regionName) {
        __dakMapSelectedRegion = regionName || '';
        const clrBtn = document.getElementById('dakMapClearRegionBtn');
        if (clrBtn) clrBtn.hidden = !__dakMapSelectedRegion;

        const allPts = (window.__dakMapData && window.__dakMapData.points) || [];
        const filteredPts = __dakMapSelectedRegion
            ? allPts.filter(p => String(p.area || '').trim() === __dakMapSelectedRegion)
            : allPts;

        this.renderMarkers(filteredPts, false);
        if (__dakMapSelectedRegion && mapInstance) {
            var coord = getCoordByRegion(__dakMapSelectedRegion);
            mapInstance.flyTo([coord.lat, coord.lng], 13, { duration: 1.1 });
        } else if (mapInstance) {
            this.fitAll();
        }
        this.renderList();
        this.renderRegionDrawer(__dakMapSelectedRegion, filteredPts);
        if (__dakMapSelectedRegion && window.innerWidth < 768) toggleMapList(true);
    },

    renderRegionDrawer(regionName, pts) {
        const box = document.getElementById('dakMapRegionDrawer');
        if (!box) return;
        if (!regionName) { box.hidden = true; box.innerHTML = ''; return; }
        const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));
        const fmtRp = v => 'Rp ' + Math.round(Number(v) || 0).toLocaleString('id-ID');
        box.innerHTML = `
            <div class="dak-map-drhead">
                <div class="min-w-0"><b class="truncate block">${esc(regionName)}</b><small>${pts.length} Debitur NPL di wilayah ini</small></div>
                <button type="button" onclick="window.dakMapSuite.selectRegion('')" aria-label="Tutup">×</button>
            </div>
            <div class="dak-map-drlist custom-scrollbar">
                ${pts.length ? pts.map(p => {
                    const sn = String(p.nama || '').replace(/'/g, "\\'");
                    return `<button type="button" class="dak-map-drrow" onclick="window.dakMapSuite.openDebtorFromMap('${sn}')">
                        <span class="min-w-0 text-left"><b class="truncate block">${esc(p.nama || '-')}</b><small>KOL ${p.kol || 3}</small></span>
                        <span class="font-mono font-black text-rose-600 dark:text-rose-400 shrink-0">${fmtRp(p.os)}</span>
                    </button>`;
                }).join('') : '<div class="text-[11px] text-slate-400 p-3 text-center">Tidak ada debitur NPL di wilayah ini.</div>'}
            </div>`;
        box.hidden = false;
    },

    renderList() {
        const listEl = document.getElementById('map_region_list');
        if (!listEl || !window.__dakMapData) return;
        const q = (document.getElementById('dakMapSearch')?.value || '').toLowerCase().trim();
        const sortBy = document.getElementById('dakMapSort')?.value || 'ratio';
        const pts = window.__dakMapData.points || [];
        const fmtIDR = v => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(v) || 0);
        const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));

        let list = window.__dakMapData.regions.filter(reg => {
            const pct = Number(reg.npl_pct) || 0;
            if (__dakMapRiskFilter === 'HIGH' && pct <= 5) return false;
            if (__dakMapRiskFilter === 'MID' && (pct <= 2 || pct > 5)) return false;
            if (__dakMapRiskFilter === 'LOW' && pct > 2) return false;
            if (q) {
                const matchReg = String(reg.name || '').toLowerCase().includes(q);
                const matchDeb = pts.some(p => String(p.area || '').trim() === reg.name && String(p.nama || '').toLowerCase().includes(q));
                if (!matchReg && !matchDeb) return false;
            }
            return true;
        });

        list.sort((a, b) => {
            if (sortBy === 'npl') return (Number(b.npl) || 0) - (Number(a.npl) || 0);
            if (sortBy === 'os') return (Number(b.os) || 0) - (Number(a.os) || 0);
            if (sortBy === 'cnt') return (Number(b.count) || 0) - (Number(a.count) || 0);
            return (Number(b.npl_pct) || 0) - (Number(a.npl_pct) || 0);
        });

        if (!list.length) {
            listEl.innerHTML = '<div class="p-6 text-center text-xs font-bold text-slate-400">Tidak ada wilayah yang cocok.</div>';
            return;
        }

        listEl.innerHTML = list.map(reg => {
            const pct = Number(reg.npl_pct) || 0;
            const isHigh = pct > 5;
            const isSel = __dakMapSelectedRegion === reg.name;
            const riskTheme = isHigh
                ? 'border-l-red-500 bg-red-50/70 dark:bg-red-950/25'
                : (pct > 2 ? 'border-l-amber-500 bg-amber-50/70 dark:bg-amber-950/25' : 'border-l-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/25');
            const badgeTheme = isHigh ? 'bg-red-500 text-white' : (pct > 2 ? 'bg-amber-500 text-white' : 'bg-emerald-500 text-white');
            const safeReg = String(reg.name || '').replace(/'/g, "\\'");
            return `
            <button type="button" class="dak-map-regcard ${riskTheme} ${isSel ? 'is-selected' : ''}" onclick="window.dakMapSuite.selectRegion('${safeReg}')">
                <div class="min-w-0 text-left">
                    <div class="font-black text-xs text-slate-800 dark:text-white truncate">${esc(reg.name)}</div>
                    <div class="text-[10px] font-bold text-slate-500 mt-0.5"><i class="fas fa-users mr-1"></i>${reg.count} Debitur</div>
                    <div class="text-[11px] font-black font-mono mt-0.5 text-slate-700 dark:text-slate-200">${fmtIDR(reg.os)}</div>
                </div>
                <div class="text-right shrink-0">
                    <div class="text-[11px] font-black px-2.5 py-0.5 rounded-full ${badgeTheme}">${pct.toFixed(2)}%</div>
                    <div class="text-[9.5px] font-bold uppercase tracking-wider mt-1 text-slate-400">Ratio</div>
                </div>
            </button>`;
        }).join('');
    },

    exportCSV() {
        const regs = (window.__dakMapData && window.__dakMapData.regions) || [];
        if (!regs.length) return;
        const escCsv = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
        const lines = ['Wilayah,Jumlah Debitur,Total OS,OS NPL,Rasio NPL (%)'].concat(
            regs.map(r => [escCsv(r.name), Number(r.count || 0), Math.round(Number(r.os || 0)), Math.round(Number(r.npl || 0)), (Number(r.npl_pct) || 0).toFixed(2)].join(','))
        );
        const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'Sebaran_Wilayah_NPL_' + new Date().toISOString().slice(0, 10) + '.csv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        if (window.showToast) window.showToast('Berhasil mengunduh ' + regs.length + ' wilayah (CSV).', 'success');
    }
};

window.zoomToRegion = function(regionName) {
    if (window.dakMapSuite) window.dakMapSuite.selectRegion(regionName);
};

function getCoordByRegion(name) {
    var n = String(name || '').toUpperCase().trim();
    if (cityCoords[n]) return { lat: cityCoords[n][0], lng: cityCoords[n][1] };

    // Smart partial matching (stripping DESA/KEL./RT so "DESA BABULU DARAT RT 005" -> "DESA BABULU DARAT")
    var cleaned = n.replace(/\b(RT|RW|NO|JL|JALAN)\.?\s*\d+/g, '').replace(/\s+/g, ' ').trim();
    var keys = Object.keys(cityCoords);
    for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k.includes('(UMUM)') || k === 'DEFAULT') continue;
        var base = k.replace(/^(DESA|KEL\.?)\s+/, '').trim();
        if (base.length >= 4 && (cleaned.includes(base) || n.includes(base))) {
            return { lat: cityCoords[k][0], lng: cityCoords[k][1] };
        }
    }

    if (n.includes('PENAJAM')) return { lat: cityCoords["KEC. PENAJAM (UMUM)"][0], lng: cityCoords["KEC. PENAJAM (UMUM)"][1] };
    if (n.includes('WARU')) return { lat: cityCoords["KEC. WARU (UMUM)"][0], lng: cityCoords["KEC. WARU (UMUM)"][1] };
    if (n.includes('BABULU')) return { lat: cityCoords["KEC. BABULU (UMUM)"][0], lng: cityCoords["KEC. BABULU (UMUM)"][1] };
    if (n.includes('SEPAKU')) return { lat: cityCoords["KEC. SEPAKU (UMUM)"][0], lng: cityCoords["KEC. SEPAKU (UMUM)"][1] };
    return { lat: cityCoords["DEFAULT"][0], lng: cityCoords["DEFAULT"][1] };
}

  function el(id) { return document.getElementById(id); }
  function 
  fmt(n) { return "Rp " + Math.round(n||0).toLocaleString('id-ID'); }
  function fmtNum(n) { return Math.round(n||0).toLocaleString('id-ID'); }
  function safeTxt(id, val) { const e = el(id); if(e) e.innerHTML = val; }
  function safeHTML(id, htm) { const e = el(id); if(e) e.innerHTML = htm; }
  function clean(v) { if(!v) return 0;
  let s = String(v).replace(/Rp|\s/g,''); return parseFloat(s) || 0; }
  
  function excelDateToJS(serial) { 
    if(!serial) return "";
    if(typeof serial === 'string' && serial.includes('-')) return serial; 
    if(!isNaN(serial) && serial > 20000) {
       const date = new Date((serial - 25569) * 86400 * 1000);
       return date.toISOString().split('T')[0];
    }
    return serial;
  }
  
  function getBranchColor(str) {
    if(!str) return '#ccc';
    let hash = 0;
    for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash);
    const h = hash % 360; return `hsl(${h}, 85%, 85%)`;
  }
  function getBranchTextCol(str) {
    if(!str) return '#333';
    let hash = 0;
    for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash);
    const h = hash % 360; return `hsl(${h}, 70%, 30%)`;
  }

  // --- FUNGSI BADGE SELISIH (UPDATED: NOMINAL PENUH / FULL NUMBER) ---
  function diffBadge(v, prev, bad, isNoa) {
     if(!prev) return '';
     let p = prev>0?(v/prev)*100:0;
     let gd = bad ? v<0 : v>0;
     let color = gd ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700';
     let arrow = v>0?'▲':'▼';
     
     // FORMAT NOMINAL SELISIH (FULL ANGKA)
     let nomStr = "";
     if(isNoa) {
         // Jika Data NOA (Orang), pakai angka biasa
         nomStr = Math.round(v).toLocaleString('id-ID');
     } else {
         // Jika Rupiah, SELALU pakai angka penuh (Rp 1.500.000, bukan 1.5 Jt)
         nomStr = "Rp " + Math.round(v).toLocaleString('id-ID');
     }

     // TAMPILAN: [ Arrow % | Nominal ]
     return `<span class="ml-2 text-[10px] font-bold px-2 py-0.5 rounded-full ${color} inline-flex items-center gap-1">
        <span>${arrow} ${Math.abs(p).toFixed(1)}%</span>
        <span class="opacity-40">|</span>
        <span>${v>0?'+':''}${nomStr}</span>
     </span>`;
  }

  // --- FUNGSI UPDATE KARTU (ALL IN ONE) ---
function updateCard(id, currVal, diffVal, prevVal, invertColor) {
      const target = el(id); if (!target) return;
      const oldVal = clean(target.innerText) || 0;
      const isNoa = id.toLowerCase().includes('noa');
      animateValue(id, oldVal, currVal, 800, !isNoa);

      let badgeId = 'bdg_' + id;
      const elBadge = el(badgeId);
      if (elBadge) {
          if (diffVal !== undefined && diffVal !== null) {
              let isGood = invertColor ? (diffVal <= 0) : (diffVal >= 0);
              let colorClass = (diffVal === 0 || invertColor === null) ? "text-slate-500 bg-slate-100 dark:bg-slate-700/40" : 
                              (isGood ? "text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20" : "text-red-600 bg-red-50 dark:bg-red-900/20");
              let pct = prevVal ? (diffVal/prevVal)*100 : 0;
              elBadge.innerHTML = `<div class="inline-flex items-center px-2 py-1 rounded text-[10px] font-bold ${colorClass} mt-1 border border-black/5">
                                    ${diffVal === 0 ? '•' : (diffVal > 0 ? '▲' : '▼')} ${isNoa ? formatNumber(diffVal) : formatRupiah(diffVal)} | ${Math.abs(pct).toFixed(1)}%
                                   </div>`;
              elBadge.classList.remove('hidden');
          } else { elBadge.classList.add('hidden'); }
      }
  }

  // --- INIT FUNCTION (DENGAN SINKRONISASI MENU LAPORAN) ---
function init() {
    console.log("DaKOPen V67 — responsive UX hardening and branch-aware initialization");
    
    // Setup Tema & Loader
    if(localStorage.getItem('theme')==='dark') document.documentElement.classList.add('dark');
    if(el('loader')) el('loader').style.display = 'flex';

    // 1. AMBIL DATA SNAPSHOT (TANGGAL)
    google.script.run.withSuccessHandler(res => {
      s.snaps = res;
      if(!res || !res.length) { 
          dakToastAlert("Data Kosong / Belum ada Snapshot."); 
          if(el('loader')) el('loader').style.display='none'; 
          return; 
      }

      // Buat HTML Options
      let opts = res.map(x => `<option value="${x.date}">${x.label}</option>`).join('');

      // A. Populate Toolbar Utama (Header Atas)
      el('selDate').innerHTML = opts; 
      el('selComp').innerHTML = '<option value="">Banding...</option>' + opts;

      // B. Populate Menu Laporan Baru (Panel Cantik) [BARU]
      if(el('rptDateSel')) el('rptDateSel').innerHTML = opts;
      if(el('rptCompSel')) el('rptCompSel').innerHTML = '<option value="">- Tidak ada pembanding -</option>' + opts;

      // C. Set Default Values
      s.filter.d = res[0].date; // Default tanggal terbaru
      if(res.length > 1) s.filter.c = res[1].date; // Default pembanding bulan lalu
      
      // Update Value Dropdown Utama
      el('selDate').value = s.filter.d;
      el('selComp').value = s.filter.c;

      // Update Value Dropdown Laporan [BARU]
      if(el('rptDateSel')) el('rptDateSel').value = s.filter.d;
      if(el('rptCompSel')) el('rptCompSel').value = s.filter.c;

      // Lanjut Load Cabang & Render
      updateHeaderDate();
      loadBranches(); 

    }).withFailureHandler(e => { 
        dakToastAlert("Error Init: "+e); 
        if(el('loader')) el('loader').style.display='none'; 
    }).getAvailableSnapshots();

    // 2. LISTENER PENCARIAN
    if(el('searchKredit')) {
        el('searchKredit').addEventListener('input', (e) => {
            if(!s.kredit || !s.kredit.list) return;
            let term = e.target.value.toLowerCase();
            let filtered = s.kredit.list.filter(r => r.nama.toLowerCase().includes(term) || r.loan.toLowerCase().includes(term));
            renderTableRaw('tblKredit', filtered.slice(0, 100));
        });
    }
    
    // 3. LISTENER KLIK LUAR (SHEET)
    document.addEventListener('click', (e) => {
        const sheet = el('nplSheet'); const trigger = el('btnNPLSheet');
        if(sheet && sheet.classList.contains('open') && !sheet.contains(e.target) && !trigger.contains(e.target)) sheet.classList.remove('open');
    });
}

// --- LOAD BRANCHES (UPDATE: ISI JUGA DROPDOWN DI MENU LAPORAN) ---
function loadBranches() {
    google.script.run.withSuccessHandler(res => {
      // Batasi pilihan cabang sesuai sesi login. Pengguna dengan scope tertentu
      // tidak pernah menerima opsi ALL, dan cabang awal otomatis menjadi cabang
      // pertama yang diizinkan sebelum refresh pertama mengambil data.
      const authUser = window.DAK_AUTH && window.DAK_AUTH.user;
      const isRestricted = !!(authUser && authUser.role !== 'admin' && authUser.branchScope === 'selected');
      const allowed = isRestricted && Array.isArray(authUser.branches) ? authUser.branches : [];
      const available = (res || []).map(b => String(b)).filter(b => !isRestricted || allowed.includes(b));
      const options = isRestricted
        ? available.map(b => `<option value="${b.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}">${b.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</option>`).join('')
        : '<option value="ALL">Semua Unit</option>' + available.map(b => `<option value="${b.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}">${b.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</option>`).join('');
      // v1580: pertahankan unit yang sedang dipilih (atau terakhir dipakai) saat tanggal data diganti
      let savedB = ''; try { savedB = localStorage.getItem('dak_unit') || ''; } catch (e) {}
      const curB = (el('selBranch') && el('selBranch').value) || savedB;
      const keepB = curB && (available.includes(curB) || (!isRestricted && curB === 'ALL')) ? curB : '';
      const defaultBranch = keepB || (isRestricted ? (available[0] || '') : 'ALL');
      const h = options || '<option value="">Tidak ada cabang yang diizinkan</option>';

      // A. Isi Dropdown Toolbar Utama dan pilih cabang awal yang aman.
      if (el('selBranch')) {
        el('selBranch').innerHTML = h;
        el('selBranch').value = defaultBranch;
        el('selBranch').disabled = isRestricted && available.length <= 1;
      }
      s.filter.b = defaultBranch;

      // B. Filter laporan menggunakan cakupan cabang yang sama.
      if(el('rptBranchSel')) {
        el('rptBranchSel').innerHTML = h;
        el('rptBranchSel').value = defaultBranch;
        el('rptBranchSel').disabled = isRestricted && available.length <= 1;
      }
      if (isRestricted && !available.length) {
        if (el('loader')) el('loader').style.display = 'none';
        if (typeof window.showAppNotice === 'function') window.showAppNotice('Akun ini belum diberi cabang. Hubungi Administrator.', 'warning');
        return;
      }

      // Refresh pertama berlangsung setelah filter cabang sesuai hak akses terpasang.
      refresh();
      
    }).getBranchList(s.filter.d);
}

 






   



  function updateHeaderDate() {
      const snap = s.snaps.find(x => x.date === s.filter.d);
      const snapC = s.snaps.find(x => x.date === s.filter.c);
      let html = `<span class="text-brand-600 font-bold">${snap?snap.label:'-'}</span>`;
      if(snapC) html += ` <span class="text-gray-400 text-[10px]">vs ${snapC.label}</span>`;
      safeHTML('headerDate', html);
  }


  function toggleSheet() { el('nplSheet').classList.toggle('open'); }

  
function switchTab(id) {
    // 1. PEMBERSIHAN TOTAL (Mencegah menu menumpuk)
    // Tutup semua bottom sheets yang mungkin sedang terbuka
    document.querySelectorAll('.custom-bottom-sheet').forEach(sheet => {
        sheet.classList.remove('open');
    });
    
    // Tutup Native Menu Utama
    const nativeMenu = document.getElementById('nativeMenuSheet');
    if (nativeMenu) {
        nativeMenu.classList.add('translate-y-full');
    }

    // Sembunyikan Overlay
    const overlay = document.getElementById('nativeOverlay');
    if (overlay) {
        overlay.classList.add('hidden');
    }

    // Paksa tutup modal detail yang mungkin masih menempel (dari video Anda)
    const modalDetail = document.getElementById('modalDetail');
    if (modalDetail) {
        modalDetail.classList.add('hidden');
    }

    // 2. LOGIKA PINDAH HALAMAN
    if(id === 'npl-menu') { toggleSheet(); return; }

    document.querySelectorAll('.tab-view').forEach(e => e.classList.add('hidden')); 
    if(document.getElementById(id)) document.getElementById(id).classList.remove('hidden');

    // ... sisa kodingan switchTab Anda selanjutnya ...
}


  
function refresh(viewId) {

    // --- FUNGSI RESET SLIDER (WHAT-IF ANALYSIS) ---
    // Memastikan tuas slider kembali ke 0 setiap kali data/cabang baru dimuat
    if (typeof resetSimSliders === 'function') resetSimSliders();

    // --- TAMBAHAN VISUAL ---
    // Cari elemen angka utama dan beri efek loading "shimmer" (Skeleton)
    const loadIds = ['kr_os', 'kr_noa', 'v_os', 'v_npl', 'v_kkr', 'v_tgk'];
    loadIds.forEach(id => {
        const el = document.getElementById(id);
        if(el) {
            // Ganti angka dengan kotak abu-abu berdenyut
            el.innerHTML = '<span class="dak-skel-inline" aria-hidden="true"></span>';
        }
    });

    // 1. DEFINISI STATE (PENTING!)
    var s = app.state; 
    
    // 2. Deteksi View Aktif
    // Menggunakan fallback aman jika querySelector null
    var activeTab = document.querySelector('.tab-view:not(.hidden)');
    var id = viewId || (activeTab ? activeTab.id : 'view-dashboard');
    window.__dakNavPerfStart = { view: id, startedAt: (window.performance && performance.now) ? performance.now() : Date.now() };

    // 3. Update Filter State dari DOM
    if(document.getElementById('selDate')) s.filter.d = document.getElementById('selDate').value;
    if(document.getElementById('selBranch')) s.filter.b = document.getElementById('selBranch').value;
    if(document.getElementById('selComp')) s.filter.c = document.getElementById('selComp').value;

    // Update Label Tanggal di Header
    if(typeof updateHeaderDate === 'function') updateHeaderDate();

    // Tampilkan Loader Utama
    var loader = document.getElementById('loader');
    if(loader) loader.style.display = 'none'; // V117: non-blocking navigation
    
    // --- V117: navigation remains available during data loading ---
    // Mengunci sidebar dan navigasi bawah agar user tidak memencet menu lain saat loading
    const navMenu = document.getElementById('sidebar');
    const bottomNav = document.getElementById('bottom-nav');
    
    if (navMenu) {
        navMenu.classList.remove('pointer-events-none', 'opacity-70');
    }
    if (bottomNav) {
        bottomNav.classList.remove('pointer-events-none', 'opacity-70');
    }
    // ------------------------------------------

    // V117: pertahankan konten terakhir saat refresh, jangan kosongkan tabel.
    const activeViewV117 = document.getElementById(id);
    if (activeViewV117) {
      activeViewV117.classList.remove('opacity-50','pointer-events-none');
      activeViewV117.setAttribute('aria-busy','true');
      window.setTimeout(()=>{ if(activeViewV117) activeViewV117.removeAttribute('aria-busy'); }, 12000);
    }

    // --- ROUTING LOGIC ---

    // 1. Dashboard Utama
    if(id === 'view-dash' || id === 'view-dashboard') {
        google.script.run.withSuccessHandler(renderDashboard).getDashboardData(s.filter.b, s.filter.d, s.filter.c);
    }
    
    // 2. Kelompok NPL & Kredit
    else if(id === 'view-nplall') google.script.run.withSuccessHandler(renderAllNPLPage).getAllNPLData(s.filter.b, s.filter.d, s.filter.c);
    else if(id === 'view-nplkur') google.script.run.withSuccessHandler(renderKURPage).getKURChartData(s.filter.b, s.filter.d, s.filter.c);
    else if(id === 'view-nplkonsumtif') google.script.run.withSuccessHandler(renderKonsumtifPage).getKonsumtifData(s.filter.b, s.filter.d, s.filter.c);
    else if(id === 'view-nplprod') google.script.run.withSuccessHandler(renderProdPage).get4SData(s.filter.b, s.filter.d, s.filter.c);
    else if(id === 'view-kredit') google.script.run.withSuccessHandler(renderKreditPage).getAllCreditExtended(s.filter.b, s.filter.d, s.filter.c);
    
    // 3. Kelompok Operasional (Watchlist, Collection, Top)
    else if(id === 'view-watchlist') google.script.run.withSuccessHandler(renderWatchlist).getWatchlistData(s.filter.b, s.filter.d);
    else if(id === 'view-collection') google.script.run.withSuccessHandler(renderCollectionPage).getCollectionCandidates(s.filter.b, s.filter.d);
    else if(id === 'view-top') google.script.run.withSuccessHandler(renderTopObligorPage).getTopObligors(s.filter.b, s.filter.d);
    
    // 4. Manajemen Risiko (CKPN, Risk Matrix, Stress, Vintage)
    else if(id === 'view-ckpn') google.script.run.withSuccessHandler(renderCKPNPage).getCKPNEstimate(s.filter.b, s.filter.d);
    else if(id === 'view-proyeksi') { if (window.dakProyeksiSuite) window.dakProyeksiSuite.load(); }
    else if(id === 'view-risk') google.script.run.withSuccessHandler(renderRiskMatrix).getRiskMatrixData(s.filter.b, s.filter.d);
    else if(id === 'view-vintage') google.script.run.withSuccessHandler(renderVintagePage).getVintageData(s.filter.b, s.filter.d);
    else if(id === 'view-stress') google.script.run.withSuccessHandler(initStressTest).getCKPNEstimate(s.filter.b, s.filter.d);
    else if(id === 'view-trend') google.script.run.withSuccessHandler(renderTrend).getTrendAnalysis(s.filter.b);
    else if(id === 'view-map') google.script.run.withSuccessHandler(renderMapPage).getMapData(s.filter.b, s.filter.d);

    // 5. FITUR BARU & PERBAIKAN
    
    // Write Off (Hapus Buku)
    else if(id === 'view-writeoff') {
        google.script.run.withSuccessHandler(renderWriteOffPage).getWriteOffData(s.filter.b, s.filter.d);
    }
    
    // Mutasi
    else if(id === 'view-mutasi') {
        if (!s.filter.c) {
            dakToastAlert("Harap pilih Tanggal Pembanding untuk melihat Mutasi!");
            if(loader) loader.style.display = 'none';
            if (typeof unlockMenu === 'function') unlockMenu(); // Pastikan menu terbuka kembali jika dibatalkan
        } else {
            google.script.run.withSuccessHandler(renderMutasiPage).getMovementExtended(s.filter.b, s.filter.d, s.filter.c);
        }
    }
    
    // Jatuh Tempo
    else if(id === 'view-maturity') {
        var elRange = document.getElementById('selMatRange');
        var range = elRange ? elRange.value : 2;
        google.script.run.withSuccessHandler(renderMaturityPage).getMaturityDashboard(s.filter.b, s.filter.d, range);
    }
    
    // Fresh Drop
    else if(id === 'view-freshdrop') {
        google.script.run.withSuccessHandler(renderFreshDropPage).getFreshDropData(s.filter.b, s.filter.d);
    }
    
    // Debtor Journey
    else if(id === 'view-journey') {
        google.script.run.withSuccessHandler(function(res) {
            app.state = app.state || {};
            app.state.data = app.state.data || {};
            s.data.npl_list = res.npl_list;
            
            renderJourneyPage();
            
            if(loader) loader.style.display = 'none';
            if (typeof unlockMenu === 'function') unlockMenu(); // Buka kunci navigasi
        }).getDashboardData(s.filter.b, s.filter.d, s.filter.c);
    }

    // Laporan Preview
    else if(id === 'view-report') {
        if(!s.filter.c) console.warn("Pembanding kosong, laporan mungkin tidak lengkap.");
        google.script.run.withSuccessHandler(renderReportPreview).getFullReportData(s.filter.b, s.filter.d, s.filter.c);
    }
    
    // Arsip Kredit
    else if(id === 'view-archive') {
        loadArchiveData();
        unlockMenu();
    }

    // Fallback: Jika view tidak dikenali
    else {
        console.log("View tidak dikenal: " + id);
        if(loader) loader.style.display = 'none';
        if (typeof unlockMenu === 'function') unlockMenu(); // Buka kunci navigasi
    }
}

// Fungsi untuk membuka kunci menu setelah loading selesai
function unlockMenu() {
    if (window.__dakNavPerfStart) {
        const t = window.__dakNavPerfStart;
        const ended = (window.performance && performance.now) ? performance.now() : Date.now();
        const elapsed = Math.max(0, ended - t.startedAt);
        window.__dakNavigationMetrics = window.__dakNavigationMetrics || [];
        window.__dakNavigationMetrics.push({view:t.view, elapsedMs:Math.round(elapsed), at:new Date().toISOString()});
        if (window.__dakNavigationMetrics.length > 50) window.__dakNavigationMetrics.shift();
        console.debug('[DaKOPen] navigation render completed', t.view, Math.round(elapsed) + 'ms');
        window.__dakNavPerfStart = null;
    }
    const navMenu = document.getElementById('sidebar');
    const bottomNav = document.getElementById('bottom-nav');
    
    if (navMenu) navMenu.classList.remove('pointer-events-none', 'opacity-70');
    if (bottomNav) bottomNav.classList.remove('pointer-events-none', 'opacity-70');
}




// --- UPDATE FUNGSI RENDER CHART (FIX ERROR CANVAS IN USE) ---

// Pastikan ada penampung global untuk menyimpan instance chart
if (!s.charts) s.charts = {}; 

// --- FUNGSI RENDER CHART UMUM (MENDUKUNG HORIZONTAL BAR) ---
function renderChart(canvasId, type, labels, data, title) {
    const ctx = document.getElementById(canvasId);
    if (!ctx) return;
    if (charts[canvasId]) { charts[canvasId].destroy(); }

    // Jika tipenya bar, kita ubah orientasinya jadi mendatar (horizontal)
    const isHorizontal = type === 'bar';

    charts[canvasId] = new Chart(ctx, {
        type: type,
        data: {
            labels: labels,
            datasets: [{
                label: title,
                data: data,
                // Gunakan gradien warna elegan agar tidak butuh belasan warna berbeda
                backgroundColor: isHorizontal 
                    ? 'rgba(59, 130, 246, 0.8)' // Biru solid elegan untuk bar chart
                    : ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#64748b'], 
                borderWidth: 0,
                borderRadius: isHorizontal ? 4 : 0, // Ujung batang melengkung
                hoverBackgroundColor: 'rgba(29, 78, 216, 1)' // Warna saat di-hover
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            indexAxis: isHorizontal ? 'y' : 'x', // 'y' mengubah Bar menjadi Horizontal
            
            // --- FITUR KLIK UNTUK MEMUNCULKAN POPUP SEKTOR ---
            onClick: function(event, activeElements) {
                if (activeElements.length > 0) {
                    const dataIndex = activeElements[0].index;
                    const clickedSector = labels[dataIndex];
                    if (typeof app.openSectorModal === 'function') {
                        app.openSectorModal(clickedSector);
                    }
                }
            },
            
            plugins: {
                legend: { 
                    display: !isHorizontal, // Sembunyikan legenda jika Bar Chart
                    position: 'right' 
                },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            let val = context.raw;
                            return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(val);
                        }
                    }
                }
            },
            scales: isHorizontal ? {
                x: { display: false }, // Sembunyikan angka rupiah di bawah agar bersih
                y: { 
                    grid: { display: false }, // Hilangkan garis-garis latar
                    ticks: {
                        font: { size: 10, weight: 'bold' },
                        color: '#64748b'
                    }
                }
            } : {} // Biarkan default jika bukan horizontal bar
        }
    });
}


  
// =================================================================
// LOGIKA MENU STRESS TEST (VERSI GLOBAL / ANTI-ERROR)
// =================================================================

// 1. INISIALISASI DATA
window.initStressTest = function(res) {
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';
    
    // Simpan Data
    s.ckpn = res;
    s.stressBuckets = JSON.parse(JSON.stringify(res.buckets)); 
    s.baseBuckets = JSON.parse(JSON.stringify(res.buckets)); 
    
    renderStressUI();
    unlockMenu();
};

// 2. RENDER TAMPILAN UTAMA
window.renderStressUI = function() {
    var container = document.getElementById('view-stress');
    if(!container) return;

    var currentBuckets = s.stressBuckets;
    var baseBuckets = s.baseBuckets;
    
    var totalCKPN = currentBuckets.reduce((a,x) => a+x.prov, 0);
    var baseCKPN = baseBuckets.reduce((a,x) => a+x.prov, 0);
    var diff = totalCKPN - baseCKPN;
    
    // Ambil nilai lama untuk titik awal animasi
    const oldTotal = clean(document.getElementById('stress_total_val')?.innerText) || baseCKPN;

    var diffColor = diff > 0 ? "text-red-400" : (diff < 0 ? "text-green-400" : "text-slate-400");
    var diffIcon = diff > 0 ? "▲" : (diff < 0 ? "▼" : "•");

    var html = `
    <div class="flex flex-col h-full bg-slate-50 dark:bg-slate-900 p-4 gap-4 fade-in">
        
        <div class="bg-gradient-to-br from-indigo-900 via-slate-900 to-black rounded-3xl p-6 text-white shadow-2xl relative overflow-hidden shrink-0 border border-white/10">
            <div id="stress_glow" class="absolute -top-20 -right-20 w-64 h-64 bg-blue-500 rounded-full mix-blend-screen filter blur-[80px] opacity-20 transition-all duration-1000"></div>
            
            <div class="relative z-10 grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                <div>
                    <div class="text-indigo-300 text-[10px] font-black uppercase tracking-[0.2em] mb-1">Projected CKPN (Post-Stress)</div>
                    <div id="stress_total_val" class="text-4xl font-black font-mono tracking-tighter text-white">
                        ${fmt(totalCKPN)}
                    </div>
                </div>
                <div class="md:text-right md:border-l border-white/10 md:pl-6">
                    <div class="text-slate-400 text-[10px] font-black uppercase tracking-[0.2em] mb-1">Capital Impact (Delta)</div>
                    <div id="stress_diff_val" class="text-2xl font-black font-mono ${diffColor} drop-shadow-[0_0_8px_rgba(0,0,0,0.5)]">
                        ${diffIcon} ${fmt(Math.abs(diff))}
                    </div>
                </div>
            </div>
        </div>

        <div class="flex flex-col gap-2 shrink-0">
            <div class="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Quick Scenarios</div>
            <div class="flex gap-2">
                <button onclick="window.setScenario('BASE')" class="flex-1 py-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-black uppercase tracking-widest hover:bg-slate-50 transition active:scale-95 shadow-sm">Reset</button>
                <button onclick="window.setScenario('MODERATE')" class="flex-1 py-3 rounded-xl bg-yellow-500 text-white text-[10px] font-black uppercase tracking-widest hover:bg-yellow-600 transition active:scale-95 shadow-lg shadow-yellow-500/20">Moderate</button>
                <button onclick="window.setScenario('HARD')" class="flex-1 py-3 rounded-xl bg-red-600 text-white text-[10px] font-black uppercase tracking-widest hover:bg-red-700 transition active:scale-95 shadow-lg shadow-red-600/20">Crisis</button>
            </div>
        </div>

        <div class="flex-1 bg-white dark:bg-slate-800 rounded-3xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col">
            <div class="overflow-y-auto flex-1 custom-scrollbar">
                <table class="w-full text-sm">
                    <tbody class="divide-y divide-slate-50 dark:divide-slate-700">
                        ${currentBuckets.map((r, i) => renderStressRow(r, i, baseBuckets[i])).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    </div>`;

    container.innerHTML = html;

    // Trigger Animasi Angka Berjalan
    animateValue('stress_total_val', oldTotal, totalCKPN, 600, true);
    
    // Beri efek flash warna pada kartu jika ada perubahan besar
    if(diff > 0) {
        let glow = document.getElementById('stress_glow');
        if(glow) { glow.classList.replace('bg-blue-500', 'bg-red-500'); glow.style.opacity = "0.4"; }
    }
};

// 3. HELPER RENDER ROW
window.renderStressRow = function(r, i, base) {
    var fmt = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);
    var isStressed = r.rate > base.rate;
    var rowBg = isStressed ? "bg-red-50/50 dark:bg-red-900/10" : "";
    var accentColor = r.rate < 10 ? 'accent-blue-500' : (r.rate < 50 ? 'accent-yellow-500' : 'accent-red-600');
    
    var diffProv = r.prov - base.prov;

    return `
    <tr class="transition-colors duration-500 ${rowBg}">
        <td class="p-4 w-1/4 align-top">
            <div class="flex items-center gap-2 mb-1">
                <div class="w-2 h-2 rounded-full ${r.k>=3?'bg-red-500 shadow-[0_0_8px_red]':(r.k==2?'bg-yellow-500':'bg-blue-500')}"></div>
                <span class="font-black text-slate-700 dark:text-white text-xs uppercase">Kol ${r.k}</span>
            </div>
            <div class="text-[10px] text-slate-400 font-mono font-bold">${fmt(r.os)}</div>
        </td>
        <td class="p-4 w-1/2 align-middle">
            <div class="flex justify-between text-[10px] mb-2 font-black uppercase tracking-tighter">
                <span class="${isStressed?'text-red-600':'text-slate-500'}">Prob. Default: ${r.rate}%</span>
                <span class="text-slate-300">Base: ${base.rate}%</span>
            </div>
            <input type="range" min="0" max="100" step="0.5" 
                   value="${r.rate}" 
                   oninput="window.updateStress(${i}, this.value)" 
                   class="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer ${accentColor} transition-all">
        </td>
        <td class="p-4 w-1/4 text-right align-middle">
            <div class="font-black font-mono text-slate-800 dark:text-white text-xs">${fmt(r.prov)}</div>
            ${diffProv > 0 ? `<div class="text-[10px] font-bold text-red-500 animate-bounce-short">+${fmt(diffProv)}</div>` : ''}
        </td>
    </tr>`;
};

// 4. LOGIKA UPDATE SLIDER (GLOBAL)
window.updateStress = function(idx, newRate) {
    let r = s.stressBuckets[idx];
    r.rate = parseFloat(newRate);
    r.prov = r.os * (r.rate/100);
    renderStressUI();
};

// 5. LOGIKA SKENARIO (GLOBAL)
window.setScenario = function(type) {
    let base = JSON.parse(JSON.stringify(s.baseBuckets));
    
    if (type === 'BASE') {
        s.stressBuckets = base;
    } 
    else if (type === 'MODERATE') {
        s.stressBuckets = base.map(b => {
            let newRate = b.k >= 2 ? Math.min(100, b.rate + 5) : b.rate;
            return { ...b, rate: newRate, prov: b.os * (newRate/100) };
        });
    } 
    else if (type === 'HARD') {
        s.stressBuckets = base.map(b => {
            let newRate = b.k >= 2 ? Math.min(100, b.rate + 15) : b.rate;
            return { ...b, rate: newRate, prov: b.os * (newRate/100) };
        });
    }
    
    renderStressUI();
};




  function renderVintagePage(res) {
    window.__dakLastVintage = res;
    // Hide Loader
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';

    var container = document.getElementById('view-vintage');
    if (!container) return;

    var fmtIDR = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);
    var fmtPct = (v) => v.toFixed(2) + '%';

    // Ambil data untuk rangkuman (High Risk & Best Quality)
    const sortedByNpl = [...res.list].sort((a,b) => b.npl_pct - a.npl_pct);
    const highRiskYear = sortedByNpl[0];
    const bestQualityYear = sortedByNpl[sortedByNpl.length - 1];

    var html = `
    <div class="space-y-6 p-4 md:p-6 bg-slate-50 dark:bg-slate-900 min-h-screen animate-fade-in">
        <div class="bg-indigo-900 text-white p-6 rounded-2xl shadow-xl border-l-8 border-indigo-400 relative overflow-hidden transform transition-all duration-700 hover:scale-[1.01]">
            <div class="relative z-10">
                <h3 class="font-black text-xs text-indigo-300 uppercase tracking-[0.2em] mb-2 flex items-center gap-2">
                    <i class="fas fa-history animate-spin-slow"></i> Vintage & Quality Analytics
                </h3>
                <p class="text-white text-xl md:text-2xl font-light italic leading-relaxed">"${res.insight}"</p>
            </div>
            <div class="absolute right-[-20px] bottom-[-20px] text-[12rem] text-white opacity-5 transform rotate-12">
                <i class="fas fa-chart-line"></i>
            </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div class="lg:col-span-2 bg-white dark:bg-slate-800 rounded-3xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
                <div class="p-5 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center bg-slate-50/50 dark:bg-slate-800/50">
                    <span class="font-black text-xs uppercase tracking-widest text-slate-500">Portfolio Quality by Booking Year</span>
                    <span class="px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 text-[10px] font-bold">LIVE DATA</span>
                </div>
                <div class="overflow-x-auto">
                    <table class="w-full text-sm text-left">
                        <thead class="text-[10px] text-slate-400 uppercase tracking-tighter bg-white dark:bg-slate-800 sticky top-0">
                            <tr>
                                <th class="px-6 py-4">Tahun</th>
                                <th class="px-6 py-4 text-right">Volume (OS)</th>
                                <th class="px-6 py-4 text-center">Avg Rate</th>
                                <th class="px-6 py-4 text-center">Watchlist</th>
                                <th class="px-6 py-4 text-center">NPL Ratio</th>
                                <th class="px-6 py-4 text-center">Grade</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-50 dark:divide-slate-700">`;

    res.list.forEach((r, idx) => {
        var nplColor = r.npl_pct > 5 ? 'text-red-600 bg-red-50 dark:bg-red-900/20' : (r.npl_pct > 2 ? 'text-orange-600 bg-orange-50 dark:bg-orange-900/20' : 'text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20');
        var grade = r.npl_pct < 2 ? 'A' : (r.npl_pct < 5 ? 'B' : 'C');
        var gradeClass = r.npl_pct < 2 ? 'bg-emerald-500 shadow-emerald-500/20' : (r.npl_pct < 5 ? 'bg-orange-500 shadow-orange-500/20' : 'bg-red-500 shadow-red-500/20');

        html += `
            <tr class="hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-all duration-300 opacity-0 transform translate-y-4 vintage-row" style="transition-delay: ${idx * 70}ms">
                <td class="px-6 py-4 font-black text-slate-700 dark:text-slate-200">${r.year}</td>
                <td class="px-6 py-4 text-right font-mono font-bold text-slate-600 dark:text-slate-400">${fmtIDR(r.os)}</td>
                <td class="px-6 py-4 text-center font-medium text-slate-500">${fmtPct(r.avg_rate)}</td>
                <td class="px-6 py-4 text-center">
                    <span class="px-2 py-1 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-400">${fmtPct(r.kol2_pct)}</span>
                </td>
                <td class="px-6 py-4 text-center">
                    <span class="${nplColor} px-3 py-1 rounded-full text-xs font-black">${fmtPct(r.npl_pct)}</span>
                </td>
                <td class="px-6 py-4 text-center">
                    <div class="w-7 h-7 rounded-lg ${gradeClass} text-white flex items-center justify-center font-black text-xs mx-auto shadow-lg transform transition hover:rotate-12 cursor-default">
                        ${grade}
                    </div>
                </td>
            </tr>`;
    });

    html += ` </tbody>
                    </table>
                </div>
            </div>

            <div class="space-y-6">
                <div class="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm relative overflow-hidden group">
                    <div class="absolute top-0 right-0 p-4 opacity-10 group-hover:scale-110 transition-transform duration-500 text-red-500">
                        <i class="fas fa-radiation text-4xl"></i>
                    </div>
                    <div class="text-[10px] text-slate-400 font-black uppercase tracking-widest mb-2">High Risk Vintage</div>
                    <div class="text-4xl font-black text-red-600 dark:text-red-400 mb-1 animate-pulse">${highRiskYear ? highRiskYear.year : '-'}</div>
                    <div class="text-xs text-slate-500 font-medium">Tahun booking dengan tingkat gagal bayar tertinggi (${fmtPct(highRiskYear ? highRiskYear.npl_pct : 0)}).</div>
                </div>

                <div class="bg-white dark:bg-slate-800 p-6 rounded-3xl border border-slate-200 dark:border-slate-700 shadow-sm relative overflow-hidden group">
                    <div class="absolute top-0 right-0 p-4 opacity-10 group-hover:scale-110 transition-transform duration-500 text-emerald-500">
                        <i class="fas fa-shield-alt text-4xl"></i>
                    </div>
                    <div class="text-[10px] text-slate-400 font-black uppercase tracking-widest mb-2">Best Quality Vintage</div>
                    <div class="text-4xl font-black text-emerald-600 dark:text-emerald-400 mb-1">${bestQualityYear ? bestQualityYear.year : '-'}</div>
                    <div class="text-xs text-slate-500 font-medium">Standard approval terbaik ditemukan pada portofolio tahun ini.</div>
                </div>
                
                <div class="bg-slate-800 dark:bg-slate-950 p-6 rounded-3xl text-white shadow-xl">
                    <div class="font-black text-[10px] uppercase tracking-[0.2em] text-slate-400 mb-4">Risk Matrix Legend</div>
                    <div class="space-y-4">
                        <div class="flex items-center gap-4">
                            <div class="w-8 h-8 rounded-xl bg-emerald-500 flex items-center justify-center font-black text-xs shadow-lg shadow-emerald-500/40">A</div>
                            <div class="flex flex-col"><span class="text-xs font-bold">HEALTHY</span><span class="text-[10px] text-slate-400">NPL Ratio < 2%</span></div>
                        </div>
                        <div class="flex items-center gap-4">
                            <div class="w-8 h-8 rounded-xl bg-orange-500 flex items-center justify-center font-black text-xs shadow-lg shadow-orange-500/40">B</div>
                            <div class="flex flex-col"><span class="text-xs font-bold">WATCHLIST</span><span class="text-[10px] text-slate-400">NPL Ratio 2% - 5%</span></div>
                        </div>
                        <div class="flex items-center gap-4">
                            <div class="w-8 h-8 rounded-xl bg-red-500 flex items-center justify-center font-black text-xs shadow-lg shadow-red-500/40">C</div>
                            <div class="flex flex-col"><span class="text-xs font-bold">CRITICAL</span><span class="text-[10px] text-slate-400">NPL Ratio > 5%</span></div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>`;

    container.innerHTML = html;

    // --- TRIGGER ANIMASI SETELAH DOM SIAP ---
    setTimeout(() => {
        document.querySelectorAll('.vintage-row').forEach(row => {
            row.classList.remove('opacity-0', 'translate-y-4');
        });
    }, 100);
      unlockMenu();
}

  function renderCreditIntelligence(res) {
    const byId = id => document.getElementById(id);
    const put = (id, value) => { const node=byId(id); if(node) node.textContent=value; };
    const k = (res && res.kpi) || {};
    const total = Number(k.total_os) || 0;
    const npl = Number(k.npl_os) || 0;
    const kkr = Number(k.kkr_os) || 0;
    const ratio = total > 0 ? (npl / total) * 100 : 0;
    const fmtMoney = value => 'Rp ' + (Number(value)||0).toLocaleString('id-ID',{maximumFractionDigits:0});
    const top = Array.isArray(res && res.top_npl) ? res.top_npl : [];
    put('dak-intel-npl', total > 0 ? ratio.toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})+'%' : '—');
    put('dak-intel-npl-note', total > 0 ? fmtMoney(npl)+' baki debet NPL' : 'Data outstanding belum tersedia');
    put('dak-intel-kkr', fmtMoney(kkr));
    put('dak-intel-kkr-note', 'Total KKR dari respons dashboard');
    put('dak-intel-cases', top.length.toLocaleString('id-ID')+' debitur');
    put('dak-intel-cases-note', top.length ? 'Daftar prioritas tersedia pada dashboard' : 'Tidak ada daftar Top NPL pada respons');
    put('dak-intel-data', res && res.kpi ? 'Tersedia' : 'Periksa');
    put('dak-intel-data-note', 'Respons dashboard berhasil diproses');
    const badge=byId('dak-intel-updated'); if(badge){badge.innerHTML='<span></span> Data dimuat'; badge.classList.add('is-ready');}
    const insight = byId('dak-intel-insight');
    if(insight){
      let message = 'Pantau tren NPL dan KKR bersama perubahan periode pembanding; tindak lanjut harus merujuk pada detail debitur dan catatan petugas.';
      if(total <= 0) message = 'Nilai outstanding belum tersedia atau nol. Periksa tanggal posisi, cabang aktif, dan status sinkronisasi sebelum mengambil kesimpulan.';
      else if(ratio >= 5) message = 'Rasio NPL berada pada atau di atas 5%. Prioritaskan validasi debitur penyumbang NPL, perkembangan KOL, serta rencana tindak lanjut.';
      else if(ratio >= 3) message = 'Rasio NPL perlu dipantau ketat. Tinjau debitur dengan baki debet besar dan perubahan kolektibilitas agar kenaikan risiko dapat ditangani lebih awal.';
      else message = 'Rasio NPL di bawah 3% berdasarkan respons saat ini. Tetap tinjau KKR, komitmen pembayaran, dan jatuh tempo agar sinyal awal tidak terlewat.';
      insight.textContent=message;
    }
}

function renderDashboard(res) {
    s.data = res;
    if (window.dakInstantUX && typeof window.dakInstantUX.onDashboardReady === 'function') {
        window.dakInstantUX.onDashboardReady(res);
    }
    if (window.dakSegEngine && typeof window.dakSegEngine.syncFromDashboard === 'function') {
        window.dakSegEngine.syncFromDashboard(res);
    } 
    if(el('loader')) el('loader').style.display='none';
    
    const k = res.kpi; const d = res.diff;
    // Banking UI: lepas skeleton saat data tiba
    document.querySelectorAll('.bk-kpi.is-loading').forEach(c => c.classList.remove('is-loading'));

    // A. Animasi Kartu Utama (v1606: scoped ke #view-dash & delay dibatasi maks 240ms)
    document.querySelectorAll('#view-dash .glass-card').forEach((card, index) => {
        card.style.opacity = '0'; card.style.transform = 'translateY(10px)';
        card.style.transition = `opacity 0.28s ease-out ${Math.min(index * 0.04, 0.24)}s, transform 0.28s ease-out ${Math.min(index * 0.04, 0.24)}s`;
        requestAnimationFrame(() => { card.style.opacity = '1'; card.style.transform = 'translateY(0)'; });
    });
    if (window.dakDashSuite && typeof window.dakDashSuite.onData === 'function') {
        try { window.dakDashSuite.onData(res); } catch (e) { console.warn('dakDashSuite:', e); }
    }

    // B. Update KPI Angka
    updateCard('v_os', k.total_os, d?.os, d?.prev_os, null);
    updateCard('v_tgk', k.tunggakan, d?.tunggakan, d?.prev_tgk, true); 
    updateCard('v_noa', k.noa, d?.noa, d?.prev_noa, null);
    updateCard('v_prod', k.prod_os, d?.prod_os, d?.prev_prod, null);
    updateCard('v_cons', k.cons_os, d?.cons_os, d?.prev_cons, null);
    if (window.dakNoa) { dakNoa('v_prod', k.prod_noa); dakNoa('v_cons', k.cons_noa); }

    try { if (window.dakKolStrip) window.dakKolStrip(res); } catch (e) { console.warn('Kol strip:', e); }
    // C. Perekaman Data Cabang (PENTING UNTUK MODAL)
    if(res.branch_perf) {
        app.state.branch_perf = res.branch_perf; // Simpan ke state
        
        let topBr = Object.keys(res.branch_perf).sort((x, y) => res.branch_perf[y].os - res.branch_perf[x].os)[0];
        if (topBr) {
            let elTop = document.getElementById('v_branch_top');
            if (elTop) elTop.innerText = "Top: " + topBr.replace('KANTOR CABANG PENAJAM', 'KC PPU').replace('CAPEM', 'KCP').substring(0,20);
        }
    }

    // D. NPL Glow Effect
    if(el('v_npl')) {
        let nplNow = (k.total_os > 0 ? (k.npl_os / k.total_os) * 100 : 0);
        let oldNpl = clean(el('v_npl').innerText) || 0;
        
        if (typeof animateValueDecimal === 'function') animateValueDecimal('v_npl', oldNpl, nplNow, 800);
        else el('v_npl').innerText = nplNow.toFixed(2) + '%';
        
        const nplCard = el('v_npl').closest('.bk-kpi, .glass-card');
        if (nplCard) nplCard.classList.toggle('bk-alert', nplNow > 5); // tanpa denyut; ambang 5% sesuai batas NPL

        if(d && el('bdg_rat_npl')) {
            let nplPrev = d.prev_os > 0 ? (d.prev_npl / d.prev_os) * 100 : 0;
            let df = nplNow - nplPrev;
            let colorClass = df <= 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700';
            el('bdg_rat_npl').innerHTML = `<span class="ml-2 text-[10px] font-black px-2 py-0.5 rounded-full ${colorClass} shadow-sm border border-black/5">${df > 0 ? '▲' : '▼'} ${Math.abs(df).toFixed(2)}%</span>`;
        }
    }

    // E. KKR Rupiah Info
    if (el('v_kkr')) {
        let oldKkr = clean(el('v_kkr').innerText) || 0;
        animateValue('v_kkr', oldKkr, k.kkr_os, 800, true);
        
        if (d && el('bdg_v_kkr')) {
            let colorClass = d.kkr > 0 ? "text-rose-600 bg-rose-50" : "text-emerald-600 bg-emerald-50";
            el('bdg_v_kkr').innerHTML = `<div class="inline-flex items-center px-2 py-1 rounded-lg text-[10px] font-black ${colorClass} border border-black/5 animate-fade-in">${d.kkr > 0 ? "▲" : "▼"} ${formatRupiah(Math.abs(d.kkr))}</div>`;
            el('bdg_v_kkr').classList.remove('hidden');
        }
    }

    // F. Credit Intelligence Center: gunakan hanya nilai yang tersedia dari respons dashboard.
    try { renderCreditIntelligence(res); } catch (intelErr) { console.warn('Credit Intelligence Center:', intelErr); }

    // F. Render Chart Sektor & Tabel
    renderTableRaw('tblTop', res.top_npl ? res.top_npl.slice(0,10) : []);
    if(res.chart_sector) setTimeout(() => { renderSectorList(res.chart_sector.labels, res.chart_sector.data); }, 100);
    if(typeof unlockMenu === 'function') unlockMenu();
}

// --- FUNGSI RENDER INTERACTIVE SECTOR LIST ---
function renderSectorList(labels, data) {
    const container = document.getElementById('list-sektor-container');
    if (!container) return;

    let html = '';
    // Cari nilai tertinggi untuk menghitung persentase lebar background bar
    const maxData = Math.max(...data) || 1; 
    
    // Format angka menjadi ringkas (Misal: 1.500.000.000 menjadi 1,5 M)
    const fmtCompact = new Intl.NumberFormat('id-ID', { notation: "compact", maximumFractionDigits: 2 });

    labels.forEach((label, i) => {
        const value = data[i];
        const pct = (value / maxData) * 100;
        
        // Pilih warna acak yang selaras untuk setiap baris agar playful
        const colors = ['blue', 'emerald', 'indigo', 'violet', 'rose'];
        const color = colors[i % colors.length];

        html += `
        <div onclick="if(typeof app.openSectorModal === 'function') app.openSectorModal('${label}')" 
             class="group relative bg-white/60 dark:bg-slate-800/60 border border-white/40 dark:border-slate-700 p-3 rounded-2xl cursor-pointer transition-all duration-300 hover:scale-[1.02] hover:shadow-[0_8px_20px_rgba(0,0,0,0.08)] overflow-hidden">
            
            <!-- Background Progress Bar (Animasi Lebar) -->
            <div class="absolute left-0 top-0 bottom-0 bg-${color}-100/60 dark:bg-${color}-900/30 rounded-2xl transition-all duration-1000 ease-out origin-left" style="width: 0%;" data-width="${pct}%"></div>

            <!-- Konten Kartu -->
            <div class="relative flex justify-between items-center z-10 gap-3">
                <div class="flex flex-col w-2/3">
                    <span class="text-[11px] font-black text-slate-700 dark:text-slate-200 truncate group-hover:text-${color}-600 dark:group-hover:text-${color}-400 transition-colors" title="${label}">
                        ${label}
                    </span>
                </div>
                <div class="text-right">
                    <span class="text-xs font-mono font-black text-slate-800 dark:text-white bg-white/50 dark:bg-black/20 px-2 py-1 rounded-lg backdrop-blur-sm">
                        Rp ${fmtCompact.format(value)}
                    </span>
                </div>
            </div>
        </div>
        `;
    });

    if(labels.length === 0) {
        html = `<div class="text-center text-slate-400 text-xs py-8">Tidak ada data sektor.</div>`;
    }

    container.innerHTML = html;

    // Trigger Animasi Progress Bar setelah dirender ke DOM
    setTimeout(() => {
        const bars = container.querySelectorAll('[data-width]');
        bars.forEach(bar => {
            bar.style.width = bar.getAttribute('data-width');
        });
    }, 50);
}


// Helper: Format Rupiah Penuh (Rp 1.000.000)
function formatRupiah(angka) {
    if (angka == null) return "Rp 0";
    let isNeg = angka < 0;
    let val = Math.abs(angka);
    // Format standar Indonesia tanpa singkatan
    let str = val.toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    return (isNeg ? "-" : "") + "Rp " + str;
}

// Helper: Format Angka Biasa (untuk NOA/Orang)
function formatNumber(angka) {
    if (angka == null) return "0";
    return Math.abs(angka).toLocaleString('id-ID');
}



  const NPL_CATEGORY_VIEWS = { total:'view-nplall', konsumtif:'view-nplkonsumtif', produktif:'view-nplprod', kur:'view-nplkur' };
  function setNPLCategory(category) {
      const key = Object.prototype.hasOwnProperty.call(NPL_CATEGORY_VIEWS, category) ? category : 'total';
      app.state = app.state || {}; app.state.nplCategory = key;
      const target = NPL_CATEGORY_VIEWS[key];
      // Navigasi kategori memakai mekanisme tab yang sudah ada agar hak akses dan pemuatan backend tetap terjaga.
      app.switchTab(target);
      document.querySelectorAll('[data-npl-category]').forEach(btn => {
          const active = btn.dataset.nplCategory === key; btn.classList.toggle('active', active); btn.setAttribute('aria-current', active ? 'page' : 'false');
      });
      return key;
  }
  function openNPLCenter() { return setNPLCategory(app.state && app.state.nplCategory || 'total'); }
  function syncNPLCategoryNav() {
      const id = document.querySelector('.tab-view:not(.hidden)')?.id;
      const key = Object.keys(NPL_CATEGORY_VIEWS).find(k => NPL_CATEGORY_VIEWS[k] === id) || (app.state && app.state.nplCategory) || 'total';
      app.state = app.state || {}; app.state.nplCategory = key;
      document.querySelectorAll('[data-npl-category]').forEach(btn => { const active=btn.dataset.nplCategory===key; btn.classList.toggle('active',active); btn.setAttribute('aria-current',active?'page':'false'); });
  }

  function renderAllNPLPage(res) { renderGenericPage(res, 'ALL');
                                 unlockMenu();}
  function renderKURPage(res) { renderGenericPage(res, 'KUR'); 
                              unlockMenu();}
  function renderKonsumtifPage(res) { renderGenericPage(res, 'Kons'); 
                                    unlockMenu();}
  function renderProdPage(res) {
      app.state = app.state || {}; app.state.prodSourceRes = res;
      app.state.prodScope = app.state.prodScope || 'all'; app.state.prodSector = '';
      renderGenericPage(res, 'Prod');
      renderProdScope(app.state.prodScope, '');
      syncNPLCategoryNav();
      unlockMenu();
  }

  // V118: Satu sumber data Produktif; KUR adalah subset, bukan penjumlahan baru.
  function renderProdScope(scope, sector) {
      const res = app.state && app.state.prodSourceRes; if (!res) return;
      scope = ['all','nonkur','kur'].includes(scope) ? scope : 'all';
      app.state.prodScope = scope; app.state.prodSector = sector || '';
      const all = (res.all_list || []).filter(r => (r.tags || []).includes('Prod'));
      const scoped = all.filter(r => scope === 'all' ? true : scope === 'kur' ? (r.tags||[]).includes('KUR') : !(r.tags||[]).includes('KUR'));
      const sum = (rows, fn) => rows.reduce((a,r)=>a+(fn(r)||0),0);
      const os = sum(scoped,r=>Number(r.os)||0), npl = sum(scoped,r=>r.kol>=3?(Number(r.os)||0):0), kkr = sum(scoped,r=>r.kol>=2?(Number(r.os)||0):0);
      // Samakan basis simulasi dengan cakupan yang sedang dipilih.
      s.prod = Object.assign({}, res.curr || {}, {prod_os:os, prod_npl:npl, prod_kkr:kkr, prod_noa:scoped.length});
      s.simProd = {heal:[],crash:[]};
      const nplRows = (res.npl_list||[]).filter(r=>(r.tags||[]).includes('Prod') && (scope==='all' || (scope==='kur' ? (r.tags||[]).includes('KUR') : !(r.tags||[]).includes('KUR'))) && (!sector || String(r.sektor||'Lainnya')===sector) && r.kol>=3).sort((a,b)=>(b.os||0)-(a.os||0));
      const kkrRows = (res.npl_list||[]).filter(r=>(r.tags||[]).includes('Prod') && (scope==='all' || (scope==='kur' ? (r.tags||[]).includes('KUR') : !(r.tags||[]).includes('KUR'))) && (!sector || String(r.sektor||'Lainnya')===sector) && r.kol===2).sort((a,b)=>(b.os||0)-(a.os||0));
      safeTxt('k_prod_tot', formatRupiah(os)); safeTxt('k_prod_npl', formatRupiah(npl)); safeTxt('k_prod_kkr', formatRupiah(kkr));
      safeTxt('k_npl_rat_Prod', (os>0?(npl/os*100):0).toFixed(2)+'%');
      ['bdg_k_prod_tot','bdg_k_prod_npl','bdg_k_prod_kkr'].forEach(id=>{const badge=el(id);if(badge)badge.classList.add('hidden');});
      if(typeof updateSimStats==='function') updateSimStats('Prod');
      safeTxt('prodScopeCount', `${scoped.length.toLocaleString('id-ID')} fasilitas · ${scope==='all'?'Semua Produktif':scope==='kur'?'KUR':'Non-KUR'}`);
      safeTxt('prodScopeExplanation', scope==='all'?'Menampilkan seluruh kredit produktif, termasuk KUR.':scope==='kur'?'Menampilkan subset KUR yang sama dengan cakupan halaman NPL KUR.':'Menampilkan kredit produktif selain KUR.');
      document.querySelectorAll('[data-prod-scope]').forEach(b=>{const active=b.dataset.prodScope===scope;b.classList.toggle('active',active);b.classList.toggle('bg-emerald-600',active);b.classList.toggle('text-white',active);b.classList.toggle('border-emerald-500',active);});
      if(typeof renderSimTableHTML==='function') { renderSimTableHTML('tblProdNpl',nplRows,'Prod',true,'NPL'); renderSimTableHTML('tblProdKkr',kkrRows,'Prod',true,'KKR'); }
      if(window.dakNplCharts && typeof window.dakNplCharts.setData==='function') { window.dakNplCharts.setData('Prod', { nplRows: nplRows, kkrRows: kkrRows, totalOs: os, nplOs: npl, kkrOs: kkrRows.reduce((a,x)=>a+(Number(x.os)||0),0), ratio: os>0?(npl/os*100):0 }); }
      const sectors={}; scoped.filter(r=>r.kol>=3).forEach(r=>{const k=String(r.sektor||'Lainnya').trim()||'Lainnya';sectors[k]=(sectors[k]||0)+(Number(r.os)||0);});
      const sorted=Object.entries(sectors).sort((a,b)=>b[1]-a[1]).slice(0,6); const host=el('prodSectorBreakdown');
      if(host) host.innerHTML=sorted.length?sorted.map(([name,value])=>`<button type="button" onclick="app.setProdSector(decodeURIComponent('${encodeURIComponent(name)}'))" class="text-left rounded-xl border ${app.state.prodSector===name?'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/20':'border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-800/60'} p-2"><div class="flex justify-between gap-2 text-[10px] font-bold"><span class="truncate">${escapeProdText(name)}</span><span>${formatRupiah(value)}</span></div><div class="h-1.5 rounded-full bg-slate-100 dark:bg-slate-700 mt-2 overflow-hidden"><div class="h-full bg-emerald-500 rounded-full" style="width:${Math.max(2,value/(sorted[0][1]||1)*100)}%"></div></div></button>`).join(''):'<div class="text-xs text-slate-400">Tidak ada data sektor pada cakupan ini.</div>';
      safeTxt('prodScopeCount', `${scoped.length.toLocaleString('id-ID')} fasilitas · ${scope==='all'?'Semua Produktif':scope==='kur'?'KUR':'Non-KUR'}${sector?' · '+sector:''}`);
  }
  function escapeProdText(value){return String(value==null?'':value).replace(/[&<>\"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[ch]));}
  function setProdScope(scope){renderProdScope(scope, app.state.prodSector||'');}
  function setProdSector(sector){renderProdScope(app.state.prodScope||'all',sector||'');}
  function render4SPage(res) { renderGenericPage(res, '4S'); 
                             unlockMenu();}



// --- 2. RENDER TABLE WITH CHECKLIST (FIX SIMULASI VISUAL) ---
// --- UPDATE: RENDER TABLE (SUPPORT DETAIL KLIK NAMA) ---
    function renderSimTableHTML(elementId, rows, type, isSimulation, suffix) {
    const cntEl = document.getElementById('dakCnt_' + type + '_' + suffix);
    if (cntEl) cntEl.textContent = String((rows && rows.length) || 0);
    let tbody = el(elementId); 
    if (!tbody) return; 
    tbody.innerHTML = '';
    
    if (!rows || rows.length === 0) { 
        tbody.innerHTML = '<tr><td colspan="7" class="p-12 text-center text-slate-400 italic">Tidak ada data ditemukan</td></tr>'; 
        return; 
    }

    const esc = window.escapeHTML || (v => String(v == null ? '' : v));
    const kolStyle = {
        1: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
        2: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
        3: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400',
        4: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400',
        5: 'bg-slate-900 text-white dark:bg-black dark:text-slate-300 shadow-sm'
    };

    const PAGE_SIZE = 50;
    let rendered = 0;

    function appendBatch() {
        const oldMore = tbody.querySelector('tr.dak-loadmore-row');
        if (oldMore) oldMore.remove();

        const end = Math.min(rendered + PAGE_SIZE, rows.length);
        const frag = document.createDocumentFragment();

        for (let i = rendered; i < end; i++) {
            const r = rows[i];
            let tr = document.createElement('tr'); 
            tr.className = "group border-b border-slate-100 dark:border-slate-800 hover:bg-blue-50/30 dark:hover:bg-blue-900/10 transition-all duration-200"; 
            tr.id = `row_${type}_${suffix}_${i}`;
            let colBadgeClass = kolStyle[r.kol] || 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
            
            let checkHTML = '';
            if (isSimulation) { 
                tr.style.cursor = "pointer"; 
                tr.onclick = function(e) { 
                    if(e.target.closest('.click-detail')) return; 
                    if(e.target.type !== 'checkbox') window.app.toggleSim(type, i, r.os, r.kol, suffix); 
                }; 
                checkHTML = `
                    <div class="relative flex items-center justify-center">
                        <input type="checkbox" id="chk_${type}_${suffix}_${i}" 
                               class="peer h-5 w-5 cursor-pointer appearance-none rounded border border-slate-300 dark:border-slate-600 checked:border-blue-600 checked:bg-blue-600 transition-all" 
                               onclick="window.app.toggleSim('${type}', ${i}, ${r.os}, ${r.kol}, '${suffix}')">
                        <i class="fas fa-check absolute text-[10px] text-white opacity-0 peer-checked:opacity-100 pointer-events-none"></i>
                    </div>`; 
            } else { 
                checkHTML = `<span class="text-[10px] font-bold text-slate-400 font-mono">${(i+1).toString().padStart(2, '0')}</span>`; 
            }

            tr.innerHTML = `
                <td data-label="" class="p-3 text-center">${checkHTML}</td>
                <td data-label="Identitas" class="p-3">
                    <div class="flex items-center justify-between gap-2">
                        <div class="click-detail flex flex-col min-w-0 flex-1 group/item" onclick="event.stopPropagation(); window.app.fetchDetail('${esc(r.loan)}')">
                            <div class="truncate w-full md:w-44 font-extrabold text-slate-800 dark:text-slate-100 group-hover:text-blue-600 transition-colors uppercase tracking-tight text-xs">${esc(r.nama || '-')}</div>
                            <div class="text-[10px] font-bold font-mono text-slate-400 mt-0.5">${esc(r.loan)} | PK: ${esc(r.pk || '-')}</div>
                        </div>
                        <button type="button" class="dak-row-detailbtn click-detail shrink-0" onclick="event.stopPropagation(); window.app.fetchDetail('${esc(r.loan)}')" aria-label="Buka detail ${esc(r.nama || 'debitur')}">Detail <i class="fas fa-chevron-right"></i></button>
                    </div>
                </td>
                <td data-label="Unit" class="p-3 hidden sm:table-cell"><span class="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase">${esc(r.br || '-')}</span></td>
                <td data-label="Kol" class="p-3 text-center"><span class="px-2 py-0.5 rounded-md text-[10px] font-black shadow-sm ${colBadgeClass}">KOL ${r.kol}</span></td>
                <td data-label="Plafond" class="p-3 text-right font-mono text-[10px] text-slate-400 hidden lg:table-cell">${formatRupiah(r.plafond || 0)}</td>
                <td data-label="Baki Debet" class="p-3 text-right font-mono text-xs font-black text-slate-700 dark:text-slate-200">${formatRupiah(r.os)}</td>
                <td data-label="Tgk" class="p-3 text-right">
                    <div class="font-mono text-xs font-black text-red-600 dark:text-red-400">${formatRupiah(r.tgk || 0)}</div>
                    ${r.tgk > 0 ? `<div class="text-[10px] text-red-400 font-bold uppercase tracking-tighter mt-0.5">Arrears</div>` : ''}
                </td>
            `;
            frag.appendChild(tr);
        }

        rendered = end;
        if (rendered < rows.length) {
            const rem = rows.length - rendered;
            const nextCount = Math.min(PAGE_SIZE, rem);
            const moreTr = document.createElement('tr');
            moreTr.className = 'dak-loadmore-row';
            moreTr.innerHTML = `<td colspan="7" class="p-3 text-center bg-slate-50/70 dark:bg-slate-800/50">
                <button type="button" class="dak-loadmore-btn inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-all">
                    <i class="fas fa-angles-down text-[10px]"></i> Tampilkan ${nextCount} Berikutnya (Sisa ${rem} Debitur)
                </button>
            </td>`;
            moreTr.querySelector('button').addEventListener('click', appendBatch);
            frag.appendChild(moreTr);
        }
        tbody.appendChild(frag);
    }

    appendBatch();
}

// --- 4. RENDER SIM TABLE WRAPPER (UTK KOMPATIBILITAS) ---
function renderSimTable(type) {
    // Fungsi ini dipanggil renderGenericPage, tapi logika rendering sudah kita pindah ke renderSimTableHTML
    // Kita panggil updateSimStats untuk mereset header angka saja
    updateSimStats(type);
}



   // =================================================================
    // 1. RENDER GENERIC PAGE (PENGENDALI HALAMAN MENU)
    // =================================================================
    function renderGenericPage(res, type) { 
        if(el('loader')) el('loader').style.display='none';
        
        // --- 1. SAFE ASSIGNMENT (Mencegah Error Null saat Pindah Tab Cepat) ---
        app.state = app.state || {};
        app.state.data = app.state.data || {};
        
        // A. Tentukan Variabel State
        let dataVar = type === 'KUR' ? 'kur' : (type === 'Kons' ? 'kons' : (type === 'Prod' ? 'prod' : 'allnpl'));
        let allRows = res.npl_list || []; // Data dari Backend (Top Risk/KKR)
        
        // B. Filter Data Sesuai Menu (Agar tidak tercampur)
        let filteredRows = [];
        if (type === 'ALL') {
            filteredRows = allRows;
        } else {
            // Filter berdasarkan Tags yang dikirim Backend
            filteredRows = allRows.filter(r => r.tags && r.tags.includes(type));
        }

        // C. Simpan ke State Global
        s[dataVar] = res.curr;
        s[dataVar].rows = filteredRows; 
        s.data.npl_list = allRows;
        s['sim'+type] = { heal:[], crash:[] }; // Reset simulasi saat ganti menu
        
        const c = res.curr || {}; 
        const d = res.diff || {};

        // D. Update Kartu Atas (Manual Mapping agar Akurat)
        if(type === 'KUR') { 
            // Kartu 1: KUR Mikro (Data OS)
            updateCard('k_mikro', c.mikro_os, d.sub1, d.prev_sub1, false); 
            
            // Kartu 2: KUR Kecil (Data OS)
            updateCard('k_kecil', c.kecil_os, d.sub2, d.prev_sub2, false);
            
            // Kartu 3: Total NPL KUR
            updateCard('k_kur_npl', c.kur_npl, d.kur_npl, d.prev_kur_npl, true);
            
            // Kartu 4: Total KKR KUR
            updateCard('k_kur_kkr', c.kur_kkr, d.kur_kkr, d.prev_kur_kkr, true);
            if (window.dakNoa) { dakNoa('k_mikro', c.mikro_noa); dakNoa('k_kecil', c.kecil_noa); dakNoa('k_kur_npl', c.kur_npl_noa); dakNoa('k_kur_kkr', c.kur_kkr_noa); }
        } 
        else if(type === 'ALL') { 
            updateCard('k_all_tot', c.total_os, d.os, d.prev_os, false); 
            updateCard('k_all_npl', c.npl_os, d.npl_os, d.prev_npl, true);
            updateCard('k_all_kkr', c.kkr_os, d.kkr, d.prev_kkr, true);
            if (window.dakNoa) { dakNoa('k_all_tot', c.noa); dakNoa('k_all_npl', c.npl_noa); dakNoa('k_all_kkr', c.kkr_noa); }
        } 
        else if(type === 'Kons') {
            updateCard('k_kons_tot', c.cons_os, d.cons_os, d.prev_cons, false); 
            updateCard('k_kons_npl', c.cons_npl, d.cons_npl, d.prev_cons_npl, true);
            updateCard('k_kons_kkr', c.cons_kkr, d.cons_kkr, d.prev_cons_kkr, true);
            if (window.dakNoa) { dakNoa('k_kons_tot', c.cons_noa); dakNoa('k_kons_npl', c.cons_npl_noa); dakNoa('k_kons_kkr', c.cons_kkr_noa); }
        }
        else if(type === 'Prod') {
            updateCard('k_prod_tot', c.prod_os, d.prod_os, d.prev_prod, false); 
            updateCard('k_prod_npl', c.prod_npl, d.prod_npl, d.prev_prod_npl, true);
            updateCard('k_prod_kkr', c.prod_kkr, d.prod_kkr, d.prev_prod_kkr, true);
            if (window.dakNoa) { dakNoa('k_prod_tot', c.prod_noa); dakNoa('k_prod_npl', c.prod_npl_noa); dakNoa('k_prod_kkr', c.prod_kkr_noa); }
        }

        // E. Update Ratio Header
        let num = 0, den = 1;
        if(type === 'ALL') { num = c.npl_os || 0; den = c.total_os || 1; }
        else if(type === 'Kons') { num = c.cons_npl || 0; den = c.cons_os || 1; }
        else if(type === 'Prod') { num = c.prod_npl || 0; den = c.prod_os || 1; } // Perbaikan: Ganti '4S' menjadi 'Prod'
        else if(type === 'KUR') { num = c.kur_npl || 0; den = c.kur_os || 1; }
        
        let r = den > 0 ? (num / den) * 100 : 0; 
        safeTxt('k_npl_rat_' + type, r.toFixed(2) + "%");

        // F. Update Statistik Simulasi Awal
        if (typeof updateSimStats === 'function') updateSimStats(type); 
        
        // G. Render Chart Sektor
        if(res.chart_sector && typeof renderChart === 'function') {
            renderChart('chSec_'+type, 'doughnut', res.chart_sector.labels, res.chart_sector.data, 'Sektor NPL');
        }
        
        // H. Render Tabel (Split NPL & KKR)
        let tableNpl = filteredRows.filter(r => r.kol >= 3);
        let tableKkr = filteredRows.filter(r => r.kol === 2);
        
        if (typeof renderSimTableHTML === 'function') {
            renderSimTableHTML('tbl'+type+'Npl', tableNpl, type, true, 'NPL'); 
            renderSimTableHTML('tbl'+type+'Kkr', tableKkr, type, true, 'KKR'); 
        }
        if (window.dakNplCharts && typeof window.dakNplCharts.setData === 'function') {
            window.dakNplCharts.setData(type, {
                nplRows: tableNpl,
                kkrRows: tableKkr,
                totalOs: den,
                nplOs: num,
                kkrOs: tableKkr.reduce((acc, x) => acc + (Number(x.os) || 0), 0),
                ratio: r
            });
        }

        // --- 2. BUKA KUNCI MENU (Debounce Navigasi) ---
        if (typeof unlockMenu === 'function') unlockMenu();
    }
    

    // =================================================================
    // 2. TOGGLE SIMULATION (LOGIKA KLIK CHECKLIST)
    // =================================================================
    // --- UPDATE: TOGGLE SIM (UNIQUE TARGETING) ---
    function toggleSim(type, idx, nominal, kol, suffix) {
        let simKey = 'sim' + type; 
        if (!s[simKey]) s[simKey] = { heal: [], crash: [] };
        if (!s[simKey].heal) s[simKey].heal = [];
        if (!s[simKey].crash) s[simKey].crash = [];

        let state = s[simKey];
        
        // FIX: Cari elemen berdasarkan ID Unik (dengan suffix)
        let rowEl = el(`row_${type}_${suffix}_${idx}`); 
        let chkEl = el(`chk_${type}_${suffix}_${idx}`);

        // TENTUKAN MODE: NPL (Heal) atau KKR (Crash)
        let isNpl = kol >= 3;
        let targetArray = isNpl ? state.heal : state.crash;

        let pos = targetArray.indexOf(nominal);

        if (pos === -1) {
            // BELUM ADA -> MASUKKAN KE LIST
            targetArray.push(nominal);
            
            // VISUAL
            if(rowEl) {
                if (isNpl) {
                    // NPL Dilunasi -> Hijau & Coret
                    rowEl.classList.add('bg-green-50', 'dark:bg-green-900/20');
                    let namaEl = rowEl.querySelector('td:nth-child(2)');
                    if(namaEl) namaEl.classList.add('line-through', 'text-green-600', 'opacity-50');
                } else {
                    // KKR Jatuh ke NPL -> Merah & Bold (Alert)
                    rowEl.classList.add('bg-red-50', 'dark:bg-red-900/20');
                    let namaEl = rowEl.querySelector('td:nth-child(2)');
                    if(namaEl) namaEl.classList.add('text-red-600', 'font-bold');
                }
            }
            if(chkEl) chkEl.checked = true;
            
        } else {
            // SUDAH ADA -> BATALKAN
            targetArray.splice(pos, 1);
            
            // VISUAL RESET
            if(rowEl) {
                rowEl.classList.remove('bg-green-50', 'dark:bg-green-900/20', 'bg-red-50', 'dark:bg-red-900/20');
                let namaEl = rowEl.querySelector('td:nth-child(2)');
                if(namaEl) namaEl.classList.remove('line-through', 'text-green-600', 'opacity-50', 'text-red-600', 'font-bold');
            }
            if(chkEl) chkEl.checked = false;
        }

        updateSimStats(type);
    }


    // =================================================================
    // 3. FUNGSI PENDUKUNG (WAJIB ADA)
    // =================================================================
    
    // --- UPDATE: HITUNG STATISTIK SIMULASI (SUPPORT PRODUKTIF) ---
    window.dakUpdateSimStats = updateSimStats;
    function updateSimStats(type) {
        // 1. Tentukan Variabel Data Dasar (Base)
        // Tambahkan 'prod' ke dalam logika pemilihan variabel
        let dataVar = type==='KUR' ? 'kur' : (type==='Kons' ? 'kons' : (type==='Prod' ? 'prod' : 'allnpl'));
        
        let base = s[dataVar]; 
        if(!base) return;

        // 2. Ambil Angka Real (OS & NPL Awal)
        let realOs = 0, realNpl = 0;
        
        if(type === 'ALL') { 
            realOs = base.total_os; realNpl = base.npl_os; 
        } 
        else if(type === 'KUR') { 
            realOs = base.kur_os; realNpl = base.kur_npl; 
        } 
        else if(type === 'Kons') { 
            realOs = base.cons_os; realNpl = base.cons_npl; 
        } 
        else if(type === 'Prod') { // <--- PERBAIKAN DI SINI (LOGIKA BARU)
            realOs = base.prod_os; realNpl = base.prod_npl; 
        }
        else if(type === '4S') { // Jaga-jaga jika masih ada sisa 4S
            realOs = base.fours_os; realNpl = base.fours_npl; 
        }

        // 3. Hitung Total Simulasi (Heal, Crash KKR, & Simulasi Debitur KOL 1 v1615)
        let sim = s['sim'+type] || { heal:[], crash:[] };
        let totalHeal = (sim.heal || []).reduce((a,b)=>a+b, 0);   // Pelunasan NPL
        let k1 = (window.dakKol1Sim && typeof window.dakKol1Sim.getTotals === 'function')
            ? window.dakKol1Sim.getTotals(type)
            : { crash: 0, payoff: 0, count: 0 };
        let totalCrash = (sim.crash || []).reduce((a,b)=>a+b, 0) + (k1.crash || 0); // Downgrade KKR + KOL 1
        let totalPayoffK1 = k1.payoff || 0; // Pelunasan / Take Over KOL 1 (mengurangi pembagi OS)

        // 4. Hitung Proyeksi Baru
        let newNpl = realNpl - totalHeal + totalCrash; 
        if(newNpl < 0) newNpl = 0;

        // Gabungkan efek Slider Pertumbuhan OS dengan Checkbox Debitur & KOL 1 (v1615 Unified Sim)
        let slKey = type === 'Kons' ? 'KONS' : (type === 'Prod' ? 'PROD' : type);
        let slEl = document.getElementById('slide_os_' + slKey);
        let slPct = slEl ? (parseInt(slEl.value, 10) || 0) : 0;
        let sliderDeltaOs = realOs * (slPct / 100);
        let newOs = Math.max(0, (realOs - totalHeal - totalPayoffK1) + sliderDeltaOs);
        
        let newRatio = newOs > 0 ? (newNpl / newOs) * 100 : 0;
        let oldRatio = realOs > 0 ? (realNpl / realOs) * 100 : 0;
        let diff = newRatio - oldRatio;

        // 5. Update UI Header
        let ratioEl = el('k_npl_rat_' + type);
        if(ratioEl) {
            ratioEl.innerText = newRatio.toFixed(2) + "%";
            // Warna: Hijau jika Turun, Merah jika Naik
            ratioEl.className = diff < 0 ? "text-3xl font-bold text-green-300 transition-all" : (diff > 0 ? "text-3xl font-bold text-red-300 transition-all" : "text-3xl font-bold text-white transition-all");
        }

        let resEl = el('ks_res_' + type);
        if(resEl) {
            let icon = diff > 0 ? "🔺" : (diff < 0 ? "▼" : "-");
            let textCol = diff > 0 ? "text-red-200" : (diff < 0 ? "text-green-200" : "text-white");
            resEl.innerText = `${icon} ${Math.abs(diff).toFixed(2)}% dari posisi awal`;
            // Trik CSS: Ubah warna text parent agar icon ikut berwarna
            resEl.className = `text-xs mt-1 ${textCol}`;
        }

        let healEl = el('ks_heal_' + type); 
        if(healEl) healEl.innerText = formatRupiah(totalHeal);
        
        let crashEl = el('ks_crash_' + type); 
        if(crashEl) crashEl.innerText = formatRupiah(totalCrash);
        const clrN = document.getElementById('dakClrSim_' + type + '_NPL');
        if (clrN) { clrN.hidden = !(sim.heal && sim.heal.length); clrN.innerHTML = '<i class="fas fa-xmark"></i> ' + (sim.heal ? sim.heal.length : 0); }
        const clrK = document.getElementById('dakClrSim_' + type + '_KKR');
        if (clrK) { clrK.hidden = !(sim.crash && sim.crash.length); clrK.innerHTML = '<i class="fas fa-xmark"></i> ' + (sim.crash ? sim.crash.length : 0); }
        if (window.dakNplCharts && typeof window.dakNplCharts.updateSim === 'function') {
            window.dakNplCharts.updateSim(type, {
                oldRatio: oldRatio,
                newRatio: newRatio,
                realNpl: realNpl,
                newNpl: newNpl,
                totalHeal: totalHeal,
                totalCrash: totalCrash,
                realOs: realOs,
                newOs: newOs,
                diff: diff
            });
        }
    }



  function togSimSpecific(type, t, i) { 
    // 1. Pastikan objek sim tersedia untuk menghindari error 'cannot read property'
    let simKey = 'sim' + type;
    if (!s[simKey]) {
        s[simKey] = { heal: [], crash: [] };
    }

    let k = t ? 'crash' : 'heal';
    let arr = s[simKey][k]; 

    // 2. Logika Toggle (Tambah jika tidak ada, hapus jika ada)
    if (arr.includes(i)) {
        arr = arr.filter(x => x !== i);
    } else {
        arr.push(i);
    }

    // 3. Simpan kembali dan update tampilan
    s[simKey][k] = arr; 
    
    // Pastikan fungsi render tersedia sebelum dipanggil
    if (typeof renderSimTable === 'function') {
        renderSimTable(type); 
    }
}

  function renderWatchlist(res) {
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';
    
    var container = document.getElementById('view-watchlist');
    var fmtIDR = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);
    
    // Header dengan Background Mesh & Animasi Shield
    var html = `
    <div class="space-y-6 p-4 md:p-6 bg-slate-50 dark:bg-slate-950 min-h-screen">
        <div class="bg-slate-900 text-white p-6 rounded-[2rem] shadow-2xl border border-white/5 relative overflow-hidden animate-slide-down">
            <div class="absolute top-0 right-0 p-8 opacity-10 animate-pulse">
                <i class="fas fa-shield-virus text-8xl"></i>
            </div>
            <div class="relative z-10">
                <h3 class="text-xl sm:text-2xl font-black italic tracking-tighter flex items-center gap-3 text-slate-900 dark:text-white">
                    <span class="w-2 h-7 bg-amber-500 rounded-full shrink-0"></span>
                    EARLY WARNING SYSTEM
                </h3>
                <p class="text-slate-500 dark:text-slate-400 text-[11px] mt-1.5 font-semibold uppercase tracking-[0.16em]">Portfolio Risk Intelligence Platform</p>
            </div>
        </div>
        
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" id="watchlist-grid">`;

    // Render Cards dengan Delay Dinamis
    res.forEach((r, idx) => {
        var riskLevel = r.score >= 70 ? 'CRITICAL' : (r.score >= 40 ? 'WARNING' : 'STABLE');
        
        // Pemilihan warna premium
        var theme = {
            CRITICAL: { bg: 'bg-red-50 dark:bg-red-950/20', border: 'border-red-200 dark:border-red-800', text: 'text-red-600', badge: 'bg-red-600', shadow: 'shadow-red-500/20' },
            WARNING: { bg: 'bg-orange-50 dark:bg-orange-950/20', border: 'border-orange-200 dark:border-orange-800', text: 'text-orange-600', badge: 'bg-orange-600', shadow: 'shadow-orange-500/20' },
            STABLE: { bg: 'bg-yellow-50 dark:bg-yellow-950/20', border: 'border-yellow-200 dark:border-yellow-800', text: 'text-yellow-600', badge: 'bg-yellow-600', shadow: 'shadow-yellow-500/20' }
        }[riskLevel];

        html += `
        <div class="opacity-0 transform translate-y-8 transition-all duration-700 ease-out watchlist-card" 
             style="transition-delay: ${Math.min(idx * 25, 300)}ms">
            <div class="rounded-[1.5rem] border ${theme.border} ${theme.bg} p-5 shadow-xl ${theme.shadow} hover:scale-[1.03] transition-transform relative overflow-hidden group">
                
                <div class="absolute top-0 right-0 ${theme.badge} text-white text-[10px] font-black px-4 py-1.5 rounded-bl-2xl shadow-lg z-10 tracking-widest">
                    ${riskLevel}
                </div>

                <div class="flex flex-col gap-4 mt-2">
                    <div class="flex items-center gap-4">
                        <div class="w-12 h-12 rounded-2xl bg-white dark:bg-slate-900 flex items-center justify-center shadow-inner border border-black/5">
                            <i class="fas fa-user-shield ${theme.text} text-xl group-hover:rotate-12 transition-transform"></i>
                        </div>
                        <div class="flex-1">
                            <div class="font-black text-slate-800 dark:text-white text-base leading-tight cursor-pointer hover:text-brand-600 transition-colors" 
                                 onclick="app.fetchDetail('${r.loan}')">
                                ${r.nama}
                            </div>
                            <div class="text-[10px] text-slate-400 font-bold font-mono mt-1 tracking-tighter">${r.loan}</div>
                        </div>
                    </div>
                    
                    <div class="space-y-2">
                        <div class="text-[10px] font-black text-slate-400 uppercase tracking-widest flex justify-between">
                            <span>Risk Score Analysis</span>
                            <span class="${theme.text}">${r.score}%</span>
                        </div>
                        <div class="w-full h-1.5 bg-white dark:bg-slate-900 rounded-full overflow-hidden flex shadow-inner">
                            <div class="${theme.badge} h-full transition-all duration-1000 ease-out" style="width: 0%" data-width="${r.score}%"></div>
                        </div>
                    </div>

                    <div class="bg-white/50 dark:bg-slate-900/50 rounded-xl p-3 border border-black/5">
                        <div class="text-[10px] font-black text-slate-400 uppercase mb-2">Primary Triggers</div>
                        <div class="flex flex-wrap gap-1.5">
                            ${r.reasons.map(reason => 
                                `<span class="bg-white dark:bg-slate-800 px-2 py-0.5 rounded-md border border-black/5 text-[10px] font-bold text-slate-600 dark:text-slate-400 flex items-center gap-1">
                                    <div class="w-1 h-1 rounded-full ${theme.badge}"></div> ${reason}
                                </span>`
                            ).join('')}
                        </div>
                    </div>
                    
                    <div class="pt-2 flex justify-between items-end border-t border-black/5">
                        <div>
                            <div class="text-[10px] font-bold text-slate-400 uppercase">Exposure</div>
                            <div class="font-black font-mono text-slate-800 dark:text-white text-sm">${fmtIDR(r.os)}</div>
                        </div>
                        <button onclick="app.fetchDetail('${r.loan}')" class="p-2 rounded-lg bg-white dark:bg-slate-800 text-slate-400 hover:text-brand-600 shadow-sm border border-black/5 transition-colors">
                            <i class="fas fa-chevron-right text-xs"></i>
                        </button>
                    </div>
                </div>
            </div>
        </div>`;
    });

    html += `</div></div>`;
    container.innerHTML = html;

    // Trigger Animasi Flow
    setTimeout(() => {
        document.querySelectorAll('.watchlist-card').forEach(card => {
            card.classList.remove('opacity-0', 'translate-y-8');
        });
        // Animasi progress bar
        document.querySelectorAll('[data-width]').forEach(bar => {
            bar.style.width = bar.getAttribute('data-width');
        });
    }, 100);
      unlockMenu();
}


 function renderCollectionPage(res) {
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';
    
    var container = document.getElementById('view-collection');
    var fmtIDR = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);
    
    // Ambil nilai lama untuk animasi counter smooth
    const oldEarly = clean(document.getElementById('coll_stat_early')?.innerText) || 0;
    const oldMid = clean(document.getElementById('coll_stat_mid')?.innerText) || 0;
    const oldHard = clean(document.getElementById('coll_stat_hard')?.innerText) || 0;

    // Header Stats dengan ID untuk Animasi
    var html = `
    <div class="flex flex-col h-full bg-slate-50 dark:bg-slate-900">
        <div class="bk-filterbar" role="group" aria-label="Saring menurut tahap penagihan">
            <button type="button" class="bk-filter is-all is-on" data-bucket="ALL" onclick="dakCollFilter('ALL')"><span>Semua</span><b>${res.stats.early + res.stats.mid + res.stats.hard}</b></button>
            <button type="button" class="bk-filter" data-bucket="EARLY" onclick="dakCollFilter('EARLY')"><span><i class="bk-kolchip bk-kol-2"></i>Early · Kol 2</span><b id="coll_stat_early">${res.stats.early}</b></button>
            <button type="button" class="bk-filter" data-bucket="MID" onclick="dakCollFilter('MID')"><span><i class="bk-kolchip bk-kol-3"></i>Mid · Kol 3</span><b id="coll_stat_mid">${res.stats.mid}</b></button>
            <button type="button" class="bk-filter" data-bucket="HARD" onclick="dakCollFilter('HARD')"><span><i class="bk-kolchip bk-kol-5"></i>Hard · Kol 4-5</span><b id="coll_stat_hard">${res.stats.hard}</b></button>
        </div>
        <div class="bk-coll-search-wrap">
            <div class="bk-coll-search">
                <i class="fas fa-magnifying-glass" aria-hidden="true"></i>
                <input type="search" id="dak-coll-q" placeholder="Cari nama debitur, No. PK, atau unit…" oninput="if(window.dakCollSearch) window.dakCollSearch(this.value)" autocomplete="off" aria-label="Cari debitur penagihan">
                <button type="button" id="dak-coll-clear" class="bk-coll-clear" hidden aria-label="Hapus pencarian" onclick="var i=document.getElementById('dak-coll-q');if(i){i.value='';i.focus();}if(window.dakCollSearch)window.dakCollSearch('');">×</button>
            </div>
        </div>

        <div class="flex-1 overflow-y-auto p-3 md:p-4 custom-scrollbar bk-clist" id="collection_list_wrapper">`;

    if(res.list.length === 0) {
        html += `
        <div class="flex flex-col items-center justify-center p-20 text-slate-400 animate-fade-in">
            <div class="w-20 h-20 bg-emerald-50 dark:bg-emerald-900/20 rounded-full flex items-center justify-center mb-4">
                <i class="fas fa-check-double text-3xl text-emerald-500"></i>
            </div>
            <p class="font-bold text-slate-600 dark:text-slate-300">Target Tercapai!</p>
            <p class="text-xs italic text-center">Tidak ada tunggakan yang perlu ditangani.</p>
        </div>`;
    } else {
        res.list.forEach((r, idx) => {
            var barColor = r.bucket === 'EARLY' ? 'bg-yellow-400' : (r.bucket === 'MID' ? 'bg-orange-500' : 'bg-red-600');
            var namaSafe = r.nama.replace(/'/g, "");
            var tglJtSafe = r.tgl_jt || '-';
            var hp = r.hp || '';
            var isHpAda = hp.length > 5;

            var btnClass = isHpAda 
                ? "bg-green-600 hover:bg-green-700 text-white shadow-lg shadow-green-500/20" 
                : "bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400";
            
            var btnIcon = isHpAda ? "fa-whatsapp" : "fa-copy";
            var btnText = isHpAda ? "TAGIH" : "COPY";

            var kolN = Number(r.kol) || 0;
            html += `
            <div class="bk-crow" data-bucket="${r.bucket}">
                <span class="bk-crow-bar bk-bucket-${r.bucket}"></span>
                <div class="bk-crow-main">
                    <div class="bk-crow-name" tabindex="0" onclick="window.app.fetchDetail('${r.loan}')" onkeydown="if(event.key==='Enter'){window.app.fetchDetail('${r.loan}')}">${r.nama}</div>
                    <div class="bk-sub"><span class="bk-kol bk-kol-${kolN}">Kol ${r.kol}</span> PK: ${r.pk || '-'} · JT: ${tglJtSafe}</div>
                </div>
                <div class="bk-crow-amt">
                    <div class="bk-crow-tgk">${fmtIDR(r.tgk)}</div>
                    <div class="bk-sub">Tunggakan · OS ${fmtIDR(r.os)}</div>
                </div>
                <button onclick="window.app.actionWA('${namaSafe}', '${hp}', '${r.pk}', ${r.tgk}, ${r.os}, '${tglJtSafe}')" class="bk-crow-act ${isHpAda ? 'is-wa' : ''}" type="button">
                    <i class="fab ${btnIcon}"></i> ${isHpAda ? 'Tagih' : 'Salin'}
                </button>
            </div>`;
        });
    }

    html += `</div></div>`;
    container.innerHTML = html;

    // --- EKSEKUSI ANIMASI ---
    // 1. Jalankan Counter Header
    animateValue('coll_stat_early', oldEarly, res.stats.early, 800, false);
    animateValue('coll_stat_mid', oldMid, res.stats.mid, 800, false);
    animateValue('coll_stat_hard', oldHard, res.stats.hard, 800, false);

    // 2. Munculkan kartu satu per satu (Stagger effect)
    setTimeout(() => {
        document.querySelectorAll('.item-coll-card').forEach(card => {
            card.classList.remove('opacity-0', 'translate-y-4');
        });
    }, 100);
     unlockMenu();
}


// =================================================================
// FUNGSI WA PINTAR (AUTO COPY & CHECK HP)
// =================================================================
// Ganti baris ini:
// function actionWA(nama, hp, pk, tgk, os, tgl) { ... }

// Menjadi ini:
window.actionWA = function(nama, hp, pk, tgk, os, tgl) {
    // 1. SIAPKAN FORMAT PESAN
    var fmt = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);
    var nominal = tgk > 0 ? fmt(tgk) : fmt(os); 
    var jenisTagihan = tgk > 0 ? "tunggakan" : "kewajiban";
    
    var textMsg = `Yth. Bapak/Ibu ${nama},\n\n` +
                  `Mengingatkan kembali perihal ${jenisTagihan} kredit No. PK ${pk} ` +
                  `sebesar *${nominal}* yang jatuh tempo pada tanggal ${tgl}.\n\n` +
                  `Mohon kesediaannya untuk segera melakukan pembayaran.\n` +
                  `Abaikan pesan ini jika sudah membayar.\n\n` +
                  `Terima kasih,\nBankaltimtara`;

    // 2. AUTO COPY KE CLIPBOARD
    var tempInput = document.createElement("textarea");
    tempInput.value = textMsg;
    document.body.appendChild(tempInput);
    tempInput.select();
    try {
        document.execCommand("copy");
    } catch (e) {
        console.error("Gagal copy", e);
    }
    document.body.removeChild(tempInput);

    // 3. CEK NOMOR HP & EKSEKUSI
    var cleanHp = String(hp || '').replace(/[^0-9]/g, '');
    if (cleanHp.startsWith('0')) cleanHp = '62' + cleanHp.substring(1);

    if (cleanHp.length > 5) {
        var url = `https://wa.me/${cleanHp}?text=${encodeURIComponent(textMsg)}`;
        window.open(url, '_blank');
    } else {
        // Pastikan fungsi showToast juga bersifat global (window.showToast)
        if (window.showToast) {
            window.showToast("Nomor HP Kosong! Teks tagihan sudah disalin.", "warning");
        } else {
            dakToastAlert("Nomor HP Kosong! Teks tagihan sudah disalin ke clipboard.");
        }
    }
}





// =================================================================
// DAKOPEN V117 — UNIFIED MODERN DIALOG SYSTEM
// =================================================================
;(function installDakDialogSystem(){
  if (window.__dakDialogSystemV117) return;
  window.__dakDialogSystemV117 = true;
  let activeDialog = null;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function closeDialog(value){
    if (!activeDialog) return;
    const d=activeDialog; activeDialog=null;
    document.removeEventListener('keydown',d.keyHandler);
    d.wrap.classList.add('dak-dialog-leave');
    setTimeout(()=>{if(d.wrap.parentNode)d.wrap.remove();},150);
    d.resolve(value);
  }
  function openDialog(opts){
    return new Promise(resolve=>{
      if(activeDialog) closeDialog(opts.type==='confirm'?false:null);
      const wrap=document.createElement('div');
      wrap.className='dak-dialog-backdrop';
      wrap.innerHTML=`<section class="dak-dialog-card" role="dialog" aria-modal="true" aria-labelledby="dak-dialog-title">
        <div class="dak-dialog-head"><span class="dak-dialog-icon ${esc(opts.kind||'info')}"><i class="fas ${opts.icon||'fa-circle-info'}"></i></span><button type="button" class="dak-dialog-x" aria-label="Tutup"><i class="fas fa-times"></i></button></div>
        <h3 id="dak-dialog-title">${esc(opts.title||'Informasi')}</h3><p class="dak-dialog-message">${esc(opts.message||'')}</p>
        ${opts.type==='prompt'?`<input class="dak-dialog-input" type="${opts.inputType==='number'?'number':'text'}" aria-label="${esc(opts.placeholder||'Masukkan nilai')}" placeholder="${esc(opts.placeholder||'Masukkan nilai')}" value="${esc(opts.value??'')}">`:''}
        <div class="dak-dialog-actions">${opts.type==='confirm'||opts.type==='prompt'?'<button type="button" class="dak-dialog-cancel">Batal</button>':''}<button type="button" class="dak-dialog-ok">${esc(opts.okText||'Mengerti')}</button></div></section>`;
      let overlayRoot=document.getElementById('dak-overlay-root');
      if(!overlayRoot){overlayRoot=document.createElement('div');overlayRoot.id='dak-overlay-root';document.body.appendChild(overlayRoot);}
      overlayRoot.appendChild(wrap);
      const ok=wrap.querySelector('.dak-dialog-ok'), cancel=wrap.querySelector('.dak-dialog-cancel'), input=wrap.querySelector('.dak-dialog-input');
      const keyHandler=e=>{if(e.key==='Escape'){e.preventDefault();closeDialog(opts.type==='confirm'?false:null);}if(e.key==='Enter'&&opts.type==='prompt'&&document.activeElement===input){e.preventDefault();closeDialog(input.value);}};
      activeDialog={wrap,resolve,keyHandler}; document.addEventListener('keydown',keyHandler);
      wrap.addEventListener('click',e=>{if(e.target===wrap)closeDialog(opts.type==='confirm'?false:null);});
      wrap.querySelector('.dak-dialog-x').onclick=()=>closeDialog(opts.type==='confirm'?false:null);
      if(cancel)cancel.onclick=()=>closeDialog(opts.type==='confirm'?false:null);
      ok.onclick=()=>closeDialog(opts.type==='prompt'?input.value:true);
      requestAnimationFrame(()=>{wrap.classList.add('dak-dialog-visible');if(input){input.focus();input.select();}else ok.focus();});
    });
  }
  window.dakDialog=(message,options={})=>openDialog({type:'alert',message,...options});
  window.dakConfirm=(message,options={})=>openDialog({type:'confirm',message,title:'Konfirmasi tindakan',okText:'Ya, lanjutkan',kind:'warning',icon:'fa-triangle-exclamation',...options});
  window.dakPrompt=(message,value='',options={})=>openDialog({type:'prompt',message,value,title:'Masukkan informasi',okText:'Simpan',kind:'info',icon:'fa-pen-to-square',...options});
  window.alert=(message)=>{window.dakDialog(message,{title:'Informasi',okText:'Mengerti'});};
})();
// =================================================================
// FUNGSI NOTIFIKASI (TOAST) - VERSI SAFE
// =================================================================
function showToast(msg, type) {
    if (!document.body) return;
    var kind = ['success','warning','error','info'].indexOf(String(type || '').toLowerCase()) >= 0 ? String(type).toLowerCase() : 'info';
    var stack = document.querySelector('.dak-toast-stack');
    if (!stack) {
        stack = document.createElement('div');
        stack.className = 'dak-toast-stack';
        stack.setAttribute('aria-live', 'polite');
        stack.setAttribute('aria-relevant', 'additions text');
        document.body.appendChild(stack);
    }
    var toast = document.createElement('div');
    toast.className = 'dak-toast';
    toast.dataset.type = kind;
    toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    var icon = document.createElement('span');
    icon.className = 'dak-toast-icon';
    var iconEl = document.createElement('i');
    iconEl.className = 'fas ' + ({success:'fa-check',warning:'fa-exclamation-triangle',error:'fa-times',info:'fa-info'}[kind] || 'fa-info');
    iconEl.setAttribute('aria-hidden','true');
    icon.appendChild(iconEl);
    var message = document.createElement('span');
    message.className = 'dak-toast-message';
    message.textContent = String(msg == null ? '' : msg);
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'dak-toast-close';
    close.setAttribute('aria-label','Tutup notifikasi');
    close.innerHTML = '<i class="fas fa-times" aria-hidden="true"></i>';
    toast.appendChild(icon); toast.appendChild(message); toast.appendChild(close); stack.appendChild(toast);
    var removed = false;
    function removeToast(){ if (removed) return; removed = true; if (toast.parentNode) toast.parentNode.removeChild(toast); if (stack && !stack.children.length && stack.parentNode) stack.parentNode.removeChild(stack); }
    close.addEventListener('click', removeToast);
    window.setTimeout(removeToast, kind === 'error' ? 6000 : 3800);
}

window.showToast = showToast;
function dakToastAlert(msg, explicitType) {
    var text = String(msg == null ? '' : msg).replace(/\s*\n+\s*/g, ' — ').trim();
    var type = explicitType;
    if (!type) {
        var low = text.toLowerCase();
        if (/(gagal|error|terputus|salah|tidak valid)/.test(low)) type = 'error';
        else if (/(sukses|berhasil|tersalin|diperbarui|ditambahkan)/.test(low)) type = 'success';
        else if (/(kosong|harap|pilih|centang|belum|tidak|lengkapi|parsial|⚠️)/.test(low)) type = 'warning';
        else type = 'info';
    }
    showToast(text, type);
}







function renderEmptyState() {
    return `
    <div class="flex flex-col items-center justify-center h-64 text-slate-400">
        <div class="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mb-3">
            <i class="fas fa-check-circle text-3xl text-slate-300"></i>
        </div>
        <p class="text-sm font-medium">Tidak ada daftar tagihan.</p>
        <p class="text-xs">Semua kredit lancar atau belum ada data.</p>
    </div>`;
}



  // =================================================================
// MENU CKPN FORECAST (MASTERPIECE UI)
// =================================================================
function renderCKPNPage(res) {
    window.__dakLastCKPN = res;
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';
    
    var container = document.getElementById('view-ckpn');
    if(!container) return;

    // 1. HITUNG METRICS TAMBAHAN
    var buckets = res.buckets || [];
    var totalCKPN = buckets.reduce((a,b) => a + b.prov, 0);
    var totalOS = buckets.reduce((a,b) => a + b.os, 0);
    var coverageRatio = totalOS > 0 ? (totalCKPN / totalOS) * 100 : 0;
    var topBucket = buckets.reduce((prev, current) => (prev.prov > current.prov) ? prev : current, {k:0, prov:0});

    // Ambil nilai lama untuk animasi counter
    const oldTotal = clean(document.getElementById('ckpn_total_val')?.innerText) || 0;

    var fmt = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);

    var html = `
    <div class="flex flex-col h-full bg-slate-50 dark:bg-slate-900 p-4 gap-4 animate-fade-in">
        
        <div class="bg-gradient-to-br from-teal-600 via-teal-800 to-emerald-900 rounded-[2rem] p-8 text-white shadow-2xl relative overflow-hidden shrink-0 border border-white/10">
            <div class="absolute -right-10 -bottom-10 opacity-10 transform rotate-12">
                <i class="fas fa-shield-alt text-[15rem]"></i>
            </div>
            
            <div class="relative z-10 flex flex-col md:flex-row justify-between items-center gap-6">
                <div class="text-center md:text-left">
                    <div class="text-teal-200 text-[10px] font-black uppercase tracking-[0.3em] mb-2">Estimated Reserve Requirement</div>
                    <div id="ckpn_total_val" class="text-4xl md:text-5xl font-black font-mono tracking-tighter text-white drop-shadow-lg">
                        ${fmt(totalCKPN)}
                    </div>
                    <div class="mt-4 flex flex-wrap justify-center md:justify-start gap-3">
                        <span class="bg-white/10 backdrop-blur-md px-3 py-1 rounded-full text-[10px] font-bold border border-white/20 flex items-center gap-2">
                            <i class="fas fa-chart-line text-emerald-300"></i> Coverage: ${coverageRatio.toFixed(2)}%
                        </span>
                        <span class="bg-black/20 backdrop-blur-md px-3 py-1 rounded-full text-[10px] font-medium border border-white/5">
                            Total Portfolio: ${fmt(totalOS)}
                        </span>
                    </div>
                </div>

                <div class="bg-white/10 backdrop-blur-xl rounded-3xl p-5 border border-white/10 w-full md:w-56 transform transition hover:scale-105 duration-500">
                    <div class="text-[10px] text-teal-200 font-black uppercase tracking-widest mb-1">Risk Concentration</div>
                    <div class="flex items-end gap-2">
                        <span class="text-2xl font-black text-white">Kol ${topBucket.k}</span>
                        <span class="text-[10px] text-teal-100 font-bold mb-1 opacity-70">Main Driver</span>
                    </div>
                    <div class="mt-2 h-1 w-full bg-white/10 rounded-full overflow-hidden">
                        <div class="h-full bg-white animate-shimmer" style="width: ${(topBucket.prov/totalCKPN*100).toFixed(0)}%"></div>
                    </div>
                </div>
            </div>
        </div>

        <div class="bg-white dark:bg-slate-800 p-5 rounded-[2rem] shadow-sm border border-slate-200 dark:border-slate-700 shrink-0">
            <div class="flex justify-between items-center mb-4">
                <span class="text-[10px] font-black text-slate-400 uppercase tracking-widest">Provisioning Distribution</span>
                <span class="text-[10px] font-bold text-teal-600 bg-teal-50 dark:bg-teal-900/30 px-2 py-0.5 rounded-full">By Collectability</span>
            </div>
            <div class="w-full h-5 bg-slate-100 dark:bg-slate-900 rounded-full overflow-hidden flex shadow-inner">
                ${renderAnimatedDistributionBar(buckets, totalCKPN)}
            </div>
            <div class="grid grid-cols-5 gap-1 mt-4">
                ${[1,2,3,4,5].map(k => `
                    <div class="flex flex-col items-center gap-1">
                        <div class="w-full h-1 rounded-full ${getBucketColor(k)} opacity-40"></div>
                        <span class="text-[10px] font-black text-slate-400">KOL ${k}</span>
                    </div>
                `).join('')}
            </div>
        </div>

        <div class="flex-1 bg-white dark:bg-slate-800 rounded-[2rem] shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col">
            <div class="overflow-y-auto flex-1 custom-scrollbar">
                <table class="w-full text-sm">
                    <thead class="text-[10px] font-black text-slate-400 uppercase tracking-tighter bg-slate-50/50 dark:bg-slate-900/50 sticky top-0 backdrop-blur-md">
                        <tr>
                            <th class="px-6 py-4 text-left">Bucket</th>
                            <th class="px-6 py-4 text-right">Exposure</th>
                            <th class="px-6 py-4 text-center">Rate</th>
                            <th class="px-6 py-4 text-right">CKPN Cost</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-50 dark:divide-slate-700">
                        ${buckets.map((r, i) => renderAnimatedCKPNRow(r, totalCKPN, i)).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    </div>`;

    container.innerHTML = html;

    // Trigger Animasi Counter
    animateValue('ckpn_total_val', oldTotal, totalCKPN, 800, true);

    // Trigger Animasi Bar & Row (Staggered)
    setTimeout(() => {
        document.querySelectorAll('.ckpn-grow-bar').forEach(bar => {
            bar.style.width = bar.getAttribute('data-width');
        });
        document.querySelectorAll('.ckpn-row').forEach(row => {
            row.classList.remove('opacity-0', 'translate-x-4');
        });
    }, 100);
    unlockMenu();
}

// Helper: Warna berdasarkan Kol
function getBucketColor(k) {
    const colors = { 1: 'bg-blue-500', 2: 'bg-yellow-500', 3: 'bg-orange-500', 4: 'bg-red-500', 5: 'bg-slate-900' };
    return colors[k] || 'bg-slate-400';
}

function renderAnimatedDistributionBar(buckets, total) {
    if(total === 0) return '';
    return [...buckets].sort((a,b) => a.k - b.k).map(r => {
        var pct = (r.prov / total) * 100;
        if(pct < 0.5) return ''; 
        return `<div data-width="${pct}%" style="width: 0%" class="${getBucketColor(r.k)} h-full transition-all duration-1000 ease-out ckpn-grow-bar cursor-help" title="Kol ${r.k}: ${pct.toFixed(1)}%"></div>`;
    }).join('');
}

function renderAnimatedCKPNRow(r, totalCKPN, idx) {
    var fmt = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);
    var barWidth = totalCKPN > 0 ? (r.prov / totalCKPN) * 100 : 0;

    return `
    <tr class="group hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-all duration-500 opacity-0 transform translate-x-4 ckpn-row" style="transition-delay: ${idx * 100}ms">
        <td class="px-6 py-4">
            <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-black ${getBucketColor(r.k)} text-white shadow-sm">
                KOL ${r.k}
            </span>
        </td>
        <td class="px-6 py-4 text-right font-bold text-slate-500 dark:text-slate-400 font-mono text-xs">${fmt(r.os)}</td>
        <td class="px-6 py-4 text-center">
            <span class="text-[10px] font-black text-slate-400 italic">${r.rate}%</span>
        </td>
        <td class="px-6 py-4 text-right">
            <div class="font-black font-mono text-slate-800 dark:text-white text-sm">${fmt(r.prov)}</div>
            <div class="w-24 bg-slate-100 dark:bg-slate-900 h-1 rounded-full mt-2 ml-auto overflow-hidden">
                <div class="h-full ${getBucketColor(r.k)} opacity-60 transition-all duration-1000 delay-500" style="width: ${barWidth}%"></div>
            </div>
        </td>
    </tr>`;
}

// 2. HELPER RENDER DISTRIBUTION BAR (GRAFIK WARNA-WARNI)
function renderDistributionBar(buckets, total) {
    if(total === 0) return '';
    
    // Sort urutan Kol 1 -> 5
    var sorted = [...buckets].sort((a,b) => a.k - b.k);
    
    return sorted.map(r => {
        var pct = (r.prov / total) * 100;
        if(pct < 1) return ''; // Sembunyikan jika terlalu kecil
        
        // Warna Bar
        var color = 'bg-blue-500';
        if(r.k == 2) color = 'bg-yellow-500';
        if(r.k == 3) color = 'bg-orange-500';
        if(r.k == 4) color = 'bg-red-500';
        if(r.k == 5) color = 'bg-black';
        
        return `<div style="width: ${pct}%" class="${color} h-full hover:opacity-80 transition cursor-pointer" title="Kol ${r.k}: ${pct.toFixed(1)}%"></div>`;
    }).join('');
}

// 3. HELPER RENDER BARIS TABEL
function renderCKPNRow(r, totalCKPN) {
    var fmt = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);
    
    // Tentukan Warna Badge
    var badgeClass = 'bg-blue-100 text-blue-700';
    var barColor = 'bg-blue-500';
    if(r.k == 2) { badgeClass = 'bg-yellow-100 text-yellow-700'; barColor = 'bg-yellow-500'; }
    else if(r.k == 3) { badgeClass = 'bg-orange-100 text-orange-700'; barColor = 'bg-orange-500'; }
    else if(r.k == 4) { badgeClass = 'bg-red-100 text-red-700'; barColor = 'bg-red-500'; }
    else if(r.k == 5) { badgeClass = 'bg-slate-800 text-white'; barColor = 'bg-slate-800'; }

    // Hitung Panjang Bar (Relatif terhadap Total CKPN) agar terlihat mana yang dominan
    var barWidth = totalCKPN > 0 ? (r.prov / totalCKPN) * 100 : 0;

    return `
    <tr class="group hover:bg-slate-50 dark:hover:bg-slate-700/50 transition">
        <td class="px-4 py-3 align-middle w-1/4">
            <div class="flex items-center gap-2">
                <span class="px-2 py-1 rounded text-[10px] font-bold ${badgeClass}">Kol ${r.k}</span>
            </div>
        </td>

        <td class="px-4 py-3 text-right font-mono text-slate-500 w-1/4">
            ${fmt(r.os)}
        </td>

        <td class="px-4 py-3 text-center w-1/6">
            <span class="inline-block px-2 py-0.5 rounded-full border border-slate-200 text-[10px] font-bold text-slate-600 bg-white">
                ${r.rate}%
            </span>
        </td>

        <td class="px-4 py-3 text-right w-1/3 align-middle">
            <div class="font-bold font-mono text-slate-700 dark:text-white text-xs">${fmt(r.prov)}</div>
            <div class="w-full bg-slate-100 h-1.5 rounded-full mt-1 flex justify-end">
                <div class="h-1.5 rounded-full ${barColor} opacity-80" style="width: ${barWidth}%"></div>
            </div>
            <div class="text-[10px] text-slate-400 mt-0.5">${barWidth.toFixed(1)}% dari Total</div>
        </td>
    </tr>`;
}




  function renderTopObligorPage(res) {
    window.__dakLastTop = Array.isArray(res) ? res : [];
    // Hide Loader
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';

    var container = document.getElementById('top_list_container');
    if (!container) {
        var view = document.getElementById('view-top');
        if(view) {
            view.innerHTML = '<div id="top_list_container" class="space-y-6"></div>';
            container = document.getElementById('top_list_container');
        } else return;
    }

    // Hitung Total OS untuk start point animasi
    var totalTopOS = res.reduce((acc, curr) => acc + (curr.os || 0), 0);
    var fmtIDR = function(v) { return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v); };
    
    // Ambil nilai lama dari elemen jika sudah ada (untuk transisi smooth saat refresh)
    const oldTotal = clean(document.getElementById('v_top_total_os')?.innerText) || 0;

    // Header Insight
    var portTotal = Number(window.app && app.state && app.state.data && app.state.data.kpi && app.state.data.kpi.total_os) || 0;
    var headerHtml = `
    <div class="bk-panel-head">
        <div>
            <h2 class="bk-panel-title">Top 25 Obligor</h2>
            <p class="bk-panel-sub">Debitur dengan baki debet terbesar. Batang menunjukkan porsi kumulatif terhadap total ${res.length} debitur teratas${portTotal ? ' dan porsi terhadap seluruh portofolio' : ''}.</p>
        </div>
        <div class="bk-panel-stat">
            <span class="bk-panel-stat-label">Total eksposur</span>
            <span id="v_top_total_os" class="bk-panel-stat-value">${fmtIDR(totalTopOS)}</span>
            ${portTotal ? `<span class="bk-panel-stat-note">${(totalTopOS / portTotal * 100).toFixed(1)}% dari portofolio</span>` : ''}
        </div>
    </div>`;

    var cum = 0;
    var listHtml = '<div class="bk-tablewrap"><table class="bk-table bk-no-enhance"><thead><tr><th class="bk-c-rank">#</th><th>Debitur</th><th class="bk-num">Baki debet</th><th class="bk-c-kol">Kol</th><th class="bk-c-pareto">Porsi kumulatif</th><th class="bk-c-cov">Agunan</th><th class="bk-c-act"><span class="sr-only">Aksi</span></th></tr></thead><tbody>';
    res.forEach((r, index) => {
        cum += Number(r.os) || 0;
        var cumPct = totalTopOS > 0 ? cum / totalTopOS * 100 : 0;
        var share = portTotal > 0 ? (Number(r.os) / portTotal * 100) : null;
        // Cakupan agunan hanya tampil bila datanya memang ada. Tidak ada angka karangan.
        var hasCov = r.agunan && r.os > 0;
        var coverage = hasCov ? (r.agunan / r.os * 100) : null;
        var risky = hasCov && coverage < 100;
        var kolCls = 'bk-kol bk-kol-' + (Number(r.kol) || 0);
        listHtml += `<tr class="bk-row" tabindex="0" onclick="app.fetchDetail('${r.loan}')" onkeydown="if(event.key==='Enter'){app.fetchDetail('${r.loan}')}">
            <td class="bk-c-rank">${index + 1}</td>
            <td><div class="bk-name">${r.nama}</div><div class="bk-sub">${r.loan}</div></td>
            <td class="bk-num"><span id="v_top_os_${index}">${fmtIDR(r.os)}</span>${share !== null ? `<div class="bk-sub">${share.toFixed(2)}% portofolio</div>` : ''}</td>
            <td class="bk-c-kol"><span class="${kolCls}">Kol ${r.kol}</span></td>
            <td class="bk-c-pareto"><div class="bk-bar" role="img" aria-label="Kumulatif ${cumPct.toFixed(0)} persen"><i style="width:${cumPct.toFixed(1)}%"></i></div><span class="bk-bar-val">${cumPct.toFixed(0)}%</span></td>
            <td class="bk-c-cov">${hasCov ? `<span class="${risky ? 'bk-bad' : 'bk-good'}">${coverage.toFixed(0)}%</span>` : '<span class="bk-sub">Tidak ada data</span>'}</td>
            <td class="bk-c-act"><button type="button" class="bk-btn-ghost" onclick="event.stopPropagation();app.fetchDetail('${r.loan}')">Detail</button></td>
        </tr>`;
    });
    listHtml += '</tbody></table></div>';
    container.innerHTML = headerHtml + listHtml;

    // --- EKSEKUSI ANIMASI SETELAH RENDER ---
    // 1. Animasi Header Total
    animateValue('v_top_total_os', oldTotal, totalTopOS, 1000, true);

    // Baris tidak dianimasikan: tabel dibaca berulang, angka langsung terlihat.
      unlockMenu();
}


  // =================================================================
// MENU RISK MATRIX (PORTFOLIO RADAR)
// =================================================================

function renderRiskMatrix(res) {
    window.__dakLastRisk = res;
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';
    
    var container = document.getElementById('view-risk');
    if(!container) return;

    var points = Array.isArray(res) ? res : (res.points || []);
    var thresholdTenor = 36;
    var thresholdOS = 100000000;
    
    var highRiskItems = points.filter(p => p.x > thresholdTenor && p.y > thresholdOS);
    var highRiskTotal = highRiskItems.reduce((a,b) => a + b.y, 0);
    var fmt = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);

    var html = `
    <div class="flex flex-col h-full bg-slate-50 dark:bg-slate-900 p-4 md:p-6 gap-6 fade-in font-sans">
        
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4 shrink-0">
            <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 flex items-center gap-4">
                <div class="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-blue-600 flex items-center justify-center text-xl">
                    <i class="fas fa-users-viewfinder"></i>
                </div>
                <div>
                    <div class="text-[10px] text-slate-400 uppercase font-black tracking-widest">Total Populasi</div>
                    <div class="text-2xl font-black text-slate-800 dark:text-white leading-tight">${points.length} <span class="text-xs font-bold text-slate-400">DEB</span></div>
                </div>
            </div>

            <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 flex items-center gap-4 relative overflow-hidden group">
                <div class="w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-900/30 text-rose-600 flex items-center justify-center text-xl z-10">
                    <i class="fas fa-radiation"></i>
                </div>
                <div class="z-10">
                    <div class="text-[10px] text-rose-500 uppercase font-black tracking-widest">Exposure Berisiko</div>
                    <div class="text-2xl font-black text-rose-600 leading-tight">${fmt(highRiskTotal)}</div>
                </div>
                <div class="absolute right-[-10px] bottom-[-10px] opacity-5 text-6xl text-rose-500 transform -rotate-12 group-hover:scale-110 transition-transform"><i class="fas fa-skull-crossbones"></i></div>
            </div>

            <div class="bg-slate-800 dark:bg-slate-700 p-5 rounded-2xl shadow-lg text-white flex flex-col justify-center">
                <div class="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400 mb-2">Risk Legend</div>
                <div class="flex gap-4">
                    <div class="flex items-center gap-2 text-[10px] font-bold"><span class="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]"></span> KOL 1</div>
                    <div class="flex items-center gap-2 text-[10px] font-bold"><span class="w-2.5 h-2.5 rounded-full bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]"></span> KOL 2</div>
                    <div class="flex items-center gap-2 text-[10px] font-bold"><span class="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)] animate-pulse"></span> NPL</div>
                </div>
            </div>
        </div>

        <div class="flex-1 bg-white dark:bg-slate-800 rounded-3xl shadow-xl border border-slate-200 dark:border-slate-700 p-6 flex flex-col relative overflow-hidden">
            <div class="absolute top-0 right-0 p-8 opacity-[0.03] text-9xl pointer-events-none"><i class="fas fa-chart-bubble"></i></div>
            
            <div class="flex justify-between items-center mb-6">
                <h3 class="text-sm font-black text-slate-800 dark:text-white uppercase tracking-wider">Maturity vs Exposure Matrix</h3>
                <div class="text-[10px] font-bold bg-slate-100 dark:bg-slate-900 px-3 py-1 rounded-full text-slate-500">Bubble Size = Nominal Exposure</div>
            </div>

            <div class="relative flex-1 w-full min-h-[400px]">
                <canvas id="riskChart"></canvas>
            </div>
            
            <div class="flex justify-between items-center mt-6 pt-4 border-t border-slate-50 dark:border-slate-700">
                <div class="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <i class="fas fa-arrows-alt-h"></i> Sisa Tenor (Bulan)
                </div>
                <div class="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                    <i class="fas fa-arrows-alt-v"></i> Exposure (IDR)
                </div>
            </div>
        </div>
    </div>`;

    container.innerHTML = html;
    setTimeout(() => { initRiskChart(points); }, 150);
    unlockMenu();
}



// --- INIT CHART.JS CONFIGURATION (ANTI UNDEFINED) ---
function initRiskChart(points) {
    var ctx = document.getElementById('riskChart');
    if(!ctx) return;
    if(window.myRiskChart instanceof Chart) window.myRiskChart.destroy();

    var dataPoints = points.map(p => {
        var safeNama = p.n || p.nama || p.NAMA || 'NASABAH';
        var safeKol = parseInt(p.k || p.kol || 1);
        var valX = parseFloat(p.x || 0);
        var valY = parseFloat(p.y || 0);

        // Gradient Colors yang lebih modern
        var color = 'rgba(59, 130, 246, 0.6)'; // Blue
        if(safeKol == 2) color = 'rgba(245, 158, 11, 0.7)'; // Amber
        if(safeKol >= 3) color = 'rgba(244, 63, 94, 0.8)'; // Rose

        // Perbaikan scaling radius: Menggunakan akar kuadrat agar luas lingkaran proporsional
        var radius = Math.sqrt(valY) / 1800; 
        radius = Math.min(Math.max(radius, 4), 35); 

        return {
            x: valX, y: valY, r: radius,
            backgroundColor: color,
            hoverBackgroundColor: color.replace('0.6', '1').replace('0.7', '1').replace('0.8', '1'),
            custom: { nama: safeNama, pk: p.pk || '-', kol: safeKol }
        };
    });

    var fmt = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);

    window.myRiskChart = new Chart(ctx, {
        type: 'bubble',
        data: { datasets: [{ data: dataPoints, borderWidth: 2, borderColor: '#ffffff' }] },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 2000, easing: 'easeOutQuart' },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: { font: { size: 10, weight: '600' } }
                },
                y: {
                    beginAtZero: true,
                    grid: { color: 'rgba(0,0,0,0.03)' },
                    ticks: {
                        font: { size: 10, weight: '600' },
                        callback: v => v >= 1e9 ? (v/1e9).toFixed(1) + 'M' : (v/1e6).toFixed(0) + 'jt'
                    }
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.98)',
                    padding: 15,
                    titleFont: { size: 14, weight: '800' },
                    bodyFont: { size: 12 },
                    cornerRadius: 12,
                    displayColors: true,
                    boxPadding: 6,
                    callbacks: {
                        label: function(ctx) {
                            var raw = ctx.raw.custom;
                            return [
                                ` DEBITUR : ${raw.nama}`,
                                ` PK      : ${raw.pk}`,
                                ` KOL     : ${raw.kol}`,
                                `──────────────────`,
                                ` EXPOSURE: ${fmt(ctx.raw.y)}`,
                                ` TENOR   : ${ctx.raw.x} Bulan`
                            ];
                        }
                    }
                }
            }
        },
        plugins: [{
            id: 'quadrants',
            beforeDraw(chart) {
                const {ctx, chartArea: {top, bottom, left, right}, scales: {x, y}} = chart;
                const midX = x.getPixelForValue(36);
                const midY = y.getPixelForValue(100000000);

                ctx.save();
                // Kuadran Kanan Atas (High Risk Area)
                ctx.fillStyle = 'rgba(244, 63, 94, 0.03)';
                ctx.fillRect(midX, top, right - midX, midY - top);
                // Garis Pembatas
                ctx.setLineDash([5, 5]);
                ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
                ctx.strokeRect(midX, top, 0, bottom - top);
                ctx.strokeRect(left, midY, right - left, 0);
                ctx.restore();
            }
        }]
    });
}



  function renderWriteOffPage(res) {
    window.__dakLastWO = res;
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';
    
    // --- INTEGRASI ANIMASI COUNTER PADA HEADER ---
    const totalOS = res.stats.os || 0;
    const totalCount = res.stats.count || 0;
    
    // Ambil nilai lama untuk titik awal animasi counter
    const oldOS = clean(document.getElementById('wo_total_os')?.innerText) || 0;
    const oldCount = clean(document.getElementById('wo_count')?.innerText) || 0;

    // Trigger Animasi Counter (Durasi 1000ms)
    if(document.getElementById('wo_total_os')) {
        animateValue('wo_total_os', oldOS, totalOS, 1000, true);
    }
    if(document.getElementById('wo_count')) {
        animateValue('wo_count', oldCount, totalCount, 1000, false);
    }
    
    const tbody = document.getElementById('tblWriteOff');
    if(!tbody) return;
    
    if(res.list.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="5" class="p-20 text-center animate-fade-in">
                    <div class="flex flex-col items-center opacity-30">
                        <i class="fas fa-archive text-5xl mb-4"></i>
                        <p class="italic text-sm">Tidak ada data Hapus Buku pada periode ini.</p>
                    </div>
                </td>
            </tr>`;
        return;
    }
    
    const fmtIDR = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);
    
    // Render Tabel dengan Class Animasi
    tbody.innerHTML = res.list.map((r, idx) => {
        let rawMsg = `Yth. Bapak/Ibu *${r.nama}*,\n\nKami dari *Bankaltimtara*.\nMenindaklanjuti kewajiban fasilitas kredit No. PK *${r.pk}* yang statusnya kini telah *Hapus Buku (Write Off)*.\n\nTotal Kewajiban Tercatat: *${fmtIDR(r.os)}*\n\nKami mengundang Bapak/Ibu untuk mendiskusikan *Program Keringanan / Pelunasan Khusus* (Haircut) yang tersedia saat ini.\n\nMohon segera hubungi kami untuk penyelesaian.\nTerima Kasih.`;
        let safeMsg = encodeURIComponent(rawMsg);
        
        let btnHtml = '';
        if(r.hp && r.hp.length > 5) {
             btnHtml = `<button onclick="app.copyAndOpenWA('${r.hp}', '${safeMsg}')" class="inline-flex items-center gap-2 px-4 py-2 text-[10px] font-black text-white bg-slate-700 rounded-xl hover:bg-slate-900 transition-all shadow-lg shadow-slate-500/20 active:scale-90">
                        <i class="fab fa-whatsapp text-sm"></i> TAGIH WO
                        </button>`;
        } else {
             btnHtml = `<button onclick="app.copyAndOpenWA('', '${safeMsg}')" class="inline-flex items-center gap-2 px-4 py-2 text-[10px] font-black text-slate-500 bg-slate-100 rounded-xl hover:bg-slate-200 transition-all active:scale-90">
                        <i class="fas fa-copy text-sm"></i> SCRIPT
                        </button>`;
        }
        
        // Menambahkan opacity-0 dan translate-x untuk animasi masuk
        return `
        <tr class="opacity-0 transform -translate-x-4 transition-all duration-500 ease-out hover:bg-slate-50 dark:hover:bg-slate-800/50 border-b dark:border-slate-700 wo-row-item" 
            style="transition-delay: ${idx * 50}ms">
            <td class="p-4">
                <div class="font-black text-slate-800 dark:text-slate-200 cursor-pointer hover:text-brand-600 transition-colors" onclick="event.stopPropagation(); app.fetchDetail('${r.loan}')">${r.nama}</div>
                <div class="text-[10px] font-mono text-slate-400 mt-1">${r.loan}</div>
            </td>
            <td class="p-4 text-center">
                <span class="px-3 py-1 rounded-full text-[10px] font-black bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">${r.br}</span>
            </td>
            <td class="p-4 text-center text-[10px] font-bold text-slate-500 italic">${r.tgl_wo || '-'}</td>
            <td class="p-4 text-right">
                <div class="font-black font-mono text-slate-900 dark:text-white text-sm">${fmtIDR(r.os)}</div>
                <div class="text-[10px] text-slate-400 uppercase font-bold">Saldo Ekstrakom</div>
            </td>
            <td class="p-4 text-center">${btnHtml}</td>
        </tr>`;
    }).join('');

    // Trigger animasi masuk setelah DOM di-update
    requestAnimationFrame(() => {
        document.querySelectorAll('.wo-row-item').forEach(el => {
            el.classList.remove('opacity-0', '-translate-x-4');
        });
    });
      unlockMenu();
}

function renderFreshDropPage(res) {
    window.__dakLastFresh = res;
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';

    // Handle Error jika data bulan lalu tidak ada
    if(res.error) {
        const container = document.getElementById('fresh_list_container');
        if(container) container.innerHTML = `<div class="p-8 text-center text-red-500 font-bold bg-red-50 dark:bg-red-900/20 rounded-xl border border-red-200 dark:border-red-800">${window.escapeHTML ? window.escapeHTML(res.error) : res.error}</div>`;
        return;
    }

    // --- INTEGRASI ANIMASI ANGKA BERJALAN (COUNTER) ---
    // Ambil nilai lama (start) untuk animasi dari innerText saat ini
    const oldNoa = clean(document.getElementById('fresh_total_noa')?.innerText) || 0;
    const oldOs = clean(document.getElementById('fresh_total_os')?.innerText) || 0;

    // Trigger Animasi (Duration: 800ms)
    // animateValue(id, start, end, duration, isCurrency)
    if(document.getElementById('fresh_total_noa')) {
        animateValue('fresh_total_noa', oldNoa, res.stats.count, 800, false);
    }
    if(document.getElementById('fresh_total_os')) {
        animateValue('fresh_total_os', oldOs, res.stats.os, 800, true);
    }

    var container = document.getElementById('fresh_list_container');
    if (!container) return;

    if (!res.list || res.list.length === 0) {
        container.innerHTML = `
            <div class="flex flex-col items-center justify-center p-12 text-slate-400">
                <i class="fas fa-check-circle text-4xl text-green-100 mb-3"></i>
                <span class="italic">Aman. Tidak ada penurunan kualitas kredit (Fresh Drop) bulan ini.</span>
            </div>`;
        return;
    }

    var fmtIDR = function(v) { return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v); };

    // --- MODERN TABLE DESIGN ---
    var html = `
    <div class="overflow-hidden rounded-xl shadow-lg border border-slate-200 bg-white dark:bg-slate-800 transition-all duration-300">
        <div class="bg-gradient-to-r from-orange-500 to-red-600 px-4 py-3 border-b border-orange-700 flex justify-between items-center text-white">
            <span class="font-bold text-sm"><i class="fas fa-exclamation-triangle mr-2"></i>Daftar Penurunan Kualitas (Early Warning)</span>
            <span class="text-xs bg-white/20 px-2 py-0.5 rounded text-white font-mono">Total: ${res.list.length}</span>
        </div>
        <div class="overflow-x-auto">
            <table class="w-full text-sm text-left text-slate-600 dark:text-slate-300">
                <thead class="text-xs text-slate-500 dark:text-slate-400 uppercase bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                        <th class="px-4 py-3 pl-6">Debitur</th>
                        <th class="px-4 py-3 text-center">Perubahan Kol</th>
                        <th class="px-4 py-3 text-right">Tunggakan</th>
                        <th class="px-4 py-3 text-right">Baki Debet</th>
                        <th class="px-4 py-3 text-center">Action</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 dark:divide-slate-700">`;

    for (var i = 0; i < res.list.length; i++) {
        var r = res.list[i];
        
        // Visualisasi Perubahan Kol (Misal: 1 -> 2)
        var kolBadge = `
            <div class="flex items-center justify-center gap-2 font-bold font-mono bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 border border-red-100 dark:border-red-900/30 px-2 py-1 rounded-lg">
                <span class="text-slate-400 text-xs">${r.kol_old}</span>
                <i class="fas fa-arrow-right text-xs animate-pulse"></i>
                <span class="text-lg">${r.kol_new}</span>
            </div>
        `;

        // Pesan WA: Tegas tapi Sopan (Format Penagihan Drop)
        var rawMsg = `Yth. Bapak/Ibu *${r.nama}*,\n\nKami dari *Bankaltimtara*.\nMenginformasikan fasilitas kredit No. PK *${r.pk}*.\n\nSistem kami mendeteksi adanya penurunan status kolektibilitas dari *Lancar* menjadi *Dalam Perhatian Khusus/Kurang Lancar*.\n\nTunggakan saat ini: *${fmtIDR(r.tgk)}*\n\nMohon segera melakukan penyetoran agar status kredit kembali PULIH (Lancar) dan terhindar dari denda keterlambatan.\n\nTerima kasih.`;
        var safeMsg = encodeURIComponent(rawMsg);

        // Tombol Action
        var btnHtml = '';
        var _esc = window.escapeHTML || (v => String(v == null ? '' : v));
        if(r.hp && r.hp.length > 5) {
             btnHtml = `<button onclick="event.stopPropagation(); app.copyAndOpenWA('${r.hp}', '${safeMsg}')" class="group flex items-center justify-center w-9 h-9 rounded-full bg-green-100 dark:bg-green-900/40 text-green-600 dark:text-green-400 hover:bg-green-600 hover:text-white transition shadow-sm active:scale-90" title="Tagih via WA">
                        <i class="fab fa-whatsapp text-lg group-hover:scale-110 transition"></i>
                        </button>`;
        } else {
             btnHtml = `<button onclick="event.stopPropagation(); app.copyAndOpenWA('', '${safeMsg}')" class="group flex items-center justify-center w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 transition shadow-sm active:scale-90" title="Copy Script">
                        <i class="fas fa-copy text-sm"></i>
                        </button>`;
        }

        html += `
        <tr class="hover:bg-orange-50/40 dark:hover:bg-orange-900/15 transition-colors group cursor-pointer" onclick="app.fetchDetail('${_esc(r.loan)}')">
            <td data-label="Debitur" class="px-4 py-3 pl-6">
                <div class="font-bold text-slate-700 dark:text-slate-200 group-hover:text-orange-700 dark:group-hover:text-orange-400">
                     ${_esc(r.nama || '-')}
                </div>
                <div class="text-[10px] text-slate-400 font-mono">${_esc(r.loan)} • ${_esc(r.br || '-')}</div>
            </td>
            <td data-label="Perubahan Kol" class="px-4 py-3 text-center">
                ${kolBadge}
            </td>
            <td data-label="Tunggakan" class="px-4 py-3 text-right">
                <div class="font-mono font-bold text-red-600 dark:text-red-400 text-xs bg-red-50 dark:bg-red-900/30 inline-block px-2 py-0.5 rounded">${fmtIDR(r.tgk)}</div>
            </td>
            <td class="px-4 py-3 text-right font-mono text-slate-600 dark:text-slate-400 font-medium text-xs">
                ${fmtIDR(r.os)}
            </td>
            <td class="px-4 py-3 text-center">
                <div class="flex justify-center items-center gap-2">
                    ${btnHtml}
                </div>
            </td>
        </tr>`;
    }

    html += '</tbody></table></div></div>';
    
    // Tambahkan footer keterangan
    html += `<div class="mt-2 text-[10px] text-slate-400 text-right px-2 italic">*Data dibandingkan dengan posisi akhir bulan sebelumnya.</div>`;

    container.innerHTML = html;
    unlockMenu();
}

  
  function copyToClipboard(text) {
      var textArea = document.createElement("textarea"); textArea.value = text;
      textArea.style.position = "fixed"; textArea.style.left = "-9999px"; textArea.style.top = "0"; document.body.appendChild(textArea); textArea.focus(); textArea.select();
      try { var successful = document.execCommand('copy');
      if(successful) dakToastAlert("⚠️ NOMOR HP TIDAK TERSEDIA!\n\nScript penagihan telah disalin ke Clipboard.\nSilakan paste ke Email, Surat, atau Catatan.");
      else dakToastAlert("Gagal menyalin script."); } catch (err) { dakToastAlert("Gagal menyalin script: " + err); } document.body.removeChild(textArea);
  }

  // --- FUNGSI SEND WA (VERSI STABIL & TERINTEGRASI) ---
function sendWA(hp, nama, tgk, kol, loan, tglBayar, pk, tglPK, tenor, plafond, noRek) {
    
    // 1. Helper Format Tanggal (Lokal)
    const fmtDateIndo = function(dStr) {
        if(!dStr || dStr === '-' || dStr === 'N/A') return '-';
        var parts = dStr.split('/');
        if(parts.length !== 3) return dStr; 
        var months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
        var day = parseInt(parts[0], 10);
        var month = parseInt(parts[1], 10) - 1;
        var year = parts[2];
        if(month < 0 || month > 11) return dStr;
        return day + ' ' + months[month] + ' ' + year;
    };
    
    // Helper Tanggal Hari Ini
    const getTodayIndo = function() {
        var d = new Date();
        var months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
        return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
    };
    
    // Helper Format Rupiah (Menggunakan fmt global jika ada, atau fallback)
    const fmtUang = function(v) {
        if(typeof fmt === 'function') return fmt(v);
        return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v || 0);
    };

    // 2. Persiapan Data (Handling Undefined/Null yang Kuat)
    var today = getTodayIndo();
    var valPK = (pk && String(pk) !== 'undefined' && String(pk) !== 'null') ? pk : '-';
    var valTglPK = fmtDateIndo(tglPK);
    var valPlafond = fmtUang(plafond);
    var valTenor = (tenor || 0);
    var valRek = (noRek && String(noRek) !== 'undefined') ? noRek : '-';
    
    var valTglJatuhTempo = (tglBayar && tglBayar !== '-' && tglBayar !== 'N/A') ? fmtDateIndo(tglBayar) : 'Segera'; 
    var valTunggakan = fmtUang(tgk);
    
    // Sanitasi Nama (Hapus kutip tunggal agar tidak merusak string JS)
    var safeNama = nama ? nama.replace(/'/g, '') : 'Nasabah';

    var sapaan = "Selamat Pagi"; 
    var msg = "";

    // 3. Logika Narasi Sesuai Kolektibilitas
    // Kita gunakan template literal biasa karena ini di dalam blok script, aman.
    
    // === KOL 2 (DALAM PERHATIAN KHUSUS) ===
    if (kol === 2) {
        msg = `${sapaan},\n` +
              `Kepada Yth Sdr/i _*${safeNama}*_,\n\n` +
              `Menunjuk Perjanjian Kredit Sdr/i :\n` +
              `Nomor : ${valPK}\n` +
              `Tanggal : ${valTglPK}\n` +
              `Plafond : ${valPlafond}\n` +
              `Tenor : ${valTenor} Bulan\n\n` +
              `Per Tanggal ${today} ini telah _*melewati*_ tanggal batas pembayaran yang telah ditentukan _*(${valTglJatuhTempo})*_. Mohon untuk _*segera*_ dilakukan kewajiban pembayaran tunggakan angsuran sebesar :\n\n` +
              `\t\t\t\t_*${valTunggakan}*_\n\n` +
              `Sehubungan dengan tunggakan sebagaimana tercantum diatas sehingga menyebabkan kualitas kredit tergolong *DALAM PERHATIAN KHUSUS*\n\n` +
              `Jika dalam 7 hari kalender sejak pesan ini disampaikan sdr/i belum melakukan pembayaran,\n` +
              `maka Bankaltimtara akan melakukan *PERINGATAN PERTAMA* berupa Surat Peringatan I (Pertama)\n\n` +
              `Pembayaran dapat dilakukan melalui Teller Bank atau Transfer ke Rekening Bankaltimtara ${valRek} an. ${safeNama}\n\n` +
              `Terima Kasih`;

    // === KOL 3 (KURANG LANCAR) ===
    } else if (kol === 3) {
        msg = `${sapaan},\n` +
              `Kepada Yth Sdr/i _*${safeNama}*_,\n\n` +
              `Menunjuk Perjanjian Kredit Sdr/i :\n` +
              `Nomor : ${valPK}\n` +
              `Tanggal : ${valTglPK}\n` +
              `Plafond : ${valPlafond}\n` +
              `Tenor : ${valTenor} Bulan\n\n` +
              `Per Tanggal ${today} ini telah _*melewati*_ tanggal batas pembayaran yang telah ditentukan _*(${valTglJatuhTempo})*_. Mohon untuk _*segera*_ dilakukan kewajiban pembayaran tunggakan angsuran sebesar :\n\n` +
              `\t\t\t\t_*${valTunggakan}*_\n\n` +
              `Sehubungan dengan tunggakan sebagaimana tercantum diatas sehingga menyebabkan kualitas kredit tergolong *KURANG LANCAR*\n\n` +
              `Jika dalam 15 hari kalender sejak pesan ini disampaikan sdr/i belum melakukan pembayaran,\n` +
              `maka Bankaltimtara akan melakukan *PERINGATAN KEDUA* berupa Surat Peringatan II (Kedua)\n\n` +
              `Pembayaran dapat dilakukan melalui Teller Bank atau Transfer ke Rekening Bankaltimtara ${valRek} an. ${safeNama}\n\n` +
              `Terima Kasih`;

    // === KOL 4 (DIRAGUKAN) ===
    } else if (kol === 4) {
        msg = `${sapaan},\n` +
              `Kepada Yth Sdr/i _*${safeNama}*_,\n\n` +
              `Menunjuk Perjanjian Kredit Sdr/i :\n` +
              `Nomor : ${valPK}\n` +
              `Tanggal : ${valTglPK}\n` +
              `Plafond : ${valPlafond}\n` +
              `Tenor : ${valTenor} Bulan\n\n` +
              `Per Tanggal ${today} ini telah _*melewati*_ tanggal batas pembayaran yang telah ditentukan _*(${valTglJatuhTempo})*_. Mohon untuk _*segera*_ dilakukan kewajiban pembayaran tunggakan angsuran sebesar :\n\n` +
              `\t\t\t\t_*${valTunggakan}*_\n\n` +
              `Sehubungan dengan tunggakan sebagaimana tercantum diatas sehingga menyebabkan kualitas kredit tergolong *DIRAGUKAN*\n\n` +
              `Jika dalam 15 hari kalender sejak pesan ini disampaikan sdr/i belum melakukan pembayaran,\n` +
              `maka Bankaltimtara akan melakukan *PEMASANGAN PLANG* pada Agunan yang telah dijaminkan\n\n` +
              `Pembayaran dapat dilakukan melalui Teller Bank atau Transfer ke Rekening Bankaltimtara ${valRek} an. ${safeNama}\n\n` +
              `Terima Kasih`;

    // === KOL 5 (MACET) ===
    } else {
        msg = `${sapaan},\n` +
              `Kepada Yth Sdr/i _*${safeNama}*_,\n\n` +
              `Menunjuk Perjanjian Kredit Sdr/i :\n` +
              `Nomor : ${valPK}\n` +
              `Tanggal : ${valTglPK}\n` +
              `Plafond : ${valPlafond}\n` +
              `Tenor : ${valTenor} Bulan\n\n` +
              `Per Tanggal ${today} ini telah _*melewati*_ tanggal batas pembayaran yang telah ditentukan _*(${valTglJatuhTempo})*_. Mohon untuk _*segera*_ dilakukan kewajiban pembayaran tunggakan angsuran sebesar :\n\n` +
              `\t\t\t\t_*${valTunggakan}*_\n\n` +
              `Sehubungan dengan tunggakan sebagaimana tercantum diatas sehingga menyebabkan kualitas kredit tergolong *MACET*\n\n` +
              `Jika dalam 15 hari kalender sejak pesan ini disampaikan sdr/i belum melakukan pembayaran,\n` +
              `maka Bankaltimtara akan melakukan *PEMASANGAN PLANG* pada Agunan yang telah dijaminkan\n\n` +
              `Pembayaran dapat dilakukan melalui Teller Bank atau Transfer ke Rekening Bankaltimtara ${valRek} an. ${safeNama}\n\n` +
              `Terima Kasih`;
    }

    // --- FIX UTAMA ---
    // Jangan gunakan window.open manual atau copyToClipboard yang belum ada.
    // Panggil helper yang sudah kita buat sebelumnya di window.app
    
    // Encode dulu pesannya agar karakter seperti enter (\n) aman saat dipassing
    var msgEncoded = encodeURIComponent(msg);
    
    if(typeof app !== 'undefined' && typeof app.copyAndOpenWA === 'function') {
        app.copyAndOpenWA(hp, msgEncoded);
    } else {
        console.error("Fungsi app.copyAndOpenWA belum didefinisikan!");
    }
}

  // --- HELPER GLOBAL (Agar tidak error 'not defined') ---
const fmtIDR = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v || 0);

const fmtDate = (d) => {
    if(!d) return '-';
    try {
        var date = new Date(d);
        return isNaN(date.getTime()) ? d : date.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: '2-digit' });
    } catch(e) { return d; }
};

function renderMutasiPage(res) {
    window.__dakLastMutasi = res;
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';
    if(res.error) { dakToastAlert(res.error); return; }

    var container = document.getElementById('view-mutasi');
    
    // --- AMAN: Mengambil nilai angka dari UI saat ini ---
    const oldCair  = clean(document.getElementById('m_val_cair')?.innerText) || 0;
    const oldLunas = clean(document.getElementById('m_val_lunas')?.innerText) || 0;
    const oldNet   = clean(document.getElementById('m_val_net')?.innerText) || 0;
    const oldDrop  = clean(document.getElementById('m_val_drop')?.innerText) || 0;

    var netGrowth = res.summary.booking_amt - res.summary.repayment_amt;
    var growthColor = netGrowth >= 0 ? 'text-blue-600 dark:text-blue-400' : 'text-red-500 dark:text-red-400';
    var growthBg = netGrowth >= 0 ? 'bg-blue-50 dark:bg-blue-900/30 border-blue-200' : 'bg-red-50 dark:bg-red-900/30 border-red-200';

    // Render Struktur Dashboard Mutasi (Modern Playful Bento Box)
    container.innerHTML = `
    <div class="p-4 md:p-6 space-y-8 animate-fade-in min-h-screen">
        
        <!-- 4 KPI CARDS (Bouncy & Playful) -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
            
            <!-- Card: Pencairan -->
            <div class="glass-card p-5 rounded-[2rem] border-b-4 border-emerald-500 shadow-sm hover:shadow-xl group hover:-translate-y-2 transition-all duration-300 relative overflow-hidden bg-gradient-to-br from-white to-emerald-50/50 dark:from-slate-800 dark:to-emerald-900/20">
                <div class="absolute -right-4 -bottom-4 opacity-10 group-hover:scale-125 transition-transform duration-500"><i class="fas fa-hand-holding-usd text-9xl text-emerald-500"></i></div>
                <div class="relative z-10 flex flex-col h-full justify-between">
                    <div>
                        <div class="text-[10px] font-black text-emerald-600 uppercase tracking-widest mb-1 bg-emerald-100 dark:bg-emerald-900/50 inline-block px-2 py-0.5 rounded-md">New Booking</div>
                        <div id="m_val_cair" class="text-xl md:text-2xl font-black text-slate-800 dark:text-white drop-shadow-sm mt-1">Rp 0</div>
                    </div>
                    <div class="mt-4 text-[10px] font-bold text-emerald-600 flex items-center gap-1.5 bg-white/60 dark:bg-black/20 w-fit px-3 py-1 rounded-full shadow-inner backdrop-blur-sm">
                        <i class="fas fa-user-plus text-[10px]"></i> <span>${res.details.new_booking.length} Debitur</span>
                    </div>
                </div>
            </div>
            
            <!-- Card: Pelunasan -->
            <div class="glass-card p-5 rounded-[2rem] border-b-4 border-rose-500 shadow-sm hover:shadow-xl group hover:-translate-y-2 transition-all duration-300 relative overflow-hidden bg-gradient-to-br from-white to-rose-50/50 dark:from-slate-800 dark:to-rose-900/20">
                <div class="absolute -right-4 -bottom-4 opacity-10 group-hover:scale-125 transition-transform duration-500"><i class="fas fa-flag-checkered text-9xl text-rose-500"></i></div>
                <div class="relative z-10 flex flex-col h-full justify-between">
                    <div>
                        <div class="text-[10px] font-black text-rose-600 uppercase tracking-widest mb-1 bg-rose-100 dark:bg-rose-900/50 inline-block px-2 py-0.5 rounded-md">Repayment</div>
                        <div id="m_val_lunas" class="text-xl md:text-2xl font-black text-slate-800 dark:text-white drop-shadow-sm mt-1">Rp 0</div>
                    </div>
                    <div class="mt-4 text-[10px] font-bold text-rose-600 flex items-center gap-1.5 bg-white/60 dark:bg-black/20 w-fit px-3 py-1 rounded-full shadow-inner backdrop-blur-sm">
                        <i class="fas fa-user-check text-[10px]"></i> <span>${res.details.repayment.length} Debitur</span>
                    </div>
                </div>
            </div>
            
            <!-- Card: Net Growth -->
            <div class="glass-card p-5 rounded-[2rem] border-b-4 ${netGrowth >= 0 ? 'border-blue-500' : 'border-red-500'} shadow-sm hover:shadow-xl group hover:-translate-y-2 transition-all duration-300 relative overflow-hidden bg-gradient-to-br from-white to-slate-50 dark:from-slate-800 dark:to-slate-900">
                <div class="absolute -right-4 -bottom-4 opacity-5 group-hover:scale-125 transition-transform duration-500"><i class="fas fa-chart-pie text-9xl text-slate-500"></i></div>
                <div class="relative z-10 flex flex-col h-full justify-between">
                    <div>
                        <div class="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1 bg-slate-100 dark:bg-slate-700 inline-block px-2 py-0.5 rounded-md">Net Growth</div>
                        <div id="m_val_net" class="text-xl md:text-2xl font-black ${growthColor} drop-shadow-sm mt-1">Rp 0</div>
                    </div>
                    <div class="mt-4 text-[10px] font-bold text-slate-500 flex items-center gap-1.5 ${growthBg} w-fit px-3 py-1 rounded-full shadow-inner border backdrop-blur-sm">
                        <i class="fas fa-bolt text-[10px] text-yellow-500"></i> <span>MTD Performance</span>
                    </div>
                </div>
            </div>

            <!-- Card: Downgrade -->
            <div class="glass-card p-5 rounded-[2rem] border-b-4 border-orange-500 shadow-sm hover:shadow-xl group hover:-translate-y-2 transition-all duration-300 relative overflow-hidden bg-gradient-to-br from-white to-orange-50/50 dark:from-slate-800 dark:to-orange-900/20">
                <div class="absolute -right-4 -bottom-4 opacity-10 group-hover:scale-125 transition-transform duration-500"><i class="fas fa-sort-amount-down text-9xl text-orange-500"></i></div>
                <div class="relative z-10 flex flex-col h-full justify-between">
                    <div>
                        <div class="text-[10px] font-black text-orange-600 uppercase tracking-widest mb-1 bg-orange-100 dark:bg-orange-900/50 inline-block px-2 py-0.5 rounded-md">Quality Drop</div>
                        <div id="m_val_drop" class="text-xl md:text-2xl font-black text-orange-600 dark:text-orange-400 drop-shadow-sm mt-1">Rp 0</div>
                    </div>
                    <div class="mt-4 text-[10px] font-bold text-orange-600 flex items-center gap-1.5 bg-white/60 dark:bg-black/20 w-fit px-3 py-1 rounded-full shadow-inner backdrop-blur-sm">
                        <i class="fas fa-exclamation-triangle text-[10px]"></i> <span>${res.details.downgrade.length} Debitur</span>
                    </div>
                </div>
            </div>
        </div>

        <!-- LIST AREA (Floating Tabs & Rows) -->
        <div class="glass-card rounded-[2.5rem] shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-white/60 dark:border-slate-700 overflow-hidden bg-white/40 dark:bg-slate-900/40 pb-2">
            
            <!-- Segmented Control (Tabs gaya iOS) -->
            <div class="p-4 md:p-6 pb-2">
                <div class="flex p-1.5 bg-slate-200/50 dark:bg-slate-800/80 backdrop-blur-md gap-1 rounded-full shadow-inner overflow-x-auto custom-scrollbar">
                    <button onclick="switchMutasiTab(this, 'tab_new')" class="mut-btn active-mut flex-1 min-w-[90px] py-2.5 text-[10px] sm:text-[10px] font-black uppercase tracking-widest rounded-full transition-all duration-300">Pencairan</button>
                    <button onclick="switchMutasiTab(this, 'tab_lunas')" class="mut-btn flex-1 min-w-[90px] py-2.5 text-[10px] sm:text-[10px] font-black uppercase tracking-widest rounded-full transition-all duration-300 text-slate-500 hover:text-slate-800 dark:hover:text-white">Pelunasan</button>
                    <button onclick="switchMutasiTab(this, 'tab_drop')" class="mut-btn flex-1 min-w-[90px] py-2.5 text-[10px] sm:text-[10px] font-black uppercase tracking-widest rounded-full transition-all duration-300 text-slate-500 hover:text-slate-800 dark:hover:text-white">Downgrade</button>
                    <button onclick="switchMutasiTab(this, 'tab_rise')" class="mut-btn flex-1 min-w-[90px] py-2.5 text-[10px] sm:text-[10px] font-black uppercase tracking-widest rounded-full transition-all duration-300 text-slate-500 hover:text-slate-800 dark:hover:text-white">Upgrade</button>
                </div>
            </div>

            <!-- Area Data Tabel -->
            <div class="px-4 md:px-6 h-[500px] overflow-y-auto custom-scrollbar relative">
                <div id="tab_new" class="mutasi-tab py-2 animate-fade-in">${renderMutasiList(res.details.new_booking, 'NEW')}</div>
                <div id="tab_lunas" class="mutasi-tab hidden py-2 animate-fade-in">${renderMutasiList(res.details.repayment, 'LUNAS')}</div>
                <div id="tab_drop" class="mutasi-tab hidden py-2 animate-fade-in">${renderMutasiList(res.details.downgrade, 'DROP')}</div>
                <div id="tab_rise" class="mutasi-tab hidden py-2 animate-fade-in">${renderMutasiList(res.details.upgrade, 'RISE')}</div>
            </div>
        </div>
    </div>`;

    if (window.dakMutasiSeg) window.dakMutasiSeg(res, renderMutasiList);
    // --- TRIGGER ANIMASI ---
    animateValue('m_val_cair', oldCair, res.summary.booking_amt, 800, true);
    animateValue('m_val_lunas', oldLunas, res.summary.repayment_amt, 800, true);
    animateValue('m_val_net', oldNet, netGrowth, 1000, true);
    animateValue('m_val_drop', oldDrop, res.summary.downgrade_amt, 800, true);
    unlockMenu();
}

function renderMutasiList(data, type) {
    if(!data || data.length === 0) {
        return `<div class="flex flex-col items-center justify-center p-16 h-full text-slate-400 animate-pulse-slow">
                    <div class="bg-white/50 dark:bg-slate-800 w-24 h-24 rounded-full flex items-center justify-center shadow-inner mb-4">
                        <i class="fas fa-ghost text-5xl opacity-50"></i>
                    </div>
                    <p class="text-xs font-black uppercase tracking-widest">Tidak Ada Aktivitas</p>
                    <p class="text-[10px] mt-1 opacity-60">Belum ada pergerakan data di kategori ini.</p>
                </div>`;
    }

    const fmtIDR = v => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v || 0);

    return `
    <div class="flex flex-col gap-3 pb-4">
        ${data.map((r, idx) => {
            let badge = '';
            let amtColor = 'text-slate-700 dark:text-white';
            let iconBox = '';
            
            if(type === 'LUNAS') {
                badge = '<span class="px-3 py-1 rounded-full bg-rose-100 dark:bg-rose-900/40 text-rose-600 text-[10px] font-black tracking-widest uppercase border border-rose-200 dark:border-rose-800">Lunas</span>';
                amtColor = 'text-slate-400 line-through opacity-60';
                iconBox = '<div class="w-10 h-10 rounded-2xl bg-rose-50 dark:bg-rose-900/30 text-rose-500 dark:text-rose-400 flex items-center justify-center shrink-0 shadow-inner border border-rose-100 dark:border-rose-800/50"><i class="fas fa-check-double"></i></div>';
            } else if(type === 'NEW') {
                badge = '<span class="px-3 py-1 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 text-[10px] font-black tracking-widest uppercase border border-emerald-200 dark:border-emerald-800">Cair</span>';
                amtColor = 'text-emerald-600 dark:text-emerald-400';
                iconBox = '<div class="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-500 flex items-center justify-center shrink-0 shadow-inner border border-emerald-100"><i class="fas fa-hand-holding-usd"></i></div>';
            } else if(type === 'DROP') {
                badge = `<span class="px-3 py-1 rounded-full bg-orange-100 dark:bg-orange-900/40 text-orange-600 text-[10px] font-black tracking-widest uppercase border border-orange-200 dark:border-orange-800">K${r.kol_old} <i class="fas fa-arrow-right mx-1"></i> K${r.kol_new}</span>`;
                amtColor = 'text-orange-600 dark:text-orange-400';
                iconBox = '<div class="w-10 h-10 rounded-2xl bg-orange-50 text-orange-500 flex items-center justify-center shrink-0 shadow-inner border border-orange-100"><i class="fas fa-sort-amount-down"></i></div>';
            } else if(type === 'RISE') {
                badge = `<span class="px-3 py-1 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 text-[10px] font-black tracking-widest uppercase border border-blue-200 dark:border-blue-800">K${r.kol_old} <i class="fas fa-arrow-right mx-1"></i> K${r.kol_new}</span>`;
                amtColor = 'text-blue-600 dark:text-blue-400';
                iconBox = '<div class="w-10 h-10 rounded-2xl bg-blue-50 text-blue-500 flex items-center justify-center shrink-0 shadow-inner border border-blue-100"><i class="fas fa-level-up-alt"></i></div>';
            }

            return `
            <!-- Kartu Baris (Floating Row Bento) -->
            <div class="group bg-white/80 dark:bg-slate-800/80 backdrop-blur-md border border-slate-100 dark:border-slate-700/50 p-3.5 sm:p-4 rounded-2xl hover:shadow-[0_8px_30px_rgb(0,0,0,0.06)] hover:-translate-y-0.5 transition-all duration-300 cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4" onclick="if(typeof app.fetchDetail === 'function') app.fetchDetail('${r.loan}')">
                
                <!-- Info Kiri -->
                <div class="flex items-start gap-3">
                    ${iconBox}
                    <div class="flex flex-col">
                        <span class="font-black text-slate-800 dark:text-white text-xs sm:text-sm uppercase tracking-wide group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors line-clamp-1">${r.nama || 'Nasabah'}</span>
                        
                        <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 mt-1.5">
                            <span class="text-[10px] font-mono font-bold text-slate-500 bg-slate-100 dark:bg-slate-900/80 px-2 py-0.5 rounded shadow-inner"><i class="fas fa-fingerprint mr-1 opacity-50"></i>${r.loan}</span>
                            <span class="text-[10px] font-bold text-slate-500 uppercase bg-slate-100 dark:bg-slate-900/80 px-2 py-0.5 rounded shadow-inner"><i class="fas fa-building mr-1 opacity-50"></i>${r.br || '-'}</span>
                            <span class="text-[10px] font-bold text-slate-400 border border-slate-200 dark:border-slate-700 px-2 py-0.5 rounded hidden md:inline-block">${(r.segmen || 'UMUM').substring(0,20)}</span>
                        </div>
                    </div>
                </div>

                <!-- Info Kanan (Badge & Nominal) -->
                <div class="flex flex-row sm:flex-col items-center sm:items-end justify-between sm:justify-center border-t border-slate-100 dark:border-slate-700/50 sm:border-0 pt-3 sm:pt-0 mt-1 sm:mt-0">
                    <div class="mb-0 sm:mb-1.5">${badge}</div>
                    <div class="font-mono font-black ${amtColor} text-sm sm:text-base bg-white dark:bg-black/20 sm:bg-transparent px-3 py-1 sm:p-0 rounded-lg shadow-inner sm:shadow-none">
                        ${fmtIDR(r.os || r.amount || 0)}
                    </div>
                </div>
            </div>`;
        }).join('')}
    </div>`;
}

// Global Tab Switcher (Animasi gaya Segmented Control)
window.switchMutasiTab = function(btn, tabId) {
    // Sembunyikan semua tab content
    document.querySelectorAll('.mutasi-tab').forEach(el => el.classList.add('hidden'));
    
    // Kembalikan semua tombol ke style pasif
    document.querySelectorAll('.mut-btn').forEach(b => {
        b.classList.remove('active-mut', 'bg-white', 'dark:bg-slate-700', 'shadow-md', 'text-slate-800', 'dark:text-white', 'scale-105');
        b.classList.add('text-slate-500');
    });
    
    // Munculkan tab content target
    document.getElementById(tabId).classList.remove('hidden');
    
    // Aktifkan style tombol yang diklik
    btn.classList.remove('text-slate-500');
    btn.classList.add('active-mut', 'bg-white', 'dark:bg-slate-700', 'shadow-md', 'text-slate-800', 'dark:text-white', 'scale-105');
}


// =================================================================
// 1. VARIABLE GLOBAL & RESETTER
// =================================================================
var isSearching = false; 

// --- RENDER HALAMAN DATA KREDIT (MASTER) ---
function renderKreditPage() { 
    isSearching = false; 
    window.isServerSearchMode = false;

    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';
    var container = document.getElementById('view-kredit');
    if(!container) return; 

    // Render Struktur HTML Modern Playful (Compact & Safe Area)
    var html = `
    <div class="p-3 md:p-5 space-y-3 md:space-y-4 bg-transparent animate-fade-in">
        
        <!-- Header & Search -->
        <div class="bg-white/90 dark:bg-slate-800/90 backdrop-blur-xl border border-slate-200/60 dark:border-slate-700/50 p-3 md:p-4 rounded-[1.2rem] md:rounded-[1.5rem] shadow-sm flex flex-col xl:flex-row justify-between items-center gap-3 md:gap-4">
            <div class="flex items-center gap-3 w-full xl:w-auto">
                <div class="w-10 h-10 md:w-12 md:h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-500/30 shrink-0">
                    <i class="fas fa-database text-lg md:text-xl"></i>
                </div>
                <div>
                    <h2 class="text-base md:text-lg font-black text-slate-800 dark:text-white uppercase tracking-tighter leading-none">Data Master Kredit</h2>
                    <div class="flex items-center gap-1.5 mt-1">
                        <span class="inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.5 rounded text-[10px] font-black bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-300 uppercase tracking-wider">Live</span>
                        <span class="text-[10px] md:text-[10px] font-bold text-slate-500 uppercase tracking-widest" id="creditInfoStatus">Sinkronisasi...</span>
                    </div>
                </div>
            </div>
            <div class="flex gap-2 w-full xl:w-auto">
                <div class="relative flex-1 xl:w-64">
                    <input id="searchCreditInput" type="search" autocomplete="off" oninput="app.handleCreditLiveSearch(event)" onkeydown="app.handleSearchEnter(event)" placeholder="Ketik 1–2 huruf: nama, No. PK, rekening..." aria-label="Cari data kredit secara langsung" class="w-full pl-10 pr-10 py-3 md:py-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm md:text-base font-semibold outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 transition-all shadow-inner">
                    <i class="fas fa-search absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-400 text-[10px] md:text-xs"></i>
                </div>
                <button onclick="app.handleSearchEnter({key:'Enter'})" class="bg-blue-600 hover:bg-blue-700 text-white px-5 py-3 rounded-2xl text-xs md:text-sm font-black uppercase tracking-wider transition-all shadow-md active:scale-95 shrink-0">Cari</button>
                <button id="btnResetSearch" onclick="window.dakMasterKredit ? window.dakMasterKredit.resetAll() : app.resetSearchCredit()" class="hidden bg-rose-50 dark:bg-rose-900/30 hover:bg-rose-100 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800 px-3.5 py-2.5 rounded-2xl text-[11px] font-black transition-all active:scale-95 shrink-0"><i class="fas fa-rotate-left mr-1"></i>Reset</button>
            </div>
        </div>

        <!-- KPI & Charts Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-3 md:gap-4">
            <!-- KPI Kiri -->
            <div class="lg:col-span-4 flex flex-col sm:flex-row lg:flex-col gap-3 md:gap-4">
                <div class="glass-card p-4 md:p-5 rounded-[1.2rem] md:rounded-[1.5rem] border-l-[3px] border-blue-500 shadow-sm hover:shadow-md transition-all relative overflow-hidden bg-white/80 dark:bg-slate-800/80 flex-1 flex flex-col justify-center">
                    <div class="absolute -right-3 -bottom-3 opacity-5"><i class="fas fa-coins text-7xl text-blue-500"></i></div>
                    <div class="relative z-10">
                        <div class="text-[10px] md:text-[10px] font-black text-blue-600 bg-blue-50 dark:bg-blue-900/30 px-2 py-0.5 rounded-md inline-block uppercase tracking-widest mb-1 border border-blue-100 dark:border-blue-800/50">Total Outstanding</div>
                        <div class="text-xl md:text-3xl font-black text-slate-800 dark:text-white tracking-tighter" id="kr_os">...</div>
                    </div>
                </div>
                <div class="glass-card p-4 md:p-5 rounded-[1.2rem] md:rounded-[1.5rem] border-l-[3px] border-emerald-500 shadow-sm hover:shadow-md transition-all relative overflow-hidden bg-white/80 dark:bg-slate-800/80 flex-1 flex flex-col justify-center">
                    <div class="absolute -right-3 -bottom-3 opacity-5"><i class="fas fa-users text-7xl text-emerald-500"></i></div>
                    <div class="relative z-10">
                        <div class="text-[10px] md:text-[10px] font-black text-emerald-600 bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 rounded-md inline-block uppercase tracking-widest mb-1 border border-emerald-100 dark:border-emerald-800/50">Total Debitur</div>
                        <div class="text-xl md:text-3xl font-black text-slate-800 dark:text-white tracking-tighter" id="kr_noa">...</div>
                    </div>
                </div>
            </div>

            <!-- Charts Kanan (v1612 Live Synchronized Interactive) -->
            <div class="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
                <div class="glass-card p-3 md:p-4 rounded-[1.2rem] md:rounded-[1.5rem] bg-white/85 dark:bg-slate-800/85 flex flex-col min-h-[260px] md:h-[290px] shadow-sm">
                    <div class="text-[10px] md:text-xs font-black mb-2 flex items-center gap-2 text-slate-700 dark:text-slate-200 uppercase tracking-wider shrink-0">
                        <div class="w-7 h-7 rounded-lg bg-purple-100 dark:bg-purple-900/40 text-purple-600 flex items-center justify-center text-sm shrink-0"><i class="fas fa-chart-pie"></i></div>
                        <span class="truncate">Komposisi Kredit</span>
                        <div class="flex items-center gap-1.5 ml-auto">
                            <div class="dak-npl-mettoggle" id="dakKrLvlToggle">
                                <button type="button" class="is-on" data-kr-lvl="leaf" onclick="window.dakMasterKredit && window.dakMasterKredit.setCompLevel('leaf')">Detail</button>
                                <button type="button" data-kr-lvl="root" onclick="window.dakMasterKredit && window.dakMasterKredit.setCompLevel('root')">Induk</button>
                            </div>
                            <div class="dak-npl-mettoggle" id="dakKrMetToggle">
                                <button type="button" class="is-on" data-kr-met="os" onclick="window.dakMasterKredit && window.dakMasterKredit.setMetric('os')">Rp</button>
                                <button type="button" data-kr-met="noa" onclick="window.dakMasterKredit && window.dakMasterKredit.setMetric('noa')">NOA</button>
                            </div>
                        </div>
                    </div>
                    <div class="dak-kr-vizsplit flex-1 min-h-0">
                        <div class="dak-kr-doughnut-wrap"><canvas id="chKr1"></canvas></div>
                        <div class="dak-kr-sideleg" id="dakKrCompLeg"></div>
                    </div>
                </div>
                <div class="glass-card p-3 md:p-4 rounded-[1.2rem] md:rounded-[1.5rem] bg-white/85 dark:bg-slate-800/85 flex flex-col min-h-[260px] md:h-[290px] shadow-sm">
                    <div class="text-[10px] md:text-xs font-black mb-2 flex items-center gap-2 text-slate-700 dark:text-slate-200 uppercase tracking-wider shrink-0">
                        <div class="w-7 h-7 rounded-lg bg-orange-100 dark:bg-orange-900/40 text-orange-600 flex items-center justify-center text-sm shrink-0"><i class="fas fa-chart-bar"></i></div>
                        <span class="truncate">Top 6 Sektor</span>
                        <button type="button" id="dakKrExclLain" class="dak-kr-minitoggle ml-auto" onclick="window.dakMasterKredit && window.dakMasterKredit.toggleExclLain()" title="Sembunyikan Sektor Lainnya agar sektor spesifik terlihat jelas">Tanpa "Lainnya"</button>
                    </div>
                    <div class="flex-1 relative w-full min-h-[185px]"><canvas id="chKr2"></canvas></div>
                </div>
            </div>
        </div>
        <div id="creditChartInsight" class="hidden rounded-2xl border border-blue-200 dark:border-blue-900 bg-blue-50/80 dark:bg-blue-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3" aria-live="polite">
            <div class="min-w-0"><div class="text-[10px] font-black uppercase tracking-wider text-blue-700 dark:text-blue-300">Filter diagram aktif</div><div id="creditChartFilterLabel" class="text-sm font-bold text-slate-800 dark:text-white truncate"></div></div>
            <button type="button" onclick="app.clearCreditChartFilter()" class="px-4 py-2 rounded-xl bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 text-xs font-black shadow-sm border border-blue-100 dark:border-blue-900"><i class="fas fa-times mr-1"></i>Hapus filter</button>
        </div>

        <!-- Table Daftar Debitur -->
        <div id="dakKrActiveChips" class="dak-kr-chips" hidden></div>
        <div class="glass-card rounded-[1.2rem] md:rounded-[1.5rem] overflow-hidden flex flex-col min-h-[380px] max-h-[640px] shadow-sm bg-white/85 dark:bg-slate-900/85 pb-1">
            <div class="dak-kr-toolbar" id="dakKrToolbar">
                    <div class="dak-dc-pills is-compact" role="group" aria-label="Filter kolektibilitas master kredit">
                        <button type="button" class="dak-dc-pill is-on" data-kr-kol="ALL" onclick="window.dakDataSuite && window.dakDataSuite.filterCreditKol('ALL')">Semua <b id="dakKrCntAll"></b></button>
                        <button type="button" class="dak-dc-pill" data-kr-kol="1" onclick="window.dakDataSuite && window.dakDataSuite.filterCreditKol('1')">KOL 1 <b id="dakKrCnt1"></b></button>
                        <button type="button" class="dak-dc-pill" data-kr-kol="2" onclick="window.dakDataSuite && window.dakDataSuite.filterCreditKol('2')">KOL 2 <b id="dakKrCnt2"></b></button>
                        <button type="button" class="dak-dc-pill" data-kr-kol="NPL" onclick="window.dakDataSuite && window.dakDataSuite.filterCreditKol('NPL')">NPL (3–5) <b id="dakKrCntNpl"></b></button>
                    </div>
                    <div class="dak-kr-right">
                        <select id="dakKrUnitSel" class="dak-ops-sel" onchange="window.dakMasterKredit && window.dakMasterKredit.apply()" aria-label="Filter unit kerja"><option value="ALL">Semua Unit</option></select>
                        <select id="dakKrSortSel" class="dak-ops-sel" onchange="window.dakMasterKredit && window.dakMasterKredit.apply()" aria-label="Urutkan master kredit">
                            <option value="os_desc">OS Terbesar</option>
                            <option value="tgk_desc">Tunggakan Terbesar</option>
                            <option value="kol_desc">KOL Tertinggi</option>
                            <option value="nama_asc">Nama A–Z</option>
                        </select>
                        <button type="button" class="dak-kr-exportbtn" onclick="window.dakDataSuite && window.dakDataSuite.exportCreditCSV()"><i class="fas fa-file-csv"></i> CSV</button>
                    </div>
                </div>
                <div class="overflow-auto flex-1 custom-scrollbar px-1 pt-1">
                <table class="w-full text-left text-[10px] md:text-xs whitespace-nowrap border-separate border-spacing-y-1">
                    <thead class="bg-slate-50/90 dark:bg-slate-800/90 text-slate-500 sticky top-0 z-10 shadow-sm rounded-md backdrop-blur-md">
                        <tr class="text-[10px] md:text-[10px] font-black uppercase tracking-widest">
                            <th class="p-2.5 md:p-3 rounded-l-md cursor-pointer hover:text-blue-600 transition" onclick="app.sortKredit('nama')">Identitas Debitur <i class="fas fa-sort text-slate-300 ml-1"></i></th>
                            <th class="p-2.5 md:p-3 text-center">No. Perjanjian</th>
                            <th class="p-2.5 md:p-3 text-center">Status</th>
                            <th class="p-2.5 md:p-3 text-right hidden sm:table-cell">Plafond Limit</th>
                            <th class="p-2.5 md:p-3 text-right rounded-r-md cursor-pointer hover:text-blue-600 transition" onclick="app.sortKredit('os')">Baki Debet <i class="fas fa-sort text-slate-300 ml-1"></i></th>
                        </tr>
                    </thead>
                    <tbody id="creditTableBody" class="before:block before:h-1 divide-y divide-slate-100/50 dark:divide-slate-800/50">
                    <!-- Data disuntikkan oleh JS -->
                    </tbody>
                </table>
            </div>
        </div>
    </div>`;

    container.innerHTML = html;
    window.creditLiveSearchTimer = null;
    window.creditSearchSequence = 0;
    window.creditChartFilter = null;

    var branchVal = document.getElementById('selBranch')?.value || 'ALL';
    var dateVal = document.getElementById('selDate')?.value || '';

    google.script.run
    .withSuccessHandler(function(res) {
        window.unlockSearch(); 
        if(res.error) {
             var tb = document.getElementById('creditTableBody');
             if(tb) tb.innerHTML = `<tr><td colspan="5" class="p-10 text-center text-red-500 font-bold bg-red-50 rounded-xl m-4 inline-block">${res.error}</td></tr>`;
        } else {
             window.allCreditData = res.list || [];
             // v1612 Guard: jika data lokal sudah aktif atau user sudah mengetik pencarian, JANGAN timpa tabel/KPI!
             const curQ = (document.getElementById('searchCreditInput')?.value || '').trim();
             if ((window.dakMasterKredit && window.dakMasterKredit.hasLocal()) || curQ) {
                return;
             }
             const totalOS = res.totalOS || 0; 
             const totalNOA = res.totalNOA || 0;
             document.getElementById('kr_os').innerText = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(totalOS);
             document.getElementById('kr_noa').innerText = totalNOA.toLocaleString('id-ID');
             document.getElementById('creditInfoStatus').innerHTML = `<span class="bg-blue-100 text-blue-600 px-2 py-0.5 rounded shadow-inner">Live</span> ${totalNOA.toLocaleString('id-ID')} Rekening`;
             renderCreditRows(res.list);
             if (typeof updateCreditCharts === 'function') updateCreditCharts(res.list);
        }
    })
    .withFailureHandler(function(err) {
         window.unlockSearch();
         var tb = document.getElementById('creditTableBody');
         if(tb) tb.innerHTML = `<tr><td colspan="5" class="p-10 text-center text-red-500 font-bold"><i class="fas fa-wifi text-3xl mb-3 block"></i>FAILURE: ${err.message}</td></tr>`;
    })
    .searchCreditGlobal(branchVal, dateVal, ''); 

    if(typeof unlockMenu === 'function') unlockMenu();
}


// V63: Grafik Data Kredit dirender eksplisit setelah data berhasil dimuat.
function updateCreditCharts(rows) {
    if (window.dakMasterKredit && window.dakMasterKredit.hasLocal()) { window.dakMasterKredit.renderCharts(); return; }
    window.creditChartSourceRows = Array.isArray(rows) ? rows : [];
    const branch=document.getElementById('selBranch')?.value||'ALL';
    const date=document.getElementById('selDate')?.value||'';
    const status=document.getElementById('creditInfoStatus');
    if(status) status.textContent='Menghitung komposisi seluruh portofolio…';
    google.script.run.withSuccessHandler(res=>{
        if(!res||res.error) { if(status)status.textContent=res?.error||'Agregasi portofolio gagal'; return; }
        window.creditPortfolioAnalytics=res;
        const fmt=v=>new Intl.NumberFormat('id-ID',{notation:'compact',maximumFractionDigits:1}).format(v||0);
        const money=v=>new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(v||0);
        const draw=(id,type,items,label,field)=>{
            const canvas=document.getElementById(id); if(!canvas)return;
            if(charts[id]){charts[id].destroy();delete charts[id];}
            const old=canvas.parentElement?.querySelector('.chart-empty-state');if(old)old.remove();
            if(!items?.length){const n=document.createElement('div');n.className='chart-empty-state absolute inset-0 flex items-center justify-center text-center text-xs text-slate-400 p-4';n.textContent='Tidak ada data untuk divisualisasikan';canvas.parentElement?.appendChild(n);return;}
            const labels=items.map(x=>x.label), values=items.map(x=>x.os);
            charts[id]=new Chart(canvas.getContext('2d'),{type,data:{labels,datasets:[{label,data:values,backgroundColor:['#7c3aed','#2563eb','#0d9488','#f59e0b','#e11d48','#64748b','#0891b2','#9333ea','#14b8a6','#f97316','#64748b','#0ea5e9'],borderColor:'#fff',borderWidth:2,borderRadius:type==='bar'?7:0,hoverOffset:type==='doughnut'?12:0}]},options:{responsive:true,maintainAspectRatio:false,indexAxis:type==='bar'?'y':'x',onClick:(evt,active)=>{if(!active?.length)return;const item=items[active[0].index];setTimeout(()=>window.loadCreditPortfolioDrilldown(field,item.label,item),0);},onHover:(evt,active)=>{canvas.style.cursor=active?.length?'pointer':'default';},plugins:{legend:{display:type!=='bar',position:'bottom',onClick:(evt,item,legend)=>{const d=items[item.index];window.loadCreditPortfolioDrilldown(field,d.label,d);},labels:{boxWidth:11,padding:12,font:{size:10},usePointStyle:true}},tooltip:{callbacks:{label:c=>`${fmt(c.parsed.y??c.parsed)} · ${money(c.parsed.y??c.parsed)}`}}},scales:type==='bar'?{x:{beginAtZero:true,ticks:{callback:v=>fmt(v)}},y:{ticks:{font:{size:10}}}}:{}}});
        };
        draw('chKr1','doughnut',res.composition||[],'Outstanding','composition');
        draw('chKr2','bar',res.sectors||[],'Outstanding','sektor');
        if(status)status.innerHTML=`<span class="bg-blue-100 text-blue-600 px-2 py-0.5 rounded">Portofolio penuh</span> ${Number(res.totalNOA||0).toLocaleString('id-ID')} rekening · ${money(res.totalOS)}`;
    }).withFailureHandler(err=>{if(status)status.textContent='Gagal memuat agregasi: '+(err?.message||err);}).getCreditPortfolioAnalytics(branch,date,'','',0,0);
}
window.loadCreditPortfolioDrilldown=function(field,label,meta){
    const branch=document.getElementById('selBranch')?.value||'ALL',date=document.getElementById('selDate')?.value||'';
    const tbody=document.getElementById('creditTableBody');if(tbody)tbody.innerHTML='<tr><td colspan="5" class="p-10 text-center text-blue-600"><i class="fas fa-spinner fa-spin mr-2"></i>Memuat seluruh rekening kategori…</td></tr>';
    const caption=(field==='sektor'?'Sektor ekonomi: ':'Komposisi kredit: ')+label;
    google.script.run.withSuccessHandler(res=>{
        if(!res||res.error){if(tbody)tbody.innerHTML=`<tr><td colspan="5" class="p-8 text-center text-rose-600">${res?.error||'Gagal mengambil detail'}</td></tr>`;return;}
        window.creditChartFilter={field,label};renderCreditRows(res.list||[]);
        const panel=document.getElementById('creditChartInsight'),text=document.getElementById('creditChartFilterLabel');if(panel)panel.classList.remove('hidden');
        if(text)text.textContent=`${caption} · ${Number(res.totalNOA||0).toLocaleString('id-ID')} rekening · ${new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(res.totalOS||0)} · menampilkan ${res.list?.length||0} pertama`;
        const info=document.getElementById('creditInfoStatus');if(info)info.textContent='Drill-down portofolio penuh';
    }).withFailureHandler(err=>{if(tbody)tbody.innerHTML=`<tr><td colspan="5" class="p-8 text-center text-rose-600">${err?.message||err}</td></tr>`;}).getCreditPortfolioAnalytics(branch,date,field,label,0,100);
};
window.applyCreditChartFilter=function(field,label,caption){window.loadCreditPortfolioDrilldown(field,label,{label});};
window.clearCreditChartFilter=function(){window.creditChartFilter=null;const panel=document.getElementById('creditChartInsight');if(panel)panel.classList.add('hidden');const q=document.getElementById('searchCreditInput')?.value?.trim();if(q)window.runCreditLiveSearch(q);else{const branch=document.getElementById('selBranch')?.value||'ALL',date=document.getElementById('selDate')?.value||'';google.script.run.withSuccessHandler(res=>{if(res&&!res.error){renderCreditRows(res.list||[]);const i=document.getElementById('creditInfoStatus');if(i)i.textContent=`Portofolio penuh · ${Number(res.totalNOA||0).toLocaleString('id-ID')} rekening`;}}).searchCreditGlobal(branch,date,'');}};
// =================================================================
// 2. HANDLER SEARCH & UTILITIES
// =================================================================
window.handleCreditLiveSearch=function(e){const input=e?.target?.id==='searchCreditInput'?e.target:document.getElementById('searchCreditInput');if(!input)return;const keyword=String(input.value||'').trim();clearTimeout(window.creditLiveSearchTimer);if(!keyword){window.resetSearchCredit();return;}window.creditLiveSearchTimer=setTimeout(()=>window.runCreditLiveSearch(keyword),(window.dakMasterKredit&&window.dakMasterKredit.hasLocal())?60:240);};
window.runCreditLiveSearch=function(keyword){keyword=String(keyword||'').trim();if(window.dakMasterKredit&&window.dakMasterKredit.hasLocal()){window.dakMasterKredit.apply(keyword);return;}if(!keyword){window.resetSearchCredit();return;}const seq=window.creditSearchSequence=(window.creditSearchSequence||0)+1;isSearching=true;const input=document.getElementById('searchCreditInput');if(input)input.classList.add('ring-2','ring-blue-500/20');const info=document.getElementById('creditInfoStatus');if(info)info.textContent='Mencari "'+keyword+'"…';const tbody=document.getElementById('creditTableBody');if(tbody)tbody.innerHTML='<tr><td colspan="5" class="p-10 md:p-16 text-center"><div class="inline-flex items-center gap-3 text-blue-600 font-bold"><i class="fas fa-circle-notch fa-spin text-xl"></i><span>Mencari data kredit…</span></div></td></tr>';const branch=document.getElementById('selBranch')?.value||'ALL',date=document.getElementById('selDate')?.value||'';google.script.run.withSuccessHandler(res=>{if(seq!==window.creditSearchSequence)return;window.onSearchResult(res);}).withFailureHandler(err=>{if(seq!==window.creditSearchSequence)return;window.onSearchFail(err);}).searchCreditGlobal(branch,date,keyword);};
window.handleSearchEnter=function(e){if(e?.key!=='Enter')return;if(typeof e.preventDefault==='function')e.preventDefault();clearTimeout(window.creditLiveSearchTimer);const keyword=document.getElementById('searchCreditInput')?.value?.trim()||'';if(keyword)window.runCreditLiveSearch(keyword);else window.resetSearchCredit();};

window.onSearchResult = function(res) {
    window.unlockSearch(); 
    var tbody = document.getElementById('creditTableBody');
    if (!tbody) return; 

    if (res.error) { 
        tbody.innerHTML = `<tr><td colspan="5" class="p-10 text-center"><div class="bg-rose-50 text-rose-500 font-bold text-xs p-4 rounded-xl inline-block shadow-inner">${res.error}</div></td></tr>`;
        return; 
    }
    
    var displayData = res.list || [];
    var isLimited = false;
    if (displayData.length > 100) {
        displayData = displayData.slice(0, 100);
        isLimited = true;
    }
    
    renderCreditRows(displayData);
    
    var infoEl = document.getElementById('creditInfoStatus');
    if (infoEl) {
        var msg = `<span class="bg-emerald-100 text-emerald-600 px-2 py-0.5 rounded shadow-inner">Ditemukan</span> <b>${res.count}</b> kecocokan.`;
        if (isLimited) msg += " (Top 100)";
        infoEl.innerHTML = msg;
    }
    
    var btnReset = document.getElementById('btnResetSearch');
    if (btnReset) btnReset.classList.remove('hidden');
    
    window.isServerSearchMode = true;
}

window.onSearchFail = function(err) {
    window.unlockSearch();
    var tbody = document.getElementById('creditTableBody');
    if(tbody) tbody.innerHTML = `<tr><td colspan="5" class="p-10 text-center"><div class="bg-rose-50 text-rose-500 text-xs font-bold p-4 rounded-xl inline-block shadow-inner">Koneksi Gagal. Silakan coba lagi.</div></td></tr>`;
}

window.unlockSearch = function() {
    isSearching = false; 
    var inputEl = document.getElementById('searchCreditInput');
    if(inputEl) {
        inputEl.disabled = false;
        inputEl.classList.remove('opacity-50','ring-2','ring-blue-500/20');
    }
}

window.resetSearchCredit = function() {
    clearTimeout(window.creditLiveSearchTimer);
    window.creditSearchSequence=(window.creditSearchSequence||0)+1;
    isSearching=false;
    const searchInput=document.getElementById('searchCreditInput');
    if(searchInput) searchInput.value = '';
    window.creditChartFilter=null;
    const chartPanel=document.getElementById('creditChartInsight'); if(chartPanel) chartPanel.classList.add('hidden');
    if(window.allCreditData) {
        renderCreditRows(window.allCreditData);
        var infoEl = document.getElementById('creditInfoStatus');
        if(infoEl) infoEl.innerHTML = `<span class="bg-blue-100 text-blue-600 px-2 py-0.5 rounded shadow-inner">Live</span> Menampilkan 50 data teratas`;
    }
    document.getElementById('btnResetSearch')?.classList.add('hidden');
    window.isServerSearchMode = false;
}

// =================================================================
// 3. RENDER ROWS & SORTING (MODERN PLAYFUL ROW)
// =================================================================
window.renderCreditRows = renderCreditRows;
function renderCreditRows(data) {
    if (!window.__dakKrFromFilter) {
        window.__dakKrSourceRows = Array.isArray(data) ? data : [];
        if (window.dakDataSuite && window.dakDataSuite.syncCreditCounts) window.dakDataSuite.syncCreditCounts(window.__dakKrSourceRows);
    }
    window.__dakKrVisibleRows = Array.isArray(data) ? data : [];
    var tbody = document.getElementById('creditTableBody');
    if(!tbody) return;
    
    var fmtIDR = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v || 0);

    if(!data || data.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="5" class="p-16 md:p-24 text-center animate-fade-in">
                    <div class="flex flex-col items-center justify-center space-y-3">
                        <div class="w-16 h-16 bg-slate-100 dark:bg-slate-800 rounded-full flex items-center justify-center shadow-inner border border-slate-200 dark:border-slate-700">
                            <i class="fas fa-ghost text-2xl text-slate-300"></i>
                        </div>
                        <div>
                            <p class="text-xs font-black tracking-widest uppercase text-slate-400">Pencarian Kosong</p>
                            <p class="text-[10px] font-bold text-slate-400 mt-1">Coba gunakan kata kunci lain.</p>
                        </div>
                    </div>
                </td>
            </tr>`;
        return;
    }

    tbody.innerHTML = data.map((r, idx) => {
        var k = parseInt(r.kol) || 1; 
        
        var kolConfig = {
            1: { bg: 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600', icon: 'fa-check-circle' },
            2: { bg: 'bg-amber-100 dark:bg-amber-900/40 text-amber-600', icon: 'fa-exclamation-circle' },
            3: { bg: 'bg-orange-100 dark:bg-orange-900/40 text-orange-600', icon: 'fa-exclamation-triangle' },
            4: { bg: 'bg-rose-100 dark:bg-rose-900/40 text-rose-600', icon: 'fa-skull' },
            5: { bg: 'bg-red-600 text-white shadow-md animate-pulse-slow', icon: 'fa-skull-crossbones' },
            'E': { bg: 'bg-blue-100 dark:bg-blue-900/40 text-blue-600', icon: 'fa-star' }
        };
        
        var style = kolConfig[k] || kolConfig[1];
        var isNpl = (k >= 3 && k <= 5);
        var bakiColor = isNpl ? 'text-red-600 dark:text-red-400' : 'text-slate-800 dark:text-white';
        var safeNama = String(r.nama || '-').replace(/'/g, "\\'");
        
        return `
        <tr class="hover:bg-blue-50/50 dark:hover:bg-slate-800/50 transition-colors group cursor-pointer border-b border-slate-100/50 dark:border-slate-800/50 animate-fade-in" style="animation-delay: ${Math.min(idx * 10, 500)}ms" onclick="if(window.app && typeof window.app.fetchDetail === 'function') window.app.fetchDetail('${r.loan}')">
            
            <td class="p-2 md:p-3 rounded-l-md align-middle">
                <div class="flex items-center gap-2.5">
                    <div class="w-8 h-8 md:w-10 md:h-10 rounded-xl bg-slate-100 dark:bg-slate-700 flex items-center justify-center shrink-0 text-slate-500 shadow-inner border border-slate-200/50 group-hover:scale-110 group-hover:bg-blue-100 group-hover:text-blue-500 transition-all">
                        <i class="fas fa-user text-xs"></i>
                    </div>
                    <div class="min-w-0">
                        <div class="font-black text-[11px] md:text-xs text-slate-800 dark:text-white uppercase truncate">${window.dakMasterKredit ? window.dakMasterKredit.hi(r.nama || '-') : (window.escapeHTML ? window.escapeHTML(r.nama || '-') : (r.nama || '-'))}</div>
                        <div class="text-[10px] font-bold text-slate-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                            <span class="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-slate-200/60 dark:border-slate-700 font-mono"><i class="fas fa-fingerprint text-blue-400"></i> ${window.dakMasterKredit ? window.dakMasterKredit.hi(r.loan || '-') : (r.loan || '-')}</span>
                            ${r.br ? `<span class="bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-300 px-1.5 py-0.5 rounded text-[9.5px] font-extrabold uppercase">${window.escapeHTML ? window.escapeHTML(r.br) : r.br}</span>` : ''}
                        </div>
                    </div>
                </div>
            </td>
            
            <td class="p-2 md:p-3 text-center align-middle hidden sm:table-cell">
                <div class="text-[10px] md:text-[10px] font-bold text-slate-500 bg-slate-50 dark:bg-slate-800 px-2 py-1 rounded-md inline-block border border-slate-200/50">
                    <i class="fas fa-file-contract text-blue-500"></i> ${r.pk || '-'}
                </div>
            </td>
            
            <td class="p-2 md:p-3 text-center align-middle">
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded shadow-sm text-[10px] md:text-[10px] font-black uppercase tracking-wider border ${style.bg}">
                    <i class="fas ${style.icon}"></i> KOL ${k}
                </span>
            </td>
            
            <td class="p-2 md:p-3 text-right align-middle hidden lg:table-cell">
                <div class="text-[10px] md:text-[10px] font-bold text-slate-400 font-mono tracking-tighter">${fmtIDR(r.plafond)}</div>
            </td>
            
            <td class="p-2 md:p-3 text-right align-middle rounded-r-md">
                <div class="font-mono font-black ${bakiColor} text-[11px] md:text-[13px] group-hover:text-blue-600 transition-colors tracking-tighter">${fmtIDR(r.os)}</div>
                <div class="text-[10px] font-bold text-slate-400 mt-0.5 flex justify-end items-center gap-1.5">
                    <span><i class="far fa-calendar-alt"></i> ${r.tgl_jt || r.jt || '-'}</span>
                    <button type="button" class="dak-row-detailbtn" onclick="event.stopPropagation();if(window.app&&window.app.fetchDetail)window.app.fetchDetail('${r.loan}')">Detail ›</button>
                </div>
            </td>
        </tr>`;
    }).join('');
}

// Fungsi Filter Client-Side (Sangat Cepat)
window.filterCreditTable = function(keyword) {
    if(!window.allCreditData) return;
    var k = keyword.toLowerCase();
    
    var filtered = window.allCreditData.filter(item => 
        (item.nama && item.nama.toLowerCase().includes(k)) || 
        (item.loan && item.loan.includes(k)) ||
        (item.pk && item.pk.toLowerCase().includes(k))
    );
    
    renderCreditRows(filtered.slice(0, 100));
};

window.sortKredit = function(key) {
    if(window.dakMasterKredit && window.dakMasterKredit.hasLocal()) { window.dakMasterKredit.toggleSort(key); return; }
    if(!window.allCreditData) return;
    
    // Init state jika belum ada
    app.state = app.state || {};
    if(!app.state.krSort) app.state.krSort = { key: 'os', asc: false };
    
    if(app.state.krSort.key === key) {
        app.state.krSort.asc = !app.state.krSort.asc; 
    } else { 
        app.state.krSort.key = key; 
        app.state.krSort.asc = false;
    }
    
    window.allCreditData.sort((a,b) => { 
        if(key === 'os') return app.state.krSort.asc ? a.os - b.os : b.os - a.os; 
        if(key === 'nama') return app.state.krSort.asc ? a.nama.localeCompare(b.nama) : b.nama.localeCompare(a.nama); 
        return 0; 
    });
    
    renderCreditRows(window.allCreditData.slice(0,100));
};


// =================================================================
// 4. TREND PERFORMANCE (WIDGET STYLE)
// =================================================================
function renderTrend(res) {
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';
    
    var container = document.getElementById('view-trend');
    if(!container) return;

    // Perhitungan untuk skala chart HTML murni
    const maxOS = Math.max(...res.map(x => x.os));
    const last = res[res.length-1];
    const first = res[0];
    const fmtIDR = v => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v);

    container.innerHTML = `
    <div class="p-3 md:p-5 space-y-3 md:space-y-4 fade-in">
        
        <!-- Header -->
        <div class="bg-white/90 dark:bg-slate-800/90 backdrop-blur-xl border border-slate-200/60 dark:border-slate-700/50 p-3 md:p-4 rounded-[1.2rem] md:rounded-[1.5rem] shadow-sm flex items-center gap-3">
            <div class="w-10 h-10 md:w-12 md:h-12 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center shadow-md transform -rotate-3 shrink-0">
                <i class="fas fa-chart-line text-lg md:text-xl"></i>
            </div>
            <div>
                <h3 class="font-black text-lg md:text-xl text-slate-800 dark:text-white tracking-tight leading-none">Trend Performance</h3>
                <p class="text-[10px] md:text-[10px] font-bold text-slate-500 mt-1 uppercase tracking-widest">OS Volume vs Kualitas (NPL)</p>
            </div>
        </div>

        <!-- HTML Based Chart Area -->
        <div class="glass-card p-4 md:p-6 rounded-[1.5rem] md:rounded-[2rem] shadow-sm border border-white/60 dark:border-slate-700/50 bg-white/60 dark:bg-slate-900/60 flex flex-col">
            <div class="flex items-end justify-between h-[200px] md:h-[280px] gap-1.5 md:gap-4 mt-2 relative">
                ${res.map(d => {
                    let hPct = (d.os / maxOS) * 80; // Sisakan ruang atas
                    let nplRatio = (d.npl/d.os*100);
                    let barColor = nplRatio > 5 ? 'from-red-400 to-rose-600' : 'from-blue-400 to-indigo-600';
                    let dotColor = nplRatio > 5 ? 'bg-red-500 ring-red-200 shadow-[0_0_10px_rgba(239,68,68,0.8)]' : 'bg-emerald-500 ring-emerald-200 shadow-[0_0_10px_rgba(16,185,129,0.8)]';
                    let dotPos = Math.min(nplRatio * 10, 95); // Skala visual NPL (10x ratio)

                    return `
                    <div class="group relative flex flex-col items-center justify-end w-full h-full cursor-pointer">
                        
                        <!-- Floating Tooltip -->
                        <div class="absolute bottom-full mb-3 hidden group-hover:flex flex-col bg-slate-800/95 backdrop-blur-md text-white text-[10px] md:text-[10px] p-2.5 rounded-xl shadow-xl z-20 w-32 md:w-40 text-center border border-slate-600 transform transition-all animate-pop-in">
                            <div class="font-black text-blue-300 uppercase tracking-widest mb-1 border-b border-slate-600 pb-1">${d.label}</div>
                            <div class="font-mono mt-1">OS: ${(d.os/1e9).toFixed(1)} M</div>
                            <div class="font-mono font-bold ${nplRatio>5 ? 'text-red-400' : 'text-emerald-400'}">NPL: ${nplRatio.toFixed(2)}%</div>
                        </div>
                        
                        <!-- Floating Dot Indicator -->
                        <div class="absolute w-2.5 h-2.5 md:w-3.5 md:h-3.5 rounded-full border border-white z-10 ${dotColor} ring-2 transition-all duration-500 group-hover:scale-125" 
                             style="bottom: ${dotPos}%;"></div>
                        
                        <!-- Gradient Bar -->
                        <div class="w-full md:w-12 rounded-t-md md:rounded-t-xl bg-gradient-to-t ${barColor} opacity-70 group-hover:opacity-100 transition-all duration-500 relative shadow-inner" style="height: ${hPct}%">
                             <div class="absolute top-1 left-0 right-0 text-center text-[10px] md:text-[10px] text-white/90 font-black hidden md:block">${nplRatio.toFixed(1)}%</div>
                        </div>
                        
                        <!-- Label Bulan -->
                        <div class="mt-2 text-[10px] md:text-[10px] text-slate-500 font-bold truncate w-full text-center">${d.label.split(' ')[0]}</div>
                    </div>`;
                }).join('')}
            </div>
            
            <!-- Legend -->
            <div class="mt-6 pt-4 border-t border-slate-200/50 dark:border-slate-700/50 flex flex-wrap items-center justify-center gap-4 md:gap-8 text-[10px] md:text-[10px] font-black text-slate-500 uppercase tracking-widest">
                <div class="flex items-center gap-1.5"><div class="w-3 h-3 bg-gradient-to-t from-blue-400 to-indigo-600 rounded-sm shadow-sm"></div> Volume Kredit (OS)</div>
                <div class="flex items-center gap-1.5"><div class="w-2.5 h-2.5 bg-red-500 rounded-full border border-white ring-2 ring-red-200 shadow-sm"></div> Trend NPL Ratio</div>
            </div>
        </div>

        <!-- Insights Bento -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
             <div class="glass-card p-4 md:p-5 rounded-[1.2rem] md:rounded-[1.5rem] border-l-[3px] border-blue-500 bg-blue-50/50 dark:bg-blue-900/10 flex flex-col justify-center">
                <div class="font-black text-blue-700 dark:text-blue-400 text-[10px] md:text-[11px] mb-1.5 uppercase tracking-widest flex items-center gap-1.5"><i class="fas fa-chart-line"></i> Growth Insight</div>
                <div class="text-[10px] md:text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Posisi kredit terakhir tercatat <b class="font-mono text-blue-600 dark:text-blue-400">${fmtIDR(last.os)}</b>.
                    Trend volume menunjukkan pergerakan yang <b class="${last.os > first.os ? 'text-emerald-600' : 'text-rose-600'}">${last.os > first.os ? 'POSITIF (Ekspansi)' : 'NEGATIF (Kontraksi)'}</b> dibandingkan awal periode pengamatan.
                </div>
             </div>
             <div class="glass-card p-4 md:p-5 rounded-[1.2rem] md:rounded-[1.5rem] border-l-[3px] border-orange-500 bg-orange-50/50 dark:bg-orange-900/10 flex flex-col justify-center">
                <div class="font-black text-orange-700 dark:text-orange-400 text-[10px] md:text-[11px] mb-1.5 uppercase tracking-widest flex items-center gap-1.5"><i class="fas fa-exclamation-triangle"></i> Risk Insight</div>
                <div class="text-[10px] md:text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Rasio NPL terkini berada di level <b class="font-mono text-orange-600 dark:text-orange-400">${(last.npl/last.os*100).toFixed(2)}%</b>.
                    Waspadai jika titik rasio NPL (Dot) bergerak melampaui tinggi batang volume kredit.
                </div>
             </div>
        </div>
    </div>`;
    unlockMenu();
}

    
  let detailRequestSequence = 0;
  function renderDetailSkeleton() {
      const modal = el('modalDetail');
      const content = el('detailContent');
      if (!modal || !content) return;
      modal.classList.remove('hidden');
      modal.style.zIndex = '10050';
      modal.setAttribute('aria-hidden', 'false');
      content.innerHTML = `
        <div class="animate-pulse space-y-4 p-1" aria-live="polite" aria-label="Memuat detail debitur">
          <div class="rounded-2xl border border-blue-100 dark:border-slate-700 bg-blue-50/70 dark:bg-slate-900/60 p-4 space-y-3">
            <div class="h-4 w-2/3 rounded bg-blue-200/80 dark:bg-slate-700"></div><div class="h-3 w-1/3 rounded bg-blue-100 dark:bg-slate-700"></div>
            <div class="flex gap-2"><div class="h-6 w-28 rounded-lg bg-white dark:bg-slate-700"></div><div class="h-6 w-12 rounded-lg bg-white dark:bg-slate-700"></div></div>
          </div>
          ${Array.from({length:6},()=>`<div class="flex justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-700"><div class="h-3 w-1/3 rounded bg-slate-200 dark:bg-slate-700"></div><div class="h-3 w-1/2 rounded bg-slate-200 dark:bg-slate-700"></div></div>`).join('')}
          <div class="h-24 rounded-2xl bg-rose-100/70 dark:bg-slate-700"></div><div class="h-16 rounded-2xl bg-amber-100/70 dark:bg-slate-700"></div>
          <div class="text-center text-xs font-semibold text-slate-400 pt-1">Mengambil informasi debitur…</div>
        </div>`;
  }

  function fetchDetail(loanId) {
    const requestId = ++detailRequestSequence;
    const dateSnapshot = s.filter.d;
    const __inst = (function findInstantDebtor(lid) {
      const target = String(lid || '').trim();
      if (!target) return null;
      const pools = [
        s && s.data && s.data.all_list,
        s && s.data && s.data.npl_list,
        s && s.data && s.data.top_npl,
        window.__dakKrSourceRows,
        typeof journeyDataCache !== 'undefined' ? journeyDataCache : null
      ];
      for (let i = 0; i < pools.length; i++) {
        const arr = pools[i];
        if (!Array.isArray(arr)) continue;
        const found = arr.find(x => x && (String(x.loan || '').trim() === target || String(x.pk || '').trim() === target));
        if (found) return found;
      }
      return null;
    })(loanId);
    if (__inst && window.dakRenderInstantPreview) {
      window.dakRenderInstantPreview(__inst);
    } else {
      renderDetailSkeleton();
    }
    google.script.run
      .withSuccessHandler(function(result) {
        if (requestId !== detailRequestSequence) return;
        if (!result) {
          const content = el('detailContent');
          if (content) content.innerHTML = `<div class="p-8 text-center"><div class="mx-auto mb-3 w-12 h-12 rounded-2xl bg-amber-50 text-amber-500 flex items-center justify-center"><i class="fas fa-search text-xl"></i></div><div class="font-bold text-slate-700 dark:text-white">Data debitur tidak ditemukan</div><p class="text-xs text-slate-400 mt-1">Periksa tanggal snapshot atau nomor fasilitas.</p></div>`;
          return;
        }
        showDetailModal(result);
      })
      .withFailureHandler(function(error) {
        if (requestId !== detailRequestSequence) return;
        const content = el('detailContent');
        if (content) content.innerHTML = `<div class="p-8 text-center"><div class="mx-auto mb-3 w-12 h-12 rounded-2xl bg-rose-50 text-rose-500 flex items-center justify-center"><i class="fas fa-triangle-exclamation text-xl"></i></div><div class="font-bold text-slate-700 dark:text-white">Gagal memuat detail</div><p class="text-xs text-slate-400 mt-1">${String(error && error.message ? error.message : error).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</p><button onclick="app.closeModal('modalDetail')" class="mt-4 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-xs font-bold">Tutup</button></div>`;
      })
      .getDebtorDetailFull(loanId, dateSnapshot);
  }

  function showDetailModal(r) {
      if(el('loader')) el('loader').style.display = 'none';
      if(!r) return;
      const modal = el('modalDetail');
      if (!modal) return;
      modal.classList.remove('hidden');
      modal.style.zIndex = '10050';
      modal.setAttribute('aria-hidden', 'false');
      if (window.dakDetailRender && window.dakDetailRender(r)) return;

      // Helper row yang lebih compact (text-xs)
      const row = (l, v, m, b) => `<div class="flex justify-between py-1.5 border-b border-dashed border-slate-100 dark:border-slate-700/50"><span class="text-xs text-slate-500">${l}</span><span class="text-xs ${m?'font-mono':''} ${b?'font-black text-slate-800 dark:text-white':'font-bold text-slate-600 dark:text-slate-300'} text-right">${v}</span></div>`;

      // Logika Strategi Remedial
      let remedial = ""; 
      if(r.kol === 1) remedial = "✅ Maintain: Lakukan courtesy call per 3 bulan. Tawarkan Top Up jika lancar > 1 tahun."; 
      else if(r.kol === 2) remedial = "⚠️ Restrukturisasi: Analisa arus kas. Pertimbangkan perpanjangan tenor untuk menurunkan angsuran."; 
      else remedial = "🚨 Eksekusi: Kirim SP 1-3. Siapkan berkas lelang agunan atau hapus buku jika tidak ada harapan.";

      let tenor = 0;
      if(r.mulai && r.selesai) {
          let pDate = (d) => { let p=d.split('/'); return new Date(p[2], p[1]-1, p[0]); }; 
          let t1 = pDate(r.mulai); let t2 = pDate(r.selesai);
          if(!isNaN(t1) && !isNaN(t2)) tenor = Math.round((t2 - t1) / (1000 * 60 * 60 * 24 * 30.44));
      }

      let btnText = (r.hp && r.hp.length > 5) ? "Chat Penagihan WA" : "Salin Script (HP Kosong)"; 
      let btnColor = (r.hp && r.hp.length > 5) ? "bg-green-600 hover:bg-green-700 shadow-green-500/30" : "bg-slate-600 hover:bg-slate-700 shadow-slate-500/30"; 

      let waBtn = `<button onclick="app.sendWA('${r.hp}','${r.nama}','${r.total_tgk}',${r.kol},'${r.loan}','${r.tgl_bayar}','${r.pk}','${r.mulai}',${tenor},${r.plafond},'${r.rek}')" class="w-full mt-4 ${btnColor} text-white py-3 rounded-xl text-xs font-black shadow-lg flex items-center justify-center gap-2 active:scale-95 transition-all"><i class="fab fa-whatsapp text-base"></i> ${btnText}</button>`;

      // --- LOGIKA BADGE RIWAYAT TERBURUK (HISTORICAL RISK) ---
      // Normalisasi tanggal dari Date object, ISO, format lokal, atau string Date() Apps Script.
      const formatHistoricalDate = (value) => {
          if (value === null || value === undefined || value === '') return 'Tanggal tidak tersedia';
          if (typeof value === 'number' && Number.isFinite(value)) {
              // Dukungan serial tanggal Excel/Sheets.
              const d = new Date(Math.round((value - 25569) * 86400000));
              if (!Number.isNaN(d.getTime())) return new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Jakarta',day:'2-digit',month:'short',year:'numeric'}).format(d);
          }
          const raw = String(value).trim();
          const local = raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
          if (local) {
              const d = new Date(Number(local[3]), Number(local[2])-1, Number(local[1]), 12);
              if (!Number.isNaN(d.getTime())) return new Intl.DateTimeFormat('id-ID',{day:'2-digit',month:'short',year:'numeric'}).format(d);
          }
          const d = new Date(raw);
          if (!Number.isNaN(d.getTime())) return new Intl.DateTimeFormat('id-ID',{timeZone:'Asia/Jakarta',day:'2-digit',month:'short',year:'numeric'}).format(d);
          return raw.length > 24 ? raw.slice(0,21) + '…' : raw;
      };
      let historyBadge = '';
      if (r.worst_kol && r.worst_kol > r.kol) {
          let badgeColor = r.worst_kol >= 3 ? 'bg-red-100 dark:bg-red-900/30 text-red-600 border-red-200 dark:border-red-800' : 'bg-orange-100 dark:bg-orange-900/30 text-orange-600 border-orange-200 dark:border-orange-800';
          let icon = r.worst_kol >= 3 ? 'fa-exclamation-triangle' : 'fa-exclamation-circle';
          const historicalDateLabel = formatHistoricalDate(r.worst_date);
          historyBadge = `
          <div class="dak-history-warning mt-2.5 flex items-center justify-between gap-2 p-2 rounded-lg border ${badgeColor} shadow-sm">
              <div class="flex items-center gap-2 min-w-0">
                  <i class="fas ${icon} text-sm shrink-0"></i>
                  <span class="text-[10px] font-black uppercase tracking-widest leading-tight">PERHATIAN!<br>Pernah KOL ${r.worst_kol}</span>
              </div>
              <span class="dak-history-date text-[10px] font-bold bg-white/80 dark:bg-slate-800/80 px-2 py-1 rounded shadow-sm border border-black/5">${historicalDateLabel}</span>
          </div>`;
      }

      el('detailContent').innerHTML = `
          <div class="bg-blue-50 dark:bg-blue-900/20 p-3 rounded-xl mb-4 border border-blue-100 dark:border-blue-800/50">
              <h3 class="text-sm font-black text-blue-800 dark:text-blue-300 leading-tight">${r.nama}</h3>
              <div class="text-[10px] font-mono text-blue-600/70 dark:text-blue-400 mt-0.5">${r.loan}</div>
              <div class="mt-1.5 flex items-center gap-1">
                  <span class="bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded text-[10px] font-bold shadow-sm border border-slate-100 dark:border-slate-700">${r.type}</span>
                  <span class="bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded text-[10px] font-bold shadow-sm border border-slate-100 dark:border-slate-700">${r.gol}</span>
              </div>
              ${historyBadge}
          </div>
          
          <div class="space-y-0.5 px-1">
              ${row('Nasabah ID', r.nasabah)} 
              ${row('No PK', r.pk)} 
              ${row('Plafond', fmt(r.plafond), true)} 
              ${row('Baki Debet', fmt(r.os), true, true)} 
              ${row('Bunga %', r.bunga)} 
              ${row('Jangka Waktu', `${r.mulai} - ${r.selesai} <span class="text-[10px] text-slate-400">(${tenor} bln)</span>`)} 
              ${row('Sektor', (r.sektor || 'UMUM').substring(0, 25) + '...')}
          </div>
          
          <div class="bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800/50 rounded-xl p-3 mt-4">
              <div class="text-[10px] font-black text-red-500 uppercase tracking-widest mb-1.5">Tunggakan (KOL ${r.kol})</div>
              <div class="flex justify-between text-xs mb-1">
                  <span class="text-slate-500">Pokok</span>
                  <span class="font-mono font-bold text-slate-700 dark:text-slate-300">${fmt(r.tgk_pokok)}</span>
              </div>
              <div class="flex justify-between text-xs mb-1">
                  <span class="text-slate-500">Bunga</span>
                  <span class="font-mono font-bold text-slate-700 dark:text-slate-300">${fmt(r.tgk_bunga)}</span>
              </div>
              <div class="flex justify-between text-xs font-black text-red-600 dark:text-red-400 border-t border-red-200 dark:border-red-800/50 pt-1.5 mt-1.5">
                  <span>Total</span>
                  <span class="font-mono">${fmt(r.total_tgk)}</span>
              </div>
          </div>
          
          <div class="bg-amber-50 dark:bg-amber-900/20 border border-amber-100 dark:border-amber-800/50 rounded-xl p-3 mt-4">
              <div class="text-[10px] font-black text-amber-600 uppercase tracking-widest mb-1">🤖 Remedial Strategy</div>
              <div class="text-[10px] text-amber-800 dark:text-amber-200 font-medium leading-relaxed">${remedial}</div>
          </div>
          
          <div class="mt-4 flex items-center justify-between bg-slate-50 dark:bg-slate-800 p-2.5 rounded-xl border border-slate-100 dark:border-slate-700">
              <div class="flex items-center gap-2 text-[10px] text-slate-500 flex-1 truncate pr-2">
                  <i class="fas fa-map-marker-alt text-rose-500 text-sm"></i> 
                  <span class="truncate font-medium">${r.alamat}</span>
              </div>
              <button onclick="window.open('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('${r.alamat}'))" class="text-blue-500 bg-blue-50 dark:bg-blue-900/30 hover:bg-blue-100 px-3 py-1.5 rounded-lg font-bold text-[10px] shrink-0 transition-colors">
                  Peta
              </button>
          </div>
          ${waBtn}`;
  }

  function getWA() { if(el('loader')) el('loader').style.display='flex'; google.script.run.withSuccessHandler(txt => { if(el('loader')) el('loader').style.display='none'; el('waText').value = txt; el('modalWA').classList.remove('hidden'); }).getWAReport(s.filter.b, s.filter.d, s.filter.c); }
  function copyWA() { const t = el('waText'); t.select(); document.execCommand('copy'); dakToastAlert("Laporan Tersalin!"); }

 function doUpload(btn) {
    const file = el('upFileRaw').files[0];
    const date = el('upDate').value;
    if (!file || !date) { dakToastAlert("Lengkapi data!"); return; }

    // --- INISIALISASI ANIMASI UI ---
    showUploadOverlay(); // Munculkan layar progress keren
    btn.disabled = true;
    
    const reader = new FileReader();
    reader.onload = function(e) {
        const data = new Uint8Array(e.target.result);
        const wb = XLSX.read(data, { type: 'array' });
        const sheetName = wb.SheetNames[0];
        const raw = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: "" });
        
        let startRow = 0;
        for (let i = 0; i < Math.min(raw.length, 20); i++) {
            if (raw[i].join('|').toUpperCase().includes('BRNAME')) { startRow = i + 1; break; }
        }
        if (startRow === 0 && raw[0].length < 10) startRow = 1;
        
        let headerRow = raw[startRow - 1];
        let m = {};
        if (headerRow) {
            let cols = headerRow.map(c => String(c).toUpperCase().trim());
            const findCol = (keys) => {
                for (let k of keys) { let idx = cols.indexOf(k); if (idx > -1) return idx; }
                return -1;
            };
            // Mapping kolom DB Anda
            m[0] = findCol(['JOBDATE']); m[1] = findCol(['L0BRCD', 'KODE_CABANG']); m[2] = findCol(['BRNAME']);
            m[3] = findCol(['KOL']); m[4] = findCol(['L0LNTY', 'TIPE_KREDIT']); m[5] = findCol(['LYTITL']);
            m[6] = findCol(['L0ECON', 'KODE_SEKTOR']); m[7] = findCol(['ECNAME']); m[8] = findCol(['L0CIRT', 'BUNGA_PERSEN']);
            m[9] = findCol(['NASABAH_ID', 'L0FISN']); m[10] = findCol(['LOAN_ID', 'L0LNNO']); m[11] = findCol(['NAMA', 'L0NAME']);
            m[12] = findCol(['PK', 'L0NARR']); m[13] = findCol(['DATE', 'DATE_START']); m[14] = findCol(['DATE1', 'DATE_END']);
            m[15] = findCol(['TGLBYRAK']); m[16] = findCol(['NO_REK', 'L0RSTL']); m[17] = findCol(['PLAFOND', 'PLA']);
            m[18] = findCol(['BAKI']); m[19] = findCol(['TUNGPK']); m[20] = findCol(['TUNGBG']);
            m[21] = findCol(['ALAMAT', 'CUADR1']); m[22] = findCol(['KOTA', 'CUADR3']); m[23] = findCol(['FSGOKR']);
            m[24] = findCol(['HP', 'NO_HP', 'CUTELP', 'TELEPON', 'WA']);
        }

        let totalRows = raw.length - startRow;
        let batchSize = 1000;
        let processed = 0;

        function uploadNextChunk(targetSheetName) {
    // 1. KONDISI SELESAI (100%)
    if (processed >= totalRows) {
        updateUploadUI(100, "Finalisasi Data & Membersihkan Cache...");
        
        // PANGGIL BACKEND UNTUK MEMBERSIHKAN CACHE (DIBUAT OLEH FUNGSI FINALIZEUPLOAD)
        // Kita kirim 'date' (variabel tanggal yang dipilih user saat upload)
        google.script.run.withSuccessHandler(() => {
            finishUploadUI(true, "Upload selesai. Menyegarkan data aplikasi...");
            setTimeout(() => {
                dakToastAlert("Sukses! Data Strategic V60 telah diupdate.");
                location.reload();
            }, 1000);
        }).withFailureHandler(err => {
            finishUploadUI(false, 'Finalisasi gagal: ' + (err && err.message ? err.message : err));
            const uploadBtn = document.querySelector('#modalUpload button[onclick="app.doUpload(this)"]');
            if (uploadBtn) uploadBtn.disabled = false;
        }).finalizeUpload(date); // <--- INI ADALAH PANGGILAN KUNCI
        
        return;
    }

    // 2. PROSES UPLOAD CHUNK (TETAP SAMA)
    let chunk = [];
    let limit = Math.min(startRow + processed + batchSize, raw.length);
    for (let i = startRow + processed; i < limit; i++) {
        let r = raw[i];
        if (!r || r.length < 5) continue;
        let stdRow = [];
        for (let c = 0; c < 25; c++) {
            let val = "";
            if (m[c] > -1 && r[m[c]] !== undefined) val = r[m[c]];
            if (c === 18 || c === 19 || c === 20 || c === 17) val = clean(val);
            if (c === 0 || c === 13 || c === 14 || c === 15) val = excelDateToJS(val);
            if (c === 10) val = String(val).replace(/[^a-zA-Z0-9]/g, "").trim().toUpperCase();
            if (c === 24) val = String(val).replace(/[^0-9]/g, "");
            stdRow.push(val);
        }
        chunk.push(stdRow);
    }

    google.script.run.withSuccessHandler(() => {
        processed += chunk.length;
        let pct = Math.round((processed / totalRows) * 100);
        
        // --- UPDATE ANIMASI PERSENTASE ---
        updateUploadUI(pct, "Mengirim " + processed + " data...");
        
        uploadNextChunk(targetSheetName);
    }).withFailureHandler(err => {
        finishUploadUI(false, 'Upload gagal: ' + (err && err.message ? err.message : err));
        const uploadBtn = document.querySelector('#modalUpload button[onclick="app.doUpload(this)"]');
        if (uploadBtn) uploadBtn.disabled = false;
    }).doUploadBatch(targetSheetName, chunk);
}

        google.script.run.withSuccessHandler(sn => {
            updateUploadUI(5, "Inisialisasi Server...");
            uploadNextChunk(sn);
        }).withFailureHandler(err => {
            finishUploadUI(false, 'Inisialisasi gagal: ' + (err && err.message ? err.message : err));
            const uploadBtn = document.querySelector('#modalUpload button[onclick="app.doUpload(this)"]');
            if (uploadBtn) uploadBtn.disabled = false;
        }).initUpload(date);
    };
    reader.onerror = function() {
        finishUploadUI(false, 'File tidak dapat dibaca. Silakan pilih ulang file Excel/CSV.');
        btn.disabled = false;
    };
    reader.readAsArrayBuffer(file);
}

// --- FUNGSI UI ANIMASI BARU ---
function showUploadOverlay() {
    const panel = document.getElementById('uploadProgressPanel');
    if (panel) {
        panel.classList.remove('hidden');
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    const bar = document.getElementById('uploadBar');
    if (bar) bar.style.width = '0%';
    updateUploadUI(0, 'Menyiapkan file...');
}

function updateUploadUI(pct, status) {
    const bar = document.getElementById('uploadBar');
    const text = document.getElementById('uploadPct');
    const statusText = document.getElementById('uploadStatus');
    const value = Math.max(0, Math.min(100, Number(pct) || 0));
    if (bar) bar.style.width = value + '%';
    if (text) text.innerText = value + '%';
    if (statusText) statusText.innerText = status || 'Memproses...';
    if (window.dakUploadSuite && typeof window.dakUploadSuite.syncStepper === 'function') window.dakUploadSuite.syncStepper(value, false);
}

function finishUploadUI(success, message) {
    const panel = document.getElementById('uploadProgressPanel');
    const status = document.getElementById('uploadStatus');
    const pct = document.getElementById('uploadPct');
    const bar = document.getElementById('uploadBar');
    if (status && message) status.innerText = message;
    if (success) {
        if (pct) pct.innerText = '100%';
        if (bar) bar.style.width = '100%';
        if (window.dakUploadSuite && typeof window.dakUploadSuite.syncStepper === 'function') window.dakUploadSuite.syncStepper(100, true);
    } else if (panel) {
        panel.classList.remove('hidden');
        panel.classList.add('border-red-200', 'bg-red-50', 'dark:bg-red-950/30');
    }
}

  function toggleNativeMenu() {
    const menu = el('nativeMenuSheet');
    if (!menu) return;
    
    if (menu.classList.contains('translate-y-full')) {
        internalCloseAll(); // Bersihkan drawer lain agar tidak bertumpuk
        menu.classList.remove('translate-y-full');
        if (el('nativeOverlay')) el('nativeOverlay').classList.remove('hidden');
    } else {
        internalCloseAll();
    }
}


  function toggleSpecificSheet(id) {
    const sheet = el(id);
    if (!sheet) {
        console.error("ID Sheet tidak ditemukan: " + id);
        return;
    }
    internalCloseAll(); // Reset tampilan drawer lain
    sheet.classList.add('open');
    if (el('nativeOverlay')) el('nativeOverlay').classList.remove('hidden');
}


  function internalCloseAll() {
    // 1. Tutup Menu Utama & Bottom Sheets
    const menu = document.getElementById('nativeMenuSheet');
    if (menu) menu.classList.add('translate-y-full');
    
    document.querySelectorAll('.custom-bottom-sheet').forEach(sheet => {
        sheet.classList.remove('open');
    });

    // 2. TUTUP SEMUA MODAL
    document.getElementById('modalDetail')?.classList.add('hidden');
    if (document.getElementById('modalDetail')) document.getElementById('modalDetail').style.zIndex = ''; 
    document.getElementById('modalUpload')?.classList.add('hidden');
    document.getElementById('modalWA')?.classList.add('hidden');

    // 3. Sembunyikan Overlays
    const overlay = document.getElementById('nativeOverlay');
    if (overlay) overlay.classList.add('hidden');
    const sidebarOverlay = document.getElementById('sidebarOverlay');
    if (sidebarOverlay) sidebarOverlay.classList.add('hidden');

    // --- TAMBAHAN BARIS INI UNTUK MENUTUP SIDEBAR HP ---
    const mobileNav = window.matchMedia('(max-width: 1023px), (hover: none) and (pointer: coarse)').matches;
    if (mobileNav) toggleSidebar(true);
    // --------------------------------------------------
  }


  function toggleSidebar(forceClose) {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebarOverlay');
    if (!sidebar) return;
    const isMobile = window.matchMedia('(max-width: 1023px), (hover: none) and (pointer: coarse)').matches;
    const isOpen = !sidebar.classList.contains('-translate-x-full');
    const shouldClose = forceClose === true || (forceClose !== false && isOpen);
    if (shouldClose) {
        sidebar.classList.add('-translate-x-full');
        if (overlay) overlay.classList.add('hidden');
        document.body.classList.remove('sidebar-open');
        const trigger = document.querySelector('header button[onclick*="toggleSidebar"]');
        if (trigger) trigger.setAttribute('aria-expanded', 'false');
    } else {
        sidebar.classList.remove('-translate-x-full');
        if (overlay && isMobile) overlay.classList.remove('hidden');
        document.body.classList.toggle('sidebar-open', isMobile);
        const trigger = document.querySelector('header button[onclick*="toggleSidebar"]');
        if (trigger) trigger.setAttribute('aria-expanded', 'true');
    }
}


  // ======================================================
// FRONTEND: LOGIKA CETAK & FORMAT NAMA FILE
// ======================================================

async function printPDF() {
    // 1. Validasi Pembanding
    if (!s.filter.c) {
        let confirmNoComp = await dakConfirm("⚠️ PERHATIAN:\nAnda belum memilih Tanggal Pembanding (vs).\nLaporan tidak akan menampilkan % kenaikan/penurunan.\n\nLanjutkan?");
        if (!confirmNoComp) return;
    }

    if(el('loader')) el('loader').style.display = 'flex';

    // 2. FORMAT NAMA FILE: Laporan_Kredit_DDMMYYYY
    // Input s.filter.d formatnya "YYYY-MM-DD" (misal: 2026-01-05)
    let rawDate = s.filter.d || ""; 
    let fileDateSuffix = "Report";
    
    if(rawDate.length === 10) {
        let parts = rawDate.split('-'); // [2026, 01, 05]
        fileDateSuffix = parts[2] + parts[1] + parts[0]; // 05012026
    }

    // Ubah Judul Dokumen (Browser akan pakai ini sebagai nama file default)
    let originalTitle = document.title;
    document.title = `Laporan_Kredit_${fileDateSuffix}`;

    console.log("Fetching Full Report Data...");
    
    // 3. Panggil Backend
    google.script.run.withSuccessHandler(function(res) {
        renderReportPage(res);
        
        // Tunggu rendering selesai, lalu print
        setTimeout(() => {
            window.print();
            document.title = originalTitle; // Kembalikan nama tab asli
        }, 1000);

    }).getFullReportData(s.filter.b, s.filter.d, s.filter.c);
}





function renderMaturityPage(res) {
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';

    // --- INTEGRASI ANIMASI ANGKA BERJALAN ---
    // Ambil nilai saat ini di layar sebagai titik awal (start)
    const oldNoa = clean(document.getElementById('mat_total_noa')?.innerText) || 0;
    const oldOs = clean(document.getElementById('mat_total_os')?.innerText) || 0;

    // Trigger Animasi (Durasi 800ms)
    // animateValue(id, start, end, duration, isCurrency)
    if(document.getElementById('mat_total_noa')) {
        animateValue('mat_total_noa', oldNoa, res.stats.noa, 800, false);
    }
    if(document.getElementById('mat_total_os')) {
        animateValue('mat_total_os', oldOs, res.stats.os, 800, true);
    }

    var container = document.getElementById('maturity_list_container');
    if (!container) return;

    if (!res.list || res.list.length === 0) {
        container.innerHTML = `
            <div class="flex flex-col items-center justify-center p-12 text-slate-400">
                <i class="fas fa-calendar-check text-4xl text-brand-100 mb-3"></i>
                <p class="italic text-sm">Tidak ada debitur mendekati jatuh tempo dalam range ini.</p>
            </div>`;
        return;
    }

    var fmtIDR = function(v) { return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v); };

    var html = `
    <div class="overflow-x-auto rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
        <table class="w-full text-sm text-left text-slate-600 dark:text-slate-300">
            <thead class="text-[10px] font-black text-white uppercase bg-slate-800 dark:bg-slate-900 tracking-tighter">
                <tr>
                    <th class="px-4 py-4">Debitur / Loan ID</th>
                    <th class="px-4 py-4 text-center">Nomor PK</th>
                    <th class="px-4 py-4 text-center">Tgl Jatuh Tempo</th>
                    <th class="px-4 py-4 text-center">Sisa Waktu</th>
                    <th class="px-4 py-4 text-right">Baki Debet</th>
                    <th class="px-4 py-4 text-center">Action</th>
                </tr>
            </thead>
            <tbody class="divide-y divide-slate-100 dark:divide-slate-700">`;

    for (var i = 0; i < res.list.length; i++) {
        var r = res.list[i];
        
        var badgeClass = r.sisa_hari < 0 ? 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400' : (r.sisa_hari < 30 ? 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400' : 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400');
        var badgeText = r.sisa_hari < 0 ? 'Lewat ' + Math.abs(r.sisa_hari) + ' Hari' : r.sisa_hari + ' Hari Lagi';

        // Template Pesan WA
        var rawMessage = `Yth. Bapak/Ibu *${r.nama}*,\n\nKami dari *Bankaltimtara* menginformasikan fasilitas kredit:\nNo. PK: *${r.pk}*\nJatuh Tempo: *${r.tgl_jt}*\n\nSehubungan dengan riwayat pembayaran yang baik, kami menawarkan prioritas *Top-Up / Suplesi Kredit* sebelum tanggal jatuh tempo.\n\nMohon balas pesan ini jika berminat simulasi angsuran terbaik.\n\nTerima kasih,\n_Bankaltimtara_`;
        var safeMsg = encodeURIComponent(rawMessage);

        var btnHtml = '';
        if(r.hp && r.hp.length > 5) {
            btnHtml = `<button onclick="app.copyAndOpenWA('${r.hp}', '${safeMsg}')" class="inline-flex items-center gap-2 px-4 py-2 text-[10px] font-black text-white bg-green-600 rounded-xl hover:bg-green-700 transition shadow-lg shadow-green-500/20 active:scale-95">
                        <i class="fab fa-whatsapp text-sm"></i> CHAT
                       </button>`;
        } else {
            btnHtml = `<button onclick="app.copyAndOpenWA('', '${safeMsg}')" class="inline-flex items-center gap-2 px-4 py-2 text-[10px] font-black text-slate-500 bg-slate-100 rounded-xl hover:bg-slate-200 transition active:scale-95">
                        <i class="fas fa-copy text-sm"></i> COPY
                       </button>`;
        }

        html += `
        <tr class="hover:bg-slate-50 dark:hover:bg-slate-700/30 transition-colors group">
            <td class="px-4 py-3">
                <div class="font-bold text-brand-700 dark:text-brand-400 cursor-pointer hover:underline underline-offset-4" 
                     onclick="event.stopPropagation(); app.fetchDetail('${r.loan}')">
                     ${r.nama}
                </div>
                <div class="text-[10px] font-mono text-slate-400">${r.loan}</div>
            </td>
            <td class="px-4 py-3 text-center font-mono text-[10px]">${r.pk}</td>
            <td class="px-4 py-3 text-center font-bold text-slate-700 dark:text-slate-200">${r.tgl_jt}</td>
            <td class="px-4 py-3 text-center">
                <span class="${badgeClass} px-3 py-1 rounded-full text-[10px] font-black whitespace-nowrap shadow-sm border border-black/5">${badgeText}</span>
            </td>
            <td class="px-4 py-3 text-right font-mono font-black text-slate-800 dark:text-slate-100">${fmtIDR(r.os)}</td>
            <td class="px-4 py-3 text-center">${btnHtml}</td>
        </tr>`;
    }

    html += '</tbody></table></div>';
    container.innerHTML = html;
    unlockMenu();
}





// ======================================================
// 2. DOWNLOAD PDF (WYSIWYG)
// ======================================================
function downloadPDF() {
    const report = document.querySelector('#rpt_content_body .rpt-font');
    if (!report || !report.innerText.trim() || /DATA TIDAK TERSEDIA|Laporan belum dapat dimuat/i.test(report.innerText.slice(0,180))) {
        if (typeof showToast === 'function') showToast('Pratinjau laporan belum tersedia. Muat data terlebih dahulu.', 'warning');
        refreshReport(false);
        return;
    }
    // Use the exact report DOM shown in the workspace. The browser's print engine paginates
    // this DOM with the report's own typography, colors, tables and section order; no canvas
    // screenshot or separate visual template is generated.
    const rawDate = String(s?.filter?.d || '');
    const suffix = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate.split('-').reverse().join('')
        : new Date().toLocaleDateString('id-ID',{day:'2-digit',month:'2-digit',year:'numeric'}).replace(/\D/g,'');
    const rawUnit = String(s?.filter?.b || 'ALL').trim();
    const unit = (!rawUnit || /^(ALL|SEMUA UNIT|KONSOLIDASI)$/i.test(rawUnit)) ? 'ALL' : rawUnit.replace(/[^a-zA-Z0-9]/g,'').slice(0,40);
    const originalTitle = document.title;
    const filename = `Laporan_Kredit_${unit}_${suffix}`;
    document.title = filename;
    document.documentElement.classList.add('dak-print-report-active');
    const cleanup = () => {
        document.documentElement.classList.remove('dak-print-report-active');
        document.title = originalTitle;
        window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup, { once:true });
    if (typeof showToast === 'function') showToast('Pilih “Simpan sebagai PDF” pada dialog cetak browser. Tata letak mengikuti pratinjau laporan.', 'info');
    // Let the browser finish applying print styles before opening its native print dialog.
    requestAnimationFrame(() => setTimeout(() => {
        try { window.print(); }
        catch (err) { cleanup(); console.error('Report print failed:', err); if (typeof showToast === 'function') showToast('Dialog cetak tidak dapat dibuka. Coba dari menu browser.', 'error'); }
    }, 80));
}

function downloadNativePDF(options) {
    options = options || {};
    const root = document.querySelector('#rpt_content_body .rpt-font');
    if (!root || !root.innerText.trim()) {
        refreshReport(true);
        return;
    }
    const JsPDF = window.jspdf && window.jspdf.jsPDF;
    if (typeof JsPDF !== 'function') {
        showToast('Mesin PDF belum tersedia. Periksa koneksi internet lalu coba kembali.', 'error');
        return;
    }

    const loader = document.getElementById('loader');
    if (loader) { loader.style.display = 'flex'; loader.setAttribute('aria-busy', 'true'); }
    const rawDate = String(s?.filter?.d || '');
    const fileDateSuffix = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate.split('-').reverse().join('')
        : new Date().toLocaleDateString('id-ID', {day:'2-digit', month:'2-digit', year:'numeric'}).replace(/\D/g, '');
    const rawUnit = String(s?.filter?.b || 'ALL').trim();
    const unitSuffix = (!rawUnit || /^(ALL|SEMUA UNIT|KONSOLIDASI)$/i.test(rawUnit))
        ? 'ALL'
        : rawUnit.replace(/[^a-zA-Z0-9]/g, '').slice(0, 40);
    const fileName = `Laporan_Kredit_${unitSuffix}_${fileDateSuffix}.pdf`;

    // Native PDF renderer: fixed coordinates, independent from screen/viewport size.
    const pdf = new JsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true, putOnlyUsedFonts: true });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const margin = { left: 10, right: 10, top: 27, bottom: 17 };
    const navy = [16, 39, 70], blue = [37, 99, 235], cyan = [56, 189, 248];
    const slate = [51, 65, 85], muted = [100, 116, 139], pale = [239, 246, 255];
    const safeText = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const unitLabel = rawUnit && !/^(ALL|SEMUA UNIT|KONSOLIDASI)$/i.test(rawUnit) ? rawUnit : 'KONSOLIDASI SELURUH UNIT';
    const reportData = window.__DAKOPEN_REPORT_DATA || {};
    const currStats = reportData.curr?.stats || {};
    const prevStats = reportData.prev?.stats || {};
    const positionDate = safeText(root.querySelector('.rpt-report-meta')?.innerText || rawDate);
    const title = safeText(root.querySelector('.rpt-report-masthead h1')?.innerText || 'LAPORAN KREDIT');
    const today = new Date().toLocaleDateString('id-ID', { day:'2-digit', month:'long', year:'numeric' });
    const fmtMoney = (v, decimals=0) => new Intl.NumberFormat('id-ID', {style:'currency',currency:'IDR',minimumFractionDigits:decimals,maximumFractionDigits:decimals}).format(Number(v)||0);
    const fmtNum = (v) => new Intl.NumberFormat('id-ID', {maximumFractionDigits:2}).format(Number(v)||0);
    const fmtPct = (v) => `${(Number(v)||0).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})}%`;
    const compactMoney = (v) => {
        const n = Number(v)||0;
        if (Math.abs(n) >= 1e12) return `Rp ${(n/1e12).toLocaleString('id-ID',{maximumFractionDigits:2})} T`;
        if (Math.abs(n) >= 1e9) return `Rp ${(n/1e9).toLocaleString('id-ID',{maximumFractionDigits:2})} Miliar`;
        if (Math.abs(n) >= 1e6) return `Rp ${(n/1e6).toLocaleString('id-ID',{maximumFractionDigits:1})} Juta`;
        return fmtMoney(n);
    };
    const nplRatio = Number(currStats.os) > 0 ? Number(currStats.npl||0)/Number(currStats.os)*100 : 0;
    const kkrRatio = Number(currStats.os) > 0 ? Number(currStats.kkr||0)/Number(currStats.os)*100 : 0;
    const sectionIndex = [];
    let trackSections = false;
    let tocPage = 0;

    function drawPageChrome(pageNo, totalPages) {
        pdf.setFillColor(...navy); pdf.rect(0, 0, pageW, 18, 'F');
        pdf.setFillColor(...cyan); pdf.rect(0, 18, pageW, 1.2, 'F');
        pdf.setTextColor(255,255,255); pdf.setFont('helvetica','bold'); pdf.setFontSize(12);
        pdf.text('DaKOPen PPU', margin.left, 8.2);
        pdf.setFont('helvetica','normal'); pdf.setFontSize(7.2);
        pdf.text('CREDIT INTELLIGENCE  |  LAPORAN PORTOFOLIO KREDIT', margin.left, 13.1);
        pdf.setFont('helvetica','bold'); pdf.setFontSize(7.5);
        pdf.text(unitLabel.toUpperCase(), pageW - margin.right, 7.8, { align:'right', maxWidth: 115 });
        pdf.setFont('helvetica','normal'); pdf.setFontSize(7);
        pdf.text('Posisi data: ' + (rawDate ? rawDate.split('-').reverse().join('/') : '-'), pageW - margin.right, 12.7, { align:'right' });
        pdf.setDrawColor(218, 226, 237); pdf.setLineWidth(.25); pdf.line(margin.left, pageH - 10, pageW - margin.right, pageH - 10);
        pdf.setTextColor(...muted); pdf.setFontSize(7);
        pdf.text('Dokumen internal • Gunakan sesuai kewenangan dan ketentuan kerahasiaan data', margin.left, pageH - 5.8);
        pdf.text(`Halaman ${pageNo} dari ${totalPages}`, pageW - margin.right, pageH - 5.8, { align:'right' });
    }

    function addSectionHeading(text, y) {
        const label = safeText(text);
        if (!label) return y;
        if (y > pageH - margin.bottom - 16) { pdf.addPage(); y = margin.top; }
        if (trackSections) sectionIndex.push({ title: label, page: pdf.internal.getCurrentPageInfo().pageNumber, y });
        pdf.setFillColor(...pale); pdf.roundedRect(margin.left, y, pageW - margin.left - margin.right, 8, 1.5, 1.5, 'F');
        pdf.setFillColor(...blue); pdf.rect(margin.left, y, 1.5, 8, 'F');
        pdf.setTextColor(...navy); pdf.setFont('helvetica','bold'); pdf.setFontSize(9);
        pdf.text(label.toUpperCase(), margin.left + 5, y + 5.2, { maxWidth: pageW - margin.left - margin.right - 10 });
        return y + 11;
    }

    function drawMetricCards(y) {
        // Read authoritative values from the report payload; do not parse presentation text.
        const cards = [
            { label:'TOTAL OUTSTANDING (OS)', value:fmtMoney(currStats.os,0), sub:prevStats.os!=null ? `Perubahan ${compactMoney(Number(currStats.os||0)-Number(prevStats.os||0))}` : 'Posisi portofolio berjalan', color:[37,99,235] },
            { label:'NPL AMOUNT', value:fmtMoney(currStats.npl,0), sub:`Rasio ${fmtPct(nplRatio)}${prevStats.os>0?` · Δ ${(nplRatio-(Number(prevStats.npl||0)/Number(prevStats.os)*100)).toFixed(2)} pp`:''}`, color:[185,28,28] },
            { label:'WATCHLIST / KKR', value:fmtMoney(currStats.kkr,0), sub:`Rasio ${fmtPct(kkrRatio)}${prevStats.os>0?` · Δ ${(kkrRatio-(Number(prevStats.kkr||0)/Number(prevStats.os)*100)).toFixed(2)} pp`:''}`, color:[13,148,136] },
            { label:'TOTAL NOA / REKENING', value:fmtNum(currStats.noa), sub:'Jumlah rekening pada posisi data', color:[194,65,12] }
        ];
        const gap=4, count=4, cardW=(pageW-margin.left-margin.right-gap*(count-1))/count, cardH=23;
        cards.forEach((c,i)=>{
            const x=margin.left+i*(cardW+gap);
            pdf.setFillColor(255,255,255); pdf.setDrawColor(220,229,240); pdf.roundedRect(x,y,cardW,cardH,2,2,'FD');
            pdf.setFillColor(...c.color); pdf.roundedRect(x,y,cardW,1.6,1,1,'F');
            pdf.setTextColor(...muted); pdf.setFont('helvetica','bold'); pdf.setFontSize(6.5); pdf.text(c.label,x+3,y+6,{maxWidth:cardW-6});
            pdf.setTextColor(...navy); pdf.setFont('helvetica','bold'); pdf.setFontSize(10); pdf.text(c.value,x+3,y+12.6,{maxWidth:cardW-6});
            pdf.setTextColor(...(c.color)); pdf.setFont('helvetica','normal'); pdf.setFontSize(6.5); pdf.text(c.sub,x+3,y+18.3,{maxWidth:cardW-6});
        });
        return y+cardH+5;
    }

    function drawExecutiveInsights(y) {
        const sectorsObj = currStats.sectors && typeof currStats.sectors === 'object' ? currStats.sectors : {};
        const sectors = Object.entries(sectorsObj).map(([name,v])=>({name, ...(v||{}), os:Number(v?.os)||0, npl:Number(v?.npl)||0, kkr:Number(v?.kkr)||0, noa:Number(v?.noa)||0}))
            .sort((a,b)=>b.os-a.os);
        const topOs = sectors.slice(0,5);
        const topNpl = [...sectors].sort((a,b)=>b.npl-a.npl)[0];
        const sectorsWithNpl = sectors.filter(v=>v.npl>0).length;
        const topOsSum = topOs.reduce((sum,v)=>sum+v.os,0);
        const concentration = Number(currStats.os)>0 ? topOsSum/Number(currStats.os)*100 : 0;
        y = addSectionHeading('Sorotan Portofolio & Konsentrasi Risiko',y);
        const chartX=margin.left, chartW=91, insightX=margin.left+96, insightW=pageW-margin.right-insightX;
        pdf.setFillColor(248,250,252); pdf.setDrawColor(226,232,240); pdf.roundedRect(chartX,y,chartW,53,2,2,'FD');
        pdf.setTextColor(...navy); pdf.setFont('helvetica','bold'); pdf.setFontSize(7.5); pdf.text('TOP 5 SEKTOR BERDASARKAN OUTSTANDING',chartX+4,y+6);
        const maxOS=Math.max(1,...topOs.map(v=>v.os));
        topOs.forEach((v,i)=>{
            const yy=y+12+i*7.3;
            const label=v.name.length>23?v.name.slice(0,22)+'…':v.name;
            pdf.setTextColor(...slate); pdf.setFont('helvetica','normal'); pdf.setFontSize(5.7); pdf.text(label,chartX+3,yy,{maxWidth:43});
            const bx=chartX+47, bw=22;
            pdf.setFillColor(226,232,240); pdf.roundedRect(bx,yy-3.2,bw,3.4,1,1,'F');
            pdf.setFillColor(...(i===0?blue:[56,189,248])); pdf.roundedRect(bx,yy-3.2,Math.max(1,bw*v.os/maxOS),3.4,1,1,'F');
            pdf.setTextColor(...navy); pdf.setFont('helvetica','bold'); pdf.setFontSize(5.2); pdf.text(compactMoney(v.os),chartX+chartW-3,yy,{align:'right',maxWidth:20});
        });
        pdf.setFillColor(248,250,252); pdf.setDrawColor(226,232,240); pdf.roundedRect(insightX,y,insightW,53,2,2,'FD');
        pdf.setTextColor(...navy); pdf.setFont('helvetica','bold'); pdf.setFontSize(7.5); pdf.text('INDIKATOR PERHATIAN',insightX+4,y+6);
        const items=[
            {label:'NPL ratio portofolio',value:fmtPct(nplRatio),color:nplRatio>=5?[185,28,28]:[13,148,136]},
            {label:'Sektor dengan NPL tercatat',value:`${sectorsWithNpl} dari ${sectors.length} sektor`,color:[37,99,235]},
            {label:'Kontribusi top 5 sektor terhadap OS',value:fmtPct(concentration),color:[194,65,12]},
            {label:'Sektor dengan NPL nominal tertinggi',value:topNpl?`${topNpl.name} · ${compactMoney(topNpl.npl)}`:'Tidak tersedia',color:[185,28,28]}
        ];
        items.forEach((it,i)=>{
            const yy=y+13+i*9.1;
            pdf.setFillColor(...it.color); pdf.circle(insightX+5,yy-1.1,1.2,'F');
            pdf.setTextColor(...muted); pdf.setFont('helvetica','normal'); pdf.setFontSize(5.8); pdf.text(it.label,insightX+8,yy,{maxWidth:38});
            pdf.setTextColor(...it.color); pdf.setFont('helvetica','bold'); pdf.setFontSize(5.6); pdf.text(it.value,insightX+insightW-3,yy,{align:'right',maxWidth:insightW-49});
        });
        pdf.setTextColor(...muted); pdf.setFont('helvetica','italic'); pdf.setFontSize(6.2);
        pdf.text('Sorotan dihitung dari data yang tersedia pada laporan ini; indikator bukan pengganti penilaian kredit dan validasi petugas.',margin.left,y+59,{maxWidth:pageW-margin.left-margin.right});
        // Portrait-friendly native chart: OS vs NPL vs watchlist (amounts are comparable as exposure indicators, not additive buckets).
        const chartY=y+66, chartH=28, chartFullW=pageW-margin.left-margin.right;
        pdf.setFillColor(248,250,252); pdf.setDrawColor(226,232,240); pdf.roundedRect(margin.left,chartY,chartFullW,chartH,2,2,'FD');
        pdf.setTextColor(...navy);pdf.setFont('helvetica','bold');pdf.setFontSize(7);pdf.text('INDIKATOR NILAI PORTOFOLIO',margin.left+4,chartY+5);
        const measures=[{label:'Outstanding',v:Number(currStats.os)||0,c:blue},{label:'NPL',v:Number(currStats.npl)||0,c:[185,28,28]},{label:'Watchlist / KKR',v:Number(currStats.kkr)||0,c:[13,148,136]}];
        const maxV=Math.max(1,...measures.map(m=>m.v));
        measures.forEach((m,i)=>{const yy=chartY+11+i*5.1;pdf.setTextColor(...slate);pdf.setFont('helvetica','normal');pdf.setFontSize(5.8);pdf.text(m.label,margin.left+4,yy);const bx=margin.left+35,bw=chartFullW-70;pdf.setFillColor(226,232,240);pdf.roundedRect(bx,yy-2.2,bw,2.5,1,1,'F');pdf.setFillColor(...m.c);pdf.roundedRect(bx,yy-2.2,Math.max(1,bw*m.v/maxV),2.5,1,1,'F');pdf.setTextColor(...m.c);pdf.setFont('helvetica','bold');pdf.setFontSize(5.8);pdf.text(compactMoney(m.v),pageW-margin.right-3,yy,{align:'right',maxWidth:30});});
        return chartY+chartH+5;
    }

    function drawSegmentSummary(segmentKey, y) {
        if (y > pageH - margin.bottom - 30) { pdf.addPage(); y = margin.top; }
        const stats = reportData.curr?.stats?.seg?.[segmentKey] || {};
        const details = reportData.curr?.details?.[segmentKey] || {};
        const os = Number(stats.os) || 0;
        const npl = Number(stats.npl) || 0; // Kol 3-5
        const kkr = Number(stats.kkr) || 0; // Kol 2-5 watchlist exposure
        const totalDebtors = Number(stats.diff) || 0;
        const kkrRows = Array.isArray(details.kkr) ? details.kkr : [];
        const nplRows = Array.isArray(details.npl) ? details.npl : [];
        const explicitKol2 = kkrRows.filter(r => Number(String(r?.kol ?? '').match(/\d+/)?.[0]) === 2).length;
        const kol2Debtors = kkrRows.some(r => r && r.kol != null && String(r.kol).trim() !== '') ? explicitKol2 : kkrRows.length;
        const nplDebtors = nplRows.length;
        const prevStats = reportData.prev?.stats?.seg?.[segmentKey] || {};
        const prevOS = Number(prevStats.os) || 0, prevNpl = Number(prevStats.npl) || 0, prevKkr = Number(prevStats.kkr) || 0;
        const nplPct = os > 0 ? npl / os * 100 : 0, kkrPct = os > 0 ? kkr / os * 100 : 0;
        const prevNplPct = prevOS > 0 ? prevNpl / prevOS * 100 : 0, prevKkrPct = prevOS > 0 ? prevKkr / prevOS * 100 : 0;
        const ppDelta = (a,b) => `${a-b>=0?'+':''}${(a-b).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})} pp`;
        const segmentColors = {prod_all:[5,150,105],kur:[79,70,229],kons:[37,99,235]};
        const segmentColor = segmentColors[segmentKey] || blue;
        const previousDateLabel = safeText(reportData.dates?.prev || 'Tanggal pembanding');
        const compareText = (current, previous) => reportData.prev ? `${previousDateLabel}: ${fmtPct(previous)} · ${ppDelta(current,previous)}` : 'Tanggal pembanding tidak tersedia';
        const cards = [
            {label:'TOTAL OUTSTANDING (OS)',value:compactMoney(os),sub:`${fmtNum(totalDebtors)} debitur / rekening${reportData.prev?` · ${compactMoney(os-prevOS)} vs pembanding`:''}`,color:segmentColor},
            {label:'NPL · KOL 3–5',value:compactMoney(npl),sub:`${fmtPct(nplPct)} · ${fmtNum(nplDebtors)} debitur`,compare:compareText(nplPct,prevNplPct),color:[185,28,28]},
            {label:'DEBITUR KOL 2',value:fmtNum(kol2Debtors),sub:'Debitur dalam perhatian khusus',color:[194,65,12]},
            {label:'WATCHLIST / KKR',value:compactMoney(kkr),sub:`${fmtPct(kkrPct)} dari OS · Kol 2–5`,compare:compareText(kkrPct,prevKkrPct),color:[13,148,136]}
        ];
        const gap=3, w=(pageW-margin.left-margin.right-gap)/2, h=27;
        cards.forEach((c,i)=>{
            const x=margin.left+(i%2)*(w+gap), yy=y+Math.floor(i/2)*(h+2);
            pdf.setFillColor(255,255,255);pdf.setDrawColor(220,229,240);pdf.roundedRect(x,yy,w,h,1.5,1.5,'FD');
            pdf.setFillColor(...c.color);pdf.roundedRect(x,yy,1.5,h,.8,.8,'F');
            pdf.setTextColor(...muted);pdf.setFont('helvetica','bold');pdf.setFontSize(6);pdf.text(c.label,x+3.2,yy+5.2,{maxWidth:w-6.4});
            pdf.setTextColor(...c.color);pdf.setFont('helvetica','bold');pdf.setFontSize(9);pdf.text(c.value,x+3.2,yy+12.2,{maxWidth:w-6.4});
            pdf.setTextColor(...slate);pdf.setFont('helvetica','normal');pdf.setFontSize(5.4);pdf.text(c.sub,x+3.2,yy+18.2,{maxWidth:w-6.4});
            if(c.compare){pdf.setTextColor(...muted);pdf.setFont('helvetica','bold');pdf.setFontSize(5.2);pdf.text(c.compare,x+3.2,yy+23.2,{maxWidth:w-6.4});}
        });
        return y+(h*2)+6;
    }

    function drawContentsPage() {
        pdf.setPage(tocPage);
        let y=margin.top;
        pdf.setTextColor(...navy); pdf.setFont('helvetica','bold'); pdf.setFontSize(16); pdf.text('PANDUAN ISI LAPORAN',margin.left,y+2);
        pdf.setTextColor(...muted); pdf.setFont('helvetica','normal'); pdf.setFontSize(8); pdf.text('Pilih judul bagian untuk menuju halaman terkait pada pembaca PDF yang mendukung tautan internal.',margin.left,y+8);
        y+=17;
        const unique=[]; const seen=new Set();
        sectionIndex.forEach(s=>{const key=s.title.toLowerCase();if(!seen.has(key)){seen.add(key);unique.push(s);}});
        unique.forEach((sec,i)=>{
            if(y>pageH-margin.bottom-8){return;}
            pdf.setFillColor(i%2===0?248:255,i%2===0?250:255,i%2===0?252:255); pdf.roundedRect(margin.left,y-4,pageW-margin.left-margin.right,8,1,1,'F');
            pdf.setTextColor(...blue); pdf.setFont('helvetica','bold'); pdf.setFontSize(7.6); pdf.text(sec.title,margin.left+3,y+1,{maxWidth:pageW-margin.left-margin.right-20});
            pdf.setTextColor(...muted); pdf.setFont('helvetica','bold'); pdf.setFontSize(7.2); pdf.text(String(sec.page),pageW-margin.right-4,y+1,{align:'right'});
            try { pdf.link(margin.left,y-4,pageW-margin.left-margin.right,8,{pageNumber:sec.page,top:sec.y}); } catch(e) { /* Some PDF viewers may ignore internal links; content remains readable. */ }
            y+=9;
        });
        pdf.setTextColor(...muted); pdf.setFont('helvetica','normal'); pdf.setFontSize(7);
        pdf.text('Catatan: angka dan daftar detail mengikuti filter unit serta posisi data yang dipilih saat laporan dibuat.',margin.left,pageH-margin.bottom-3,{maxWidth:pageW-margin.left-margin.right});
    }

    try {
        // Page 1: executive summary with metrics sourced directly from data, not scraped from card HTML.
        let y=margin.top;
        pdf.setTextColor(...navy); pdf.setFont('helvetica','bold'); pdf.setFontSize(17); pdf.text(title||'EXECUTIVE CREDIT REPORT',margin.left,y+1); y+=6;
        pdf.setTextColor(...muted); pdf.setFont('helvetica','normal'); pdf.setFontSize(8);
        pdf.text('Unit: '+unitLabel+'   •   Posisi data: '+(rawDate?rawDate.split('-').reverse().join('/'):'-'),margin.left,y+2);
        pdf.text('Dibuat: '+today,pageW-margin.right,y+2,{align:'right'}); y+=8;
        y=addSectionHeading('01. Ringkasan Eksekutif',y);
        y=drawMetricCards(y);
        const note=safeText(root.querySelector('.rpt-report-note')?.innerText||'Ringkasan portofolio kredit berdasarkan unit dan tanggal posisi yang dipilih.');
        pdf.setFillColor(248,250,252); pdf.setDrawColor(226,232,240); pdf.roundedRect(margin.left,y,pageW-margin.left-margin.right,13,1.5,1.5,'FD');
        pdf.setTextColor(...slate); pdf.setFont('helvetica','normal'); pdf.setFontSize(7.5); pdf.text(pdf.splitTextToSize(note,pageW-margin.left-margin.right-8).slice(0,2),margin.left+4,y+5); y+=18;
        y=drawExecutiveInsights(y);

        // Reserve page 2 for a clickable table of contents. Detailed data begins on page 3.
        pdf.addPage(); tocPage=pdf.internal.getCurrentPageInfo().pageNumber;
        pdf.addPage(); y=margin.top; trackSections=true;
        const allNodes=Array.from(root.querySelectorAll('.section-title, .report-subsection, table'));
        let lastTitle='02. Rincian Portofolio';
        const classifySection=(label,headers,body)=>{
            const t=(label+' '+headers.join(' ')).toLowerCase();
            if(/top obligor|top exposure|konsentrasi debitur|konsentrasi risiko/.test(t))return 'TOP OBLIGOR · KONSENTRASI EKSPOSUR';
            if(/jatuh tempo|maturity|expired|akan jatuh/.test(t))return 'JATUH TEMPO · MONITORING PERJANJIAN';
            if(/pelunasan|penutupan fasilitas|lunas/.test(t))return 'PELUNASAN / PENUTUPAN FASILITAS';
            if(/pencairan|fresh money|kredit baru/.test(t))return 'PENCAIRAN / FRESH MONEY';
            if(/produktif/.test(t))return 'KREDIT PRODUKTIF · SEGMENTAL ANALYSIS';
            if(/\bkur\b/.test(t))return 'KREDIT KUR · SEGMENTAL ANALYSIS';
            if(/konsumtif/.test(t))return 'KREDIT KONSUMTIF · SEGMENTAL ANALYSIS';
            if(/mutasi portofolio|arus dana|cair vs lunas/.test(t))return 'MUTASI PORTOFOLIO · PENCAIRAN DAN PELUNASAN';
            if(/npl|macet|kolektibilitas 3|kol 3/.test(t)||body.some(r=>r.some(c=>/kol\s*[345]|expired/i.test(c))))return 'NPL · DEBITUR BERMASALAH';
            if(/watchlist|kkr|perhatian khusus/.test(t))return 'WATCHLIST · PEMANTAUAN DINI';
            if(/sektor ekonomi/.test(t))return 'ANALISIS SEKTOR EKONOMI';
            return 'RINCIAN DEBITUR / PORTOFOLIO';
        };
        for(const node of allNodes){
            if(node.matches('.section-title, .report-subsection')){
                lastTitle=safeText(node.innerText)||lastTitle;
                y=addSectionHeading(lastTitle,y);
                if(node.matches('.report-subsection')) {
                    const segmentTitle=lastTitle.toLowerCase();
                    if(/kredit produktif/.test(segmentTitle)) y=drawSegmentSummary('prod_all',y);
                    else if(/\bkur\b/.test(segmentTitle)) y=drawSegmentSummary('kur',y);
                    else if(/kredit konsumtif/.test(segmentTitle)) y=drawSegmentSummary('kons',y);
                }
                continue;
            }
            const rows=Array.from(node.querySelectorAll('tr')).map(tr=>Array.from(tr.querySelectorAll('th,td')).map(cell=>{const currentValue=cell.classList.contains('comparison-money-cell')?cell.querySelector('.comparison-value strong')?.innerText:null;return safeText(currentValue||cell.innerText);}));
            if(!rows.length)continue;
            const headerNode=node.querySelector('thead tr')||node.querySelector('tr th');
            let headers=[],body=rows;
            if(headerNode){headers=Array.from(headerNode.querySelectorAll('th,td')).map(c=>safeText(c.innerText));body=rows.filter(r=>r.join('|')!==headers.join('|'));}
            if(!body.length)continue;
            const isDebtor=/identitas debitur|loan id|jatuh tempo|baki debet|tunggakan|plafond/i.test(headers.join(' '));
            const category=classifySection(lastTitle,headers,body);
            // Move explicit totals to the table footer so they remain after detail rows.
            let explicitTotals=[];
            body = body.filter(row => {
                const first = safeText(row.find(v => safeText(v)) || '');
                const isTotal = /^(total|subtotal|jumlah keseluruhan|grand total)\b/i.test(first) || /\b(total|subtotal|grand total)\s*:?$/i.test(safeText(row.join(' ')));
                if (isTotal) explicitTotals.push(row);
                return !isTotal;
            });
            if(!body.length && !explicitTotals.length)continue;
            // Every data table receives an explicit classification label for print/PDF readers.
            if(y>pageH-margin.bottom-42){pdf.addPage();y=margin.top;}
            pdf.setFillColor(...(category.startsWith('NPL')?[254,242,242]:category.startsWith('JATUH')?[255,247,237]:category.startsWith('PELUNASAN')?[236,253,245]:category.startsWith('PENCAIRAN')?[239,246,255]:[239,246,255]));
            pdf.roundedRect(margin.left,y,pageW-margin.left-margin.right,7,1,1,'F');
            pdf.setTextColor(...(category.startsWith('NPL')?[185,28,28]:category.startsWith('JATUH')?[194,65,12]:category.startsWith('PELUNASAN')?[4,120,87]:[30,64,175]));
            pdf.setFont('helvetica','bold');pdf.setFontSize(6.4);pdf.text(category,margin.left+3,y+4.7,{maxWidth:pageW-margin.left-margin.right-6});y+=9;
            let head=[headers], tableBody=body;
            if(isDebtor && headers.length>4){
                const idx=(re)=>headers.findIndex(h=>re.test(h));
                const iName=idx(/identitas debitur|nama debitur|debitur/i);
                const iLoan=idx(/^loan id(?:\s*&\s*pk)?$/i);
                const iPk=headers.findIndex(h=>/^(?:no\.?\s*pk|no\.?\s*perjanjian|perjanjian|pk)$/i.test(h) && !/loan id/i.test(h));
                const iStart=idx(/tgl mulai|tanggal mulai|tanggal pencairan|tgl pencairan/i);
                const iMaturity=idx(/jatuh tempo|tgl akhir|tanggal akhir/i);
                const iKol=idx(/kol|kolektibilitas|status/i);
                const iOS=idx(/baki debet|outstanding|saldo/i);
                const iTung=idx(/tunggakan/i);
                const iPlaf=idx(/plafond|plafon/i);
                const iSector=idx(/sektor/i);
                const val=(r,j)=>j>=0?(r[j]||'-'):'-';
                const originalTotals=explicitTotals.slice();
                tableBody=body.map((r,i)=>{
                    let loan=val(r,iLoan), pk=val(r,iPk);
                    if(iPk<0 && iLoan>=0 && /PK\s*:/i.test(loan)){
                        const parts=loan.split(/\s+PK\s*:\s*/i);loan=parts[0]||'-';pk=parts.slice(1).join(' ')||'-';
                    }
                    const facility=[loan && loan!=='-' ? `Loan ID ${loan}` : '', pk && pk!=='-' ? `No. PK ${pk}` : ''].filter(Boolean).join(' | ') || '-';
                    let identity=val(r,iName);
                    if(iSector>=0 && val(r,iSector)!=='-') identity += `\nSektor: ${val(r,iSector)}`;
                    const priorLoan = reportData.prev?.loanMap?.[String(loan).trim()] || null;
                    const currentOS = Number(String(val(r,iOS)).replace(/[^0-9,.-]/g,'').replace(/\./g,'').replace(',','.')) || 0;
                    const currentArrears = Number(String(val(r,iTung)).replace(/[^0-9,.-]/g,'').replace(/\./g,'').replace(',','.')) || 0;
                    const moneyLine = (current, priorValue) => {
                        if (!priorLoan) return `${fmtMoney(current,0)}\nPembanding: tidak ada\nΔ: baru/tidak cocok`;
                        const priorNum = Number(priorValue)||0, delta=current-priorNum;
                        return `${fmtMoney(current,0)}\nPembanding: ${fmtMoney(priorNum,0)}\nΔ: ${delta>0?'+':''}${fmtMoney(delta,0)}`;
                    };
                    return [String(i+1),identity,facility,val(r,iStart),val(r,iMaturity),val(r,iKol),val(r,iPlaf),moneyLine(currentOS,priorLoan?.os),moneyLine(currentArrears,priorLoan?.tgk)];
                });
                explicitTotals=originalTotals.map(r=>{
                    const nonempty=r.map(v=>safeText(v)).filter(Boolean);
                    const shortTotal=r.length < headers.length;
                    const osTotal=val(r,iOS)!=='-'?val(r,iOS):(shortTotal&&nonempty.length>1?nonempty[nonempty.length-2]:'-');
                    const arrearsTotal=val(r,iTung)!=='-'?val(r,iTung):(shortTotal&&nonempty.length>1?nonempty[nonempty.length-1]:'-');
                    const plafondTotal=val(r,iPlaf)!=='-'?val(r,iPlaf):'-';
                    return ['','TOTAL','','','','',plafondTotal,osTotal,arrearsTotal];
                });
                head=[['NO','IDENTITAS DEBITUR / SEKTOR','DETAIL FASILITAS','TGL MULAI','JATUH TEMPO','KOL','PLAFOND','BAKI DEBET','TUNGGAKAN']];
            }
            pdf.autoTable({
                startY:y,head,body:tableBody,foot:explicitTotals,showFoot:explicitTotals.length?'lastPage':'never',theme:'grid',
                margin:{left:margin.left,right:margin.right,top:margin.top,bottom:margin.bottom},
                tableWidth:'auto',showHead:'everyPage',rowPageBreak:'avoid',pageBreak:'auto',
                styles:{font:'helvetica',fontSize:isDebtor?4.8:6.2,cellPadding:isDebtor?1.15:1.7,overflow:'linebreak',textColor:slate,lineColor:[222,230,240],lineWidth:.15,valign:'middle',minCellHeight:isDebtor?8:0},
                headStyles:{fillColor:navy,textColor:[255,255,255],fontStyle:'bold',fontSize:isDebtor?4.6:5.8,halign:'left',cellPadding:isDebtor?1.35:2},
                alternateRowStyles:{fillColor:[246,249,253]},
                footStyles:{fillColor:[226,236,248],textColor:navy,fontStyle:'bold',lineColor:[148,163,184],lineWidth:.25},
                columnStyles:isDebtor?{0:{cellWidth:6,halign:'center'},1:{cellWidth:34},2:{cellWidth:39},3:{cellWidth:15,halign:'center'},4:{cellWidth:17,halign:'center'},5:{cellWidth:8,halign:'center'},6:{cellWidth:22,halign:'right'},7:{cellWidth:24,halign:'right'},8:{cellWidth:25,halign:'right'}}:Object.fromEntries((head[0]||rows[0]).map((h,i)=>[i,{halign:/outstanding|amount|saldo|plafon|tunggakan|nominal|os\b|kkr|baki debet/i.test(h)?'right':'left'}])),
                didParseCell:data=>{if(data.section==='body'){const text=String(data.cell.raw||'');if(/^\s*\d+[,.]?\d*%\s*$/.test(text)&&parseFloat(text.replace(',','.'))>=5)data.cell.styles.textColor=[185,28,28];if(/\bEXPIRED\b|\bKOL\s*[345]\b/i.test(text))data.cell.styles.textColor=[185,28,28];}if(data.section==='foot'){data.cell.styles.fontStyle='bold';data.cell.styles.fillColor=[226,236,248];}}
            });
            y=(pdf.lastAutoTable?.finalY||y+10)+6;
        }

        // Closing block only when enough room remains; never place labels below the footer.
        if(y>pageH-margin.bottom-34){pdf.addPage();y=margin.top;}
        y=addSectionHeading('Pengesahan',y+2);
        pdf.setTextColor(...muted);pdf.setFont('helvetica','normal');pdf.setFontSize(7.5);
        pdf.text('Laporan ini disusun berdasarkan data dan filter yang tersedia pada aplikasi DaKOPen PPU.',margin.left,y);
        const signY=Math.min(y+8,pageH-margin.bottom-18),signW=55,gap=18;
        const signX1=pageW/2-signW-gap/2,signX2=pageW/2+gap/2;
        pdf.setTextColor(...slate);pdf.setFont('helvetica','bold');pdf.setFontSize(7.5);
        pdf.text('Disusun oleh,',signX1+signW/2,signY,{align:'center'});pdf.text('Diperiksa oleh,',signX2+signW/2,signY,{align:'center'});
        pdf.setDrawColor(148,163,184);pdf.line(signX1+8,signY+17,signX1+signW-8,signY+17);pdf.line(signX2+8,signY+17,signX2+signW-8,signY+17);
        pdf.setFont('helvetica','normal');pdf.setFontSize(7);pdf.text('Nama / Jabatan',signX1+signW/2,signY+21,{align:'center'});pdf.text('Nama / Jabatan',signX2+signW/2,signY+21,{align:'center'});

        drawContentsPage();
        const totalPages=pdf.getNumberOfPages();
        for(let i=1;i<=totalPages;i++){pdf.setPage(i);drawPageChrome(i,totalPages);}
        if (typeof options.onPdfReady === 'function') {
            const dataUri = pdf.output('datauristring');
            const base64 = dataUri.substring(dataUri.indexOf(',') + 1);
            options.onPdfReady({base64, fileName, branch: unitLabel, date: rawDate || ''});
        } else { pdf.save(fileName); }
        if(typeof showToast==='function')showToast(options.onPdfReady ? 'PDF siap dikirim ke Telegram.' : `PDF berhasil dibuat: ${fileName}`,'success');
    }catch(err){
        console.error('Native PDF export failed:',err);
        if(typeof showToast==='function')showToast('PDF gagal dibuat. Periksa data laporan dan coba kembali.','error');
    }finally{
        if(loader){loader.style.display='none';loader.removeAttribute('aria-busy');}
    }
}

// ======================================================
// 3. REFRESH & KIRIM PARAMETER BULAN (PENTING)
// ======================================================
function refreshReport(autoDownload = false) {
    const loader = document.getElementById('loader');
    if (loader) { loader.style.display = 'flex'; loader.setAttribute('aria-busy', 'true'); }
    const matRange = Number(document.getElementById('selMatRange')?.value || 6) || 6;
    google.script.run
        .withSuccessHandler(function(res) {
            renderReportPreview(res);
            if (autoDownload) downloadPDF();
        })
        .withFailureHandler(function(err) {
            console.error('Report data request failed:', err);
            if (loader) { loader.style.display = 'none'; loader.removeAttribute('aria-busy'); }
            const container = document.getElementById('rpt_content_body');
            if (container) container.innerHTML = `<div class="dak-report-error"><strong>Laporan belum dapat dimuat</strong><span>${String(err?.message || 'Terjadi kesalahan saat mengambil data.').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</span><button type="button" onclick="app.refreshReport()">Coba lagi</button></div>`;
            if (typeof showToast === 'function') showToast('Gagal memuat data laporan. Silakan coba kembali.', 'error');
        })
        .getFullReportData(s.filter.b, s.filter.d, s.filter.c, matRange);
}

// ======================================================
// 4. RENDER PREVIEW (JEMBATAN)
// ======================================================
function renderReportPreview(res) {
    window.__DAKOPEN_REPORT_DATA = res;
    if(document.getElementById('loader')) document.getElementById('loader').style.display='none';
    
    const container = document.getElementById('rpt_content_body');
    if(!container) return; 
    if(document.getElementById('rpt_placeholder')) document.getElementById('rpt_placeholder').style.display = 'none';

    if (!res || !res.curr) {
        container.innerHTML = `<div class="p-8 text-center text-red-500 font-bold border-2 border-dashed border-red-300 bg-red-50 rounded-xl">DATA TIDAK TERSEDIA<br><span class="text-xs font-normal text-black">Cek filter tanggal atau unit.</span></div>`;
        return;
    }
    // Update data di tab Maturity juga (Sinkronisasi)
    renderMaturityPage(res.maturity); 
    
    container.innerHTML = generateFullReportHTML(res);
    unlockMenu();
}








// ======================================================
// GENERATOR HTML (EXECUTIVE DAKOPEN V60 PREMIUM)
// ======================================================
function generateFullReportHTML(res) {
    const curr = res.curr.stats;
    const prev = res.prev ? res.prev.stats : null;
    const matData = res.maturity || { list:[], stats:{noa:0, os:0} };
    const matList = matData.list || [];
    const move = res.movement || { cair:[], lunas:[], stats:{ net_os:0, net_noa:0 } };
    
    let rangeBulan = res.meta.mat_range || 2;
    let matOs = matData.stats.os || 0; 
    let dateStr = res.dates.current;
    if(res.dates.prev) dateStr += ` vs ${res.dates.prev}`;
    let unitName = res.meta.branch === 'ALL' ? 'KONSOLIDASI SELURUH UNIT' : String(res.meta.branch || 'UNIT TIDAK DIKETAHUI').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

    // --- PERBAIKAN DI SINI: FORMATTER PRESISI TINGGI ---
    // Menggunakan maximumFractionDigits: 20 agar semua desimal dari database muncul (tidak dibulatkan)
    const fmtIDR = (v) => new Intl.NumberFormat('id-ID', { 
        style: 'currency', 
        currency: 'IDR', 
        minimumFractionDigits: 0, // Tidak memaksa ,00 jika angka bulat
        maximumFractionDigits: 2 // Mengizinkan hingga 20 angka di belakang koma (Full Precision)
    }).format(v || 0);

    const fmtNum = (v) => new Intl.NumberFormat('id-ID', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2
    }).format(v || 0);
    // ---------------------------------------------------

    // --- HELPERS UI ---
    const renderDiff = (valNow, valPrev, isInverted) => {
        if (!prev || valPrev === undefined) return `<span style="font-size:8px; color:#94a3b8; font-style:italic;">New Portfolio</span>`;
        let diff = valNow - valPrev;
        let pct = valPrev !== 0 ? (diff / valPrev) * 100 : 0;
        let isBad = isInverted ? (diff > 0) : (diff < 0);
        let color = diff === 0 ? "#94a3b8" : (isBad ? "#ef4444" : "#10b981");
        let arrow = diff > 0 ? "▲" : (diff < 0 ? "▼" : "•");
        return `<div style="font-size: 10px; font-weight: 800; color: ${color}; display: flex; align-items: center; gap: 2px;">
                    ${arrow} ${fmtIDR(Math.abs(diff))} <span style="font-size: 8px; opacity: 0.7;">(${Math.abs(pct).toFixed(1)}%)</span>
                </div>`;
    };

    const cardBig = (label, nominal, diffHtml, ratioVal, colorBase, isRatio=true, isMoney=true, detailHtml='') => {
        const config = {
            blue:    { hex: '#1e40af', bg: '#eff6ff', icon: 'fa-vault' },
            emerald: { hex: '#047857', bg: '#ecfdf5', icon: 'fa-briefcase' },
            indigo:  { hex: '#4338ca', bg: '#eef2ff', icon: 'fa-hand-holding-dollar' },
            red:     { hex: '#b91c1c', bg: '#fef2f2', icon: 'fa-triangle-exclamation' },
            orange:  { hex: '#c2410c', bg: '#fff7ed', icon: 'fa-eye' },
            teal:    { hex: '#0f766e', bg: '#f0fdfa', icon: 'fa-shield-heart' },
            slate:   { hex: '#334155', bg: '#f8fafc', icon: 'fa-users' }
        };
        const theme = config[colorBase] || config.slate;
        let mainValue = isMoney ? fmtIDR(nominal) : fmtNum(nominal);

        return `
        <div class="avoid-break card-big card-big-${colorBase}" style="background: ${theme.bg}; border: 1px solid #e2e8f0; border-top: 3px solid ${theme.hex}; border-radius: 8px; padding: 10px; position: relative; overflow: hidden; box-shadow: 0 2px 4px -1px rgba(0, 0, 0, 0.05);">
            <i class="fas ${theme.icon}" style="position: absolute; right: -5px; bottom: -5px; font-size: 35px; color: ${theme.hex}; opacity: 0.05; transform: rotate(-15deg);"></i>
            
            <div style="display: flex; justify-content: space-between; align-items: flex-start; position: relative; z-index: 1;">
                <div style="flex: 1; overflow: hidden;">
                    <div style="font-size: 8px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${label}</div>
                    
                    <div style="font-size: 13px; font-weight: 800; color: #0f172a; font-family: 'Inter', sans-serif; letter-spacing: -0.5px;">${mainValue}</div>
                    
                    <div style="margin-top: 3px; display: flex; align-items: center; gap: 4px; transform: scale(0.9); transform-origin: left;">
                        ${diffHtml}
                    </div>
                    ${detailHtml ? `<div class="segment-compare-inline">${detailHtml}</div>` : ''}
                </div>
                
                <div style="text-align: right; background: #ffffff; padding: 6px 10px; border-radius: 8px; border: 2px solid ${theme.hex}15; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05); margin-left: 8px; min-width: 60px;">
                    <div style="font-size: 8px; font-weight: 800; color: #64748b; text-transform: uppercase; margin-bottom: 2px; letter-spacing: 0.5px;">${isRatio ? 'RASIO' : 'DEBITUR'}</div>
                    
                    <div style="font-size: 15px; font-weight: 900; color: ${theme.hex}; letter-spacing: -0.5px; line-height: 1;">
                        ${isRatio ? ratioVal + '%' : ratioVal}
                    </div>
                </div>
            </div>
        </div>`;
    };

    let html = `
    <style>
      .rpt-font{font-family:Inter,Arial,Helvetica,sans-serif;color:#17243b;line-height:1.48;width:100%!important;max-width:none!important;min-width:0!important;margin:0!important;padding:0!important;font-size:10.5px;-webkit-print-color-adjust:exact;print-color-adjust:exact;background:#fff}
      .rpt-font *{box-sizing:border-box}
      .rpt-font .card-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:0 0 18px;width:100%}
      .rpt-font table{width:100%!important;max-width:100%!important;min-width:0!important;border-collapse:collapse;border-spacing:0;font-size:9.5px;margin:0 0 15px;border:1px solid #d9e3ef;table-layout:fixed;overflow:visible}
      .rpt-font th{background:#15345b!important;color:#fff!important;padding:9px 8px;text-align:left;font-weight:800;text-transform:uppercase;letter-spacing:.35px;border:1px solid #294a70;font-size:8.5px;line-height:1.4;vertical-align:middle;overflow-wrap:anywhere}
      .rpt-font td{border-bottom:1px solid #e5ebf3;padding:8px;color:#334155;vertical-align:middle;overflow-wrap:anywhere;word-break:normal}
      .rpt-font tr:last-child td{border-bottom:1px solid #d9e3ef}
      .rpt-font tr:nth-child(even){background-color:#f5f8fc}
      .rpt-font .section-title{font-size:11px;font-weight:800;text-transform:uppercase;color:#17365d;padding:10px 13px;margin:18px 0 11px;background:#edf4fb;border-radius:7px;border-left:4px solid #2878c8;display:block;letter-spacing:.4px;line-height:1.35}
      .rpt-font .w-money{text-align:right;font-family:Arial,Helvetica,sans-serif;font-weight:700;font-size:9px;white-space:normal;overflow-wrap:anywhere}
      .rpt-font .page-break{page-break-before:auto!important;break-before:auto!important;display:block!important;height:1px!important;min-height:1px!important;margin:18px 0!important;padding:0!important;border-top:1px solid #dbe5f1!important}
      .rpt-font .avoid-break{page-break-inside:auto;break-inside:auto}
      .rpt-font .avoid-break-card,.rpt-font .summary-card{page-break-inside:avoid;break-inside:avoid}
      .rpt-font thead{display:table-header-group} .rpt-font tfoot{display:table-footer-group}
      .rpt-font tr{page-break-inside:avoid;break-inside:avoid}
      .rpt-font .dak-report-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 12px;margin:0 0 16px;border:1px solid #dbe5f1;border-radius:12px;background:#f8fbff}
      .rpt-font .dak-report-tools input{min-width:180px;flex:1;border:1px solid #cbd8e8;border-radius:9px;padding:8px 10px;background:#fff;color:#17243b;font-size:10px;outline:none}
      .rpt-font .dak-report-tools button,.rpt-font .dak-report-tools a{border:1px solid #d4e1f0;border-radius:9px;background:#fff;color:#173e68;padding:8px 10px;font-weight:800;font-size:9px;text-decoration:none;cursor:pointer}
      .rpt-font .dak-report-tools button:hover,.rpt-font .dak-report-tools a:hover{background:#eaf3ff;border-color:#93c5fd}
      .rpt-font .rpt-report-masthead{border-radius:14px;border:1px solid #1f4772;border-bottom:4px solid #38bdf8;box-shadow:0 6px 18px rgba(16,39,70,.08)}
      .rpt-font .section-title{border-radius:9px;border-left-width:5px;box-shadow:0 2px 7px rgba(23,54,93,.05)}
      .rpt-font .rpt-report-note{border-radius:10px;line-height:1.6}
      .rpt-font .segment-kpi-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:10px 0 16px}
      .rpt-font .segment-kpi-grid>*{min-width:0}
      .rpt-font .segment-kpi-grid .card-big{min-width:0}
      .rpt-font .segment-kpi-grid .card-big .card-value{overflow-wrap:anywhere}
      .rpt-font .segment-kpi-grid .segment-compare-inline{margin-top:6px;padding-top:5px;border-top:1px solid #dbe5f0;font-size:8px;line-height:1.45;color:#52647c;position:relative;z-index:1}
      .rpt-font .segment-compare-inline .compare-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .rpt-font .segment-compare-inline .compare-row+ .compare-row{margin-top:2px}
      .rpt-font .segment-compare-inline .compare-row>span:first-child{font-weight:600}
      .rpt-font .segment-compare-inline .compare-row>strong{color:#15345b;font-weight:800}
      .rpt-font .segment-compare-inline .compare-label{font-weight:600}
      .rpt-font .segment-compare-inline .compare-delta{font-weight:800;white-space:nowrap}
      .rpt-font .segment-compare-inline .risk-up{color:#b91c1c}
      .rpt-font .segment-compare-inline .risk-down{color:#047857}
      .rpt-font .segment-compare-inline .neutral{color:#64748b}
      .rpt-font .comparison-money-cell{min-width:0!important;white-space:normal!important}
      .rpt-font .comparison-value{display:flex;flex-direction:column;gap:2px;line-height:1.2;min-width:0;text-align:right;font-variant-numeric:tabular-nums}
      .rpt-font .comparison-value strong{font-size:8px;color:#142d4d;font-weight:850;overflow-wrap:anywhere}
      .rpt-font .comparison-value small{font-size:6.8px;color:#64748b;font-weight:600;overflow-wrap:anywhere}
      .rpt-font .comparison-value em{font-size:6.8px;font-style:normal;font-weight:800;overflow-wrap:anywhere}
      .rpt-font .comparison-up{color:#b91c1c}.rpt-font .comparison-down{color:#047857}.rpt-font .comparison-flat{color:#64748b}.rpt-font .comparison-new{color:#b45309}
      .rpt-font .executive-insight-panel{margin:9px 0 13px;border:1px solid #d9e5f3;border-radius:13px;overflow:hidden;background:linear-gradient(135deg,#f8fbff 0%,#fff 75%);box-shadow:0 3px 10px rgba(16,39,70,.04)}
      .rpt-font .executive-insight-head{display:flex;align-items:center;gap:9px;padding:10px 12px;background:linear-gradient(105deg,#102746,#1d4f80);color:#fff}
      .rpt-font .executive-insight-icon{width:31px;height:31px;display:grid;place-items:center;border-radius:9px;background:linear-gradient(135deg,#38bdf8,#2563eb);color:#fff;box-shadow:0 3px 8px #0f172a20}
      .rpt-font .executive-insight-head strong{display:block;font-size:10px;font-weight:850;letter-spacing:.2px}.rpt-font .executive-insight-head small{display:block;margin-top:2px;font-size:7.5px;color:#cfe5ff}
      .rpt-font .executive-insight-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0;padding:3px 10px}
      .rpt-font .executive-insight-item{display:flex;gap:7px;padding:8px 5px;border-bottom:1px solid #e7eef7;min-width:0}
      .rpt-font .executive-insight-item:nth-last-child(-n+2){border-bottom:0}.rpt-font .insight-dot{width:8px;height:8px;flex:0 0 8px;margin-top:4px;border-radius:50%;box-shadow:0 0 0 3px #eaf2fb}
      .rpt-font .insight-dot.risk{background:#dc2626}.rpt-font .insight-dot.teal{background:#0d9488}.rpt-font .insight-dot.blue{background:#2563eb}.rpt-font .insight-dot.amber{background:#d97706}
      .rpt-font .executive-insight-item>div{min-width:0}.rpt-font .executive-insight-item small{display:block;font-size:7px;color:#64748b;font-weight:700}.rpt-font .executive-insight-item b{display:block;font-size:9px;line-height:1.3;color:#102746;overflow-wrap:anywhere}.rpt-font .executive-insight-item b em{font-style:normal;font-size:7px;color:#64748b;margin-left:3px}.rpt-font .executive-insight-item p{margin:2px 0 0;font-size:7px;line-height:1.35;color:#53657a}
      .rpt-font .executive-insight-foot{padding:6px 11px;background:#f1f6fc;border-top:1px solid #e0eaf5;color:#64748b;font-size:6.8px}.rpt-font .executive-insight-foot i{color:#2563eb;margin-right:4px}
      @media(max-width:640px){.rpt-font .segment-kpi-grid{grid-template-columns:minmax(0,1fr)}.rpt-font .executive-insight-grid{grid-template-columns:minmax(0,1fr)}.rpt-font .executive-insight-item:nth-last-child(2){border-bottom:1px solid #e7eef7}.rpt-font .executive-insight-item:last-child{border-bottom:0}}

      .rpt-font .report-subsection{margin:14px 0 8px;padding:7px 10px;background:#f4f8fc;border-left:3px solid #93b9e2;color:#294a70;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.3px}
      .rpt-font .section-title{page-break-after:avoid;break-after:avoid}
      .rpt-report-masthead{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:12px 16px;margin:0 0 10px;background:linear-gradient(115deg,#102746 0%,#173e68 72%,#1d5685 100%);color:#fff;border-bottom:3px solid #38bdf8;border-radius:0 0 10px 10px;width:100%;min-height:0;box-sizing:border-box}
      .rpt-report-brand{font-size:16px;font-weight:800;letter-spacing:-.35px;line-height:1.1;color:#fff}.rpt-report-brand span{color:#7dd3fc}
      .rpt-report-kicker{font-size:8px;letter-spacing:1.5px;text-transform:uppercase;color:#b9d8f4;font-weight:800;margin-top:4px}
      .rpt-report-meta{text-align:right;font-size:8px;line-height:1.45;color:#e4eef8;min-width:150px;max-width:42%;overflow-wrap:anywhere}.rpt-report-meta strong{color:#fff}
      .rpt-report-note{border:1px solid #d8e5f2;border-left:4px solid #38bdf8;background:#f7fbff;padding:10px 13px;margin:0 0 15px;color:#52657b;font-size:9px;border-radius:6px}
      .dak-report-error{margin:24px;padding:28px;border:1px solid #fecaca;border-radius:18px;background:#fff7f7;color:#991b1b;display:flex;flex-direction:column;gap:10px;text-align:center}.dak-report-error strong{font-size:18px}.dak-report-error button{align-self:center;background:#1d4ed8;color:white;border-radius:10px;padding:10px 18px;font-weight:700}
      .rpt-font .avoid-break[style*="grid-template-columns"]{width:100%!important}
      .rpt-font .rpt-report-masthead h1{overflow-wrap:anywhere;font-size:14px!important;line-height:1.15!important;margin:7px 0 0!important}.rpt-report-masthead-compact{padding:9px 13px!important;margin-bottom:8px!important;border-bottom-width:2px!important;border-radius:9px!important}.rpt-report-masthead-compact .rpt-report-brand{font-size:13px!important}.rpt-report-masthead-compact .rpt-report-kicker{font-size:6.5px!important;letter-spacing:1px!important;margin-top:2px!important}.rpt-report-masthead-compact h1{font-size:12px!important;margin-top:4px!important;letter-spacing:.2px!important}.rpt-report-masthead-compact .rpt-report-meta{font-size:7px!important;line-height:1.3!important;min-width:130px!important}.rpt-report-masthead-compact .rpt-report-meta div{margin-top:2px!important}
      @page{size:A4 portrait;margin:9mm}
      @media screen{.rpt-font{background:#fff;padding:0;width:100%!important}.rpt-font .page-break{height:1px!important;margin:12px 0!important}}
      @media print{.rpt-font{width:100%!important;max-width:none!important}.rpt-font table{overflow:visible;width:100%!important}.rpt-font th{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
      /* V96: compact report rhythm, stable A4 tables, no oversized repeated mastheads */
      .rpt-font .page-break{margin:5px 0!important;border-top:1px solid #e5edf5!important}
      .rpt-font .rpt-report-note{padding:7px 10px!important;margin-bottom:9px!important;font-size:8px!important;line-height:1.45!important}
      .rpt-font .section-title{padding:7px 10px!important;margin:10px 0 7px!important;font-size:9px!important;line-height:1.25!important;box-shadow:none!important}
      .rpt-font .report-subsection{margin:8px 0 5px!important;padding:5px 8px!important;font-size:8px!important;line-height:1.25!important}
      .rpt-font .segment-kpi-grid{gap:6px!important;margin:7px 0 10px!important}
      .rpt-font .segment-kpi-grid .card-big{padding:8px!important;border-radius:9px!important;box-shadow:0 1px 4px rgba(15,35,70,.05)!important}
      .rpt-font table{table-layout:fixed!important;border-collapse:collapse!important;width:100%!important;max-width:100%!important}
      .rpt-font th{padding:5px 4px!important;font-size:7px!important;line-height:1.2!important;letter-spacing:.15px!important;white-space:normal!important;overflow-wrap:anywhere!important}
      .rpt-font td{padding:5px 4px!important;font-size:7px!important;line-height:1.25!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:normal!important}
      .rpt-font td.w-money{font-size:7px!important;line-height:1.2!important;font-variant-numeric:tabular-nums}
      .rpt-font .avoid-break[style*='margin-bottom: 25px']{margin-bottom:10px!important}
      .rpt-font .avoid-break[style*='margin-bottom: 20px']{margin-bottom:10px!important}
      .rpt-font .avoid-break[style*='margin-bottom: 15px']{margin-bottom:8px!important}
      .rpt-font .rpt-report-masthead{break-after:avoid!important;page-break-after:avoid!important}
      .rpt-font .segment-heading{break-after:avoid!important;page-break-after:avoid!important}
      
      .rpt-font .report-insight-block{border:1px solid #dbe5f1;border-radius:12px;padding:11px 12px;margin:10px 0 14px;background:linear-gradient(135deg,#fff 0%,#f8fbff 100%);break-inside:avoid;page-break-inside:avoid}
      .rpt-font .report-block-heading{display:flex;align-items:center;gap:9px;margin-bottom:9px;min-width:0}
      .rpt-font .report-block-heading>div{min-width:0;flex:1}.rpt-font .report-block-heading strong{display:block;font-size:10px;font-weight:900;color:#17365d}.rpt-font .report-block-heading small{display:block;font-size:7px;color:#64748b;margin-top:2px}
      .rpt-font .report-icon{width:27px;height:27px;display:flex;align-items:center;justify-content:center;border-radius:8px;flex:none}.rpt-font .report-icon.blue{background:#dbeafe;color:#1d4ed8}.rpt-font .report-icon.slate{background:#e2e8f0;color:#334155}.rpt-font .report-icon.amber{background:#fef3c7;color:#b45309}
      .rpt-font .trend-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:6px 0}.rpt-font .trend-series{border:1px solid #e2e8f0;border-radius:9px;background:#fff;padding:7px;min-width:0}.rpt-font .trend-series-title{font-size:7.5px;font-weight:800;color:#334155;display:flex;align-items:center;gap:5px}.rpt-font .trend-series-title span{width:7px;height:7px;border-radius:50%;display:inline-block}.rpt-font .trend-series svg{width:100%;height:70px;display:block;margin-top:4px}.rpt-font .trend-axis{display:flex;justify-content:space-between;gap:3px;font-size:5.5px;color:#64748b}.rpt-font .trend-empty{font-size:7px;color:#64748b;padding:10px;border:1px dashed #cbd5e1;border-radius:7px;background:#fff}
      .rpt-font .trend-extremes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;margin:5px 0 7px;font-size:6.3px;color:#475569}.rpt-font .trend-extremes span{padding:4px 5px;border-radius:5px;background:#f8fafc;border:1px solid #e2e8f0}.rpt-font .trend-extremes b{color:#17365d}.rpt-font .trend-projection-title{font-size:6.8px;font-weight:800;color:#6d28d9;margin-top:7px}.rpt-font .trend-projection-title span{font-weight:500;color:#64748b}.rpt-font .trend-footnote{font-size:5.8px;line-height:1.3;color:#64748b;margin:3px 0 0}
      .rpt-font .reconciliation-table{font-size:7px!important;margin:0!important}.rpt-font .reconciliation-table th,.rpt-font .reconciliation-table td{padding:5px 6px!important;font-size:7px!important}.rpt-font .recon-ok{color:#047857;font-weight:800}.rpt-font .recon-warn{color:#b91c1c;font-weight:800}.rpt-font .recon-status{font-size:6.5px;font-weight:900;border-radius:99px;padding:4px 7px;white-space:nowrap}.rpt-font .recon-status.ok{background:#dcfce7;color:#166534}.rpt-font .recon-status.warn{background:#fee2e2;color:#991b1b}.rpt-font .report-footnote{font-size:6.5px;color:#64748b;line-height:1.4;margin:7px 0 0}
      .rpt-font .priority-list{display:grid;gap:6px}.rpt-font .priority-row{display:grid;grid-template-columns:24px 58px 1fr;gap:7px;align-items:start;padding:7px;border:1px solid #e2e8f0;border-radius:8px;background:#fff}.rpt-font .priority-no{font-size:8px;font-weight:900;color:#64748b}.rpt-font .priority-level{font-size:6px;font-weight:900;border-radius:99px;padding:3px 5px;text-align:center}.rpt-font .priority-level.high{background:#fee2e2;color:#991b1b}.rpt-font .priority-level.watch{background:#fef3c7;color:#92400e}.rpt-font .priority-level.validate{background:#dbeafe;color:#1d4ed8}.rpt-font .priority-row b{font-size:7.5px;color:#17243b}.rpt-font .priority-row p{font-size:6.7px;color:#64748b;line-height:1.35;margin:2px 0 0}.rpt-font .report-definitions{display:flex;flex-wrap:wrap;gap:5px 12px;border-top:1px solid #dbe5f1;padding:8px 2px;margin:8px 0 10px;font-size:6.5px;color:#64748b}.rpt-font .report-definitions strong{width:100%;color:#17365d;font-size:7.5px}
      .rpt-font .maturity-bucket-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;margin:8px 0 12px}.rpt-font .maturity-bucket{min-width:0;padding:7px;border:1px solid #e2e8f0;border-top:2px solid var(--bucket-color);border-radius:8px;background:var(--bucket-bg)}.rpt-font .maturity-bucket span{display:block;font-size:6.3px;font-weight:800;color:var(--bucket-color)}.rpt-font .maturity-bucket strong{display:block;font-size:8px;color:#17243b;margin-top:4px}.rpt-font .maturity-bucket small{display:block;font-size:6.2px;color:#475569;margin-top:3px;overflow-wrap:anywhere}@media(max-width:640px){.rpt-font .maturity-bucket-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media print{.rpt-font .maturity-bucket-grid{grid-template-columns:repeat(5,minmax(0,1fr))}}
      @media(max-width:640px){.rpt-font .trend-grid{grid-template-columns:1fr}.rpt-font .report-insight-block{padding:9px}.rpt-font .reconciliation-table{min-width:560px!important}}
      @media print{.rpt-font .report-insight-block,.rpt-font .report-definitions{break-inside:avoid;page-break-inside:avoid}.rpt-font .trend-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.rpt-font .trend-series svg{height:55px}}
      @media(max-width:640px){.rpt-report-masthead{gap:8px!important;padding:10px!important}.rpt-report-meta{min-width:112px!important;font-size:7px!important}.rpt-report-brand{font-size:15px!important}.rpt-font .rpt-report-masthead h1{font-size:13px!important}.rpt-font .segment-kpi-grid{grid-template-columns:repeat(2,minmax(0,1fr))!important}}
    </style>
    <div class="rpt-font">`;

    const getHeader = (title, sub) => `
        <div class="rpt-report-masthead ${title === 'Segmental Analysis' ? 'rpt-report-masthead-compact' : ''} avoid-break">
            <div>
                <div class="rpt-report-brand">DaKOPen <span>PPU</span></div>
                <div class="rpt-report-kicker">Credit Intelligence · Executive Reporting</div>
                <h1 style="font-size:17px;line-height:1.2;font-weight:800;text-transform:uppercase;color:#fff;margin:12px 0 0;letter-spacing:.15px">${title}</h1>
                <div style="font-size:9px;font-weight:700;color:#c6d9ed;text-transform:uppercase;letter-spacing:.65px;margin-top:4px">${sub}</div>
            </div>
            <div class="rpt-report-meta"><div><strong>UNIT / CAKUPAN</strong></div><div>${unitName}</div><div style="margin-top:5px"><strong>POSISI DATA</strong></div><div>${dateStr}</div><div style="margin-top:5px">Dibuat: ${new Date().toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric'})}</div></div>
        </div>`;

    // 1. GLOBAL SUMMARY (EXECUTIVE DASHBOARD STYLE)
html += getHeader('Executive Risk Report', '01. Ringkasan Kualitas Aset');
const topSectorInsight = Object.entries(curr.sectors || {}).map(([name,v])=>({name,os:Number(v?.os)||0,npl:Number(v?.npl)||0,kkr:Number(v?.kkr)||0,noa:Number(v?.noa)||0})).sort((a,b)=>b.os-a.os)[0];
const topNplSectorInsight = Object.entries(curr.sectors || {}).map(([name,v])=>({name,npl:Number(v?.npl)||0,os:Number(v?.os)||0})).sort((a,b)=>b.npl-a.npl)[0];
const portfolioNplPct = Number(curr.os)>0 ? Number(curr.npl||0)/Number(curr.os)*100 : 0;
const portfolioKkrPct = Number(curr.os)>0 ? Number(curr.kkr||0)/Number(curr.os)*100 : 0;
const prevNplPctGlobal = prev && Number(prev.os)>0 ? Number(prev.npl||0)/Number(prev.os)*100 : null;
const prevKkrPctGlobal = prev && Number(prev.os)>0 ? Number(prev.kkr||0)/Number(prev.os)*100 : null;
const ppLabel = v => `${v>0?'+':''}${v.toFixed(2)} pp`;
html += `<div class="rpt-report-note"><strong>Ringkasan eksekutif.</strong> Posisi portofolio ${fmtIDR(curr.os)} pada ${dateStr}, mencakup ${fmtNum(curr.noa)} rekening. Rasio NPL ${portfolioNplPct.toFixed(2)}% dan rasio KKR ${portfolioKkrPct.toFixed(2)}${prevNplPctGlobal!==null?`; perubahan NPL ${ppLabel(portfolioNplPct-prevNplPctGlobal)} dan KKR ${ppLabel(portfolioKkrPct-prevKkrPctGlobal)} dibanding periode pembanding`:''}. Sorotan ini merupakan indikator awal untuk menentukan prioritas penelaahan.</div>`;

html += `<div class="dak-report-tools no-pdf" role="region" aria-label="Navigasi laporan"><strong style="font-size:10px;color:#173e68;white-space:nowrap">Navigasi laporan</strong><input type="search" aria-label="Cari isi laporan" placeholder="Cari sektor, debitur, atau kata kunci…" oninput="(function(q){document.querySelectorAll('#rpt_content_body .rpt-font tbody tr').forEach(function(r){r.style.display=!q||r.textContent.toLowerCase().includes(q)?'':'none';});})(this.value.trim().toLowerCase())"><a href="#rpt-sec-trend">Tren</a><a href="#rpt-sec-reconciliation">Rekonsiliasi</a><a href="#rpt-sec-priority">Prioritas</a><a href="#rpt-sec-sektor">Sektor</a><a href="#rpt-sec-produktif">Produktif</a><a href="#rpt-sec-kur">KUR</a><a href="#rpt-sec-konsumtif">Konsumtif</a><a href="#rpt-sec-mutasi">Mutasi</a><a href="#rpt-sec-top">Top Obligor</a><a href="#rpt-sec-maturity">Jatuh Tempo</a><button type="button" onclick="document.querySelectorAll('#rpt_content_body tbody tr').forEach(function(r){r.style.display='';});document.querySelector('#rpt_content_body .dak-report-tools input').value=''">Reset</button></div>`;

let rNpl = curr.os > 0 ? (curr.npl / curr.os) * 100 : 0;
let rKkr = curr.os > 0 ? (curr.kkr / curr.os) * 100 : 0;

// Wrapper Grid dengan jarak yang lebih lega
html += `
<div class="avoid-break" style="margin-bottom: 15px;">
    <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px;">
        ${cardBig('Total Portfolio (OS)', curr.os, renderDiff(curr.os, prev?.os, false), fmtNum(curr.noa), 'blue', false)}
        ${cardBig('NPL Ratio', curr.npl, renderDiff(curr.npl, prev?.npl, true), rNpl.toFixed(2), 'red', true)}
        ${cardBig('Watchlist Ratio', curr.kkr, renderDiff(curr.kkr, prev?.kkr, true), rKkr.toFixed(2), 'orange', true)}
        ${cardBig('Total NOA', curr.noa, renderDiff(curr.noa, prev?.noa, false), fmtNum(curr.noa), 'slate', false, false)}
    </div>
</div>`;
html += `<div class="executive-insight-panel" role="region" aria-label="Insight kualitas aset">
  <div class="executive-insight-head"><span class="executive-insight-icon"><i class="fas fa-chart-line"></i></span><div><strong>Insight Kualitas Aset</strong><small>Indikator otomatis dari data dan tanggal pembanding yang dipilih</small></div></div>
  <div class="executive-insight-grid">
    <div class="executive-insight-item"><span class="insight-dot risk"></span><div><small>Rasio NPL</small><b>${portfolioNplPct.toFixed(2)}%${prevNplPctGlobal!==null?` <em>${ppLabel(portfolioNplPct-prevNplPctGlobal)}</em>`:''}</b><p>${prevNplPctGlobal===null?'Data pembanding belum tersedia.':portfolioNplPct>prevNplPctGlobal?'Rasio NPL meningkat; prioritaskan penelaahan debitur Kol 3–5.':portfolioNplPct<prevNplPctGlobal?'Rasio NPL menurun dibanding periode pembanding.':'Rasio NPL stabil dibanding periode pembanding.'}</p></div></div>
    <div class="executive-insight-item"><span class="insight-dot teal"></span><div><small>Rasio KKR</small><b>${portfolioKkrPct.toFixed(2)}%${prevKkrPctGlobal!==null?` <em>${ppLabel(portfolioKkrPct-prevKkrPctGlobal)}</em>`:''}</b><p>${prevKkrPctGlobal===null?'Belum ada snapshot pembanding untuk mengukur perubahan.':portfolioKkrPct>prevKkrPctGlobal?'Perlu ditinjau apakah debitur Kol 2–5 bertambah.':portfolioKkrPct<prevKkrPctGlobal?'Rasio KKR turun; validasi apakah perbaikan bersifat berkelanjutan.':'Rasio KKR relatif stabil.'}</p></div></div>
    <div class="executive-insight-item"><span class="insight-dot blue"></span><div><small>Sektor terbesar berdasarkan OS</small><b>${topSectorInsight?topSectorInsight.name:'Tidak tersedia'}</b><p>${topSectorInsight?`${fmtIDR(topSectorInsight.os)} · ${Number(curr.os)>0?(topSectorInsight.os/Number(curr.os)*100).toFixed(1):'0.0'}% dari outstanding portofolio.`:'Data sektor tidak tersedia.'}</p></div></div>
    <div class="executive-insight-item"><span class="insight-dot amber"></span><div><small>Sektor dengan NPL terbesar</small><b>${topNplSectorInsight && topNplSectorInsight.npl>0?topNplSectorInsight.name:'Tidak ada NPL sektor yang teridentifikasi'}</b><p>${topNplSectorInsight && topNplSectorInsight.npl>0?`${fmtIDR(topNplSectorInsight.npl)} NPL; validasi konsentrasi dan rencana penanganan pada sektor ini.`:'Tetap lakukan pemantauan kualitas aset secara berkala.'}</p></div></div>
  </div>
  <div class="executive-insight-foot"><i class="fas fa-circle-info"></i> Insight bersifat indikator awal berbasis snapshot, bukan pengganti analisis kredit dan verifikasi petugas.</div>
</div>`;

// Historical trend adaptif: granularitas berasal dari backend (bulanan untuk rentang dekat, tahunan untuk rentang panjang).
const historyRows = Array.isArray(res.history) ? res.history : [];
const historyAllRows = Array.isArray(res.historyAll) && res.historyAll.length ? res.historyAll : historyRows;
const historyGranularity = res.historyGranularity || 'available';
const makeMetric = h => ({date:String(h.label||h.date||''),iso:String(h.date||''),os:Number(h.os)||0,noa:Number(h.noa)||0,npl:Number(h.npl)||0,kkr:Number(h.kkr)||0,sectors:h.sectors||{},nplPct:Number(h.os)>0?(Number(h.npl)||0)/Number(h.os)*100:0,kkrPct:Number(h.os)>0?(Number(h.kkr)||0)/Number(h.os)*100:0});
const trendMetric = historyRows.map(makeMetric);
const trendAllMetric = historyAllRows.map(makeMetric).sort((a,b)=>a.iso.localeCompare(b.iso));
const trendMoney = v => v>=1e12 ? `Rp ${(v/1e12).toLocaleString('id-ID',{maximumFractionDigits:2})} T` : v>=1e9 ? `Rp ${(v/1e9).toLocaleString('id-ID',{maximumFractionDigits:2})} M` : v>=1e6 ? `Rp ${(v/1e6).toLocaleString('id-ID',{maximumFractionDigits:1})} jt` : `Rp ${Math.round(v).toLocaleString('id-ID')}`;
const trendLabelValue = (v,kind) => kind==='money' ? trendMoney(v) : kind==='count' ? Number(v).toLocaleString('id-ID') : `${Number(v).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})}%`;
const monthIndex = iso => { const d=new Date(`${iso}T12:00:00`); return d.getFullYear()*12+d.getMonth(); };
// Proyeksi linear menggunakan rata-rata perubahan per bulan dari SELURUH snapshot aktual yang tersedia.
// Proyeksi adalah skenario matematis, bukan target/komitmen dan tidak memasukkan asumsi bisnis eksternal.
const makeProjection = getter => {
  const rows=trendAllMetric.map(h=>({x:monthIndex(h.iso),y:Number(getter(h))||0})).filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y));
  if(rows.length<2) return [];
  const n=rows.length, meanX=rows.reduce((a,p)=>a+p.x,0)/n, meanY=rows.reduce((a,p)=>a+p.y,0)/n;
  const denom=rows.reduce((a,p)=>a+(p.x-meanX)**2,0);
  const slope=denom?rows.reduce((a,p)=>a+(p.x-meanX)*(p.y-meanY),0)/denom:0;
  const last=rows[rows.length-1], latestIso=trendAllMetric[trendAllMetric.length-1].iso;
  const d=new Date(`${latestIso}T12:00:00`);
  return Array.from({length:12},(_,i)=>{const dt=new Date(d.getFullYear(),d.getMonth()+i+1,1,12);return {date:dt.toLocaleDateString('id-ID',{month:'short',year:'2-digit'}),value:Math.max(0,last.y+slope*(i+1))};});
};
const svgLine = (values, color, label, kind='money', dates=trendMetric.map(v=>v.date), opts={}) => {
  const actualVals=values.map(v=>Number(v)||0);
  if(actualVals.length<2) return `<div class="trend-empty">Tren ${label.toLowerCase()} belum tersedia (minimal dua snapshot aktual).</div>`;
  const W=520,H=112,pad=18, vals=actualVals, min=Math.min(...vals), max=Math.max(...vals), span=max-min||Math.max(1,Math.abs(max)*.04);
  const xy=vals.map((v,i)=>({x:pad+i*(W-2*pad)/(vals.length-1),y:H-pad-((v-min)/span)*(H-2*pad),v}));
  const pts=xy.map(p=>`${p.x},${p.y}`).join(' ');
  const labels=xy.map(p=>{let ly=p.y<27?p.y+12:p.y-7;return `<g><circle cx="${p.x}" cy="${p.y}" r="3.1" fill="${color}" stroke="#fff" stroke-width="1.2"/><text x="${p.x}" y="${ly}" font-size="8" font-weight="700" text-anchor="middle" fill="#334155">${trendLabelValue(p.v,kind)}</text></g>`}).join('');
  const dateLabels=dates.map(d=>`<span title="${d}">${d}</span>`).join('');
  const ext=opts.extremeValues && opts.extremeValues.length ? opts.extremeValues.map(Number).filter(Number.isFinite) : actualVals;
  const minVal=Math.min(...ext), maxVal=Math.max(...ext);
  const minAt=(opts.extremeRows||trendMetric).find(h=>Math.abs((Number(opts.getExtreme?opts.getExtreme(h):h[opts.metricKey])||0)-minVal)<0.000001);
  const maxAt=(opts.extremeRows||trendMetric).find(h=>Math.abs((Number(opts.getExtreme?opts.getExtreme(h):h[opts.metricKey])||0)-maxVal)<0.000001);
  const bestWorst=`<div class="trend-extremes"><span><b>Nilai terendah:</b> ${trendLabelValue(minVal,kind)}${minAt?` · ${minAt.date||minAt.label||minAt.iso||minAt.date}`:''}</span><span><b>Nilai tertinggi:</b> ${trendLabelValue(maxVal,kind)}${maxAt?` · ${maxAt.date||maxAt.label||maxAt.iso||maxAt.date}`:''}</span></div>`;
  let projectionHtml='';
  if(opts.projection && opts.projection.length){
    const proj=opts.projection, pvals=proj.map(p=>Number(p.value)||0), all=[...actualVals,...pvals], lo=Math.min(...all), hi=Math.max(...all), sp=hi-lo||Math.max(1,Math.abs(hi)*.04);
    const total=actualVals.length+proj.length, pointX=i=>pad+i*(W-2*pad)/(total-1), pointY=v=>H-pad-((v-lo)/sp)*(H-2*pad);
    const projPoints=proj.map((p,i)=>`${pointX(actualVals.length+i)},${pointY(p.value)}`).join(' ');
    const join=`${pointX(actualVals.length-1)},${pointY(actualVals[actualVals.length-1])} ${projPoints}`;
    const pLabs=proj.filter((_,i)=>i===0||i===5||i===11).map(p=>{const i=proj.indexOf(p)+actualVals.length;return `<g><circle cx="${pointX(i)}" cy="${pointY(p.value)}" r="2.5" fill="#fff" stroke="#7c3aed" stroke-width="1.5"/><text x="${pointX(i)}" y="${Math.max(10,pointY(p.value)-6)}" font-size="7" font-weight="700" text-anchor="middle" fill="#6d28d9">${trendLabelValue(p.value,kind)}</text></g>`}).join('');
    projectionHtml=`<div class="trend-projection-title">Proyeksi 12 bulan ke depan <span>garis putus-putus · rata-rata perubahan historis</span></div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Proyeksi 12 bulan ${label}" preserveAspectRatio="xMidYMid meet"><line x1="${pad}" y1="${H-pad}" x2="${W-pad}" y2="${H-pad}" stroke="#dbe5f1"/><polyline points="${join}" fill="none" stroke="#7c3aed" stroke-width="2.2" stroke-dasharray="5 4"/>${pLabs}</svg><div class="trend-axis"><span>${trendMetric[trendMetric.length-1].date} aktual</span><span>${proj[0].date}</span><span>${proj[11].date}</span></div><p class="trend-footnote">Estimasi garis tren linear dari ${trendAllMetric.length} snapshot historis; hasil dapat berbeda dari realisasi dan bukan prediksi berbasis faktor ekonomi.</p>`;
  }
  return `<div class="trend-series"><div class="trend-series-title"><span style="background:${color}"></span>${label}</div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Tren ${label} dengan label nilai per snapshot" preserveAspectRatio="xMidYMid meet"><line x1="${pad}" y1="${H-pad}" x2="${W-pad}" y2="${H-pad}" stroke="#dbe5f1" stroke-width="1"/><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>${labels}</svg><div class="trend-axis">${dateLabels}</div>${bestWorst}${projectionHtml}</div>`;
};
const granularityLabel = historyGranularity==='yearly' ? 'snapshot akhir tahun (rentang pembanding panjang)' : historyGranularity==='monthly' ? 'snapshot bulanan (rentang pembanding dekat)' : 'snapshot aktual';
const assetCharts=[
 {key:'nplPct',label:'Rasio NPL',color:'#dc2626',kind:'percent',get:h=>h.nplPct},
 {key:'kkrPct',label:'Rasio KKR',color:'#0d9488',kind:'percent',get:h=>h.kkrPct},
 {key:'os',label:'Outstanding',color:'#2563eb',kind:'money',get:h=>h.os},
 {key:'npl',label:'Nominal NPL',color:'#b91c1c',kind:'money',get:h=>h.npl}
];
const renderMetricChart=(cfg,sectorName=null)=>{
 const get=h=>sectorName?(Number(h.sectors?.[sectorName]?.os)||0):cfg.get(h);
 const vals=trendMetric.map(get), extremeVals=trendAllMetric.map(get), projection=makeProjection(get);
 const extremeRows=trendAllMetric.map(h=>({...h,date:h.label||h.date}));
 return svgLine(vals,cfg.color,sectorName||cfg.label,cfg.kind,trendMetric.map(v=>v.date),{extremeValues:extremeVals,extremeRows, getExtreme:get, projection});
};
html += `<div class="report-insight-block" id="rpt-sec-trend"><div class="report-block-heading"><span class="report-icon blue"><i class="fas fa-chart-line"></i></span><div><strong>Tren Kualitas Aset</strong><small>${trendMetric.length} ${granularityLabel} ditampilkan; nilai terbaik/terendah dihitung dari ${trendAllMetric.length} snapshot aktual yang tersedia di database.</small></div></div><div class="trend-grid">${assetCharts.slice(0,2).map(c=>renderMetricChart(c)).join('')}</div><div class="trend-grid">${assetCharts.slice(2).map(c=>renderMetricChart(c)).join('')}</div></div>`;

// Tren eksposur sektor ekonomi: top 5 sektor berdasarkan OS terkini.
const sectorTrendNames = Object.entries(curr.sectors||{}).map(([name,v])=>({name,os:Number(v?.os)||0})).sort((a,b)=>b.os-a.os).slice(0,5).map(x=>x.name);
if(sectorTrendNames.length && trendMetric.length>1){
  const sectorTrendBlocks = sectorTrendNames.map((name,idx)=>{
    const colors=['#2563eb','#0d9488','#7c3aed','#d97706','#dc2626'];
    return renderMetricChart({color:colors[idx%colors.length],kind:'money'},name);
  }).join('');
  html += `<div class="report-insight-block" id="rpt-sec-sector-trend"><div class="report-block-heading"><span class="report-icon blue"><i class="fas fa-chart-area"></i></span><div><strong>Tren Eksposur per Sektor Ekonomi</strong><small>Top 5 sektor berdasarkan OS posisi berjalan · nilai terbaik/terendah dan proyeksi dihitung dari seluruh snapshot aktual yang tersedia (${trendAllMetric.length}).</small></div></div><div class="trend-grid">${sectorTrendBlocks}</div><p class="report-footnote">Sektor yang tidak tercatat pada snapshot historis diperlakukan nol pada snapshot tersebut. Proyeksi adalah ekstrapolasi tren linear dan tidak memasukkan perubahan kebijakan, pencairan besar, pelunasan, atau perubahan kualitas debitur.</p></div>`;
}

// Reconciliation and data quality: report discrepancies rather than silently adjusting totals.
const sectorRowsNow = Object.values(curr.sectors||{});
const sectorSum = key => sectorRowsNow.reduce((a,v)=>a+(Number(v?.[key])||0),0);
const loanRowsNow = Object.values(res.curr?.loanMap||{});
const loanSum = key => loanRowsNow.reduce((a,v)=>a+(Number(v?.[key])||0),0);
const reconcileRows = [
 {label:'OS portofolio vs agregat sektor',a:Number(curr.os)||0,b:sectorSum('os'),fmt:fmtIDR},
 {label:'NPL portofolio vs agregat sektor',a:Number(curr.npl)||0,b:sectorSum('npl'),fmt:fmtIDR},
 {label:'KKR portofolio vs agregat sektor',a:Number(curr.kkr)||0,b:sectorSum('kkr'),fmt:fmtIDR},
 {label:'NOA portofolio vs agregat sektor',a:Number(curr.noa)||0,b:sectorSum('noa'),fmt:fmtNum},
 {label:'OS portofolio vs rincian fasilitas',a:Number(curr.os)||0,b:loanSum('os'),fmt:fmtIDR},
 {label:'Jumlah fasilitas vs rincian fasilitas',a:Number(curr.noa)||0,b:loanRowsNow.length,fmt:fmtNum},
 {label:'Fasilitas tanpa sektor ekonomi',a:0,b:loanRowsNow.filter(d=>!String(d.sektor||'').trim()||/^(LAINNYA|UMUM|-)$/i.test(String(d.sektor||'').trim())).length,fmt:fmtNum},
 {label:'Fasilitas tanpa tanggal jatuh tempo',a:0,b:loanRowsNow.filter(d=>!String(d.tgl_akhir||'').trim()||String(d.tgl_akhir).trim()==='-').length,fmt:fmtNum}
];
const reconcileMarkup = reconcileRows.map(r=>{const delta=r.a-r.b,ok=Math.abs(delta)<(typeof r.a==='number'&&Number.isInteger(r.a)&&Number.isInteger(r.b)?0.001:1);return `<tr><td>${r.label}</td><td>${r.fmt(r.a)}</td><td>${r.fmt(r.b)}</td><td class="${ok?'recon-ok':'recon-warn'}">${ok?'Sesuai':'Selisih '+r.fmt(delta)}</td></tr>`}).join('');
const reconIssues = reconcileRows.filter(r=>Math.abs(r.a-r.b)>((Number.isInteger(r.a)&&Number.isInteger(r.b))?0.001:1)).length;
const priorityItems=[];
if(prevNplPctGlobal!==null && portfolioNplPct>prevNplPctGlobal) priorityItems.push({level:'Tinggi',title:'Rasio NPL meningkat',detail:`${ppLabel(portfolioNplPct-prevNplPctGlobal)} dibanding pembanding; telaah debitur Kol 3–5 dengan kenaikan baki debet/tunggakan.`});
if(prevKkrPctGlobal!==null && portfolioKkrPct>prevKkrPctGlobal) priorityItems.push({level:'Pantau',title:'Rasio KKR meningkat',detail:`${ppLabel(portfolioKkrPct-prevKkrPctGlobal)}; periksa migrasi Kol 2–5 dan rencana penanganan.`});
if(topNplSectorInsight && topNplSectorInsight.npl>0) priorityItems.push({level:'Pantau',title:'Konsentrasi nominal NPL sektor',detail:`${topNplSectorInsight.name}: ${fmtIDR(topNplSectorInsight.npl)}; validasi konsentrasi dan status penanganan.`});
if(reconIssues) priorityItems.push({level:'Validasi',title:'Ada selisih rekonsiliasi',detail:`${reconIssues} dari ${reconcileRows.length} pemeriksaan perlu ditelaah sebelum laporan disahkan.`});
if(!priorityItems.length) priorityItems.push({level:'Rutin',title:'Tidak ada sinyal kenaikan dari indikator yang tersedia',detail:'Tetap lakukan pemantauan berkala dan validasi data sumber sebelum menetapkan keputusan.'});
html += `<div class="report-insight-block" id="rpt-sec-reconciliation"><div class="report-block-heading"><span class="report-icon slate"><i class="fas fa-shield-check"></i></span><div><strong>Rekonsiliasi & Kualitas Data</strong><small>Bandingkan total portofolio, agregat sektor, dan rincian fasilitas</small></div><span class="recon-status ${reconIssues?'warn':'ok'}">${reconIssues?reconIssues+' perlu telaah':'Pemeriksaan sesuai'}</span></div><div class="table-scroll"><table class="reconciliation-table"><thead><tr><th>Pemeriksaan</th><th>Portofolio</th><th>Agregat / detail</th><th>Status</th></tr></thead><tbody>${reconcileMarkup}</tbody></table></div><p class="report-footnote">Selisih tidak dikoreksi otomatis. Perbedaan dapat berasal dari definisi NOA, filter fasilitas, atau aturan agregasi; lakukan rekonsiliasi terhadap sumber data sebelum pengesahan.</p></div>`;
html += `<div class="report-insight-block" id="rpt-sec-priority"><div class="report-block-heading"><span class="report-icon amber"><i class="fas fa-list-check"></i></span><div><strong>Prioritas Tindak Lanjut</strong><small>Rekomendasi indikatif berdasarkan indikator yang tersedia</small></div></div><div class="priority-list">${priorityItems.map((p,i)=>`<div class="priority-row"><span class="priority-no">${String(i+1).padStart(2,'0')}</span><span class="priority-level ${p.level==='Tinggi'?'high':p.level==='Validasi'?'validate':'watch'}">${p.level}</span><div><b>${p.title}</b><p>${p.detail}</p></div></div>`).join('')}</div></div>`;
html += `<div class="report-definitions"><strong>Definisi ringkas</strong><span><b>OS:</b> outstanding/baki debet pada snapshot.</span><span><b>NPL:</b> saldo fasilitas KOL 3–5 sesuai logika sumber.</span><span><b>KKR:</b> saldo fasilitas KOL 2–5 sesuai logika sumber.</span><span><b>NOA:</b> jumlah rekening/fasilitas sesuai basis data snapshot.</span><span><b>Δ pp:</b> selisih rasio dalam percentage points, bukan pertumbuhan relatif.</span></div>`;

    // 2. SEKTOR EKONOMI — current vs comparator for every metric
    html += `<div class="page-break report-type-break"></div>
    <div class="report-section-flow sector-report-section" style="margin-top: 0;">
        <div class="section-title" id="rpt-sec-sektor">02. Analisa Eksposur Per Sektor Ekonomi</div>
        <div class="sector-compare-legend"><span><b>Utama</b> = posisi berjalan</span><span><b>Pembanding</b> = posisi periode sebelumnya</span><span><b>Δ</b> = perubahan terhadap pembanding</span></div>
        <table class="sector-comparison-table">
            <colgroup>
              <col style="width:4%"><col style="width:21%"><col style="width:9%"><col style="width:16%"><col style="width:16%"><col style="width:10%"><col style="width:16%"><col style="width:8%">
            </colgroup>
            <thead>
                <tr>
                    <th class="sector-no">No</th><th>Sektor Ekonomi</th><th class="sector-count">NOA</th><th>Outstanding</th><th>NPL Amount</th><th>NPL %</th><th>KKR Amount</th><th>KKR %</th>
                </tr>
            </thead><tbody>`;

    const sectorKeys = Object.keys(curr.sectors || {}).sort((a,b) => (Number(curr.sectors[b]?.os)||0) - (Number(curr.sectors[a]?.os)||0));
    const prevSectors = prev && prev.sectors && typeof prev.sectors === 'object' ? prev.sectors : {};
    const sectorMetricCell = (current, prior, type='money', currentBase=0, priorBase=0) => {
        const c = Number(current)||0, p = prior == null ? null : Number(prior)||0;
        const ratio = type === 'nplRatio' ? (currentBase>0 ? c/currentBase*100 : 0) : type === 'kkrRatio' ? (currentBase>0 ? c/currentBase*100 : 0) : c;
        const priorRatio = p == null ? null : (type === 'nplRatio' || type === 'kkrRatio') ? (priorBase>0 ? p/priorBase*100 : 0) : p;
        const shown = type === 'count' ? fmtNum(c) : type.endsWith('Ratio') ? ratio.toFixed(2)+'%' : fmtIDR(c);
        let sub = 'Pembanding: tidak tersedia';
        if (p != null) {
            const priorShown = type === 'count' ? fmtNum(p) : type.endsWith('Ratio') ? priorRatio.toFixed(2)+'%' : fmtIDR(p);
            const delta = type.endsWith('Ratio') ? ratio-priorRatio : c-p;
            const deltaShown = type.endsWith('Ratio') ? `${delta>0?'+':''}${delta.toFixed(2)} pp` : type === 'count' ? `${delta>0?'+':''}${fmtNum(delta)}` : `${delta>0?'+':''}${fmtIDR(delta)}`;
            const cls = delta > 0 ? (type==='nplRatio'||type==='kkrRatio'||type==='money' ? 'sector-delta sector-up' : 'sector-delta') : delta < 0 ? 'sector-delta sector-down' : 'sector-delta sector-neutral';
            sub = `<span class="sector-prior">vs ${String(res.dates?.prev || 'periode sebelumnya')}: ${priorShown}</span><span class="${cls}">Δ ${deltaShown}</span>`;
        }
        return `<div class="sector-current">${shown}</div><div class="sector-comparison">${sub}</div>`;
    };
    const sectorTotals = {noa:0,os:0,npl:0,kkr:0};
    const priorTotals = {noa:0,os:0,npl:0,kkr:0};
    let hasPriorSector = false;
    sectorKeys.forEach((key, i) => {
        const v = curr.sectors[key] || {};
        const pv = Object.prototype.hasOwnProperty.call(prevSectors,key) ? (prevSectors[key]||{}) : null;
        if (pv) hasPriorSector = true;
        ['noa','os','npl','kkr'].forEach(k => { sectorTotals[k] += Number(v[k])||0; if(pv) priorTotals[k] += Number(pv[k])||0; });
        const nplPct = Number(v.os)>0 ? Number(v.npl||0)/Number(v.os)*100 : 0;
        const kkrPct = Number(v.os)>0 ? Number(v.kkr||0)/Number(v.os)*100 : 0;
        const priorOs = pv ? Number(pv.os)||0 : 0;
        const rowStyle = Number(v.npl)>0 ? 'sector-has-npl' : '';
        html += `<tr class="${rowStyle}">
          <td class="sector-no">${i+1}</td><td class="sector-name">${key}</td>
          <td class="sector-count">${sectorMetricCell(v.noa,pv?pv.noa:null,'count')}</td>
          <td>${sectorMetricCell(v.os,pv?pv.os:null,'money')}</td>
          <td>${sectorMetricCell(v.npl,pv?pv.npl:null,'money')}</td>
          <td>${sectorMetricCell(v.npl,pv?pv.npl:null,'nplRatio',Number(v.os)||0,priorOs)}</td>
          <td>${sectorMetricCell(v.kkr,pv?pv.kkr:null,'money')}</td>
          <td>${sectorMetricCell(v.kkr,pv?pv.kkr:null,'kkrRatio',Number(v.os)||0,priorOs)}</td>
        </tr>`;
    });
    const totalPriorOs = hasPriorSector ? priorTotals.os : null;
    html += `<tr class="sector-total-row"><td colspan="2">TOTAL SEKTOR</td>
      <td>${sectorMetricCell(sectorTotals.noa,hasPriorSector?priorTotals.noa:null,'count')}</td>
      <td>${sectorMetricCell(sectorTotals.os,totalPriorOs,'money')}</td>
      <td>${sectorMetricCell(sectorTotals.npl,hasPriorSector?priorTotals.npl:null,'money')}</td>
      <td>${sectorMetricCell(sectorTotals.npl,hasPriorSector?priorTotals.npl:null,'nplRatio',sectorTotals.os,priorTotals.os)}</td>
      <td>${sectorMetricCell(sectorTotals.kkr,hasPriorSector?priorTotals.kkr:null,'money')}</td>
      <td>${sectorMetricCell(sectorTotals.kkr,hasPriorSector?priorTotals.kkr:null,'kkrRatio',sectorTotals.os,priorTotals.os)}</td></tr>`;
    html += `</tbody></table></div>`;

    // --- RENDER SEGMEN ANALYST ---
    const renderSegPage = (title, key, colorBase, numberPrefix) => {
        if (!curr.seg[key]) return '';
        let cSeg = curr.seg[key]; let pSeg = prev && prev.seg[key] ? prev.seg[key] : null;
        let sNpl = cSeg.os > 0 ? (cSeg.npl/cSeg.os)*100 : 0; 
        let sKkr = cSeg.os > 0 ? (cSeg.kkr/cSeg.os)*100 : 0;

        let page = `<div class="page-break report-type-break"></div>`; 
        page += getHeader('Segmental Analysis', `0${numberPrefix}. ${title}`);
        page += `<div class="report-subsection segment-heading segment-${key}" data-segment="${key}"><span class="segment-icon"><i class="fas ${key==='kur'?'fa-hand-holding-dollar':key==='kons'?'fa-house-user':'fa-briefcase'}"></i></span><span><b>0${numberPrefix}. ${title}</b><small>Ringkasan kualitas aset · analisis periode · daftar debitur prioritas</small></span></div>`;
        const segDetails = res.curr.details?.[key] || {};
        const kol2Rows = Array.isArray(segDetails.kkr) ? segDetails.kkr : [];
        const kol2Count = kol2Rows.some(r => r && r.kol != null && String(r.kol).trim() !== '')
            ? kol2Rows.filter(r => Number(String(r.kol).match(/\d+/)?.[0]) === 2).length
            : kol2Rows.length;
        const nplCount = Array.isArray(segDetails.npl) ? segDetails.npl.length : 0;
        const prevNplRatio = pSeg && Number(pSeg.os) > 0 ? Number(pSeg.npl||0)/Number(pSeg.os)*100 : null;
        const prevKkrRatio = pSeg && Number(pSeg.os) > 0 ? Number(pSeg.kkr||0)/Number(pSeg.os)*100 : null;
        const nplDeltaPp = prevNplRatio == null ? null : sNpl - prevNplRatio;
        const kkrDeltaPp = prevKkrRatio == null ? null : sKkr - prevKkrRatio;
        const ppText = v => `${v>0?'+':''}${v.toFixed(2)} pp`;
        const comparisonLine = (label, prev, delta) => `<span class="compare-label">${label}</span><b>${prev==null?'Tidak tersedia':prev.toFixed(2)+'%'}</b><span class="compare-delta ${delta==null?'neutral':delta>0?'risk-up':delta<0?'risk-down':'neutral'}">${delta==null?'':ppText(delta)}</span>`;
        page += `<div class="card-grid segment-kpi-grid">
            ${cardBig('TOTAL OUTSTANDING (OS)', cSeg.os, renderDiff(cSeg.os, pSeg?.os, false), fmtNum(cSeg.diff), colorBase, false)}
            ${cardBig(`NPL · KOL 3–5 · ${fmtNum(nplCount)} DEBITUR`, cSeg.npl, renderDiff(cSeg.npl, pSeg?.npl, true), sNpl.toFixed(2), 'red', true, true,
                `<div class="compare-row">${comparisonLine('vs '+(res.dates?.prev || 'periode sebelumnya'),prevNplRatio,nplDeltaPp)}</div>`)}
            ${cardBig('DEBITUR KOL 2', kol2Count, 'Watchlist Kol 2', `${fmtNum(kol2Count)} debitur`, 'orange', false, false)}
            ${cardBig('WATCHLIST / KKR', cSeg.kkr, renderDiff(cSeg.kkr, pSeg?.kkr, true), sKkr.toFixed(2), 'teal', true, true,
                `<div class="compare-row">${comparisonLine('vs '+(res.dates?.prev || 'periode sebelumnya'),prevKkrRatio,kkrDeltaPp)}</div>`)}
        </div>`;

        const renderList = (subTitle, list, isNpl) => { 
            if(!list || list.length===0) return ''; 
            const priorLoanMap = (res.prev && res.prev.loanMap) || {};
            const priorByLoan = new Map(Object.values(priorLoanMap).map(d => [String(d.loan||'').trim(), d]));
            const moneyCompareHtml = (current, prior, label) => {
                const c = Number(current)||0;
                if (!prior) return `<div class="comparison-value"><strong>${fmtIDR(c)}</strong><small>${label}: tidak ditemukan pada pembanding</small><em class="comparison-new">Baru / tidak cocok</em></div>`;
                const p = Number(prior)||0, delta = c-p;
                const cls = delta>0 ? 'comparison-up' : delta<0 ? 'comparison-down' : 'comparison-flat';
                return `<div class="comparison-value"><strong>${fmtIDR(c)}</strong><small>${label}: ${fmtIDR(p)}</small><em class="${cls}">Δ ${delta>0?'+':''}${fmtIDR(delta)}</em></div>`;
            };
            let accent = isNpl ? '#b91c1c' : '#0f766e'; // Distinct risk palette for NPL vs KKR
            let lightAccent = isNpl ? '#fef2f2' : '#fffbe0';

            let t = `<div class="avoid-break" style="margin-bottom: 25px;">
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; padding-bottom: 5px; border-bottom: 2px solid ${accent};">
                    <div class="report-subsection" style="font-size: 11px; font-weight: 800; color: ${accent}; text-transform: uppercase; display: flex; align-items: center; gap: 6px;">
                        <i class="fas ${isNpl ? 'fa-biohazard' : 'fa-hand-holding-warning'}"></i>
                        ${subTitle}
                    </div>
                    <div style="font-size: 9px; font-weight: 700; color: white; background: ${accent}; padding: 2px 10px; border-radius: 10px;">
                        ${list.length} Records
                    </div>
                </div>

                <table style="border: none; border-radius: 0;">
                    <thead>
                        <tr>
                            <th style="width: 25px; text-align: center; background: ${accent} !important; border: none;">#</th>
                            <th style="background: ${accent} !important; border: none;">Identitas Debitur</th>
                            <th style="text-align: center; background: ${accent} !important; border: none;">Loan ID</th>
                            <th style="text-align: center; background: ${accent} !important; border: none;">No. PK</th>
                            <th style="text-align: center; background: ${accent} !important; border: none;">Tgl Mulai</th>
                            <th style="text-align: center; width: 60px; background: ${accent} !important; border: none;">Jatuh Tempo</th>
                            <th style="width: 30px; text-align: center; background: ${accent} !important; border: none;">KOL</th>
                            <th style="text-align: right; background: ${accent} !important; border: none;">Plafond</th>
                            <th style="text-align: right; background: ${accent} !important; border: none;">Outstanding · Kini / Pembanding / Δ</th>
                            <th style="text-align: right; background: ${accent} !important; border: none;">Tunggakan · Kini / Pembanding / Δ</th>
                        </tr>
                    </thead>
                    <tbody style="border: 1px solid #e2e8f0;">`;
            
            list.forEach((r,x) => { 
                const prior = priorByLoan.get(String(r.loan||'').trim()) || null;
                t += `<tr style="background: ${x % 2 === 0 ? 'white' : '#fcfcfc'};">
                    <td style="text-align: center; color: #94a3b8; font-weight: 700; font-size: 8px;">${x+1}</td>
                    <td>
                        <div style="font-weight: 800; font-size: 9.5px; color: #0f172a;">${r.nama}</div>
                        <div style="font-size: 7.5px; color: #64748b; margin-top: 1px; font-weight: 600;">SEKTOR: ${r.sektor || 'UMUM'}</div>
                    </td>
                    <td style="text-align: center; font-family: 'Courier New', monospace; font-weight: 800; color: #334155; font-size: 8px;">${r.loan || '-'}</td>
                    <td style="text-align: center; font-size: 7.5px;">${r.pk || '-'}</td>
                    <td style="text-align: center; font-size: 7.5px;">${r.tgl_mulai || '-'}</td>
                    <td style="text-align: center; font-size: 7.5px; font-weight: 700; color: #475569;">${r.tgl_akhir || '-'}</td>
                    <td style="text-align: center;">
                        <span style="display: inline-block; min-width: 16px; padding: 2px 3px; border-radius: 4px; background: ${isNpl ? '#fee2e2' : '#ffedd5'}; color: ${accent}; font-weight: 900; font-size: 9px; border: 1px solid ${accent}44;">${r.kol}</span>
                    </td>
                    <td class="w-money" style="font-size: 8px; color: #334155;">${fmtIDR(r.plafond)}</td>
                    <td class="w-money comparison-money-cell">${moneyCompareHtml(r.os, prior ? prior.os : null, res.dates?.prev || 'Pembanding')}</td>
                    <td class="w-money comparison-money-cell" style="background: ${lightAccent}44;">${moneyCompareHtml(r.tgk, prior ? prior.tgk : null, res.dates?.prev || 'Pembanding')}</td>
                </tr>`; 
            }); 
            return t + '</tbody></table></div>';
        };

        page += renderList('Priority Portfolio Distress (NPL)', res.curr.details[key].npl, true);
        page += renderList('Early Warning Watchlist (KKR)', res.curr.details[key].kkr, false);
        return page;
    };

    html += `<span id="rpt-sec-produktif"></span>`;
    html += renderSegPage('Kredit Produktif', 'prod_all', 'emerald', 3);
    html += `<span id="rpt-sec-kur"></span>`;
    html += renderSegPage('Kredit KUR', 'kur', 'indigo', 4);
    html += `<span id="rpt-sec-konsumtif"></span>`;
    html += renderSegPage('Kredit Konsumtif', 'kons', 'blue', 5);


   // 7. MUTASI & GROWTH (EXECUTIVE DASHBOARD STYLE)
    if(res.prev) {
        let ms = move.stats;
        let isGrowth = ms.net_os >= 0;
        let netColor = isGrowth ? '#0ea5e9' : '#f59e0b'; // Sky Blue vs Amber
        let netBg = isGrowth ? '#f0f9ff' : '#fffbeb';
        let netIcon = isGrowth ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down';
        let netLabel = isGrowth ? 'EXPANSION (GROWTH)' : 'CONTRACTION';

        html += `<div class="page-break report-type-break"></div>`; 
        html += `<span id="rpt-sec-mutasi"></span>`;
        html += getHeader('Portfolio Movement Dynamics', '06. Analisa Arus Dana (Cair vs Lunas)');
        html += `<div class="section-title" id="rpt-sec-mutasi-detail">06. Mutasi Portofolio · Pencairan dan Pelunasan</div>`;
        
        // --- 1. KPI TILES (COMPACT FLOW LAYOUT) ---
        html += `
        <div class="avoid-break" style="margin-bottom: 20px;">
            <div style="display: flex; gap: 10px; align-items: stretch;">
                
                <div style="flex: 1; background: #ffffff; border: 1px solid #10b981; border-top: 3px solid #10b981; border-radius: 6px; padding: 10px; position: relative; overflow: hidden; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">
                    <i class="fas fa-hand-holding-dollar" style="position: absolute; right: -5px; bottom: -5px; font-size: 30px; color: #10b981; opacity: 0.1; transform: rotate(-15deg);"></i>
                    <div style="position: relative; z-index: 1;">
                        <div style="font-size: 8px; font-weight: 800; color: #059669; text-transform: uppercase; margin-bottom: 2px;">NEW BOOKING (INFLOW)</div>
                        <div style="font-size: 14px; font-weight: 800; color: #064e3b; font-family: 'Inter', sans-serif; letter-spacing: -0.5px;">${fmtIDR(ms.cair_os)}</div>
                        <div style="margin-top: 2px; font-size: 8px; font-weight: 700; color: #10b981;">
                            <i class="fas fa-plus-circle" style="font-size: 7px;"></i> ${fmtNum(ms.cair_noa)} Rek Baru
                        </div>
                    </div>
                </div>

                <div style="flex: 1; background: #ffffff; border: 1px solid #ef4444; border-top: 3px solid #ef4444; border-radius: 6px; padding: 10px; position: relative; overflow: hidden; box-shadow: 0 1px 2px rgba(0,0,0,0.05);">
                    <i class="fas fa-file-invoice-dollar" style="position: absolute; right: -5px; bottom: -5px; font-size: 30px; color: #ef4444; opacity: 0.1; transform: rotate(-15deg);"></i>
                    <div style="position: relative; z-index: 1;">
                        <div style="font-size: 8px; font-weight: 800; color: #b91c1c; text-transform: uppercase; margin-bottom: 2px;">REPAYMENT (OUTFLOW)</div>
                        <div style="font-size: 14px; font-weight: 800; color: #7f1d1d; font-family: 'Inter', sans-serif; letter-spacing: -0.5px;">${fmtIDR(ms.lunas_os)}</div>
                        <div style="margin-top: 2px; font-size: 8px; font-weight: 700; color: #ef4444;">
                            <i class="fas fa-circle-minus" style="font-size: 7px;"></i> ${fmtNum(ms.lunas_noa)} Rek Lunas
                        </div>
                    </div>
                </div>

                <div style="flex: 1; background: ${netBg}; border: 1px solid ${netColor}; border-radius: 6px; padding: 10px; position: relative; overflow: hidden;">
                    <i class="fas ${netIcon}" style="position: absolute; right: -5px; bottom: -5px; font-size: 35px; color: ${netColor}; opacity: 0.1; transform: rotate(-15deg);"></i>
                    <div style="position: relative; z-index: 1;">
                        <div style="font-size: 8px; font-weight: 800; color: ${netColor}; text-transform: uppercase; margin-bottom: 2px;">NET PORTFOLIO IMPACT</div>
                        <div style="font-size: 16px; font-weight: 900; color: ${netColor}; font-family: 'Inter', sans-serif; letter-spacing: -0.5px;">
                            ${ms.net_os >= 0 ? '+' : ''}${fmtIDR(ms.net_os)}
                        </div>
                        <div style="margin-top: 2px; font-size: 8px; font-weight: 700; color: #64748b;">
                            Status: <span style="color: ${netColor}; font-weight: 800;">${netLabel}</span>
                        </div>
                    </div>
                </div>

            </div>
        </div>`;

        // --- 2. ENHANCED TABLE RENDERER (DENGAN KOLOM TGL MULAI) ---
        const renderTableMutasi = (title, list, accentColor, type) => {
            if (!list || list.length === 0) return '';
            
            const isCair = type === 'CAIR';
            const icon = isCair ? 'fa-seedling' : 'fa-clipboard-check';
            const subHeaderBg = isCair ? '#d1fae5' : '#ffe4e6'; 

            let t = `<div class="avoid-break" style="margin-bottom: 25px;">
                <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; padding-bottom: 5px; border-bottom: 2px solid ${accentColor};">
                    <div style="font-size: 11px; font-weight: 800; color: ${accentColor}; text-transform: uppercase; display: flex; align-items: center; gap: 6px;">
                        <i class="fas ${icon}"></i>
                        ${title}
                    </div>
                    <div style="font-size: 9px; font-weight: 700; color: white; background: ${accentColor}; padding: 2px 10px; border-radius: 10px;">
                        ${list.length} Records
                    </div>
                </div>

                <table style="border: none; border-radius: 0;">
                    <thead>
                        <tr style="background: ${subHeaderBg};">
                            <th style="width: 25px; text-align: center; background: ${accentColor} !important; border: none;">#</th>
                            <th style="background: ${accentColor} !important; border: none;">Identitas Debitur</th>
                            <th style="text-align: center; background: ${accentColor} !important; border: none;">Loan ID & PK</th>
                            
                            <th style="text-align: center; width: 55px; background: ${accentColor} !important; border: none;">Tgl Mulai</th>
                            
                            <th style="text-align: center; width: 55px; background: ${accentColor} !important; border: none;">Jatuh Tempo</th>
                            <th style="width: 25px; text-align: center; background: ${accentColor} !important; border: none;">KOL</th>
                            <th style="text-align: right; background: ${accentColor} !important; border: none;">Baki Debet</th>
                            <th style="text-align: right; background: ${accentColor} !important; border: none;">Tunggakan</th>
                        </tr>
                    </thead>
                    <tbody style="border: 1px solid #e2e8f0;">`;
            
            list.forEach((r,x) => { 
                let isNpl = r.kol >= 3;
                let bgBadge = isNpl ? '#fee2e2' : (r.kol==2 ? '#ffedd5' : '#d1fae5');
                let colorBadge = isNpl ? '#b91c1c' : (r.kol==2 ? '#c2410c' : '#047857');

                t += `<tr style="background: ${x % 2 === 0 ? 'white' : '#fcfcfc'};">
                    <td style="text-align: center; color: #94a3b8; font-weight: 700; font-size: 8px;">${x+1}</td>
                    <td>
                        <div style="font-weight: 800; font-size: 9.5px; color: #0f172a;">${r.nama}</div>
                        <div style="font-size: 7.5px; color: #64748b; margin-top: 1px; font-weight: 600;">SEKTOR: ${r.sektor || 'UMUM'}</div>
                    </td>
                    <td style="text-align: center;">
                        <div style="font-family: 'Courier New', monospace; font-weight: 800; color: #334155; font-size: 9px;">${r.loan}</div>
                        <div style="font-size: 7px; color: #94a3b8;">PK: ${r.pk}</div>
                    </td>
                    
                    <td style="text-align: center;">
                        <div style="font-weight: 700; color: #475569; font-size: 9px;">${r.tgl_mulai || '-'}</div>
                    </td>

                    <td style="text-align: center;">
                        <div style="font-weight: 700; color: #475569; font-size: 9px;">${r.tgl_akhir || '-'}</div>
                    </td>
                    
                    <td style="text-align: center;">
                        <span style="display: inline-block; width: 18px; height: 18px; line-height: 18px; border-radius: 4px; background: ${bgBadge}; color: ${colorBadge}; font-weight: 900; font-size: 10px; border: 1px solid ${colorBadge}44;">
                            ${r.kol}
                        </span>
                    </td>
                    <td class="w-money" style="font-size: 10px; color: #0f172a;">${fmtIDR(r.os)}</td>
                    <td class="w-money" style="color: ${accentColor}; font-size: 10px; background: ${subHeaderBg}44;">
                        ${r.tgk > 0 ? fmtIDR(r.tgk) : '-'}
                    </td>
                </tr>`; 
            }); 
            
            // Footer Total per Table
            t += `<tr style="background: ${subHeaderBg}; border-top: 1px solid ${accentColor};">
                    <td colspan="6" style="text-align: right; font-weight: 700; color: ${accentColor}; text-transform: uppercase;">Total ${title}:</td>
                    <td class="w-money" style="font-weight: 900; color: ${accentColor};">${fmtIDR(list.reduce((a,b)=>a+(b.os||0),0))}</td>
                    <td></td>
                  </tr>`;

            return t + '</tbody></table></div>';
        };

        // Render Tabel Pencairan (Warna Emerald/Green)
        html += renderTableMutasi('PENCAIRAN KREDIT BARU (FRESH MONEY)', move.cair, '#059669', 'CAIR');

        // Render Tabel Pelunasan (Warna Rose/Red)
        html += renderTableMutasi('PELUNASAN / PENUTUPAN FASILITAS', move.lunas, '#be123c', 'LUNAS');

        // Komposisi pencairan/pelunasan per sektor beserta pembanding interval sebelumnya.
        const movementSectorData = res.movementSector || {};
        const renderMovementSector = (kind,title,accent) => {
          const nowMap = movementSectorData.current?.[kind] || {};
          const prevMap = movementSectorData.previous?.[kind] || {};
          const names = [...new Set([...Object.keys(nowMap),...Object.keys(prevMap)])].sort((a,b)=>(Number(nowMap[b]?.amount)||0)-(Number(nowMap[a]?.amount)||0));
          const totalNow = Object.values(nowMap).reduce((a,v)=>a+(Number(v.amount)||0),0);
          const totalPrev = Object.values(prevMap).reduce((a,v)=>a+(Number(v.amount)||0),0);
          if(!names.length) return `<div class="report-footnote">Data ${title.toLowerCase()} per sektor tidak tersedia.</div>`;
          const money = n => fmtIDR(Number(n)||0);
          const pct = n => `${(Number(n)||0).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})}%`;
          const rows = names.map(name=>{
            const n=nowMap[name]||{amount:0,noa:0,share:0}, p=prevMap[name]||null;
            const pShare=p?Number(p.share)||0:null, delta=pShare===null?null:Number(n.share||0)-pShare;
            return `<tr><td>${name}</td><td class="w-money">${money(n.amount)}</td><td class="w-money">${pct(n.share)}</td><td class="w-money">${p?money(p.amount):'—'}</td><td class="w-money">${p?pct(p.share):'—'}</td><td class="w-money" style="font-weight:800;color:${delta===null?'#64748b':delta>0?'#b91c1c':delta<0?'#047857':'#64748b'}">${delta===null?'—':`${delta>0?'+':''}${delta.toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})} pp`}</td><td style="text-align:right">${fmtNum(n.noa)}</td></tr>`;
          }).join('');
          return `<div class="report-insight-block movement-sector-block"><div class="report-block-heading"><span class="report-icon ${kind==='cair'?'blue':'amber'}"><i class="fas ${kind==='cair'?'fa-arrow-right-to-bracket':'fa-arrow-right-from-bracket'}"></i></span><div><strong>${title} per Sektor Ekonomi</strong><small>Bagian sektor terhadap total ${title.toLowerCase()} · pembanding: ${movementSectorData.previousDates ? `${movementSectorData.previousDates.current} vs ${movementSectorData.previousDates.previous}` : 'periode sebelumnya tidak tersedia'}</small></div></div><div class="movement-sector-kpis"><span>Total berjalan <b>${money(totalNow)}</b></span><span>Total pembanding <b>${movementSectorData.previous?money(totalPrev):'—'}</b></span></div><div class="table-scroll"><table><thead><tr><th>Sektor Ekonomi</th><th>Nominal Berjalan</th><th>% Berjalan</th><th>Nominal Pembanding</th><th>% Pembanding</th><th>Δ Pangsa</th><th>NOA</th></tr></thead><tbody>${rows}<tr class="sector-total-row"><td>TOTAL</td><td class="w-money">${money(totalNow)}</td><td class="w-money">${pct(totalNow?100:0)}</td><td class="w-money">${movementSectorData.previous?money(totalPrev):'—'}</td><td class="w-money">${movementSectorData.previous?pct(totalPrev?100:0):'—'}</td><td class="w-money">—</td><td style="text-align:right">${fmtNum(Object.values(nowMap).reduce((a,v)=>a+(Number(v.noa)||0),0))}</td></tr></tbody></table></div></div>`;
        };
        html += renderMovementSector('cair','Pencairan Kredit','#059669');
        html += renderMovementSector('lunas','Pelunasan Kredit','#be123c');
    }

// ======================================================
// SEKSI: TOP OBLIGOR (PARETO ANALYSIS - EXECUTIVE REDESIGN)
// ======================================================
let topObligors = res.topObligors || [];
if(topObligors.length > 0) {
    let totalTopOS = topObligors.reduce((acc, curr) => acc + (curr.os || 0), 0);
    let paretoRatio = curr.os > 0 ? ((totalTopOS / curr.os) * 100).toFixed(2) : 0;
    
    // Theme Constants (Gold/Amber for High Value)
    const accentColor = '#b45309'; // Dark Amber
    const subHeaderBg = '#fffbeb'; // Light Amber
    
    html += `<div class="page-break report-type-break"></div>`;
    html += `<span id="rpt-sec-top"></span>`;
    html += getHeader('Concentration Risk Analysis', '07. Top 20 Obligor (Pareto)');
    html += `<div class="section-title" id="rpt-sec-top-detail">07. Analisis Konsentrasi Risiko · Top 20 Obligor</div>`;
    
    // --- 1. KPI TILES (COMPACT PREMIUM STYLE) ---
    html += `
    <div class="avoid-break" style="margin-bottom: 20px;">
        <div style="display: flex; gap: 10px; align-items: stretch;">
            
            <div style="flex: 1.5; background: linear-gradient(135deg, #fffbeb 0%, #ffffff 100%); border: 1px solid #f59e0b; border-top: 3px solid #f59e0b; border-radius: 6px; padding: 10px; position: relative; overflow: hidden; box-shadow: 0 1px 2px rgba(245, 158, 11, 0.1);">
                <i class="fas fa-crown" style="position: absolute; right: -5px; bottom: -8px; font-size: 40px; color: #f59e0b; opacity: 0.15; transform: rotate(-15deg);"></i>
                
                <div style="position: relative; z-index: 1;">
                    <div style="font-size: 8px; font-weight: 800; color: #b45309; text-transform: uppercase; margin-bottom: 2px;">TOP 20 EXPOSURE IMPACT</div>
                    <div style="font-size: 16px; font-weight: 900; color: #78350f; font-family: 'Inter', sans-serif; letter-spacing: -0.5px;">${fmtIDR(totalTopOS)}</div>
                    
                    <div style="margin-top: 3px; display: flex; align-items: center; gap: 5px; font-size: 8px; font-weight: 700; color: #d97706;">
                        <span style="background: #fffbeb; border: 1px solid #fcd34d; padding: 1px 5px; border-radius: 4px;">${paretoRatio}%</span>
                        <span>dari Total Portofolio</span>
                    </div>
                </div>
            </div>

            <div style="flex: 1; background: #fffbeb; border: 1px solid #d97706; border-radius: 6px; padding: 10px; display: flex; flex-direction: column; justify-content: center; position: relative; overflow: hidden;">
                <i class="fas fa-chart-pie" style="position: absolute; right: -5px; bottom: -5px; font-size: 35px; color: #d97706; opacity: 0.1; transform: rotate(-15deg);"></i>

                <div style="position: relative; z-index: 1;">
                    <div style="font-size: 8px; font-weight: 800; color: #92400e; text-transform: uppercase;">RISK STATUS</div>
                    <div style="font-size: 13px; font-weight: 900; color: #78350f; margin-top: 1px;">
                        ${paretoRatio > 20 ? 'HIGH CONCENTRATION' : 'DIVERSIFIED'}
                    </div>
                    <div style="width: 100%; background: rgba(0,0,0,0.05); height: 3px; border-radius: 10px; margin-top: 5px; overflow: hidden;">
                        <div style="width: ${Math.min(paretoRatio, 100)}%; background: #d97706; height: 100%;"></div>
                    </div>
                </div>
            </div>

        </div>
    </div>`;

    // --- 2. TABLE DETAIL (DENGAN TGL MULAI & JATUH TEMPO) ---
    html += `
    <div class="avoid-break">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; padding-bottom: 5px; border-bottom: 2px solid ${accentColor};">
            <div style="font-size: 11px; font-weight: 800; color: ${accentColor}; text-transform: uppercase; display: flex; align-items: center; gap: 6px;">
                <i class="fas fa-list-ol"></i>
                Rincian Debitur Terbesar (Top 20)
            </div>
            <div style="font-size: 9px; font-weight: 700; color: white; background: ${accentColor}; padding: 2px 10px; border-radius: 10px;">
                ${topObligors.length} Records
            </div>
        </div>

        <table style="border: none; border-radius: 0;">
            <thead>
                <tr style="background: ${subHeaderBg};">
                    <th style="width: 25px; text-align: center; background: ${accentColor} !important; border: none;">#</th>
                    <th style="background: ${accentColor} !important; border: none;">Identitas Debitur</th>
                    <th style="text-align: center; background: ${accentColor} !important; border: none;">Loan ID & PK</th>
                    
                    <th style="text-align: center; width: 55px; background: ${accentColor} !important; border: none;">Tgl Mulai</th>
                    <th style="text-align: center; width: 55px; background: ${accentColor} !important; border: none;">Jatuh Tempo</th>
                    
                    <th style="width: 35px; text-align: center; background: ${accentColor} !important; border: none;">KOL</th>
                    <th style="text-align: right; background: ${accentColor} !important; border: none;">Baki Debet</th>
                    <th style="text-align: right; background: ${accentColor} !important; border: none;">Tunggakan</th>
                </tr>
            </thead>
            <tbody style="border: 1px solid #e2e8f0;">`;

    topObligors.forEach((r, idx) => {
        // Warna Badge Kol
        let isNpl = r.kol >= 3;
        let bgBadge = isNpl ? '#fee2e2' : (r.kol==2 ? '#ffedd5' : '#d1fae5');
        let colorBadge = isNpl ? '#b91c1c' : (r.kol==2 ? '#c2410c' : '#047857');
        
        // Zebra Striping
        let rowBg = idx % 2 === 0 ? '#ffffff' : '#fffbeb'; 

        html += `
            <tr style="background-color: ${rowBg};">
                <td style="text-align: center; color: #94a3b8; font-weight: 700; border-bottom: 1px solid #f1f5f9;">${idx + 1}</td>
                
                <td style="border-bottom: 1px solid #f1f5f9; padding: 10px 8px;">
                    <div style="font-weight: 800; color: #0f172a; font-size: 10px; text-transform: uppercase;">${r.nama}</div>
                    <div style="font-size: 7px; color: #64748b; font-weight: 700; margin-top: 2px; display: flex; align-items: center; gap: 4px;">
                        <i class="fas fa-industry" style="opacity: 0.5;"></i> ${r.sektor || 'UMUM'}
                    </div>
                </td>

                <td style="text-align: center; border-bottom: 1px solid #f1f5f9;">
                    <div style="font-family: 'Courier New', monospace; font-weight: 800; color: #334155; font-size: 9px;">${r.loan}</div>
                    <div style="font-size: 7px; color: #94a3b8; font-weight: 600;">PK: ${r.pk}</div>
                </td>

                <td style="text-align: center; border-bottom: 1px solid #f1f5f9;">
                    <div style="font-weight: 700; color: #475569; font-size: 9px;">${r.tgl_mulai || '-'}</div>
                </td>
                <td style="text-align: center; border-bottom: 1px solid #f1f5f9;">
                    <div style="font-weight: 700; color: #475569; font-size: 9px;">${r.tgl_akhir || '-'}</div>
                </td>

                <td style="text-align: center; border-bottom: 1px solid #f1f5f9;">
                    <span style="display: inline-block; width: 18px; height: 18px; line-height: 18px; border-radius: 4px; background: ${bgBadge}; color: ${colorBadge}; font-weight: 900; font-size: 10px; border: 1px solid ${colorBadge}44;">
                        ${r.kol}
                    </span>
                </td>

                <td style="text-align: right; font-weight: 800; color: #1e293b; font-family: 'Courier New', monospace; font-size: 10px; border-bottom: 1px solid #f1f5f9;">
                    ${fmtIDR(r.os)}
                </td>

                <td style="text-align: right; border-bottom: 1px solid #f1f5f9;">
                    <div style="font-family: 'Courier New', monospace; font-weight: 800; color: ${r.tgk > 0 ? '#ef4444' : '#94a3b8'}; font-size: 10px; background: ${r.tgk > 0 ? '#fef2f2' : 'transparent'}; display: inline-block; padding: 2px 4px; border-radius: 4px;">
                        ${r.tgk > 0 ? fmtIDR(r.tgk) : '-'}
                    </div>
                </td>
            </tr>`;
    });

    // Footer Total
    html += `
            <tr style="background: ${subHeaderBg}; border-top: 2px solid ${accentColor};">
                <td colspan="6" style="text-align: right; font-weight: 700; color: ${accentColor}; text-transform: uppercase; padding: 8px;">Total Top Exposure:</td>
                <td style="text-align: right; font-weight: 900; font-family: monospace; color: ${accentColor}; font-size: 11px; padding: 8px;">
                    ${fmtIDR(totalTopOS)}
                </td>
                <td></td>
            </tr>
        </tbody>
    </table>
    </div>`;
}


// ======================================================
// 08. MATURITY STRATEGIC WATCHLIST (RETENTION ANALYSIS)
// ======================================================
html += `<div class="page-break report-type-break"></div>`; 
html += `<span id="rpt-sec-maturity"></span>`;
html += getHeader('Retention & Maturity Strategy', '08. Monitoring Jatuh Tempo');
html += `<div class="section-title" id="rpt-sec-maturity-detail">08. Monitoring Jatuh Tempo · Horizon ${rangeBulan * 30} Hari</div>`;

// Maturity horizon buckets: summarize existing maturity rows without fabricating dates.
const maturityBuckets = [
  {label:'Lewat jatuh tempo',test:r=>Number(r.sisa_hari)<0,color:'#b91c1c',bg:'#fef2f2'},
  {label:'0–30 hari',test:r=>Number(r.sisa_hari)>=0&&Number(r.sisa_hari)<=30,color:'#c2410c',bg:'#fff7ed'},
  {label:'31–60 hari',test:r=>Number(r.sisa_hari)>30&&Number(r.sisa_hari)<=60,color:'#b45309',bg:'#fffbeb'},
  {label:'61–90 hari',test:r=>Number(r.sisa_hari)>60&&Number(r.sisa_hari)<=90,color:'#1d4ed8',bg:'#eff6ff'},
  {label:'91–180 hari',test:r=>Number(r.sisa_hari)>90&&Number(r.sisa_hari)<=180,color:'#0f766e',bg:'#f0fdfa'}
].map(b=>({...b,rows:matList.filter(b.test),os:matList.filter(b.test).reduce((a,r)=>a+(Number(r.os??r.baki_debet)||0),0)}));
html += `<div class="maturity-bucket-grid">${maturityBuckets.map(b=>`<div class="maturity-bucket" style="--bucket-color:${b.color};--bucket-bg:${b.bg}"><span>${b.label}</span><strong>${fmtNum(b.rows.length)} fasilitas</strong><small>${fmtIDR(b.os)}</small></div>`).join('')}</div>`;

// Informational Alert Box - Executive Design
html += `
<div style="background: linear-gradient(to right, #ecfeff, #ffffff); border-left: 5px solid #0891b2; padding: 15px; border-radius: 8px; margin-bottom: 20px; box-shadow: 0 2px 4px rgba(0,0,0,0.05); display: flex; align-items: center; gap: 15px;">
    <div style="background: #0891b2; color: white; width: 35px; height: 35px; border-radius: 50%; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
        <i class="fas fa-calendar-check" style="font-size: 16px;"></i>
    </div>
    <div>
        <div style="font-size: 11px; font-weight: 800; color: #0891b2; text-transform: uppercase; letter-spacing: 0.5px;">Strategic Asset Retention</div>
        <div style="font-size: 9px; color: #155e75; font-weight: 600; margin-top: 2px;">
            Menampilkan debitur yang akan jatuh tempo dalam ${rangeBulan * 30} hari ke depan. Prioritaskan penawaran <span style="text-decoration: underline;">Suplesi / Top-Up</span> untuk menjaga stabilitas Outstanding.
        </div>
    </div>
</div>`;

if(matList && matList.length > 0) {
    html += `
    <div class="avoid-break">
        <table style="border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden; border-collapse: collapse; width: 100%;">
            <thead>
                <tr style="background: #0891b2 !important; color: white !important;">
                    <th style="width: 25px; text-align: center; background: #0891b2 !important; padding: 10px 5px; font-size: 8px;">#</th>
                    <th style="background: #0891b2 !important; padding: 10px 8px; font-size: 8px;">Identitas Debitur / Sektor</th>
                    <th style="text-align: center; background: #0891b2 !important; padding: 10px 8px; font-size: 8px;">Loan ID & PK</th>
                    <th style="text-align: center; background: #0891b2 !important; padding: 10px 8px; font-size: 8px;">Tgl Jatuh Tempo</th>
                    <th style="text-align: center; background: #0891b2 !important; padding: 10px 8px; font-size: 8px;">Status</th>
                    <th style="text-align: right; background: #0891b2 !important; padding: 10px 8px; font-size: 8px;">Plafond</th>
                    <th style="text-align: right; background: #0891b2 !important; padding: 10px 8px; font-size: 8px;">Baki Debet</th>
                </tr>
            </thead>
            <tbody>`;
            
    matList.slice(0, 50).forEach((r, idx) => { 
        let isUrgent = r.sisa_hari < 15;
        let isExpired = r.sisa_hari < 0;
        
        // Logic warna baris dan status
        let rowStyle = isExpired ? 'background-color: #fff1f2;' : (isUrgent ? 'background-color: #f0f9ff;' : (idx % 2 === 0 ? 'background-color: #ffffff;' : 'background-color: #f8fafc;'));
        let statusColor = isExpired ? '#e11d48' : (isUrgent ? '#0284c7' : '#64748b');
        let statusBg = isExpired ? '#ffe4e6' : (isUrgent ? '#e0f2fe' : '#f1f5f9');

        html += `
            <tr style="${rowStyle}">
                <td style="text-align: center; color: #94a3b8; font-weight: 700; border-bottom: 1px solid #f1f5f9; padding: 8px 5px; font-size: 8px;">${idx + 1}</td>
                <td style="border-bottom: 1px solid #f1f5f9; padding: 8px;">
                    <div style="font-weight: 800; font-size: 9px; color: #0f172a; text-transform: uppercase; line-height: 1;">${r.nama}</div>
                    <div style="font-size: 7px; color: #0891b2; font-weight: 700; margin-top: 3px; display: flex; align-items: center; gap: 4px;">
                        <i class="fas fa-industry" style="opacity: 0.6;"></i> ${r.sektor || 'UMUM'}
                    </div>
                </td>
                <td style="text-align: center; border-bottom: 1px solid #f1f5f9; padding: 8px;">
                    <div style="font-family: 'Courier New', monospace; font-weight: 800; color: #334155; font-size: 8px;">${r.loan}</div>
                    <div style="font-size: 7px; color: #94a3b8; font-weight: 600;">PK: ${r.pk}</div>
                </td>
                <td style="text-align: center; border-bottom: 1px solid #f1f5f9; padding: 8px;">
                    <div style="font-weight: 800; color: #0f172a; font-size: 8px;">${r.tgl_jt}</div>
                </td>
                <td style="text-align: center; border-bottom: 1px solid #f1f5f9; padding: 8px;">
                    <span style="display: inline-block; padding: 2px 6px; border-radius: 4px; background: ${statusBg}; color: ${statusColor}; font-weight: 900; font-size: 8px; text-transform: uppercase; white-space: nowrap; border: 1px solid ${statusColor}33;">
                        ${isExpired ? 'Expired' : r.sisa_hari + ' HARI'}
                    </span>
                </td>
                <td style="text-align: right; border-bottom: 1px solid #f1f5f9; padding: 8px; font-family: 'Courier New', monospace; font-size: 9px; color: #64748b; font-weight: 600;">
                    ${fmtIDR(r.plafond || 0)}
                </td>
                <td style="text-align: right; border-bottom: 1px solid #f1f5f9; padding: 8px; font-family: 'Courier New', monospace; font-size: 9px; color: #0f172a; font-weight: 800;">
                    ${fmtIDR(r.os || 0)}
                </td>
            </tr>`; 
    });
    html += `</tbody></table></div>`;
} else {
    html += `
    <div style="text-align: center; padding: 40px; border: 2px dashed #e2e8f0; border-radius: 12px; color: #94a3b8;">
        <i class="fas fa-calendar-day" style="font-size: 30px; margin-bottom: 10px; opacity: 0.3;"></i>
        <div style="font-size: 11px; font-weight: 700;">Tidak ditemukan debitur jatuh tempo</div>
        <div style="font-size: 9px;">Dalam jangkauan pengamatan ${rangeBulan * 30} hari.</div>
    </div>`;
}

// ======================================================
// FOOTER (AUDIT READY)
// ======================================================
html += `
<div class="avoid-break" style="margin-top: 24px; padding-top: 14px; border-top: 1px solid #e2e8f0;">
    <div style="display: flex; justify-content: space-between; align-items: flex-start;">
        <div style="font-size: 8px; color: #94a3b8; font-style: italic;">
            Laporan ini dihasilkan secara otomatis oleh DAKOPEN RISK INTELLIGENCE V60.<br>
            Klasifikasi data bersifat rahasia dan untuk kepentingan internal Bank.
        </div>
        <div style="display: flex; gap: 50px; text-align: center; padding-right: 20px;">
            <div style="width: 120px;">
                <div style="font-size: 9px; font-weight: 700; margin-bottom: 28px;">Admin Kredit,</div>
                <div style="border-top: 1.5px solid #0f172a; font-size: 9px; font-weight: 800; padding-top: 5px;">UNIT KREDIT</div>
            </div>
            <div style="width: 120px;">
                <div style="font-size: 9px; font-weight: 700; margin-bottom: 28px;">Pimpinan Unit,</div>
                <div style="border-top: 1.5px solid #0f172a; font-size: 9px; font-weight: 800; padding-top: 5px;">PIMPINAN</div>
            </div>
        </div>
    </div>
</div>`;

    html += `</div>`; 
    return html;
}

// ======================================================
// 3. FUNGSI RENDER (PENERIMA DATA DARI BACKEND)
// ======================================================
function renderReportPage(res) {
    // 1. Matikan Loader
    if(el('loader')) el('loader').style.display='none';
    
    // 2. Ambil Container Kertas
    const container = document.getElementById('rpt_content_body');
    if(!container) return; // Safety check

    // 3. Sembunyikan Placeholder (Gambar Printer Abu-abu)
    if(document.getElementById('rpt_placeholder')) {
        document.getElementById('rpt_placeholder').style.display = 'none';
    }

    // 4. Cek Jika Data Kosong
    if (!res || !res.curr) {
        container.innerHTML = `<div class="p-8 text-center text-red-500 font-bold border-2 border-dashed border-red-300 bg-red-50 rounded-xl">DATA TIDAK TERSEDIA<br><span class="text-xs font-normal text-black">Cek data periode ini.</span></div>`;
        return;
    }

    // 5. GENERATE HTML & MASUKKAN KE KERTAS
    // Fungsi ini memanggil generator panjang yang sudah saya berikan sebelumnya
    container.innerHTML = generateFullReportHTML(res);
}





// --- FUNGSI BARU: COPY & WA HELPER (Safe Mode) ---
  function copyAndOpenWA(hp, msgEncoded) {
      // Decode pesan kembali agar spasi dan enter terbaca benar
      var msg = decodeURIComponent(msgEncoded);

      // 1. Proses Copy ke Clipboard
      var t = document.createElement('textarea');
      t.value = msg;
      document.body.appendChild(t);
      t.select();
      try {
          document.execCommand('copy');
      } catch (err) {
          console.error('Gagal copy', err);
      }
      document.body.removeChild(t);

      // 2. Buka WhatsApp (Jika ada nomor HP)
      if (hp && hp.length > 5) {
          var url = 'https://wa.me/' + hp + '?text=' + encodeURIComponent(msg);
          window.open(url, '_blank');
      } else {
          dakToastAlert('Script Penawaran berhasil disalin ke Clipboard! (Nomor HP Kosong)');
      }
  }




  function animateValue(id, start, end, duration, isCurrency = true) {
      const obj = el(id); if (!obj) return;
      if (start === end) { obj.innerHTML = isCurrency ? formatRupiah(end) : formatNumber(end); return; }
      let startTimestamp = null;
      const step = (timestamp) => {
          if (!startTimestamp) startTimestamp = timestamp;
          const progress = Math.min((timestamp - startTimestamp) / duration, 1);
          const currentVal = Math.floor(progress * (end - start) + start);
          obj.innerHTML = isCurrency ? formatRupiah(currentVal) : formatNumber(currentVal);
          if (progress < 1) window.requestAnimationFrame(step);
          else { obj.classList.add('counting'); setTimeout(() => obj.classList.remove('counting'), 300); }
      };
      window.requestAnimationFrame(step);
  }


  /**
 * Fungsi Animasi Angka Desimal (Khusus Persentase/NPL)
 * id: ID elemen HTML
 * start: Angka awal
 * end: Angka tujuan
 * duration: Durasi animasi (ms)
 */
function animateValueDecimal(id, start, end, duration) {
    const obj = document.getElementById(id);
    if (!obj) return;

    // Pastikan input adalah angka, jika tidak set ke 0
    start = parseFloat(start) || 0;
    end = parseFloat(end) || 0;

    let startTimestamp = null;
    const step = (timestamp) => {
        if (!startTimestamp) startTimestamp = timestamp;
        const progress = Math.min((timestamp - startTimestamp) / duration, 1);
        
        // Hitung nilai saat ini berdasarkan progress
        const currentVal = (progress * (end - start) + start);
        
        // Tampilkan dengan format 2 desimal + simbol %
        obj.innerHTML = currentVal.toFixed(2) + "%";
        
        if (progress < 1) {
            window.requestAnimationFrame(step);
        } else {
            // Pastikan nilai akhir benar-benar presisi sesuai target
            obj.innerHTML = end.toFixed(2) + "%";
        }
    };
    window.requestAnimationFrame(step);
}

// Tambahkan ke app.switchTab atau buat fungsi baru
function updateActiveMenu(viewId) {
  const btns = document.querySelectorAll('.nav-btn');
  btns.forEach(btn => {
    // Reset Style
    btn.classList.remove('bg-brand-50', 'text-brand-700', 'dark:bg-slate-700', 'shadow-sm');
    
    // Set Active Style jika cocok
    if(btn.getAttribute('onclick').includes(viewId)) {
      btn.classList.add('bg-brand-50', 'text-brand-700', 'dark:bg-slate-700', 'shadow-sm');
    }
  });
}


function processUploadWithAutoDate(data) {
  
  // 1. Validasi Header (Kolom A Baris 1)
  // Ingat: Array index 0 = Baris 1, Index 0 = Kolom A
  const header = String(data[0][0]).trim().toUpperCase();
  
  if (header !== "JOBDATE") {
    dakToastAlert("Error: Format file salah! Kolom A1 harus berisi header 'JOBDATE'.");
    return;
  }

  // 2. Ambil Tanggal (Kolom A Baris 2)
  let rawDate = data[1][0]; // Contoh isi: "03/02/2026" atau object Date
  let fixedDateStr = "";

  // 3. Normalisasi Format Tanggal
  if (rawDate instanceof Date) {
    // Jika Excel membacanya sebagai Object Date
    let d = rawDate;
    let dd = String(d.getDate()).padStart(2, '0');
    let mm = String(d.getMonth() + 1).padStart(2, '0');
    let yyyy = d.getFullYear();
    fixedDateStr = `${yyyy}-${mm}-${dd}`;
  } 
  else if (typeof rawDate === 'string') {
    // Jika format teks "03/02/2026" (DD/MM/YYYY)
    let parts = rawDate.split('/');
    if (parts.length === 3) {
      // Ubah ke format ISO: YYYY-MM-DD
      fixedDateStr = `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
  }
  else if (typeof rawDate === 'number') {
      // Jika Excel serial number (opsional, jaga-jaga)
      // Excel date serial logic butuh library moment/xlsx helper, 
      // tapi biasanya SheetJS sudah handle ini jadi string/date.
      dakToastAlert("Format tanggal Excel numeric terdeteksi. Pastikan cell diformat sebagai Text/Date.");
      return;
  }

  if (!fixedDateStr) {
    dakToastAlert("Gagal membaca tanggal di A2. Pastikan format DD/MM/YYYY");
    return;
  }

  console.log("Tanggal terdeteksi dari isi file: " + fixedDateStr);

  // 4. KIRIM KE BACKEND (Google Apps Script)
  // Panggil fungsi initUpload dengan tanggal yang sudah ditemukan
  google.script.run
    .withSuccessHandler(function(sheetName) {
        // Lanjutkan proses upload batch ke sheetName tersebut
        uploadBatchData(sheetName, data); 
    })
    .withFailureHandler(function(err) {
        dakToastAlert("Gagal Init: " + err.message);
    })
    .initUpload(fixedDateStr); // Kirim "2026-02-03"
}



// --- FUNGSI AUTO DETECT TANGGAL (REVISI FIX FORMAT) ---
function detectDateFromFile(input) {
    const file = input.files[0];
    
    // Elemen UI
    const nameDisplay = document.getElementById('fileNameDisplay');
    const dateInput = document.getElementById('upDate');
    const statusLabel = document.getElementById('fileStatus');
    const autoLabel = document.getElementById('autoLabel');
    
    if (!file) {
        if(nameDisplay) nameDisplay.innerText = "Pilih file atau drag disini...";
        return;
    }

    if(nameDisplay) nameDisplay.innerText = file.name;
    if(statusLabel) statusLabel.classList.remove('hidden');

    const reader = new FileReader();
    
    reader.onload = function(e) {
        try {
            if (typeof XLSX === 'undefined') {
                dakToastAlert("Library SheetJS belum dimuat.");
                return;
            }

            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            if (window.dakUploadSuite && typeof window.dakUploadSuite.analyzeWorkbook === 'function') {
                try { window.dakUploadSuite.analyzeWorkbook(file, workbook, firstSheetName, worksheet); } catch (ex) {}
            }
            
            // Ambil Header (A1) & Isi (A2)
            // Gunakan .v (raw value) untuk A1, dan cek .w (formatted) atau .v (value) untuk A2
            const cellA1 = worksheet['A1'] ? String(worksheet['A1'].v).trim().toUpperCase() : null;
            const cellA2 = worksheet['A2']; 

            let finalDateISO = null; // Target: YYYY-MM-DD

            // 1. CEK ISI FILE (Header JOBDATE)
            if (cellA1 === 'JOBDATE' && cellA2) {
                console.log("Header JOBDATE ditemukan.");
                
                // Kasus A: Excel menyimpan sebagai Serial Number (Angka, misal 45321)
                if (cellA2.t === 'n') {
                    const dateObj = XLSX.SSF.parse_date_code(cellA2.v);
                    if(dateObj) {
                        // Pastikan format 0 digit (01, 02)
                        const y = dateObj.y;
                        const m = String(dateObj.m).padStart(2, '0');
                        const d = String(dateObj.d).padStart(2, '0');
                        finalDateISO = `${y}-${m}-${d}`;
                    }
                } 
                // Kasus B: Excel menyimpan sebagai Text (misal "03/02/2026")
                else if (cellA2.w || cellA2.v) {
                    const rawText = cellA2.w || cellA2.v;
                    finalDateISO = fixDateToISO(rawText);
                }
            }

            // 2. CEK NAMA FILE (Fallback)
            if (!finalDateISO) {
                console.log("Cek nama file...");
                // Regex cari DDMMYYYY atau D-M-YYYY
                const match = file.name.match(/(\d{2})(\d{2})(\d{4})/);
                if (match) {
                    // match[1]=DD, match[2]=MM, match[3]=YYYY
                    finalDateISO = `${match[3]}-${match[2]}-${match[1]}`;
                }
            }

            // --- UPDATE UI ---
            if (statusLabel) statusLabel.classList.add('hidden');

            if (finalDateISO) {
                console.log("Tanggal Valid Ditemukan: " + finalDateISO);
                
                if(dateInput) {
                    // INI KUNCINYA: Value harus YYYY-MM-DD persis
                    dateInput.value = finalDateISO;
                    
                    // Efek Visual
                    dateInput.classList.add('border-emerald-500', 'bg-emerald-50', 'text-emerald-700');
                    if(autoLabel) autoLabel.classList.remove('hidden');
                    
                    // Hilangkan highlight setelah 1.5 detik
                    setTimeout(() => {
                        dateInput.classList.remove('bg-emerald-50');
                    }, 1500);
                }
            } else {
                console.warn("Tanggal tidak dikenali formatnya.");
                if(dateInput) {
                    dateInput.classList.remove('border-emerald-500', 'text-emerald-700');
                    dateInput.focus();
                }
                if(autoLabel) autoLabel.classList.add('hidden');
            }

        } catch (err) {
            console.error("Error parsing Excel:", err);
            if(statusLabel) statusLabel.classList.add('hidden');
        }
    };
    
    reader.readAsArrayBuffer(file);
}

// --- HELPER BARU: KONVERSI APAPUN KE YYYY-MM-DD ---
function fixDateToISO(str) {
    if (!str) return null;
    str = String(str).trim();

    // Normalisasi pemisah (ganti . atau / jadi -)
    str = str.replace(/\//g, '-').replace(/\./g, '-');
    
    const parts = str.split('-');
    
    // Asumsi format Indonesia: DD-MM-YYYY
    if (parts.length === 3) {
        let day = parts[0];
        let month = parts[1];
        let year = parts[2];

        // Jika terbalik (YYYY-MM-DD), tukar
        if (day.length === 4) {
            year = parts[0];
            month = parts[1];
            day = parts[2];
        }

        // Pad dengan '0' jika cuma 1 digit (misal: 3 -> 03)
        // Input type date WAJIB 2 digit
        day = day.padStart(2, '0');
        month = month.padStart(2, '0');

        return `${year}-${month}-${day}`;
    }
    
    return null;
}

// Helper: Ubah "03/02/2026" atau "03-02-2026" menjadi "2026-02-03" (Format HTML Date)
function parseDateString(str) {
    if(!str) return null;
    str = String(str).trim();
    
    // Jika format DD/MM/YYYY
    if (str.includes('/')) {
        const parts = str.split('/');
        if (parts.length === 3) return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
    
    // Jika format DD-MM-YYYY
    if (str.includes('-')) {
        const parts = str.split('-');
        if (parts.length === 3 && parts[0].length === 2) return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
    
    return null;
}

// --- GLOBAL VARIABLES ---
let journeyDataCache = null; // Cache data NPL + Recovery
let searchTimeout;           // Timer untuk Debounce pencarian

// --- FUNGSI UTAMA RENDER HALAMAN JOURNEY ---
function renderJourneyPage() {
    const container = document.getElementById('listDebtorJourney');
    if (!container) return;

    // 1. CEK DATA (Caching Strategy)
    // Jika cache kosong, ambil dari server
    if (!journeyDataCache) {
        container.innerHTML = `
            <div class="flex flex-col items-center justify-center py-20 text-slate-400 animate-pulse">
                <i class="fas fa-satellite-dish text-4xl mb-4 text-emerald-200"></i>
                <div class="text-xs font-bold uppercase tracking-widest mb-1">Sinkronisasi Data...</div>
                <div class="text-[10px]">Mengambil NPL & Debitur dalam Pemantauan</div>
            </div>`;
            
        // [PENTING] Ambil Tanggal yang sedang dipilih user
        const elDate = document.getElementById('selDate');
        const selectedDate = elDate ? elDate.value : "";

        google.script.run.withSuccessHandler(serverData => {
            journeyDataCache = serverData; // Simpan ke cache memory
            renderJourneyPage(); // Panggil ulang fungsi ini setelah data siap
        }).getJourneyList(selectedDate); // <--- KIRIM TANGGAL KE SERVER
        
        return; // Stop eksekusi sampai data datang
    }

    // 2. DATA SIAP -> PERSIAPAN FILTER
    const list = journeyDataCache;
    
    // Ambil Filter Cabang Global
    // Pastikan object 's' dan 's.filter' ada sebelum akses properti
    const activeBranch = (typeof s !== 'undefined' && s.filter && s.filter.b) ? s.filter.b : 'ALL';
    
    const searchInput = document.getElementById('searchJourney');
    const keyword = searchInput ? searchInput.value.toLowerCase().trim() : '';

    // 3. PROSES FILTERING
    let filtered = list.filter(d => {
        // A. Filter Cabang
        const isBranchMatch = (activeBranch === 'ALL') || 
                              (String(d.kode_cabang) === String(activeBranch)) || 
                              (String(d.br) === String(activeBranch));
        
        // B. Filter Search (Nama atau No Loan)
        const isSearchMatch = !keyword || 
                              (d.nama && d.nama.toLowerCase().includes(keyword)) || 
                              (d.loan && d.loan.toLowerCase().includes(keyword));

        const jf = window.__dakJourneyFilter || 'ALL';
        const jKol = parseInt(d.kol, 10) || 0;
        const isStatusMatch = jf === 'ALL' ? true : (jf === 'NPL' ? (jKol >= 3 && d.status_journey !== 'RECOVERY') : (jf === 'DPK' ? (jKol === 2 && d.status_journey !== 'RECOVERY') : (d.status_journey === 'RECOVERY' || jKol === 1)));
        return isBranchMatch && isSearchMatch && isStatusMatch;
    });

    // 4. SORTING: Prioritas NPL (KOL Tinggi) di atas, Recovery di bawah
    filtered.sort((a, b) => b.kol - a.kol);

    // 5. RENDER UI
    
    // State Kosong
    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="flex flex-col items-center justify-center h-64 text-slate-400">
                <div class="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mb-3">
                    <i class="fas fa-search text-xl opacity-30"></i>
                </div>
                <p class="text-[10px] font-black uppercase tracking-widest text-center">Data tidak ditemukan</p>
                <p class="text-[10px] text-slate-300 mt-1">Filter: ${activeBranch} | "${keyword}"</p>
            </div>`;
        return;
    }

    // Batasi Tampilan (Max 50 Item) agar HP tidak berat
    const MAX_ITEMS = 50; 
    const displayList = filtered.slice(0, MAX_ITEMS);
    const sisaItem = filtered.length - MAX_ITEMS;

    // Generate HTML Item
    let htmlContent = displayList.map(d => {
        const kol = parseInt(d.kol);
        
        // --- LOGIKA VISUAL (Warna & Badge) ---
        let badgeHTML = '';
        let borderClass = '';
        let bgClass = 'hover:bg-slate-50 dark:hover:bg-slate-800'; // Hover standar
        
        if (d.status_journey === 'RECOVERY') {
            // TAMPILAN KHUSUS KOL 1 (RECOVERY) - Biru
            badgeHTML = `<span class="px-2 py-1 rounded text-[10px] font-black leading-none bg-blue-100 text-blue-700 border border-blue-200 flex items-center gap-1">
                            <i class="fas fa-history"></i> PANTAU
                         </span>`;
            borderClass = 'border-l-4 border-blue-400';
            bgClass = 'bg-blue-50/30 hover:bg-blue-50 dark:bg-blue-900/10'; 
        } else {
            // TAMPILAN NPL BIASA - Merah/Orange
            let kolColor = kol == 2 ? 'bg-orange-100 text-orange-700' : 'bg-red-100 text-red-700';
            badgeHTML = `<span class="px-2 py-1 rounded text-[10px] font-black leading-none ${kolColor}">KOL ${d.kol}</span>`;
            borderClass = 'border-l-4 border-transparent'; 
        }

        // Helper Format Uang Singkat (Jt/M)
        const formatMoney = (val) => {
            if(val >= 1000000000) return (val/1000000000).toFixed(2) + ' M';
            if(val >= 1000000) return (val/1000000).toFixed(1) + ' Jt';
            return val.toLocaleString('id-ID');
        };

        return `
        <div onclick="app.showJourneyDetail('${d.loan}')" class="p-4 border-b border-slate-100 dark:border-slate-800 ${borderClass} ${bgClass} cursor-pointer transition group animate-fade-in">
            <div class="flex justify-between items-start">
                
                <div class="flex-1 pr-2">
                    <div class="font-black text-slate-800 dark:text-white text-sm group-hover:text-emerald-600 transition truncate w-48 flex items-center gap-1">
                        ${d.nama}
                        ${d.status_journey === 'RECOVERY' ? '<i class="fas fa-shield-alt text-blue-400 text-xs" title="Debitur Recovery"></i>' : ''}
                    </div>
                    <div class="text-[10px] text-slate-400 font-bold uppercase tracking-tighter mt-0.5">
                        ${d.loan} <span class="mx-1">•</span> ${d.br}
                    </div>
                </div>

                <div class="flex flex-col items-end gap-1">
                    ${badgeHTML}
                    <span class="text-[10px] font-bold text-slate-400 font-mono">
                        Rp ${formatMoney(d.os)}
                    </span>
                </div>

            </div>
        </div>
        `;
    }).join('');

    // Info jika data terpotong
    if (sisaItem > 0) {
        htmlContent += `
            <div class="p-4 text-center text-[10px] text-slate-400 italic">
                ...dan ${sisaItem} data lainnya. <br>Gunakan pencarian untuk hasil spesifik.
            </div>
        `;
    }

    container.innerHTML = htmlContent;
}

// --- FUNGSI SEARCH LISTENER (DENGAN DEBOUNCE) ---
function searchDebtorJourney() {
    // Clear timeout sebelumnya (reset timer)
    clearTimeout(searchTimeout);
    
    // Tunggu 300ms sebelum eksekusi render
    // Ini mencegah render berulang-ulang saat user mengetik cepat
    searchTimeout = setTimeout(() => {
        renderJourneyPage(); 
    }, 300);
}



// 2. FUNGSI EKSEKUSI LOGIKA
function executeRender(container) {
    // Safety Check State
    const list = (typeof s !== 'undefined' && s.data && s.data.npl_list) ? s.data.npl_list : [];
    const activeBranch = (typeof s !== 'undefined' && s.filter && s.filter.b) ? s.filter.b : 'ALL';
    
    const searchInput = document.getElementById('searchJourney');
    const keyword = searchInput ? searchInput.value.toLowerCase().trim() : '';

    // --- PROSES FILTERING ---
    // Menggunakan chaining filter agar lebih bersih
    let filtered = list.filter(d => {
        // A. Filter Cabang
        const isBranchMatch = (activeBranch === 'ALL') || 
                              (String(d.kode_cabang) === String(activeBranch)) || 
                              (String(d.br) === String(activeBranch));
        
        // B. Filter KOL (Min KOL 2)
        const isKolMatch = parseInt(d.kol) >= 2;

        // C. Filter Search
        const isSearchMatch = !keyword || 
                              (d.nama && d.nama.toLowerCase().includes(keyword)) || 
                              (d.loan && d.loan.toLowerCase().includes(keyword));

        return isBranchMatch && isKolMatch && isSearchMatch;
    });

    // --- RENDER HASIL ---
    
    // A. State Kosong
    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="flex flex-col items-center justify-center h-64 text-slate-400 animate-fade-in">
                <div class="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mb-3">
                    <i class="fas fa-search text-2xl opacity-30"></i>
                </div>
                <p class="text-[10px] font-black uppercase tracking-widest text-center">
                    Data tidak ditemukan<br>
                    <span class="text-[10px] font-normal opacity-70 normal-case">"${keyword}" di cabang ${activeBranch}</span>
                </p>
            </div>`;
        return;
    }

    // B. Optimasi Render (Batasi Max 100 Item agar HP tidak berat)
    // Jika lebih dari 100, user disuruh search lebih spesifik
    const MAX_ITEMS = 50; 
    const displayList = filtered.slice(0, MAX_ITEMS);
    const sisaItem = filtered.length - MAX_ITEMS;

    // Generate HTML
    let htmlContent = displayList.map(d => {
        // Helper Format Rupiah Singkat
        const formatMoney = (val) => {
            if(val >= 1000000000) return (val/1000000000).toFixed(2) + ' M';
            if(val >= 1000000) return (val/1000000).toFixed(1) + ' Jt';
            return val.toLocaleString('id-ID');
        };

        // Tentukan Warna Badge KOL
        let badgeColor = 'bg-slate-100 text-slate-600';
        if(d.kol == 2) badgeColor = 'bg-yellow-100 text-yellow-700 border border-yellow-200';
        if(d.kol >= 3) badgeColor = 'bg-red-100 text-red-600 border border-red-200';

        // Sanitasi sederhana untuk mencegah error HTML
        const safeNama = (d.nama || '-').replace(/</g, "&lt;").replace(/>/g, "&gt;");

        return `
        <div data-jloan="${d.loan}" onclick="app.showJourneyDetail('${d.loan}')" class="dak-jn-item ${window.__dakActiveJourneyLoan === String(d.loan) ? 'is-selected' : ''} p-3 border-b border-slate-100 dark:border-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-900/10 cursor-pointer transition-all duration-200 group">
            <div class="flex justify-between items-center">
                
                <div class="flex-1 min-w-0 pr-3">
                    <div class="flex items-center gap-2 mb-0.5">
                        <h4 class="font-bold text-slate-700 dark:text-slate-200 text-xs truncate group-hover:text-emerald-600 transition">
                            ${window.escapeHTML ? window.escapeHTML(d.nama || "-") : (d.nama || "-")}
                        </h4>
                        ${d.is_new ? '<span class="w-1.5 h-1.5 rounded-full bg-red-500"></span>' : ''} 
                    </div>
                    <div class="flex items-center text-[10px] text-slate-400 font-medium tracking-wide">
                        <span class="font-mono text-slate-500 bg-slate-100 px-1 rounded mr-1">${d.loan}</span>
                        <span>${d.br}</span>
                    </div>
                </div>

                <div class="flex flex-col items-end gap-1 shrink-0">
                    <span class="px-2 py-0.5 rounded-[4px] text-[10px] font-black uppercase tracking-wider ${badgeColor}">
                        KOL ${d.kol}
                    </span>
                    <span class="text-[10px] font-bold text-slate-500 dark:text-slate-400 font-mono">
                        Rp ${formatMoney(d.os)}
                    </span>
                </div>

            </div>
        </div>
        `;
    }).join('');

    // Tambahkan info jika data dipotong
    if (sisaItem > 0) {
        htmlContent += `
            <div class="p-4 text-center text-[10px] text-slate-400 italic">
                ...dan ${sisaItem} data lainnya. <br>Gunakan pencarian untuk hasil spesifik.
            </div>
        `;
    }

    container.innerHTML = htmlContent;
}



function openMitigationForm(loanId) {
    // 1. SAFETY CHECK & AMBIL DATA (Sama seperti sebelumnya)
    let list = [];
    if (typeof s !== 'undefined' && s && s.data && s.data.npl_list) {
        list = s.data.npl_list;
    } else if (typeof app !== 'undefined' && app.state && app.state.data && app.state.data.npl_list) {
        list = app.state.data.npl_list;
    }

    const d = list.find(x => String(x.loan).trim() === String(loanId).trim());
    
    // Fallback jika data tidak ketemu
    if(!d) {
        console.warn("Data debitur tidak ditemukan di npl_list; membuka formulir secara aman.");
        const loanInput = document.getElementById('mitigasi-loan-id');
        const modal = document.getElementById('modal-mitigasi');
        if (loanInput) loanInput.value = loanId == null ? '' : String(loanId);
        if (modal) {
            modal.classList.remove('hidden');
            if (modal.firstElementChild) modal.firstElementChild.classList.add('animate-pop-in');
        } else {
            console.error("Form Linimasa Debitur tidak ditemukan: elemen #modal-mitigasi tidak ada. Periksa kesesuaian index.html dan app.js.");
            if (typeof showToast === 'function') showToast('Form linimasa tidak tersedia. Muat ulang aplikasi atau perbarui index.html dan app.js secara bersamaan.', 'error');
            else dakToastAlert('Form linimasa tidak tersedia. Muat ulang aplikasi atau perbarui index.html dan app.js secara bersamaan.');
        }
        return;
    }

    // 2. MAPPING DATA
    const elLoan = document.getElementById('mitigasi-loan-id');
    const elNama = document.getElementById('mitigasi-nama');
    const elKol = document.getElementById('mitigasi-kol');
    const elTarget = document.getElementById('mitigasi-target-name');
    const elPetugas = document.getElementById('mitigasi-petugas');
    
    // [UPDATE BARU] Elemen Tanggal Manual
    const elTglManual = document.getElementById('mitigasi-tgl-manual');

    if(elLoan) elLoan.value = d.loan;
    if(elNama) elNama.value = d.nama;
    if(elKol)  elKol.value = d.kol;
    
    // Reset Petugas (agar diisi manual)
    if(elPetugas) elPetugas.value = ""; 

    if(elTarget) {
        elTarget.innerText = `${d.nama} (${d.loan}) - ${d.br}`;
    }

    // [UPDATE BARU] SET TANGGAL MANUAL KE HARI INI (DEFAULT)
    if(elTglManual) {
        const today = new Date();
        const yyyy = today.getFullYear();
        const mm = String(today.getMonth() + 1).padStart(2, '0');
        const dd = String(today.getDate()).padStart(2, '0');
        elTglManual.value = `${yyyy}-${mm}-${dd}`;
    }

    // Tampilkan Modal
    const modal = document.getElementById('modal-mitigasi');
    if(modal) {
        modal.classList.remove('hidden');
        if(modal.firstElementChild) modal.firstElementChild.classList.add('animate-pop-in');
    }
}


// UPDATE FUNGSI CLOSE (RESET TANGGAL)
function closeMitigasiModal() {
    const modal = document.getElementById('modal-mitigasi');
    const form = document.getElementById('formMitigasi');
    
    if(modal) modal.classList.add('hidden');
    if(form) {
        form.reset();
        const logIdInput = document.getElementById('mitigasi-log-id');
        if (logIdInput) logIdInput.value = "";
        
        // Reset Tanggal ke Default (Hari Ini) lagi supaya bersih
        const elTglManual = document.getElementById('mitigasi-tgl-manual');
        if(elTglManual) {
            const today = new Date();
            const yyyy = today.getFullYear();
            const mm = String(today.getMonth() + 1).padStart(2, '0');
            const dd = String(today.getDate()).padStart(2, '0');
            elTglManual.value = `${yyyy}-${mm}-${dd}`;
        }

        const submitBtn = form.querySelector('button[type="submit"]');
        if(submitBtn) submitBtn.innerHTML = 'SIMPAN PENANGANAN <i class="fas fa-paper-plane ml-1"></i>';
        const title = document.getElementById('mitigasi-modal-title');
        if (title) title.textContent = 'Update Log Penanganan';
    }
}


function submitMitigasi(e) {
    if (e && typeof e.preventDefault === 'function') {
        e.preventDefault();
    }
    
    const submitBtn = document.querySelector('#formMitigasi button[type="submit"]');
    const originalText = submitBtn ? submitBtn.innerHTML : 'SIMPAN';
    
    // Fungsi Helper Ambil Value
    const getVal = (id) => {
        const el = document.getElementById(id);
        return el ? el.value : "";
    };

    // --- [BARU] 1. AMBIL & BERSIHKAN NOMINAL ---
    // Ambil value mentah (misal: "1.500.000") dan buang titiknya
    const rawNominal = document.getElementById('mitigasi-nominal').value;
    const cleanNominal = rawNominal.replace(/\./g, ""); // Hapus semua titik
    const nominalVal = parseInt(cleanNominal) || 0;

    // --- [BARU] 2. VALIDASI LOGIKA JANJI BAYAR ---
    // Jika ada nominal janji, TAPI tanggalnya kurang dari hari ini -> TOLAK
    const tglJanjiStr = getVal('mitigasi-tgl-komitmen');
    
    if (nominalVal > 0 && tglJanjiStr) {
        const tglJanji = new Date(tglJanjiStr);
        const hariIni = new Date();
        hariIni.setHours(0, 0, 0, 0); // Reset jam ke 00:00 agar perbandingan adil

        if (tglJanji < hariIni) {
            dakToastAlert("⚠️ LOGIC ERROR:\nTanggal Janji Bayar tidak boleh di masa lalu (Backdate).\nSilakan perbaiki tanggal janji bayar.");
            return; // STOP PROSES, JANGAN LANJUT
        }
    }

    // KUNCI TOMBOL SETELAH LOLOS VALIDASI
    if(submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...';
    }

    // SIAPKAN DATA KE SERVER
    const data = {
        loanId: getVal('mitigasi-loan-id'),
        nama: getVal('mitigasi-nama'), 
        kol: getVal('mitigasi-kol'),   
        
        tglManual: getVal('mitigasi-tgl-manual'), 
        
        petugas: (document.getElementById('mitigasi-petugas') ? document.getElementById('mitigasi-petugas').value : "PETUGAS").toUpperCase(), 
        
        aksi: getVal('mitigasi-aksi'),
        media: getVal('mitigasi-media'),
        catatan: getVal('mitigasi-catatan'),
        
        // Kirim Nominal yang sudah bersih
        nominal: nominalVal, 
        tglKomitmen: tglJanjiStr,
        
        logId: getVal('mitigasi-log-id') 
    };

    google.script.run.withSuccessHandler((res) => {
        if(submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalText;
        }
        // Backend kadang mengembalikan {error: ...} tanpa melempar exception.
        if (!res || res.error || res.success === false) {
            dakToastAlert('Gagal menyimpan log: ' + ((res && res.error) || (res && res.message) || 'Respons server tidak valid.'));
            return;
        }
        closeMitigasiModal();
        if (typeof showJourneyDetail === 'function') {
            showJourneyDetail(data.loanId);
        } else if (typeof app !== 'undefined' && app.showJourneyDetail) {
            app.showJourneyDetail(data.loanId);
        }
        dakToastAlert(data.logId ? 'Log penanganan berhasil diperbarui.' : 'Log penanganan berhasil ditambahkan.');

    }).withFailureHandler((err) => {
        if(submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalText;
        }
        dakToastAlert("Gagal simpan: " + err);
    }).processMitigationForm(data); 
}



function exportJourneyResume(loanId) {
    // 1. Set ID Config
    const elId = document.getElementById('config-loan-id');
    if(elId) elId.value = loanId;
    
    // 2. Reset Form Petugas
    const elPetugas = document.getElementById('cfg-nama-petugas');
    const elJabatan = document.getElementById('cfg-jabatan-petugas');
    if(elPetugas) elPetugas.value = "SIRAZ MUNIR";
    if(elJabatan) elJabatan.value = "Officer Kredit";

    // 2.5. Set Default Tanggal Manual
    const elTgl = document.getElementById('cfg-tgl-manual');
    if(elTgl) {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, '0');
        const dd = String(now.getDate()).padStart(2, '0');
        elTgl.value = `${yyyy}-${mm}-${dd}`;
    }
    
    // --- [UPDATE] 3. Reset Input Narasi (Termasuk Tindak Lanjut) ---
    const elSolusi = document.getElementById('cfg-solusi');
    const elKeuangan = document.getElementById('cfg-keuangan');
    const elTindak = document.getElementById('cfg-tindak-lanjut'); // Ambil elemen

    if(elSolusi) elSolusi.value = "Mengambil riwayat...";
    if(elKeuangan) elKeuangan.value = "Mengambil riwayat...";
    if(elTindak) elTindak.value = "Mengambil riwayat..."; // Tampilkan loading dulu

    // 5. BUKA MODAL
    const resumeConfigModal = document.getElementById('modal-resume-config');
    if (!resumeConfigModal) { dakToastAlert('Form konfigurasi resume tidak tersedia. Muat ulang aplikasi dan pastikan aset V108 terpasang lengkap.'); return; }
    resumeConfigModal.classList.remove('hidden');

    // 6. LOAD DATA DARI SERVER
    const container = document.getElementById('list-dasar-container');
    if(container) {
        container.innerHTML = '<div class="text-center text-xs text-slate-400 py-4"><i class="fas fa-circle-notch fa-spin mr-1"></i> Mengambil data...</div>';
        
        google.script.run.withSuccessHandler(data => {
            
            // --- BAGIAN A: DOKUMEN ---
            const savedDocs = data.docs;
            const today = new Date();
            const months = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
            const tglStr = today.getDate() + ' ' + months[today.getMonth()] + ' ' + today.getFullYear();
            const defaultDoc = { text: `Monitoring dan Evaluasi Kolektibilitas Kredit Posisi ${tglStr}`, checked: true, isDefault: true };

            if (!savedDocs || savedDocs.length === 0) {
                currentDasarList = [defaultDoc];
            } else {
                const hasDefault = savedDocs.some(d => d.text.includes("Monitoring dan Evaluasi"));
                if(!hasDefault) {
                    currentDasarList = [defaultDoc, ...savedDocs];
                } else {
                    if(savedDocs[0].isDefault) savedDocs[0].text = defaultDoc.text; 
                    currentDasarList = savedDocs;
                }
            }
            renderDasarList();

            // --- [UPDATE] BAGIAN B: HISTORY NARASI (SOLUSI, KEUANGAN & TINDAK LANJUT) ---
            const resumeData = data.resume;
            
            // Default Text untuk Tindak Lanjut
            const defaultTindak = "Jika wanprestasi, akan dilakukan Surat Peringatan lanjutan.";

            if (resumeData) {
                // Jika ada data di database, pakai data tsb. Jika kosong, pakai default.
                if(elSolusi) elSolusi.value = resumeData.solusi || "";
                if(elKeuangan) elKeuangan.value = resumeData.keuangan || "";
                if(elTindak) elTindak.value = resumeData.tindakLanjut || defaultTindak; // <--- UPDATE DISINI
            } else {
                // Jika Debitur Baru (Belum pernah ada resume)
                if(elSolusi) elSolusi.value = "1. Melakukan Penagihan Rutin.\n2. Memberikan Surat Peringatan secara berkala.";
                if(elKeuangan) elKeuangan.value = "Belum ada mutasi signifikan pada rekening debitur.";
                if(elTindak) elTindak.value = defaultTindak;
            }

        }).getResumeBundle(loanId); 
    }
}

// FUNGSI RENDER (TETAP SAMA)
function renderDasarList() {
    const container = document.getElementById('list-dasar-container');
    if(!container) return;
    
    container.innerHTML = '';

    currentDasarList.forEach((item, index) => {
        const div = document.createElement('div');
        div.className = "flex items-center justify-between bg-white p-2 rounded border border-slate-100 shadow-sm mb-1";
        
        div.innerHTML = `
            <label class="flex items-center gap-2 cursor-pointer flex-1">
                <input type="checkbox" onchange="app.toggleDasarCheck(${index})" ${item.checked ? 'checked' : ''} class="w-4 h-4 text-emerald-600 rounded focus:ring-emerald-500">
                <span class="text-xs text-slate-700 select-none">${item.text}</span>
            </label>
        `;

        if (!item.isDefault) {
            const delBtn = document.createElement('button');
            delBtn.className = "text-slate-300 hover:text-red-500 ml-2 px-1";
            delBtn.innerHTML = '<i class="fas fa-trash text-[10px]"></i>';
            delBtn.onclick = () => removeDasarItem(index);
            div.appendChild(delBtn);
        }

        container.appendChild(div);
    });
}

// 3. FUNGSI HELPER (Tambah, Hapus, Toggle)
function addNewDasarItem() {
    const input = document.getElementById('input-new-dasar');
    const val = input.value.trim();
    if (!val) return;

    // Tambah ke Array Global
    currentDasarList.push({ text: val, checked: true, isDefault: false });
    
    input.value = ''; // Reset input
    renderDasarList(); // Refresh tampilan
    
    // Auto Save ke Server
    saveCurrentDocsToServer();
}

async function removeDasarItem(index) {
    if(!await dakConfirm("Hapus dokumen ini dari riwayat?")) return;
    currentDasarList.splice(index, 1);
    renderDasarList();
    saveCurrentDocsToServer();
}

function toggleDasarCheck(index) {
    currentDasarList[index].checked = !currentDasarList[index].checked;
    // Kita tidak perlu auto-save status 'checked' ke server jika ingin status checknya reset tiap sesi.
    // Tapi jika ingin status checknya diingat juga, panggil saveCurrentDocsToServer() di sini.
    saveCurrentDocsToServer(); 
}

function saveCurrentDocsToServer() {
    const loanId = document.getElementById('config-loan-id').value;
    // Kirim seluruh array ke backend
    google.script.run.withSuccessHandler(() => {
        console.log("Dokumen tersimpan.");
    }).saveDebtorDocuments(loanId, currentDasarList);
}



// HELPER: Tambah Teks ke Dasar Penagihan
function addDasarText(type) {
    const el = document.getElementById('cfg-dasar');
    let currentText = el.value.trim();
    let nextNum = currentText.split('\n').length + 1;
    
    let newText = "";
    if (type === 'Surat Tugas') newText = `${nextNum}. Surat Tugas Penagihan Nomor: ...`;
    if (type === 'Surat Peringatan') newText = `${nextNum}. Surat Peringatan (SP-...) Nomor: ...`;
    if (type === 'Berita Acara') newText = `${nextNum}. Berita Acara Kunjungan Tanggal: ...`;
    
    // Tambahkan baris baru
    el.value = currentText + (currentText ? "\n" : "") + newText;
    el.focus();
}


function generateResumeFinal() {
    const loanId = document.getElementById('config-loan-id').value;

    // --- 1. PROSES TANGGAL MANUAL & NAMA FILE ---
    const rawDate = document.getElementById('cfg-tgl-manual').value;
    let dateObj = rawDate ? new Date(rawDate) : new Date();

    const months = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
    const tglSurat = dateObj.getDate() + ' ' + months[dateObj.getMonth()] + ' ' + dateObj.getFullYear();

    const yyyy = dateObj.getFullYear();
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const dd = String(dateObj.getDate()).padStart(2, '0');
    const tglFile = `${yyyy}${mm}${dd}`;

    // --- 2. PROSES CHECKLIST DASAR ---
    let htmlDasar = "";
    let counter = 1;
    currentDasarList.forEach(item => {
        if (item.checked) {
            htmlDasar += `
            <div style="display: flex; margin-bottom: 4px; align-items: baseline;">
                <span style="width: 20px; font-weight: bold; color: #1e40af;">${counter}.</span>
                <span style="flex: 1;">${item.text}</span>
            </div>`;
            counter++;
        }
    });
    if (htmlDasar === "") htmlDasar = "-";

    // --- 3. AMBIL DATA INPUT NARASI ---
    const getVal = (id) => { const el = document.getElementById(id); if (!el) throw new Error('Elemen resume tidak ditemukan: #' + id); return el.value || ''; };
    let valSolusi, valKeuangan, valTindak;
    try { valSolusi = getVal('cfg-solusi'); valKeuangan = getVal('cfg-keuangan'); valTindak = getVal('cfg-tindak-lanjut'); }
    catch (e) { dakToastAlert(e.message + '. Pastikan index.html dan app.js satu versi.'); return; }

    google.script.run.saveDebtorResumeData(loanId, valSolusi, valKeuangan, valTindak);

    const config = {
        namaPetugas: document.getElementById('cfg-nama-petugas').value.toUpperCase(),
        jabatanPetugas: document.getElementById('cfg-jabatan-petugas').value,
        namaPim: document.getElementById('cfg-nama-pim').value.toUpperCase(),
        jabatanPim: document.getElementById('cfg-jabatan-pim').value,
        namaCabang: document.getElementById('cfg-nama-cabang').value.toUpperCase(),
        jabatanCabang: document.getElementById('cfg-jabatan-cabang').value,
        dasarHtml: htmlDasar,
        solusiText: valSolusi,
        keuanganText: valKeuangan,
        tindakLanjut: document.getElementById('cfg-tindak-lanjut').value 
    };

    const resumeConfigModal = document.getElementById('modal-resume-config');
    if (resumeConfigModal) resumeConfigModal.classList.add('hidden');
    const loader = document.getElementById('loader');
    if (loader) loader.style.display = 'flex';

    const list = (s && s.data && s.data.npl_list) ? s.data.npl_list : [];
    const basicData = list.find(x => String(x.loan).trim() === String(loanId).trim());

    if (!basicData) { dakToastAlert("Data dasar tidak ditemukan."); if(loader)loader.style.display='none'; return; }

    // --- 4. AMBIL DATA SERVER & RENDER ---
    google.script.run.withSuccessHandler(serverData => {
        if (loader) loader.style.display = 'none';
        
        const d = { ...basicData, ...serverData };
        const history = serverData.history || [];
        const lastLog = history.length > 0 ? history[0] : { catatan: '-', aksi: '-', nominal: 0 };

        // Statistik
        let totalJanji = 0, ditepati = 0, ingkar = 0;
        history.forEach(h => { if(h.nominal>0){ totalJanji++; if(h.statusKomitmen==='LUNAS')ditepati++; else if(h.statusKomitmen==='BATAL')ingkar++; }});
        let trustScore = totalJanji > 0 ? Math.round((ditepati/totalJanji)*100) : 100;
        let behaviorLabel = "Belum Ada Track Record";
        let scoreColor = "#334155"; let scoreBg = "#f1f5f9";
        
        if(totalJanji>0){
             if(trustScore>=80){ behaviorLabel="Sangat Kooperatif"; scoreColor="#047857"; scoreBg="#d1fae5"; }
             else if(trustScore>=50){ behaviorLabel="Cukup Kooperatif"; scoreColor="#b45309"; scoreBg="#fef3c7"; }
             else{ behaviorLabel="Kurang Kooperatif"; scoreColor="#b91c1c"; scoreBg="#fee2e2"; }
        }

        const valPlafond = Math.floor(parseFloat(d.plafond)||0); const textPlafond = valPlafond>0?terbilang(valPlafond)+" Rupiah":"-";
        const valOs = Math.floor(parseFloat(d.os)||0); const textOs = valOs>0?terbilang(valOs)+" Rupiah":"-";
        const valPokok = Math.floor(parseFloat(d.tgk_pokok)||0);
        const valBunga = Math.floor(parseFloat(d.tgk_bunga)||0);
        const noPK = d.no_pk||"-"; const tglPK = d.tgl_pk||"-";
        const jangkaWaktuStr = `${d.tenor||0} Bulan <span style="font-size:9pt; color:#64748b;">(${d.tgl_mulai||'-'} s.d ${d.tgl_jatuh_tempo||'-'})</span>`;
        
        let masalah = "Keterlambatan pembayaran angsuran berjalan";
        if(d.kol==3) masalah="Debitur dalam perhatian khusus (Substandard)"; 
        else if(d.kol==4) masalah="Debitur diragukan kemampuannya (Doubtful)"; 
        else if(d.kol==5) masalah="Debitur mengalami kemacetan usaha total (Loss)";
        
        const txtCabang = d.cabang_nama ? `${d.cabang_nama} (${d.cabang_kode})` : (d.br || "-");
        const txtProduk = d.produk || "KREDIT UMUM";
        const txtAlamat = d.alamat || "-";

        // --- RENDER HTML PREVIEW ---
        const resumeArea = document.getElementById('resume-preview-content');
        const modalPreview = document.getElementById('modal-resume-preview');
        if (!resumeArea || !modalPreview) { dakToastAlert('Komponen pratinjau resume tidak ditemukan. Pastikan index.html dan app.js berasal dari versi yang sama.'); return; }

        const finalFilename = `RESUME_${d.loan}_${tglFile}`;
        const btnPrint = document.getElementById('btn-print-resume');
        if(btnPrint) btnPrint.setAttribute('data-filename', finalFilename);

        // --- STYLE CSS INLINE (Agar terbawa saat Print) ---
        const styles = {
            headerTitle: "font-size: 14pt; font-weight: bold; color: #1e3a8a; font-family: 'Times New Roman', serif;",
            headerSub: "font-size: 8pt; color: #334155; line-height: 1.3;",
            sectionHeader: "background-color: #f8fafc; border-left: 5px solid #1e40af; padding: 8px 12px; font-weight: bold; color: #1e3a8a; font-size: 10pt; margin-top: 15px; margin-bottom: 10px; display: flex; align-items: center;",
            label: "width: 140px; color: #64748b; font-size: 9pt; padding: 3px 0; vertical-align: top;",
            value: "color: #0f172a; font-weight: bold; font-size: 10pt; padding: 3px 0; vertical-align: top;",
            separator: "width: 15px; color: #64748b; vertical-align: top; padding: 3px 0;",
            tableHeader: "background-color: #1e3a8a; color: white; padding: 6px; font-size: 9pt; text-align: center; font-weight: bold;",
            tableCell: "border-bottom: 1px solid #e2e8f0; padding: 6px; font-size: 9pt; vertical-align: top; color: #334155;",
            terbilang: "font-style: italic; font-size: 8pt; color: #64748b; margin-top: 2px;"
        };

        resumeArea.innerHTML = `
        <div style="font-family: Arial, sans-serif; color: #0f172a; padding: 15mm 20mm; font-size: 10pt; line-height: 1.5;">
            
            <div style="border-bottom: 3px solid #1e40af; padding-bottom: 15px; margin-bottom: 25px; display: flex; justify-content: space-between; align-items: center;">
                <div style="width: 40%;">
                    <div style="${styles.headerTitle}"></div>
                    <div style="font-size: 8pt; color: #1e40af; font-weight: bold; margin-top: 2px;"></div>
                </div>
                <div style="width: 60%; text-align: right; ${styles.headerSub}">
                    <div style="font-weight: bold; font-size: 9pt; color: #0f172a;">${(config.jabatanPim || '').includes('Capem') ? 'KANTOR CABANG PEMBANTU BABULU' : 'KANTOR CABANG PENAJAM'}</div>
                    <div>Jl. Propinsi KM 48 RT.05 RW.02, Kec. Babulu</div>
                    <div>Kab. Penajam Paser Utara - Kalimantan Timur</div>
                    <div>Telp: (0543) 5232228 | Fax: (0543) 523229</div>
                </div>
            </div>

            <div style="text-align: center; margin-bottom: 30px;">
                <div style="font-weight: bold; text-decoration: underline; font-size: 12pt; color: #0f172a;">RESUME KREDIT ATAS NAMA ${d.nama}</div>
                <div style="font-size: 10pt; color: #64748b; margin-top: 2px;">Nomor Loan: ${d.loan}</div>
            </div>

            <div style="${styles.sectionHeader}">
                <span style="margin-right: 10px;">A.</span> JENIS KREDIT
            </div>
            <div style="padding-left: 20px; font-weight: bold; color: #0f172a;">
                ${txtProduk.toUpperCase()}
            </div>

            <div style="${styles.sectionHeader}">
                <span style="margin-right: 10px;">B.</span> DASAR PENAGIHAN
            </div>
            <div style="padding-left: 20px; font-size: 10pt;">
                ${config.dasarHtml}
            </div>

            <div style="${styles.sectionHeader}">
                <span style="margin-right: 10px;">C.</span> DATA DEBITUR
            </div>
            <div style="padding-left: 15px;">
                <table style="width: 100%; border-collapse: collapse;">
                    <tr><td style="${styles.label}">Nama Debitur</td><td style="${styles.separator}">:</td><td style="${styles.value}">${d.nama}</td></tr>
                    <tr><td style="${styles.label}">Alamat Domisili</td><td style="${styles.separator}">:</td><td style="${styles.value}">${txtAlamat}</td></tr>
                    <tr><td style="${styles.label}">Cabang</td><td style="${styles.separator}">:</td><td style="${styles.value}">${txtCabang}</td></tr>
                </table>
            </div>

            <div style="${styles.sectionHeader}">
                <span style="margin-right: 10px;">D.</span> DATA KREDIT
            </div>
            <div style="padding-left: 15px;">
                <table style="width: 100%; border-collapse: collapse;">
                    <tr><td style="${styles.label}">No. & Tgl PK</td><td style="${styles.separator}">:</td><td style="${styles.value}">${noPK}, Tgl ${tglPK}</td></tr>
                    <tr>
                        <td style="${styles.label}">Plafond Kredit</td><td style="${styles.separator}">:</td>
                        <td style="${styles.value}">Rp ${valPlafond.toLocaleString('id-ID')}<div style="${styles.terbilang}">(${textPlafond})</div></td>
                    </tr>
                    <tr>
                        <td style="${styles.label}">Baki Debet</td><td style="${styles.separator}">:</td>
                        <td style="${styles.value}">Rp ${valOs.toLocaleString('id-ID')}<div style="${styles.terbilang}">(${textOs})</div></td>
                    </tr>
                    <tr><td style="${styles.label}">Tunggakan Pokok</td><td style="${styles.separator}">:</td><td style="${styles.value}">Rp ${valPokok.toLocaleString('id-ID')}</td></tr>
                    <tr><td style="${styles.label}">Tunggakan Bunga</td><td style="${styles.separator}">:</td><td style="${styles.value}">Rp ${valBunga.toLocaleString('id-ID')}</td></tr>
                    <tr><td style="${styles.label}">Jangka Waktu</td><td style="${styles.separator}">:</td><td style="${styles.value}">${jangkaWaktuStr}</td></tr>
                    <tr><td style="${styles.label}">Suku Bunga</td><td style="${styles.separator}">:</td><td style="${styles.value}">${d.rate || 0}% per tahun</td></tr>
                    <tr><td style="${styles.label}">Kolektibilitas</td><td style="${styles.separator}">:</td><td style="${styles.value}"><span style="background:#f1f5f9; padding:2px 6px; border-radius:4px;">${d.kol} - DALAM PERHATIAN KHUSUS</span></td></tr>
                </table>
            </div>

            <div style="${styles.sectionHeader}">
                <span style="margin-right: 10px;">E.</span> RIWAYAT PENANGANAN TERAKHIR
            </div>
            <div style="padding-left: 10px; padding-right: 10px;">
                <table style="width: 100%; border-collapse: separate; border-spacing: 0; margin-bottom: 15px; border: 1px solid #e2e8f0; border-radius: 6px; overflow: hidden;">
                    <thead>
                        <tr>
                            <th style="${styles.tableHeader} width: 15%;">Tanggal</th>
                            <th style="${styles.tableHeader} width: 20%;">Petugas</th>
                            <th style="${styles.tableHeader} width: 65%;">Aksi & Hasil</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${history.slice(0, 5).map(h => `
                        <tr>
                            <td style="${styles.tableCell} text-align: center; border-right: 1px solid #e2e8f0;">${h.timestamp || '-'}</td>
                            <td style="${styles.tableCell} border-right: 1px solid #e2e8f0;">${h.petugas ? h.petugas.split('@')[0] : 'System'}</td>
                            <td style="${styles.tableCell}">
                                <div style="font-weight: bold; color: #1e3a8a;">${h.aksi} (${h.media})</div>
                                <div style="font-style: italic;">"${h.catatan}"</div>
                                ${h.nominal > 0 ? `<div style="margin-top:4px; font-size:8pt; background:#f0fdf4; color:#15803d; padding:2px 5px; border-radius:4px; display:inline-block;">Komitmen: Rp ${Number(h.nominal).toLocaleString()}</div>` : ''}
                            </td>
                        </tr>`).join('')}
                    </tbody>
                </table>

                <div style="border: 1px solid ${scoreColor}; background-color: ${scoreBg}; padding: 12px; border-radius: 8px; display: flex; align-items: center; justify-content: space-between;">
                    <div style="font-size: 9pt;">
                        <span style="display:block; font-weight:bold; font-size:8pt; text-transform:uppercase; color:#64748b; margin-bottom:2px;">Statistik Perilaku</span>
                        Total Janji: <b>${totalJanji}x</b> &nbsp;|&nbsp; Ditepati: <b style="color: #15803d;">${ditepati}x</b> &nbsp;|&nbsp; Ingkar: <b style="color: #b91c1c;">${ingkar}x</b>
                    </div>
                    <div style="text-align: right;">
                        <div style="font-size: 8pt; color: #64748b;">Trust Score</div>
                        <div style="font-size: 14pt; font-weight: bold; color: ${scoreColor};">${trustScore}% <span style="font-size:10pt;">(${behaviorLabel})</span></div>
                    </div>
                </div>
            </div>

            <div style="${styles.sectionHeader}">
                <span style="margin-right: 10px;">F.</span> PERMASALAHAN
            </div>
            <div style="padding-left: 20px; text-align: justify; color: #334155;">
                ${masalah}. Berdasarkan kunjungan terakhir, permasalahan debitur adalah: <i>"${lastLog.catatan}"</i>.
            </div>

            <div style="${styles.sectionHeader}">
                <span style="margin-right: 10px;">G.</span> SOLUSI YANG DIUPAYAKAN
            </div>
            <div style="padding-left: 20px; text-align: justify; color: #334155;">
                ${config.solusiText.replace(/\n/g, '<br>')}
                ${config.tindakLanjut ? `<br><br><b>Langkah Lanjutan:</b> ${config.tindakLanjut}` : ''}
            </div>

            <div style="${styles.sectionHeader}">
                <span style="margin-right: 10px;">H.</span> KONDISI KEUANGAN
            </div>
            <div style="padding-left: 20px; text-align: justify; color: #334155; margin-bottom: 20px;">
                ${config.keuanganText.replace(/\n/g, '<br>')}
            </div>

            <div style="page-break-inside: avoid; margin-top: 30px; border-top: 2px dashed #e2e8f0; padding-top: 20px;">
                <div style="margin-bottom: 20px; font-style: italic; color: #64748b;">
                    Demikian disampaikan Resume Kredit ini sebagai bahan pertimbangan dan dasar pengambilan keputusan selanjutnya.
                </div>
                
                <div style="margin-bottom: 10px; text-align: right;">Babulu, ${tglSurat}</div>

                <table style="width: 100%; text-align: center; margin-bottom: 15px;">
                    <tr>
                        <td style="width: 50%; vertical-align: top;">
                            <div style="margin-bottom: 70px; font-size: 9pt;">Mengetahui/Mengusulkan,</div>
                            <div style="font-weight: bold; text-decoration: underline; color: #0f172a;">${config.namaPetugas}</div>
                            <div style="font-size: 9pt; color: #64748b;">${config.jabatanPetugas}</div>
                        </td>
                        <td style="width: 50%; vertical-align: top;">
                            <div style="margin-bottom: 70px; font-size: 9pt;">Menyetujui,</div>
                            <div style="font-weight: bold; text-decoration: underline; color: #0f172a;">${config.namaPim}</div>
                            <div style="font-size: 9pt; color: #64748b;">${config.jabatanPim}</div>
                        </td>
                    </tr>
                </table>

                <div style="margin: 20px 0; background-color: #f8fafc; border: 2px dashed #cbd5e1; border-radius: 8px; padding: 15px;">
                    <div style="font-weight: bold; font-size: 9pt; margin-bottom: 28px; color: #475569;">ARAHAN PEMIMPIN CABANG:</div>
                </div>

                <div style="text-align: center; margin-top: 20px;">
                    <div style="margin-bottom: 70px; font-size: 9pt;">Mengetahui,<br>PT BPD KALTIM KALTARA<br>KANTOR CABANG PENAJAM</div>
                    <div style="font-weight: bold; text-decoration: underline; color: #0f172a;">${config.namaCabang}</div>
                    <div style="font-size: 9pt; color: #64748b;">${config.jabatanCabang}</div>
                </div>
            </div>
        </div>`;

        modalPreview.classList.remove('hidden');

    }).getDebtorDetailForResume(loanId);
}

// --- 2. FUNGSI HELPER: TERBILANG (WAJIB ADA) ---
function terbilang(nilai) {
  var bilangan = String(Math.floor(Math.abs(nilai))); // Pastikan Bulat Positif
  var angka   = new Array('0','0','0','0','0','0','0','0','0','0','0','0','0','0','0','0');
  var kata    = new Array('','Satu','Dua','Tiga','Empat','Lima','Enam','Tujuh','Delapan','Sembilan');
  var tingkat = new Array('','Ribu','Juta','Milyar','Triliun');
  var kalimat = "";
  
  var panjang_bilangan = bilangan.length;
  if(panjang_bilangan > 15) return "Diluar Batas";

  for(let i = 1; i <= panjang_bilangan; i++) {
    angka[i] = bilangan.substr(-(i),1);
  }

  var i = 1; var j = 0;
  while(i <= panjang_bilangan) {
    var subkalimat = "";
    var kata1 = ""; var kata2 = ""; var kata3 = "";

    // Ratusan
    if(angka[i+2] != "0") {
      if(angka[i+2] == "1") kata1 = "Seratus"; else kata1 = kata[angka[i+2]] + " Ratus";
    }
    // Puluhan
    if(angka[i+1] != "0") {
      if(angka[i+1] == "1") {
        if(angka[i] == "0") kata2 = "Sepuluh";
        else if(angka[i] == "1") kata2 = "Sebelas";
        else kata2 = kata[angka[i]] + " Belas";
      } else {
        kata2 = kata[angka[i+1]] + " Puluh";
      }
    }
    // Satuan
    if (angka[i] != "0") {
      if (angka[i+1] != "1") kata3 = kata[angka[i]];
    }

    if ((angka[i] != "0") || (angka[i+1] != "0") || (angka[i+2] != "0")) {
      subkalimat = kata1+" "+kata2+" "+kata3+" "+tingkat[j]+" ";
    }
    kalimat = subkalimat + kalimat;
    i = i + 3; j = j + 1;
  }

  if ((angka[5] == "0") && (angka[6] == "0")) kalimat = kalimat.replace("Satu Ribu","Seribu");
  
  return kalimat.trim().replace(/\s{2,}/g, ' ') + " Rupiah";
}


function showJourneyDetail(loanId) {
    // 1. CARI DATA SEMENTARA
    let list = [];
    if (typeof s !== 'undefined' && s && s.data && s.data.npl_list) {
        list = s.data.npl_list;
    } else if (typeof app !== 'undefined' && app.state && app.state.data && app.state.data.npl_list) {
        list = app.state.data.npl_list;
    }

    const targetId = String(loanId).trim();
    let debtor = list.find(x => String(x.loan).trim() === targetId);

    if (!debtor && typeof journeyDataCache !== 'undefined' && journeyDataCache) {
        debtor = journeyDataCache.find(x => String(x.loan).trim() === targetId);
    }

    window.__dakActiveJourneyLoan = targetId;
    document.querySelectorAll('#listDebtorJourney .dak-jn-item').forEach(el => {
        el.classList.toggle('is-selected', el.getAttribute('data-jloan') === targetId);
    });
    const detailArea = document.getElementById('detailJourneyArea');
    if (!detailArea) return;
    if (window.innerWidth < 1024 && typeof detailArea.scrollIntoView === 'function') {
        setTimeout(() => detailArea.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    }

    // UI Loader
    detailArea.innerHTML = `
      <div class="glass-card rounded-3xl p-8 flex flex-col items-center justify-center animate-pulse">
        <div class="flex items-center gap-4 w-full mb-6">
            <div class="w-16 h-16 bg-slate-200 rounded-full"></div>
            <div class="flex-1 space-y-2">
                <div class="h-4 bg-slate-200 rounded w-1/2"></div>
                <div class="h-3 bg-slate-200 rounded w-1/3"></div>
            </div>
        </div>
        <div class="w-full h-40 bg-slate-100 rounded-xl"></div>
        <p class="text-[10px] font-bold text-slate-400 mt-4 uppercase tracking-widest">Sinkronisasi Data Lengkap...</p>
      </div>
    `;

    // 2. AMBIL DATA LENGKAP DARI SERVER
    google.script.run.withSuccessHandler(res => {
        
        // --- HELPER FUNCTIONS (AMAN DARI ERROR REFERENCE) ---

        function parseDate(str) {
            if (!str || str === '-' || str === 'N/A') return null;
            let d = null;
            // Format dd/mm/yyyy
            if (str.includes('/')) {
                const p = str.split('/');
                if(p.length === 3) d = new Date(p[2], p[1]-1, p[0]); 
            } 
            // Format yyyy-mm-dd
            else if (str.includes('-')) {
                d = new Date(str);
            }
            return (d && !isNaN(d.getTime())) ? d : null;
        }

        function formatTglIndo(dateObjOrStr) {
            let d = dateObjOrStr instanceof Date ? dateObjOrStr : parseDate(dateObjOrStr);
            if (!d) return dateObjOrStr || '-';
            const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
            return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
        }

        function getTglTagihanDefault() {
            const d = new Date();
            const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
            return `1 ${months[d.getMonth()]} ${d.getFullYear()}`;
        }

        // --- PROSES DATA ---
        const history = res.history || [];
        const detail = res.detail || {};

        // Gabungkan Data
        if (detail) {
            debtor = { ...debtor, ...detail };
            debtor.found = true;
        }

        // --- PERSIAPAN DATA UNTUK WHATSAPP ---

        // 1. Data Dasar
        const waRek = debtor.rek || debtor.no_rek || "-";
        const waHP = debtor.hp || ""; 
        const waPK = debtor.pk || "-"; 
        const waTglPK = formatTglIndo(debtor.mulai || debtor.tgl_pk); 
        
        // 2. Tenor
        let waTenor = debtor.tenor || 0;
        if (waTenor === 0) {
            const start = parseDate(debtor.mulai);
            const end = parseDate(debtor.selesai);
            if (start && end) {
                waTenor = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
                if (waTenor < 0) waTenor = 0;
            }
        }
        
        const waPlafond = debtor.plafond || 0;

        // 3. [UPDATE] TANGGAL TAGIHAN (AMBIL DARI KOLOM P / tgl_bayar)
        // Prioritas 1: Ambil dari data 'tgl_bayar' (Kolom P)
        let waTglTagihan = formatTglIndo(debtor.tgl_bayar);

        // Prioritas 2: Jika Kolom P kosong/invalid, baru pakai default tanggal 1
        if (!waTglTagihan || waTglTagihan === '-' || waTglTagihan === 'N/A') {
            waTglTagihan = getTglTagihanDefault();
        }

        // 4. Hitung Total Tunggakan
        let totalTgk = debtor.total_tgk || 0;
        if (totalTgk === 0) {
            totalTgk = (Number(debtor.tgk_pokok) || 0) + (Number(debtor.tgk_bunga) || 0);
        }
        if (totalTgk === 0) totalTgk = Number(debtor.os) || 0;

        // RENDER TOMBOL WA
        const btnWA = `
            <button onclick="app.sendWA('${waHP}', '${debtor.nama}', ${totalTgk}, ${debtor.kol}, '${debtor.loan}', '${waTglTagihan}', '${waPK}', '${waTglPK}', ${waTenor}, ${waPlafond}, '${waRek}')" 
                    class="bg-green-600 hover:bg-green-700 px-3 py-2 rounded-xl text-white shadow-lg transition flex items-center gap-2 text-[10px] font-bold uppercase transform active:scale-95 ml-3" 
                    title="Kirim WA Penagihan">
                <i class="fab fa-whatsapp text-sm"></i> Chat
            </button>
        `;

        // --- RENDER TIMELINE & UI ---
        let commitmentHTML = '';
        const lastCommitment = history.find(h => h.nominal > 0 && h.tglKomitmen && h.tglKomitmen !== '-' && !h.statusKomitmen);
        
        if (lastCommitment) {
            const today = new Date();
            const promiseDate = new Date(lastCommitment.tglKomitmen);
            if (!isNaN(promiseDate.getTime())) {
                const diffTime = promiseDate - today;
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                if (diffDays < 0) {
                    commitmentHTML = `<div class="mb-6 p-4 bg-red-50 dark:bg-red-900/20 border-l-4 border-red-500 rounded-r-xl flex items-center justify-between animate-pulse"><div><div class="text-[10px] font-black text-red-500 uppercase tracking-widest flex items-center gap-2"><i class="fas fa-exclamation-triangle"></i> STATUS: WANPRESTASI</div><div class="text-xs font-bold text-slate-700 dark:text-slate-300 mt-1">Janji bayar Rp ${Number(lastCommitment.nominal).toLocaleString()} terlewat <span class="text-red-600 font-black">${Math.abs(diffDays)} hari</span> lalu.</div></div><button onclick="app.openMitigationForm('${debtor.loan}')" class="bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase shadow-lg shadow-red-200">Tagih</button></div>`;
                } else if (diffDays >= 0 && diffDays <= 3) {
                    commitmentHTML = `<div class="mb-6 p-4 bg-yellow-50 dark:bg-yellow-900/20 border-l-4 border-yellow-500 rounded-r-xl flex items-center justify-between"><div><div class="text-[10px] font-black text-yellow-600 uppercase tracking-widest flex items-center gap-2"><i class="fas fa-clock"></i> REMINDER JATUH TEMPO</div><div class="text-xs font-bold text-slate-700 dark:text-slate-300 mt-1">Janji bayar Rp ${Number(lastCommitment.nominal).toLocaleString()} jatuh tempo dalam <span class="text-yellow-600 font-black">${diffDays === 0 ? 'HARI INI' : diffDays + ' hari'}</span>.</div></div></div>`;
                }
            }
        }

        let historyHtml = '';
        if(history.length === 0) {
             historyHtml = `<div class="text-center py-10 bg-slate-50 dark:bg-slate-900/30 rounded-3xl border border-dashed border-slate-200"><i class="fas fa-folder-open text-4xl text-slate-200 mb-2"></i><p class="text-[10px] font-bold text-slate-400 uppercase">Belum ada history penanganan</p><button onclick="app.openMitigationForm('${debtor.loan}')" class="mt-4 text-[10px] font-bold text-emerald-600 hover:underline">Mulai Penanganan Sekarang</button></div>`;
        } else {
            historyHtml += `<div class="relative pl-4 sm:pl-6 space-y-0 my-2"><div class="absolute left-[1.65rem] top-2 bottom-6 w-0.5 bg-slate-200/70 -z-10"></div>`;
            historyHtml += history.map((h, index) => {
                let theme = { color: 'text-slate-500', bg: 'bg-slate-100', border: 'border-slate-200', icon: 'fa-info' };
                const aksi = (h.aksi || '').toLowerCase(); const media = (h.media || '').toLowerCase(); const status = (h.statusKomitmen || '').toUpperCase();
                if (status === 'LUNAS' || aksi.includes('lunas')) theme = { color: 'text-emerald-600', bg: 'bg-emerald-100', border: 'border-emerald-200', icon: 'fa-check' };
                else if (status === 'BATAL' || aksi.includes('ingkar')) theme = { color: 'text-red-600', bg: 'bg-red-100', border: 'border-red-200', icon: 'fa-times' };
                else if (media.includes('kunjungan')) theme = { color: 'text-blue-600', bg: 'bg-blue-100', border: 'border-blue-200', icon: 'fa-walking' };
                else if (h.nominal > 0) theme = { color: 'text-amber-600', bg: 'bg-amber-100', border: 'border-amber-200', icon: 'fa-hand-holding-usd' };

                let statusButtons = '';
                if(h.nominal > 0) {
                    if(h.statusKomitmen) {
                        let badgeColor = h.statusKomitmen === 'LUNAS' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700';
                        if(h.statusKomitmen === 'PARSIAL') badgeColor = 'bg-yellow-100 text-yellow-700';
                        statusButtons = `<button onclick="app.updateStatusKomitmen('${h.logId}', 'RESET', '${debtor.loan}', ${h.nominal}, ${h.realisasi || 0})" class="px-2 py-1 rounded text-[10px] font-black ${badgeColor} flex items-center gap-1 hover:brightness-95 transition ml-auto">${h.statusKomitmen} <i class="fas fa-pen text-[10px] opacity-50"></i></button>`;
                    } else {
                        statusButtons = `<div class="flex gap-1 ml-auto"><button onclick="app.updateStatusKomitmen('${h.logId}', 'LUNAS', '${debtor.loan}', ${h.nominal})" class="w-6 h-6 flex items-center justify-center rounded-full bg-slate-100 hover:bg-emerald-500 hover:text-white transition text-slate-400 border border-slate-200 shadow-sm"><i class="fas fa-check text-[10px]"></i></button><button onclick="app.updateStatusKomitmen('${h.logId}', 'BATAL', '${debtor.loan}', ${h.nominal})" class="w-6 h-6 flex items-center justify-center rounded-full bg-slate-100 hover:bg-red-500 hover:text-white transition text-slate-400 border border-slate-200 shadow-sm"><i class="fas fa-times text-[10px]"></i></button></div>`;
                    }
                }

                return `<div class="relative pl-10 py-3 group animate-fade-in" style="animation-delay: ${index * 50}ms"><div class="absolute left-3 top-4 w-9 h-9 rounded-full ${theme.bg} ${theme.color} border-2 border-white shadow-sm flex items-center justify-center z-10 ring-1 ring-slate-100 group-hover:scale-110 transition-transform duration-200"><i class="fas ${theme.icon} text-sm"></i></div><div class="bg-white rounded-xl border border-slate-100 shadow-sm p-3.5 hover:shadow-md hover:border-emerald-100 transition-all duration-200"><div class="flex justify-between items-start mb-2 border-b border-dashed border-slate-100 pb-2"><div class="flex flex-col"><span class="text-[11px] font-black text-slate-700 uppercase tracking-tight">${h.aksi} <span class="text-slate-400 font-normal mx-1">•</span> ${h.media}</span><span class="text-[10px] text-slate-400 mt-0.5 font-mono">${h.timestamp || '-'}</span></div><div class="flex items-center gap-2"><div class="text-[10px] font-bold px-2 py-1 rounded bg-slate-50 text-slate-500 uppercase tracking-wider">${h.petugas ? h.petugas.split('@')[0] : 'System'}</div>${h.logId ? `<button onclick="app.editLog('${h.logId}', '${h.aksi}', '${h.media}', '${h.nominal}', '${h.tglKomitmen}', '${debtor.loan}', this)" data-catatan="${window.escapeHTML(h.catatan || '')}" class="text-slate-300 hover:text-blue-500 transition px-1"><i class="fas fa-pencil-alt text-[10px]"></i></button><button onclick="app.deleteLog('${h.logId}', '${debtor.loan}')" class="text-slate-300 hover:text-red-500 transition px-1"><i class="fas fa-trash text-[10px]"></i></button>` : ''}</div></div><div class="text-xs text-slate-600 leading-relaxed mb-1 font-medium italic">"${h.catatan || ''}"</div>${h.nominal > 0 ? `<div class="mt-3 flex items-center gap-3 bg-slate-50 p-2 rounded-lg border border-slate-100"><div class="w-8 h-8 rounded-lg bg-white flex items-center justify-center text-emerald-600 shadow-sm border border-slate-100 shrink-0"><i class="fas fa-money-bill-wave"></i></div><div class="flex-1 min-w-0"><div class="text-[10px] text-slate-400 uppercase font-bold">Komitmen Bayar</div><div class="text-sm font-black text-emerald-700">Rp ${Number(h.nominal).toLocaleString('id-ID')}</div><div class="text-[10px] text-slate-400 mt-0.5">Jatuh Tempo: <span class="font-bold text-slate-600">${h.tglKomitmen || '-'}</span></div></div>${statusButtons}</div>` : ''}</div></div>`;
            }).join('');
            historyHtml += `</div>`;
        }

        // RENDER HEADER
        detailArea.innerHTML = `
            <div class="glass-card rounded-3xl overflow-hidden animate-slide-up">
                <div class="p-4 sm:p-6 bg-slate-800 text-white flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                    <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-2 mb-2">
                            <button type="button" class="lg:hidden dak-jn-backbtn" onclick="var l=document.getElementById('journey-list-container');if(l)l.scrollIntoView({behavior:'smooth',block:'start'});"><i class="fas fa-arrow-left"></i> Daftar Debitur</button>
                            <button type="button" class="dak-jn-profbtn" onclick="if(window.app && window.app.fetchDetail) window.app.fetchDetail('${debtor.loan}')"><i class="fas fa-id-card"></i> Profil Lengkap</button>
                        </div>
                        <div class="flex items-center">
                            <h3 class="text-lg sm:text-xl font-black uppercase tracking-tighter">${debtor.nama}</h3>
                            ${btnWA} 
                        </div>
                        <p class="text-[10px] opacity-60 font-bold uppercase mt-1">${debtor.loan} • ${debtor.br}</p>
                        ${debtor.status_journey === 'RECOVERY' || debtor.kol == 1 ? '<span class="inline-block mt-2 px-2 py-0.5 bg-blue-600 rounded text-[10px] font-bold uppercase shadow-sm">RECOVERY / PANTAU</span>' : ''}
                    </div>
                    <div class="flex gap-2">
                         <button onclick="app.exportJourneyResume('${debtor.loan}')" class="bg-white/10 hover:bg-white/20 p-2.5 rounded-xl transition" title="Cetak PDF"><i class="fas fa-file-pdf"></i></button>
                        <button onclick="app.openMitigationForm('${debtor.loan}')" class="bg-emerald-600 hover:bg-emerald-700 px-4 py-2 rounded-xl text-[10px] font-black uppercase transition shadow-lg shadow-emerald-900/50 flex items-center gap-2"><i class="fas fa-plus"></i> Update Log</button>
                    </div>
                </div>
                <div class="p-6 bg-slate-50/50 min-h-[400px]">
                    ${commitmentHTML}
                    <div class="flex items-center gap-2 mb-4 ml-2"><i class="fas fa-stream text-emerald-600"></i><h4 class="text-[10px] font-black text-slate-400 uppercase tracking-widest">Timeline Penanganan</h4></div>
                    <div class="max-h-[500px] overflow-y-auto custom-scrollbar pr-2 pb-10">${historyHtml}</div>
                </div>
            </div>
        `;

    }).withFailureHandler(err => {
        console.error("Gagal load history:", err);
        detailArea.innerHTML = `<div class="p-10 text-center"><i class="fas fa-exclamation-circle text-red-500 text-2xl mb-2"></i><p class="text-xs font-bold text-red-500">Gagal mengambil data.</p><p class="text-[10px] text-slate-400 mt-1">${err}</p></div>`;
    }).getJourneyFullPackage(loanId);
}

  // --- HELPER: TERBILANG (ANGKA KE HURUF) ---
function terbilang(nilai) {
  var bilangan = String(nilai).replace(/[^,\d]/g, '');
  var kalimat = "";
  var angka   = new Array('0','0','0','0','0','0','0','0','0','0','0','0','0','0','0','0');
  var kata    = new Array('','Satu','Dua','Tiga','Empat','Lima','Enam','Tujuh','Delapan','Sembilan');
  var tingkat = new Array('','Ribu','Juta','Milyar','Triliun');
  var panjang_bilangan = bilangan.length;

  if(panjang_bilangan > 15) return "Diluar Batas";

  for(i = 1; i <= panjang_bilangan; i++) {
    angka[i] = bilangan.substr(-(i),1);
  }

  var i = 1; var j = 0;
  while(i <= panjang_bilangan) {
    var subkalimat = "";
    var kata1 = ""; var kata2 = ""; var kata3 = "";

    // Ratusan
    if(angka[i+2] != "0") {
      if(angka[i+2] == "1") kata1 = "Seratus"; else kata1 = kata[angka[i+2]] + " Ratus";
    }

    // Puluhan
    if(angka[i+1] != "0") {
      if(angka[i+1] == "1") {
        if(angka[i] == "0") kata2 = "Sepuluh";
        else if(angka[i] == "1") kata2 = "Sebelas";
        else kata2 = kata[angka[i]] + " Belas";
      } else {
        kata2 = kata[angka[i+1]] + " Puluh";
      }
    }

    // Satuan
    if (angka[i] != "0") {
      if (angka[i+1] != "1") kata3 = kata[angka[i]];
    }

    if ((angka[i] != "0") || (angka[i+1] != "0") || (angka[i+2] != "0")) {
      subkalimat = kata1+" "+kata2+" "+kata3+" "+tingkat[j]+" ";
    }
    kalimat = subkalimat + kalimat;
    i = i + 3; j = j + 1;
  }

  if ((angka[5] == "0") && (angka[6] == "0")) kalimat = kalimat.replace("Satu Ribu","Seribu");
  return (kalimat.trim().replace(/\s{2,}/g, ' ')) + " Rupiah";
}


// HELPER: Format Rupiah saat mengetik (Live Typing)
// Pasang di HTML: onkeyup="app.formatRupiahInput(this)"
function formatRupiahInput(input) {
    // 1. Hapus karakter selain angka
    let value = input.value.replace(/\D/g, "");
    
    // 2. Format dengan titik jika ada isinya
    if (value !== "") {
        input.value = new Intl.NumberFormat('id-ID').format(value);
    } else {
        input.value = "";
    }
}

// --- FITUR CRUD LOG ---

// Perhatikan penambahan parameter 'loanId' sebelum 'btnElement'
function editLog(logId, aksi, media, nominal, tgl, loanId, btnElement) {
    // Catatan dibaca dari data-attribute; decode tidak diperlukan karena dibaca langsung dari DOM.
    const catatan = btnElement ? (btnElement.getAttribute('data-catatan') || '') : '';
    openMitigationForm(loanId);

    const byId = (id) => document.getElementById(id);
    const setValue = (id, value) => { const el = byId(id); if (el) el.value = value == null ? '' : String(value); };
    setValue('mitigasi-log-id', logId);
    setValue('mitigasi-loan-id', loanId);
    setValue('mitigasi-aksi', aksi);
    setValue('mitigasi-media', media);
    setValue('mitigasi-catatan', catatan);
    setValue('mitigasi-nominal', (Number(nominal) > 0) ? new Intl.NumberFormat('id-ID').format(Number(nominal)) : '');

    // Form date input hanya menerima YYYY-MM-DD. Terima juga DD/MM/YYYY dan tanggal ISO.
    let dateValue = String(tgl || '').trim();
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(dateValue)) {
        const parts = dateValue.split('/'); dateValue = `${parts[2]}-${parts[1]}-${parts[0]}`;
    } else if (dateValue && dateValue !== '-' && dateValue !== 'null') {
        dateValue = dateValue.slice(0, 10);
    } else dateValue = '';
    setValue('mitigasi-tgl-komitmen', dateValue);

    // Update tombol submit yang benar (sebelumnya selector mencari type=button, padahal form memakai submit).
    const submitBtn = document.querySelector('#formMitigasi button[type="submit"]');
    if (submitBtn) submitBtn.innerHTML = 'UPDATE PERUBAHAN <i class="fas fa-save ml-1"></i>';
    const title = document.getElementById('mitigasi-modal-title');
    if (title) title.textContent = 'Edit Log Penanganan';
}

async function deleteLog(logId, loanId) {
    if(!await dakConfirm("⚠️ Apakah Anda yakin ingin menghapus log penanganan ini?\nTindakan ini tidak bisa dibatalkan.")) return;

    const loader = document.getElementById('loader');
    if(loader) loader.style.display = 'flex';

    google.script.run.withSuccessHandler(res => {
        if(loader) loader.style.display = 'none';
        showJourneyDetail(loanId); // Refresh timeline
    }).withFailureHandler(err => {
        if(loader) loader.style.display = 'none';
        dakToastAlert("Gagal menghapus: " + err);
    }).deleteHandlingLog(logId);
}

// FUNGSI SMART: HANDLE STATUS, EDIT NOMINAL, & RESET
async function updateStatusKomitmen(logId, action, loanId, nominalJanji, currentRealisasi) {
    let statusFinal = action;
    let realisasiFinal = 0;

    // --- A. JIKA KLIK BADGE YANG SUDAH ADA (EDIT/RESET) ---
    if (action === 'RESET') {
        // Tawarkan opsi: Edit Nominal atau Hapus Status
        let choice = await dakPrompt(
            "Opsi Perubahan Status:\n" +
            "1. Ketik angka baru untuk EDIT nominal bayar.\n" +
            "2. Ketik '0' untuk ubah jadi BATAL/INGKAR.\n" +
            "3. Kosongkan dan OK untuk RESET (Hapus Status).\n\n" +
            "Masukkan nominal realisasi (Rp):", 
            currentRealisasi || nominalJanji
        );

        if (choice === null) return; // Cancel button

        if (choice.trim() === "") {
            // Jika dikosongkan -> RESET
            if(!await dakConfirm("⚠️ Yakin ingin MENGHAPUS status? Data akan kembali menjadi 'Pending'.")) return;
            statusFinal = 'RESET';
        } else {
            // Jika diisi angka -> EDIT NOMINAL
            let bayar = parseFloat(choice.replace(/[^0-9]/g, '')) || 0;
            if (bayar <= 0) {
                statusFinal = 'BATAL';
                realisasiFinal = 0;
            } else if (bayar >= nominalJanji) {
                statusFinal = 'LUNAS';
                realisasiFinal = bayar;
            } else {
                statusFinal = 'PARSIAL';
                realisasiFinal = bayar;
            }
        }
    } 
    
    // --- B. JIKA KLIK TOMBOL BARU (LUNAS) ---
    else if (action === 'LUNAS') {
        let input = await dakPrompt("Masukkan jumlah yang dibayarkan (Rupiah):", nominalJanji);
        if (input === null) return;
        
        let bayar = parseFloat(input.replace(/[^0-9]/g, '')) || 0;
        
        if (bayar <= 0) {
            statusFinal = 'BATAL';
            realisasiFinal = 0;
        } else if (bayar >= nominalJanji) {
            statusFinal = 'LUNAS';
            realisasiFinal = bayar;
        } else {
            statusFinal = 'PARSIAL';
            realisasiFinal = bayar;
            dakToastAlert(`⚠️ Pembayaran parsial.\nStatus: PARSIAL (Rp ${bayar.toLocaleString()})`);
        }
    } 
    
    // --- C. JIKA KLIK TOMBOL BARU (BATAL) ---
    else if (action === 'BATAL') {
        if(!await dakConfirm("Yakin tandai nasabah ini INGKAR JANJI (Tidak Bayar)?")) return;
        statusFinal = 'BATAL';
        realisasiFinal = 0;
    }

    // EKSEKUSI KE SERVER
    const loader = document.getElementById('loader');
    if(loader) loader.style.display = 'flex';

    google.script.run.withSuccessHandler(() => {
        if(loader) loader.style.display = 'none';
        if (typeof showJourneyDetail === 'function') showJourneyDetail(loanId);
        else app.showJourneyDetail(loanId);
    }).withFailureHandler(err => {
        if(loader) loader.style.display = 'none';
        dakToastAlert("Gagal update: " + err);
    }).updateCommitmentStatus(logId, statusFinal, realisasiFinal);
}



// HELPER: Template Cepat
function setTemplateSolusi(type) {
    const el = document.getElementById('cfg-solusi');
    if (type === 'Rutin') {
        el.value = "1. Melakukan penagihan intensif melalui Kunjungan.\n2. Meminta debitur merealisasikan komitmen bayar.\n3. Jika wanprestasi, akan dilakukan Surat Peringatan lanjutan.";
    } else if (type === 'Eksekusi') {
        el.value = "1. Memberikan Surat Peringatan ke-3.\n2. Melakukan pemasangan plang agunan.\n3. Mempersiapkan berkas untuk lelang eksekusi hak tanggungan.";
    }
}



// HELPER: Custom Print dengan Nama File Dinamis
function printResumeCustom() {
    const btn = document.getElementById('btn-print-resume');
    // Ambil nama file yang sudah disiapkan oleh generateResumeFinal
    const filename = btn.getAttribute('data-filename') || 'Resume_Kredit';
    const originalTitle = document.title;

    // 1. Ubah Judul Halaman (Browser pakai ini sebagai nama file PDF)
    document.title = filename;

    // 2. Perintah Cetak
    window.print();

    // 3. Kembalikan Judul Asli setelah jeda (agar browser sempat baca nama baru)
    setTimeout(() => {
        document.title = originalTitle;
    }, 1000);
}


// HELPER: RENDER TIMELINE VISUAL
function renderHistoryTimeline(history) {
    if (!history || history.length === 0) {
        return `
        <div class="flex flex-col items-center justify-center py-10 text-slate-400 opacity-60">
            <i class="fas fa-history text-4xl mb-2"></i>
            <span class="text-xs font-bold uppercase tracking-widest">Belum ada riwayat</span>
        </div>`;
    }

    // Container Timeline
    let html = `<div class="relative pl-4 sm:pl-6 space-y-0 my-2">
                <div class="absolute left-[1.65rem] top-2 bottom-6 w-0.5 bg-slate-200/70 -z-10"></div>`;

    html += history.map((h, index) => {
        // 1. LOGIKA WARNA & IKON OTOMATIS
        let theme = {
            color: 'text-slate-500', 
            bg: 'bg-slate-100', 
            border: 'border-slate-200', 
            icon: 'fa-info'
        };

        const aksi = (h.aksi || '').toLowerCase();
        const media = (h.media || '').toLowerCase();
        const status = (h.statusKomitmen || '').toUpperCase();

        // Logika Penentuan Gaya
        if (status === 'LUNAS' || aksi.includes('lunas') || aksi.includes('setor')) {
            theme = { color: 'text-emerald-600', bg: 'bg-emerald-100', border: 'border-emerald-200', icon: 'fa-check' };
        } else if (status === 'BATAL' || aksi.includes('ingkar')) {
            theme = { color: 'text-red-600', bg: 'bg-red-100', border: 'border-red-200', icon: 'fa-times' };
        } else if (aksi.includes('surat') || aksi.includes('sp')) {
            theme = { color: 'text-rose-600', bg: 'bg-rose-100', border: 'border-rose-200', icon: 'fa-envelope' };
        } else if (media.includes('kunjungan') || aksi.includes('visit')) {
            theme = { color: 'text-blue-600', bg: 'bg-blue-100', border: 'border-blue-200', icon: 'fa-walking' };
        } else if (media.includes('telepon') || media.includes('wa')) {
            theme = { color: 'text-cyan-600', bg: 'bg-cyan-100', border: 'border-cyan-200', icon: 'fa-phone-alt' };
        } else if (h.nominal > 0) {
            theme = { color: 'text-amber-600', bg: 'bg-amber-100', border: 'border-amber-200', icon: 'fa-hand-holding-usd' };
        }

        // 2. FORMAT TANGGAL & JAM
        // Asumsi format timestamp: "YYYY-MM-DD HH:mm:ss" atau Date Object
        let dateObj = new Date(h.timestamp);
        let dateStr = dateObj.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: '2-digit' });
        let timeStr = dateObj.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace('.',':');
        if(isNaN(dateObj.getTime())) { dateStr = h.timestamp; timeStr = ""; } // Fallback jika format string

        // 3. HTML ITEM
        return `
        <div class="relative pl-10 py-3 group">
            
            <div class="absolute left-3 top-4 w-9 h-9 rounded-full ${theme.bg} ${theme.color} border-2 border-white shadow-sm flex items-center justify-center z-10 ring-1 ring-slate-100 group-hover:scale-110 transition-transform duration-200">
                <i class="fas ${theme.icon} text-sm"></i>
            </div>

            <div class="bg-white rounded-xl border border-slate-100 shadow-[0_2px_8px_rgba(0,0,0,0.04)] p-3.5 hover:shadow-md hover:border-emerald-100 transition-all duration-200">
                
                <div class="flex justify-between items-start mb-2 border-b border-dashed border-slate-100 pb-2">
                    <div class="flex flex-col">
                        <span class="text-[11px] font-black text-slate-700 uppercase tracking-tight">
                            ${h.aksi} <span class="text-slate-400 font-normal mx-1">•</span> ${h.media}
                        </span>
                        <span class="text-[10px] text-slate-400 mt-0.5">
                            <i class="far fa-clock mr-1"></i> ${dateStr} <span class="opacity-50">(${timeStr})</span>
                        </span>
                    </div>
                    <div class="text-[10px] font-bold px-2 py-1 rounded bg-slate-50 text-slate-500 uppercase tracking-wider">
                        ${h.petugas ? h.petugas.split(' ')[0] : 'System'}
                    </div>
                </div>

                <div class="text-xs text-slate-600 leading-relaxed mb-1 font-medium">
                    "${h.catatan}"
                </div>

                ${h.nominal > 0 ? `
                <div class="mt-3 flex items-center gap-3 bg-slate-50 p-2 rounded-lg border border-slate-100">
                    <div class="w-8 h-8 rounded-lg bg-white flex items-center justify-center text-emerald-600 shadow-sm border border-slate-100 shrink-0">
                        <i class="fas fa-money-bill-wave"></i>
                    </div>
                    <div class="flex-1 min-w-0">
                        <div class="text-[10px] text-slate-400 uppercase font-bold">Komitmen Bayar</div>
                        <div class="text-sm font-black text-emerald-700">Rp ${Number(h.nominal).toLocaleString('id-ID')}</div>
                    </div>
                    <div class="text-right">
                        <div class="text-[10px] text-slate-400">Jatuh Tempo</div>
                        <div class="text-[10px] font-bold text-slate-600">${h.komitmenTanggal || '-'}</div>
                    </div>
                </div>
                ` : ''}

            </div>
        </div>`;
    }).join('');

    html += `</div>`; // Tutup Container
    return html;
}



// --- GLOBAL VARIABLES KALENDER ---
let calCurrentDate = new Date();
let calEventsCache = []; // Menyimpan data janji bayar bulan ini

// 1. FUNGSI TOGGLE VIEW (List vs Calendar)
function toggleJourneyView(mode) {
    const contList = document.getElementById('journey-list-container');
    const contCal = document.getElementById('journey-calendar-container');
    const btnList = document.getElementById('btn-view-list');
    const btnCal = document.getElementById('btn-view-calendar');

    if (mode === 'calendar') {
        contList.classList.add('hidden');
        contCal.classList.remove('hidden');
        
        // Update Button Style
        btnList.className = "px-4 py-2 rounded-lg text-xs font-bold transition text-slate-500 hover:text-slate-700";
        btnCal.className = "px-4 py-2 rounded-lg text-xs font-bold transition bg-white text-emerald-600 shadow-sm";
        
        // Render Calendar Pertama Kali
        renderCalendarSetup();
    } else {
        contList.classList.remove('hidden');
        contCal.classList.add('hidden');
        
        // Update Button Style
        btnList.className = "px-4 py-2 rounded-lg text-xs font-bold transition bg-white text-emerald-600 shadow-sm";
        btnCal.className = "px-4 py-2 rounded-lg text-xs font-bold transition text-slate-500 hover:text-slate-700";
    }
}

// 2. NAVIGASI BULAN (+1 / -1)
function changeCalendarMonth(delta) {
    calCurrentDate.setMonth(calCurrentDate.getMonth() + delta);
    renderCalendarSetup();
}

// 3. SETUP & FETCH DATA
// --- UPDATE 1: PANGGIL FUNGSI BARU DI SETUP ---
function renderCalendarSetup() {
    const year = calCurrentDate.getFullYear();
    const month = calCurrentDate.getMonth();
    
    const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    document.getElementById('cal-month-year').innerText = `${months[month]} ${year}`;
    
    document.getElementById('calendar-grid').innerHTML = `<div class="col-span-7 text-center py-20 text-slate-400"><i class="fas fa-spinner fa-spin text-2xl"></i><br>Memuat Agenda...</div>`;

    // Panggil getCalendarEvents (Bukan getCalendarPromises lagi)
    google.script.run.withSuccessHandler(events => {
        calEventsCache = events;
        renderCalendarGrid(year, month);
    }).getCalendarEvents(month, year);
}

// 4. RENDER GRID KALENDER (CORE LOGIC)
// --- UPDATE 2: RENDER GRID DENGAN DUA TIPE MARKER ---
function renderCalendarGrid(year, month) {
    const grid = document.getElementById('calendar-grid');
    grid.innerHTML = ""; 

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const today = new Date();

    for (let i = 0; i < firstDay; i++) {
        grid.innerHTML += `<div class="h-24 md:h-28 bg-transparent"></div>`;
    }

    for (let day = 1; day <= daysInMonth; day++) {
        // Filter Event Tanggal Ini
        const eventsToday = calEventsCache.filter(e => e.date === day);
        
        // Hitung Total Uang (Hanya dari Tipe PROMISE)
        const totalNominal = eventsToday.filter(e => e.type === 'PROMISE').reduce((sum, e) => sum + e.nominal, 0);
        
        // Hitung Jumlah Aktivitas
        const countActivity = eventsToday.filter(e => e.type === 'ACTIVITY').length;
        const countPromise = eventsToday.filter(e => e.type === 'PROMISE').length;

        const isToday = (day === today.getDate() && month === today.getMonth() && year === today.getFullYear());
        const activeClass = isToday ? "border-blue-500 ring-1 ring-blue-200 bg-blue-50 dark:bg-blue-900/20" : "border-slate-100 dark:border-slate-700 hover:border-emerald-300 hover:shadow-md bg-white dark:bg-slate-800";
        
        let markerHtml = `<div class="mt-1 flex flex-col gap-1 items-center">`;
        
        // Marker 1: Nominal Uang (Jika ada janji)
        if (totalNominal > 0) {
            markerHtml += `
                <span class="text-[10px] font-black text-emerald-600 bg-emerald-100 px-1.5 py-0.5 rounded-md truncate w-full text-center">
                    Rp ${(totalNominal/1000000).toFixed(1)}Jt
                </span>`;
        }
        
        // Marker 2: Dots Indikator
        if (countActivity > 0 || countPromise > 0) {
            markerHtml += `<div class="flex justify-center gap-0.5 mt-0.5">`;
            // Dot Biru untuk Aktivitas
            for(let k=0; k<Math.min(countActivity, 3); k++) markerHtml += `<div class="w-1.5 h-1.5 rounded-full bg-blue-400"></div>`;
            // Dot Hijau untuk Janji
            for(let k=0; k<Math.min(countPromise, 3); k++) markerHtml += `<div class="w-1.5 h-1.5 rounded-full bg-emerald-500"></div>`;
            markerHtml += `</div>`;
        }
        
        markerHtml += `</div>`;

        const cellHtml = `
            <div onclick="app.showCalendarDetail(${day})" class="h-24 md:h-28 rounded-xl border p-1.5 cursor-pointer transition flex flex-col justify-between ${activeClass}">
                <span class="text-sm font-bold ${isToday ? 'text-blue-600' : 'text-slate-400'} ml-1">${day}</span>
                ${markerHtml}
            </div>
        `;
        grid.innerHTML += cellHtml;
    }
}

// 5. SHOW DETAIL DI SIDEBAR
// --- UPDATE 3: SIDEBAR DETAIL (GABUNGAN PROMISE & ACTIVITY) ---
function showCalendarDetail(day) {
    const events = calEventsCache.filter(e => e.date === day);
    const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    const currentMonth = calCurrentDate.getMonth();
    
    document.getElementById('cal-detail-date').innerText = `${day} ${months[currentMonth]}`;
    
    // Hitung Total Hanya dari Promise
    const total = events.filter(e => e.type === 'PROMISE').reduce((sum, e) => sum + e.nominal, 0);
    document.getElementById('cal-detail-total').innerText = `Potensi: Rp ${Number(total).toLocaleString('id-ID')}`;

    const listContainer = document.getElementById('cal-detail-list');
    
    if (events.length === 0) {
        listContainer.innerHTML = `
            <div class="flex flex-col items-center justify-center h-full text-slate-400 opacity-60">
                <i class="fas fa-calendar-day text-4xl mb-3"></i>
                <p class="text-xs font-bold">Tidak ada agenda</p>
            </div>`;
        return;
    }

    listContainer.innerHTML = events.map(e => {
        // Tentukan Gaya Card berdasarkan Tipe
        let cardBorder = e.type === 'PROMISE' ? 'border-emerald-500' : 'border-blue-400';
        let iconType = e.type === 'PROMISE' ? '<i class="fas fa-money-bill-wave text-emerald-500"></i>' : '<i class="fas fa-shoe-prints text-blue-400"></i>';
        let bgType = e.type === 'PROMISE' ? 'bg-emerald-50 dark:bg-emerald-900/10' : 'bg-blue-50 dark:bg-blue-900/10';
        let titleType = e.type === 'PROMISE' ? 'Janji Bayar' : e.desc; // e.g. "Kunjungan"

        return `
        <div class="p-3 bg-white dark:bg-slate-800 rounded-xl border-l-4 ${cardBorder} shadow-sm hover:shadow-md transition group relative overflow-hidden">
            <div class="flex justify-between items-start relative z-10">
                <div class="flex-1 min-w-0">
                    <div class="flex items-center gap-1.5 mb-1">
                        ${iconType}
                        <span class="text-[10px] font-bold uppercase tracking-wider text-slate-500">${titleType}</span>
                    </div>
                    <h4 class="font-bold text-xs text-slate-700 dark:text-slate-200 truncate">${e.nama}</h4>
                    <p class="text-[10px] font-mono text-slate-400">${e.loanId}</p>
                </div>
                
                ${e.type === 'PROMISE' ? 
                `<div class="text-right">
                    <div class="font-black text-xs text-emerald-600">Rp ${(e.nominal/1000).toFixed(0)}k</div>
                    <div class="text-[10px] text-slate-400 mt-0.5">${e.status === 'LUNAS' ? '✅ LUNAS' : '⏳ MENUNGGU'}</div>
                </div>` : 
                `<div class="text-right">
                    <div class="text-[10px] font-bold bg-slate-100 px-2 py-1 rounded text-slate-500">${e.petugas ? e.petugas.split(' ')[0] : 'AO'}</div>
                </div>`}
            </div>

            <button onclick="app.openDetailFromCalendar('${e.loanId}')" class="mt-3 w-full py-1.5 ${bgType} border border-slate-100 hover:brightness-95 rounded-lg text-[10px] font-bold transition flex items-center justify-center gap-2">
                <i class="fas fa-external-link-alt"></i> LIHAT DETAIL
            </button>
        </div>
    `}).join('');
}


// --- [FIX UTAMA] FUNGSI PENGHUBUNG CALENDAR -> LIST ---
function openDetailFromCalendar(loanId) {
    // 1. Paksa Pindah ke Tab LIST (Karena Detail Area ada disana)
    toggleJourneyView('list'); 
    
    // 2. Load Detail Debitur (Fungsi yang sudah ada)
    // Beri sedikit delay agar transisi tab selesai (opsional, tapi lebih smooth)
    setTimeout(() => {
        showJourneyDetail(loanId);
    }, 100);
}


// --- FITUR LAPORAN HARIAN ---

function printDailyReport() {
    // 1. Ambil Filter Aktif
    const branch = s.filter.b || 'ALL';
    const dateStr = document.getElementById('selDate').value;
    
    // Validasi
    if(!dateStr) { dakToastAlert("Harap pilih tanggal terlebih dahulu di header atas."); return; }

    // 2. Tampilkan Loading UI
    const container = document.getElementById('daily-report-content');
    const modal = document.getElementById('modal-daily-report');
    
    modal.classList.remove('hidden');
    container.innerHTML = `
        <div class="flex flex-col items-center justify-center h-96">
            <i class="fas fa-circle-notch fa-spin text-4xl text-blue-600 mb-4"></i>
            <p class="font-bold text-slate-500 uppercase tracking-widest">Mengkompilasi Data Aktivitas...</p>
            <p class="text-xs text-slate-400 mt-2">${branch} • ${dateStr}</p>
        </div>`;

    // 3. Request Data
    google.script.run.withSuccessHandler(data => {
        if(data.error) {
            container.innerHTML = `<div class="p-10 text-center text-red-500 font-bold">${data.error}</div>`;
            return;
        }
        renderDailyReportTemplate(data);
    }).getDailyActivityReport(branch, dateStr);
}

function renderDailyReportTemplate(data) {
    const { meta, summary, details } = data;
    
    // Format Uang Helper
    const fmtUang = (n) => n > 0 ? "Rp " + Number(n).toLocaleString('id-ID') : "-";
    
    // Format Tanggal Header
    const dObj = new Date(meta.date);
    const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    const tglIndo = `${dObj.getDate()} ${months[dObj.getMonth()]} ${dObj.getFullYear()}`;

    let html = `
    <div style="font-family: Arial, sans-serif; color: #0f172a; font-size: 9pt;">
        
        <table style="width: 100%; border-bottom: 2px solid #1e3a8a; padding-bottom: 10px; margin-bottom: 20px;">
            <tr>
                <td style="width: 50%;">
                    <div style="font-size: 16pt; font-weight: bold; color: #1e3a8a;">bankaltimtara</div>
                    <div style="font-size: 10pt; font-weight: bold;">LAPORAN AKTIVITAS PENANGANAN KREDIT</div>
                </td>
                <td style="width: 50%; text-align: right;">
                    <div style="font-weight: bold; font-size: 11pt;">UNIT KERJA: ${meta.branch === 'ALL' ? 'KONSOLIDASI' : meta.branch}</div>
                    <div style="font-size: 10pt;">Tanggal: ${tglIndo}</div>
                </td>
            </tr>
        </table>

        <div style="display: flex; gap: 10px; margin-bottom: 20px;">
            <div style="flex: 1; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; background: #f8fafc;">
                <div style="font-size: 8pt; color: #64748b; font-weight: bold; text-transform: uppercase;">Total Kunjungan</div>
                <div style="font-size: 14pt; font-weight: bold; color: #1e3a8a;">${summary.total_visit} <span style="font-size:10pt;">Titik</span></div>
            </div>
            <div style="flex: 1; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; background: #f8fafc;">
                <div style="font-size: 8pt; color: #64748b; font-weight: bold; text-transform: uppercase;">Total Telepon/WA</div>
                <div style="font-size: 14pt; font-weight: bold; color: #0f766e;">${summary.total_call} <span style="font-size:10pt;">Kontak</span></div>
            </div>
            <div style="flex: 1; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px; background: #ecfdf5; border-left: 4px solid #10b981;">
                <div style="font-size: 8pt; color: #047857; font-weight: bold; text-transform: uppercase;">Total Komitmen Bayar</div>
                <div style="font-size: 14pt; font-weight: bold; color: #047857;">${fmtUang(summary.nominal_janji)}</div>
                <div style="font-size: 8pt; color: #065f46;">Dari ${summary.total_janji} Debitur</div>
            </div>
        </div>

        <table style="width: 100%; border-collapse: collapse; font-size: 8pt;">
            <thead>
                <tr style="background-color: #1e3a8a; color: white;">
                    <th style="padding: 8px; border: 1px solid #1e3a8a; width: 40px;">JAM</th>
                    <th style="padding: 8px; border: 1px solid #1e3a8a; width: 80px;">PETUGAS</th>
                    <th style="padding: 8px; border: 1px solid #1e3a8a; width: 150px;">DEBITUR</th>
                    <th style="padding: 8px; border: 1px solid #1e3a8a; width: 50px;">KOL</th>
                    <th style="padding: 8px; border: 1px solid #1e3a8a; width: 90px;">BAKI DEBET</th>
                    <th style="padding: 8px; border: 1px solid #1e3a8a; width: 80px;">MEDIA</th>
                    <th style="padding: 8px; border: 1px solid #1e3a8a;">HASIL / CATATAN</th>
                    <th style="padding: 8px; border: 1px solid #1e3a8a; width: 100px;">KOMITMEN</th>
                </tr>
            </thead>
            <tbody>`;

    if(details.length === 0) {
        html += `<tr><td colspan="8" style="padding: 20px; text-align: center; font-style: italic; color: #64748b;">Tidak ada aktivitas penanganan pada tanggal ini.</td></tr>`;
    } else {
        details.forEach((row, i) => {
            const bgRow = i % 2 === 0 ? '#ffffff' : '#f8fafc';
            // Highlight baris jika ada uang masuk/janji
            const highlight = row.janji_rp > 0 ? 'font-weight:bold; color:#047857;' : '';
            
            html += `
            <tr style="background-color: ${bgRow};">
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: center;">${row.waktu}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; font-weight: bold;">${row.petugas}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1;">
                    <div style="font-weight: bold;">${row.nama}</div>
                    <div style="font-size: 7pt; color: #64748b;">${row.loan} • ${row.cabang}</div>
                </td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: center;">${row.kol}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right;">${fmtUang(row.os)}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: center;">
                    <span style="padding: 2px 6px; border-radius: 4px; background: ${row.media.includes('VISIT') ? '#dbeafe' : '#f3f4f6'}; color: ${row.media.includes('VISIT') ? '#1e40af' : '#475569'}; font-size: 7pt; font-weight: bold;">${row.media}</span>
                </td>
                <td style="padding: 6px; border: 1px solid #cbd5e1;">${row.hasil}</td>
                <td style="padding: 6px; border: 1px solid #cbd5e1; text-align: right; ${highlight}">
                    ${row.janji_rp > 0 ? fmtUang(row.janji_rp) + '<br><span style="font-size:7pt; color:#64748b; font-weight:normal;">Tgl: ' + row.janji_tgl + '</span>' : '-'}
                </td>
            </tr>`;
        });
    }

    html += `
            </tbody>
        </table>

        <div style="margin-top: 30px; page-break-inside: avoid;">
            <table style="width: 100%; text-align: center;">
                <tr>
                    <td style="width: 33%;">
                        <div style="margin-bottom: 60px;">Admin Kredit</div>
                        <div style="font-weight: bold; border-top: 1px solid #000; display: inline-block; padding-top: 2px; width: 120px;">( .................... )</div>
                    </td>
                    <td style="width: 33%;">
                        <div style="margin-bottom: 60px;">Penyelia Kredit</div>
                        <div style="font-weight: bold; border-top: 1px solid #000; display: inline-block; padding-top: 2px; width: 120px;">( .................... )</div>
                    </td>
                    <td style="width: 33%;">
                        <div style="margin-bottom: 60px;">Pemimpin ${meta.branch === 'ALL' ? 'Cabang' : 'Unit'}</div>
                        <div style="font-weight: bold; border-top: 1px solid #000; display: inline-block; padding-top: 2px; width: 120px;">( .................... )</div>
                    </td>
                </tr>
            </table>
            <div style="font-size: 7pt; color: #94a3b8; margin-top: 20px; text-align: right;">
                Dicetak otomatis oleh Sistem Monitoring Kredit (DaKOPen) pada ${new Date().toLocaleString('id-ID')}
            </div>
        </div>

    </div>`;

    document.getElementById('daily-report-content').innerHTML = html;
}

// FUNGSI SIMPAN KE PDF (Using html2pdf)
function saveDailyPDF() {
    const element = document.getElementById('daily-report-content');
    const dateStr = document.getElementById('selDate').value;
    const branch = s.filter.b || 'ALL';
    
    const opt = {
      margin:       5,
      filename:     `DAILY_REPORT_${branch}_${dateStr}.pdf`,
      image:        { type: 'jpeg', quality: 0.98 },
      html2canvas:  { scale: 2 },
      jsPDF:        { unit: 'mm', format: 'a4', orientation: 'landscape' } // LANDSCAPE AGAR LEGA
    };

    // Tombol loading state
    const btn = document.getElementById('btn-save-daily-pdf');
    const oldText = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...';
    btn.disabled = true;

    html2pdf().set(opt).from(element).save().then(() => {
        btn.innerHTML = oldText;
        btn.disabled = false;
    });
}








// --- FITUR LAPORAN BERKALA (RANGE TANGGAL) ---

// 1. Inisialisasi Modal (Set Default Tanggal)
function openReportModal() {
    const modal = document.getElementById('modal-daily-report');
    modal.classList.remove('hidden');
    
    // Set Default: Tanggal 1 bulan ini s/d Hari ini
    const today = new Date();
    const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
    
    // Helper format YYYY-MM-DD untuk input date
    const toInputVal = (d) => d.toISOString().split('T')[0];
    
    document.getElementById('rpt-start-date').value = toInputVal(firstDay);
    document.getElementById('rpt-end-date').value = toInputVal(today);
    
    // Reset Preview
    document.getElementById('btn-save-pdf').disabled = true;
    document.getElementById('btn-save-pdf').classList.add('opacity-50', 'cursor-not-allowed');
}

// 2. Request Data ke Server
function generatePeriodicReport() {
    const branch = s.filter.b || 'ALL';
    const startStr = document.getElementById('rpt-start-date').value;
    const endStr = document.getElementById('rpt-end-date').value;
    
    if(!startStr || !endStr) { dakToastAlert("Pilih rentang tanggal."); return; }
    if(new Date(startStr) > new Date(endStr)) { dakToastAlert("Tanggal Awal tidak boleh lebih besar dari Tanggal Akhir."); return; }

    const container = document.getElementById('periodic-report-content');
    
    container.innerHTML = `
        <div class="flex flex-col items-center justify-center h-[100mm]">
            <div class="animate-spin rounded-full h-12 w-12 border-b-4 border-blue-600 mb-6"></div>
            <p class="font-bold text-slate-600 text-lg uppercase tracking-widest">Sedang Menyusun Laporan...</p>
            <p class="text-sm text-slate-400 mt-2">${branch} • ${startStr} s/d ${endStr}</p>
        </div>`;

    google.script.run.withSuccessHandler(data => {
        if(data.error) {
            container.innerHTML = `<div class="p-10 text-center text-red-500 font-bold">${data.error}</div>`;
            return;
        }
        renderPeriodicReportTemplate(data);
        
        // Enable Tombol Download
        const btnDown = document.getElementById('btn-save-pdf');
        btnDown.disabled = false;
        btnDown.classList.remove('opacity-50', 'cursor-not-allowed');
        
    }).getPeriodicActivityReport(branch, startStr, endStr);
}

// 3. Render HTML Laporan (Layout Profesional)
function renderPeriodicReportTemplate(data) {
    const { meta, summary, details } = data;
    const fmtUang = (n) => n > 0 ? "Rp " + Number(n).toLocaleString('id-ID') : "-";

    let html = `
    <div style="font-family: 'Segoe UI', Arial, sans-serif; color: #1e293b; font-size: 9pt; line-height: 1.4;">
        
        <div style="display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid #1e3a8a; padding-bottom: 15px; margin-bottom: 25px;">
            <div>
                <div style="font-size: 20pt; font-weight: 900; color: #1e3a8a; letter-spacing: -1px;">bankaltimtara</div>
                <div style="font-size: 10pt; font-weight: bold; color: #64748b; margin-top: 2px;">SISTEM MONITORING KREDIT (DaKOPen)</div>
            </div>
            <div style="text-align: right;">
                <div style="font-size: 14pt; font-weight: bold; color: #0f172a; text-transform: uppercase;">LAPORAN AKTIVITAS PENANGANAN</div>
                <div style="font-size: 10pt; font-weight: 500; margin-top: 4px;">Periode: <b>${meta.start}</b> s.d <b>${meta.end}</b></div>
                <div style="font-size: 10pt; margin-top: 2px;">Unit Kerja: <span style="background: #f1f5f9; padding: 2px 8px; border-radius: 4px; font-weight: bold;">${meta.branch === 'ALL' ? 'KONSOLIDASI' : meta.branch}</span></div>
            </div>
        </div>

        <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 15px; margin-bottom: 25px;">
            <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; background: #ffffff; box-shadow: 0 2px 4px rgba(0,0,0,0.02);">
                <div style="font-size: 8pt; color: #64748b; font-weight: bold; text-transform: uppercase; margin-bottom: 4px;">Total Kunjungan</div>
                <div style="font-size: 18pt; font-weight: 800; color: #1e40af;">${summary.total_visit}</div>
                <div style="font-size: 8pt; color: #94a3b8;">Titik Lokasi</div>
            </div>
            <div style="border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; background: #ffffff; box-shadow: 0 2px 4px rgba(0,0,0,0.02);">
                <div style="font-size: 8pt; color: #64748b; font-weight: bold; text-transform: uppercase; margin-bottom: 4px;">Total Call/WA</div>
                <div style="font-size: 18pt; font-weight: 800; color: #0f766e;">${summary.total_call}</div>
                <div style="font-size: 8pt; color: #94a3b8;">Kontak Debitur</div>
            </div>
            <div style="border: 1px solid #bbf7d0; border-radius: 8px; padding: 12px; background: #f0fdf4; border-left: 4px solid #16a34a;">
                <div style="font-size: 8pt; color: #166534; font-weight: bold; text-transform: uppercase; margin-bottom: 4px;">Total Komitmen</div>
                <div style="font-size: 18pt; font-weight: 800; color: #15803d;">${summary.total_janji}</div>
                <div style="font-size: 8pt; color: #166534;">Jumlah Janji Bayar</div>
            </div>
            <div style="border: 1px solid #bbf7d0; border-radius: 8px; padding: 12px; background: #f0fdf4; border-left: 4px solid #16a34a;">
                <div style="font-size: 8pt; color: #166534; font-weight: bold; text-transform: uppercase; margin-bottom: 4px;">Nominal Potensi</div>
                <div style="font-size: 14pt; font-weight: 800; color: #15803d; line-height: 1.2;">${fmtUang(summary.nominal_janji)}</div>
                <div style="font-size: 8pt; color: #166534;">Estimasi Cash In</div>
            </div>
        </div>

        <table style="width: 100%; border-collapse: collapse; font-size: 8pt;">
            <thead>
                <tr style="background-color: #1e3a8a; color: white;">
                    <th style="padding: 10px; border: 1px solid #1e3a8a; width: 30px;">NO</th>
                    <th style="padding: 10px; border: 1px solid #1e3a8a; width: 70px;">TANGGAL</th>
                    <th style="padding: 10px; border: 1px solid #1e3a8a; width: 90px;">PETUGAS</th>
                    <th style="padding: 10px; border: 1px solid #1e3a8a; width: 160px;">DEBITUR</th>
                    <th style="padding: 10px; border: 1px solid #1e3a8a; width: 90px;">BAKI DEBET</th>
                    <th style="padding: 10px; border: 1px solid #1e3a8a; width: 70px;">MEDIA</th>
                    <th style="padding: 10px; border: 1px solid #1e3a8a;">HASIL PENANGANAN / CATATAN</th>
                    <th style="padding: 10px; border: 1px solid #1e3a8a; width: 110px;">KOMITMEN</th>
                </tr>
            </thead>
            <tbody>`;

    if(details.length === 0) {
        html += `<tr><td colspan="8" style="padding: 40px; text-align: center; font-style: italic; color: #64748b; background-color: #f8fafc;">
            <div style="font-size: 14pt; font-weight: bold; margin-bottom: 5px;">Data Tidak Ditemukan</div>
            <div>Tidak ada aktivitas penanganan pada periode tanggal ini.</div>
        </td></tr>`;
    } else {
        let currentMonth = "";
        
        details.forEach((row, i) => {
            const bgRow = i % 2 === 0 ? '#ffffff' : '#f8fafc';
            
            // Logika Warna Badge Media
            let badgeMedia = 'background:#f1f5f9; color:#475569; border:1px solid #cbd5e1;'; // Default
            if (row.media.includes('VISIT') || row.media.includes('KUNJUNGAN')) {
                badgeMedia = 'background:#eff6ff; color:#1e40af; border:1px solid #bfdbfe; font-weight:bold;';
            } else if (row.media.includes('SURAT')) {
                badgeMedia = 'background:#fef2f2; color:#b91c1c; border:1px solid #fecaca;';
            }

            // Logika Kolom Komitmen
            let cellKomitmen = '-';
            if (row.janji_rp > 0) {
                let statusBadge = '';
                if(row.status_janji === 'LUNAS') statusBadge = '<span style="font-size:6pt; background:#dcfce7; color:#166534; padding:1px 3px; border-radius:2px; margin-left:3px;">LUNAS</span>';
                
                cellKomitmen = `
                    <div style="font-weight: bold; color: #047857;">${fmtUang(row.janji_rp)}</div>
                    <div style="font-size: 7pt; color: #64748b;">JT: ${row.janji_tgl} ${statusBadge}</div>
                `;
            }

            html += `
            <tr style="background-color: ${bgRow}; border-bottom: 1px solid #e2e8f0;">
                <td style="padding: 8px; border-right: 1px solid #e2e8f0; text-align: center; vertical-align: top;">${i + 1}</td>
                <td style="padding: 8px; border-right: 1px solid #e2e8f0; text-align: center; vertical-align: top;">
                    <div style="font-weight: bold;">${row.tgl_log}</div>
                    <div style="font-size: 7pt; color: #94a3b8;">${row.jam_log}</div>
                </td>
                <td style="padding: 8px; border-right: 1px solid #e2e8f0; vertical-align: top;">
                    <div style="font-weight: 600; color: #334155;">${row.petugas}</div>
                </td>
                <td style="padding: 8px; border-right: 1px solid #e2e8f0; vertical-align: top;">
                    <div style="font-weight: bold; color: #0f172a;">${row.nama}</div>
                    <div style="font-size: 7pt; color: #64748b; margin-top:2px;">${row.loan} • KOL ${row.kol_log}</div>
                </td>
                <td style="padding: 8px; border-right: 1px solid #e2e8f0; text-align: right; vertical-align: top; font-family: 'Consolas', monospace; color: #334155;">
                    ${fmtUang(row.os_cur)}
                </td>
                <td style="padding: 8px; border-right: 1px solid #e2e8f0; text-align: center; vertical-align: top;">
                    <span style="padding: 3px 6px; border-radius: 4px; font-size: 7pt; display: inline-block; ${badgeMedia}">${row.media}</span>
                </td>
                <td style="padding: 8px; border-right: 1px solid #e2e8f0; vertical-align: top; text-align: justify; line-height: 1.3;">
                    ${row.catatan}
                </td>
                <td style="padding: 8px; vertical-align: top; text-align: right;">
                    ${cellKomitmen}
                </td>
            </tr>`;
        });
    }

    html += `
            </tbody>
        </table>

        <div style="margin-top: 40px; page-break-inside: avoid;">
            <table style="width: 100%; text-align: center; border: none;">
                <tr>
                    <td style="width: 33%;">
                        <div style="margin-bottom: 70px;">Disiapkan Oleh,<br><b>Admin Kredit</b></div>
                        <div style="font-weight: bold; text-decoration: underline;">( .............................. )</div>
                    </td>
                    <td style="width: 33%;">
                        <div style="margin-bottom: 70px;">Diperiksa Oleh,<br><b>Penyelia Kredit</b></div>
                        <div style="font-weight: bold; text-decoration: underline;">( .............................. )</div>
                    </td>
                    <td style="width: 33%;">
                        <div style="margin-bottom: 70px;">Diketahui Oleh,<br><b>Pemimpin ${meta.branch === 'ALL' ? 'Cabang' : 'Unit'}</b></div>
                        <div style="font-weight: bold; text-decoration: underline;">( .............................. )</div>
                    </td>
                </tr>
            </table>
            <div style="font-size: 7pt; color: #94a3b8; margin-top: 20px; text-align: right; border-top: 1px dashed #cbd5e1; padding-top: 5px;">
                Dokumen ini dicetak otomatis oleh Sistem Monitoring Kredit (DaKOPen) pada ${new Date().toLocaleString('id-ID')} | Halaman 1 dari 1
            </div>
        </div>

    </div>`;

    document.getElementById('periodic-report-content').innerHTML = html;
}

// 4. Download PDF
function savePeriodicPDF() {
    const element = document.getElementById('periodic-report-content');
    const startStr = document.getElementById('rpt-start-date').value;
    const endStr = document.getElementById('rpt-end-date').value;
    const branch = s.filter.b || 'ALL';
    
    // Config html2pdf
    const opt = {
      margin:       5,
      filename:     `ACTIVITY_REPORT_${branch}_${startStr}_to_${endStr}.pdf`,
      image:        { type: 'jpeg', quality: 0.98 },
      html2canvas:  { scale: 2, useCORS: true },
      jsPDF:        { unit: 'mm', format: 'a4', orientation: 'landscape' }
    };

    const btn = document.getElementById('btn-save-pdf');
    const oldIcon = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
    btn.disabled = true;

    html2pdf().set(opt).from(element).save().then(() => {
        btn.innerHTML = oldIcon;
        btn.disabled = false;
    });
}



// ==========================================
// FITUR E-ARSIP KREDIT (DIGITAL TWIN - TURBO OPTIMIZED)
// ==========================================

let archiveCache = [];
let selectedLabels = new Set(); 
let currentPage = 1;        
const ITEMS_PER_PAGE = 9;   

function loadArchiveData() {
    document.querySelectorAll('.tab-view').forEach(el => el.classList.add('hidden'));
    const viewArc = document.getElementById('view-archive');
    if(viewArc) { viewArc.classList.remove('hidden'); if(typeof dakRenderUnifiedNav==='function') dakRenderUnifiedNav('view-archive'); }
    
    selectedLabels.clear();
    updatePrintButton();
    currentPage = 1; 

    const grid = document.getElementById('archive-grid');
    if(grid) {
        grid.innerHTML = `
            <div class="py-20 flex flex-col items-center justify-center text-slate-400">
                <div class="animate-spin rounded-full h-10 w-10 border-b-2 border-slate-600 mb-4"></div>
                <p class="font-bold text-xs uppercase tracking-widest">Memuat Arsip Cepat...</p>
            </div>`;
    }

    const branch = (typeof s !== 'undefined' && s.filter) ? s.filter.b : 'ALL';

    google.script.run.withSuccessHandler(res => {
        // --- TAMBAHKAN BARIS INI UNTUK MATIKAN LOADER PUTIH ---
        if(document.getElementById('loader')) document.getElementById('loader').style.display = 'none';

        if (!res || !res.data) {
            if(grid) grid.innerHTML = `<div class="p-8 text-center text-slate-400 font-bold uppercase">Data Kosong</div>`;
            return;
        }

        // --- OPTIMASI KUNCI: CACHING & PRE-CALCULATION ---
        // Hitung semua konversi waktu dan sanitasi string SEKALI SAJA di awal
        archiveCache = res.data.map(d => {
            // 1. Pre-calculate Sorting Date
            let tglMulai = String(d.tgl_mulai || '-');
            let timestamp = 0;
            if (tglMulai !== '-' && tglMulai !== 'N/A') {
                const p = tglMulai.includes('/') ? tglMulai.split('/') : tglMulai.split('-');
                if (p.length === 3) {
                    timestamp = parseInt(p[0]) > 1900 
                        ? new Date(p[0], p[1]-1, p[2]).getTime() 
                        : new Date(p[2], p[1]-1, p[0]).getTime();
                }
            }
            d._sortTime = timestamp;
            d._sortNum = parseInt(d.no_urut) || 0;
            
            // 2. Pre-format Tanggal Tampil (Tgl Fix)
            d._tglFix = tglMulai;
            if(d._tglFix.includes('-') && d._tglFix.length > 8) {
                 let pt = d._tglFix.split('-');
                 if(pt[0].length === 4) d._tglFix = `${pt[2]}/${pt[1]}/${pt[0]}`;
            }

            // 3. Pre-sanitize String untuk Print (menghindari replace berulang di template HTML)
            d._safeNama = String(d.nama || '-').replace(/'/g, "\\'");
            d._safeJenis = String(d.jenis_kredit || 'UMUM').replace(/'/g, "\\'");
            d._safeCabang = String(d.cabang || '').replace(/'/g, "\\'");

            // 4. Pre-calc Color Theme
            d._theme = getCreditColorTheme(d.jenis_kredit);

            return d;
        });

        window.allArchiveData = archiveCache;
        filterArchive(true); 
        
        const elTotal = document.getElementById('arc-total');
        if(elTotal) elTotal.innerText = res.active_count || 0;
        
    }).withFailureHandler(err => {
        // --- TAMBAHKAN BARIS INI JUGA ---
        if(document.getElementById('loader')) document.getElementById('loader').style.display = 'none';
        
        if(grid) grid.innerHTML = `<div class="p-4 text-center text-red-500 font-bold text-xs">Error: ${err.message}</div>`;
    }).getArchiveList(branch);
}

// 1. POPULATE FILTER
function populateFilterDropdown(data) {
    const select = document.getElementById('filterType');
    if(!select) return;
    const uniqueTypes = [...new Set(data.map(item => item.jenis_kredit))].sort();
    let opts = '<option value="ALL">Semua Jenis Kredit</option>';
    opts += uniqueTypes.filter(t => t && t !== 'UMUM').map(t => `<option value="${t}">${t}</option>`).join('');
    select.innerHTML = opts;
}

// --- FILTERING LOGIC (SUPER CEPAT) ---
function filterArchive(resetPage = false) {
    const searchEl = document.getElementById('searchArchive');
    const searchKey = searchEl ? searchEl.value.toLowerCase() : '';
    const filterCatEl = document.getElementById('filterCategory');
    const filterCat = filterCatEl ? filterCatEl.value : 'ALL';
    const sortModeEl = document.getElementById('sortArchive');
    const sortMode = sortModeEl ? sortModeEl.value : 'date_desc';

    if (resetPage) currentPage = 1; 

    // 1. FILTER
    let filtered = archiveCache;
    if (searchKey || filterCat !== 'ALL') {
        filtered = archiveCache.filter(d => {
            const matchText = !searchKey || (d.nama.toLowerCase().includes(searchKey) || String(d.loan).includes(searchKey) || String(d.no_urut).includes(searchKey));
            const matchCat = (filterCat === 'ALL') || (d.status === filterCat);
            return matchText && matchCat;
        });
    }

    // 2. SORT (Menggunakan Properti Cached)
    filtered.sort((a, b) => {
        switch (sortMode) {
            case 'date_desc': return b._sortTime - a._sortTime;
            case 'date_asc': return a._sortTime - b._sortTime;
            case 'num_asc': return a._sortNum - b._sortNum;
            case 'num_desc': return b._sortNum - a._sortNum;
            case 'alpha_asc': return (a.nama || '').localeCompare(b.nama || '');
            default: return 0;
        }
    });

    // 👇 TAMBAHAN UNTUK FITUR EKSPOR EXCEL 👇
    // Simpan hasil filter ke variabel global agar bisa dibaca oleh fungsi exportArchiveData()
    window.currentArchiveData = filtered;

    renderArchiveList(filtered);
}

// --- RENDER LIST (HIGH PERFORMANCE ARRAY PUSH + NEW UI) ---
function renderArchiveList(data) {
    const grid = document.getElementById('archive-grid');
    if (!grid) return;
    
    // EMPTY STATE
    if (!data || data.length === 0) {
        grid.innerHTML = `
        <div class="flex flex-col items-center justify-center p-12 text-center text-slate-400 border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-3xl bg-slate-50 dark:bg-slate-800/60">
            <div class="w-16 h-16 bg-white rounded-full flex items-center justify-center mb-4 text-slate-300 shadow-sm">
                <i class="fas fa-search text-3xl"></i>
            </div>
            <h3 class="font-bold text-slate-600 uppercase tracking-widest text-sm mb-1">Tidak Ada Data</h3>
        </div>`;
        return;
    }

    // PAGINATION
    const totalPages = Math.ceil(data.length / ITEMS_PER_PAGE) || 1;
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    const endIndex = startIndex + ITEMS_PER_PAGE;
    const pageData = data.slice(startIndex, endIndex);

    // ARRAY HTML (Mencegah ConsString Error V8)
    const htmlParts = [];

    // HEADER PAGER & TOOLS
    htmlParts.push(`
    <div class="sticky top-0 z-20 flex justify-between items-center mb-4 bg-white/95 dark:bg-slate-800/95 backdrop-blur-sm p-3 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
        <div class="flex items-center gap-3">
            <label class="group flex items-center gap-2 cursor-pointer bg-slate-100 hover:bg-blue-50 px-3 py-1.5 rounded-lg transition border border-transparent hover:border-blue-200">
                <input type="checkbox" id="checkAllPage" onchange="app.togglePageSelection(this)" class="w-4 h-4 text-blue-600 rounded cursor-pointer">
                <span class="text-xs font-bold text-slate-600 uppercase">Pilih Hal ${currentPage}</span>
            </label>
        </div>
        <div class="text-[10px] font-black text-slate-400 bg-slate-50 px-3 py-1 rounded-full border border-slate-100">
            ${startIndex + 1}-${Math.min(endIndex, data.length)} / ${data.length}
        </div>
    </div>
    <div class="flex flex-col gap-3 mb-8">
    `);

    // LOOP DATA CARDS
    pageData.forEach(item => {
        // Ambil properti yang sudah di-cache dari loadArchiveData
        const t = item._theme || getCreditColorTheme(item.jenis_kredit);
        const isChecked = selectedLabels.has(item.loan) ? 'checked' : '';
        const isHB = item.status === 'HAPUS_BUKU';
        const isLunas = item.status === 'LUNAS' && !isHB;

        // Logika Visual Card
        let cardBg = isHB ? 'bg-red-50 dark:bg-red-950/30' : (isLunas ? 'bg-slate-100 dark:bg-slate-800/60' : 'bg-white dark:bg-slate-800/90');
        let cardBorder = isHB ? 'border-l-4 border-l-red-600 border-y border-r border-red-200' : 
                         (isLunas ? 'border-l-4 border-l-slate-500 border-y border-r border-slate-200' : 'border-y border-r border-slate-200');
        let opacityClass = isLunas ? 'opacity-80 grayscale hover:grayscale-0 transition-all' : '';
        let leftBorderStyle = (!isHB && !isLunas) ? `border-left: 5px solid ${t.hex};` : '';

        // Status Badge
        let statusBadge = isHB ? `<span class="bg-red-600 text-white px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider shadow-sm"><i class="fas fa-ban mr-1"></i>HAPUS BUKU</span>` : 
                          (isLunas ? `<span class="inline-flex items-center whitespace-nowrap shrink-0 bg-slate-600 text-white px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider shadow-sm"><i class="fas fa-check mr-1"></i>LUNAS</span>` : 
                                     `<span class="inline-flex items-center whitespace-nowrap shrink-0 bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider"><i class="fas fa-circle text-[6px] mr-1"></i>AKTIF</span>`);

        let highlightClass = isChecked ? 'ring-2 ring-blue-500 bg-blue-50/50 z-10' : '';

        // Variabel Aman yang sudah dikalkulasi
        const tglFix = item._tglFix || item.tgl_mulai || '-';
        const safeNama = item._safeNama || String(item.nama || '-').replace(/'/g, "\\'");
        const safeJenis = item._safeJenis || String(item.jenis_kredit || 'UMUM').replace(/'/g, "\\'");
        const safeCabang = item._safeCabang || String(item.cabang || '').replace(/'/g, "\\'");

        // PUSH KARTU KE DALAM ARRAY
        htmlParts.push(`
        <div class="group relative flex items-center ${cardBg} ${cardBorder} ${opacityClass} rounded-r-xl p-0 hover:shadow-lg transition-all duration-200 h-[85px] ${highlightClass}" 
             style="${leftBorderStyle}"
             onclick="const chk = document.getElementById('chk_${item.loan}'); if(chk) chk.click();">
            
            <div class="w-10 self-stretch flex items-center justify-center border-r border-slate-200/50 cursor-pointer hover:bg-black/5">
                <input type="checkbox" id="chk_${item.loan}" onchange="app.toggleSelect('${item.loan}', this); event.stopPropagation();" ${isChecked} 
                       class="page-checkbox w-4 h-4 text-blue-600 rounded focus:ring-blue-500 cursor-pointer">
            </div>

            <div class="w-16 flex flex-col items-center justify-center self-stretch border-r border-slate-200/50 bg-white/50">
                <span class="text-[10px] font-black text-slate-400 uppercase mb-0.5">ARSIP</span>
                <span class="text-2xl font-black text-slate-800 font-mono leading-none">${item.no_urut || '-'}</span>
            </div>

            <div class="flex-1 px-4 flex flex-col justify-center min-w-0 gap-1.5 py-2">
                <div class="flex items-center justify-between">
                    <h4 class="font-black text-sm text-slate-800 truncate pr-2" title="${item.nama || '-'}">${item.nama || '-'}</h4>
                    ${statusBadge}
                </div>
                <div class="flex items-center">
                    <span class="${t.bg_solid} ${t.text_solid} text-[10px] font-bold px-2 py-0.5 rounded shadow-sm uppercase tracking-wide">
                        ${(item.jenis_kredit || 'UMUM').substring(0,20)}
                    </span>
                    ${item.is_new ? '<span class="inline-flex items-center whitespace-nowrap shrink-0 ml-2 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-400 text-amber-900">BARU</span>' : ''}
                </div>
                <div class="flex items-center gap-3 text-[10px] text-slate-500 font-mono mt-0.5">
                    <div class="flex items-center gap-1">
                        <i class="fas fa-barcode text-slate-300"></i> <span class="font-bold text-slate-600">${item.loan || '-'}</span>
                    </div>
                    <div class="hidden sm:flex items-center gap-1 border-l border-slate-300 pl-3">
                        <i class="fas fa-file-signature text-slate-300"></i> <span>${item.pk || '-'}</span>
                    </div>
                </div>
            </div>

            <div class="hidden md:flex flex-col items-end justify-center px-4 border-l border-dashed border-slate-300 h-14 min-w-[110px]">
                <div class="text-[10px] font-bold text-slate-400 uppercase mb-1">Realisasi</div>
                <div class="text-xs font-bold text-slate-700">${tglFix}</div>
            </div>

            <div class="flex items-center px-3 h-full gap-2">
                 <button onclick="event.stopPropagation(); app.changeStatus('${item.loan}', '${isHB ? 'AKTIF' : 'HAPUS_BUKU'}')" 
                        class="w-9 h-9 rounded-lg ${isHB ? 'bg-emerald-50 text-emerald-600 hover:bg-emerald-600' : 'bg-red-50 text-red-600 hover:bg-red-600'} hover:text-white transition-colors flex items-center justify-center shadow-sm" 
                        title="${isHB ? 'Kembalikan ke Aktif' : 'Pindahkan ke Hapus Buku'}">
                    <i class="fas ${isHB ? 'fa-undo' : 'fa-ban'}"></i>
                </button>

                <button type="button" onclick="event.stopPropagation(); if(window.app && window.app.fetchDetail) window.app.fetchDetail('${item.loan}')" class="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-300 hover:bg-blue-600 hover:text-white flex items-center justify-center transition shadow-sm shrink-0" title="Lihat Detail Debitur"><i class="fas fa-eye text-xs"></i></button>
            <button onclick="event.stopPropagation(); app.printSingleLabel('${item.no_urut}', '${item.loan}', '${safeNama}', '${safeJenis}', '${tglFix}', '${safeCabang}')" 
                        class="w-9 h-9 rounded-lg bg-slate-50 border border-slate-200 text-slate-500 hover:bg-slate-800 hover:text-white hover:border-slate-800 transition-colors flex items-center justify-center shadow-sm" 
                        title="Cetak Label">
                    <i class="fas fa-print"></i>
                </button>
            </div>
        </div>
        `);
    });

    htmlParts.push(`</div>`); 

    // NAVIGATION PAGER BAWAH
    const disablePrev = currentPage === 1 ? 'opacity-50 pointer-events-none' : 'hover:bg-slate-800 hover:text-white cursor-pointer';
    const disableNext = currentPage === totalPages ? 'opacity-50 pointer-events-none' : 'hover:bg-slate-800 hover:text-white cursor-pointer';

    htmlParts.push(`
    <div class="flex justify-center items-center gap-3 mt-4 pb-12">
        <button onclick="${currentPage > 1 ? 'app.changePage(-1)' : ''}" class="px-5 py-2.5 rounded-full bg-white border border-slate-200 text-slate-600 font-bold text-xs shadow-sm transition-colors flex items-center gap-2 ${disablePrev}"><i class="fas fa-arrow-left"></i></button>
        <div class="bg-slate-800 text-white px-5 py-2.5 rounded-full text-xs font-bold shadow-md tracking-wider">HAL ${currentPage} <span class="text-slate-500 mx-1">/</span> ${totalPages}</div>
        <button onclick="${currentPage < totalPages ? 'app.changePage(1)' : ''}" class="px-5 py-2.5 rounded-full bg-white border border-slate-200 text-slate-600 font-bold text-xs shadow-sm transition-colors flex items-center gap-2 ${disableNext}"><i class="fas fa-arrow-right"></i></button>
    </div>`);

    // GABUNG HTML (Aman dari error ConsString V8)
    grid.innerHTML = htmlParts.join('');
    
    // Perbarui status master checkbox
    updatePageCheckboxState();
}

// ==========================================
// FUNGSI EKSPOR DATA ARSIP KE EXCEL
// ==========================================
function exportArchiveData() {
    // 1. Ambil data yang sedang aktif di layar (hasil filter)
    const dataToExport = window.currentArchiveData;
    
    if (!dataToExport || dataToExport.length === 0) {
        dakToastAlert("Tidak ada data untuk diekspor. Silakan muat atau filter data terlebih dahulu.");
        return;
    }

    // Ubah teks tombol menjadi loading
    const btn = event.currentTarget;
    const originalText = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Memproses...';
    btn.disabled = true;

    try {
        // 2. Format ulang data agar nama header kolom di Excel terlihat profesional
        const formattedData = dataToExport.map(item => {
            return {
                "No. Urut": item.no_urut,
                "Label Berkas": item.label_code,
                "Loan ID": item.loan,
                "Nama Debitur": item.nama,
                "No. PK": item.pk,
                "Unit/Cabang": item.cabang,
                "Jenis Kredit": item.jenis_kredit,
                "Tgl Mulai": item.tgl_mulai,
                "Tgl Selesai": item.tgl_selesai,
                "Status": item.status,
                "Baki Debet": item.os
            };
        });

        // 3. Buat Workbook dan Worksheet menggunakan SheetJS (XLSX)
        const worksheet = XLSX.utils.json_to_sheet(formattedData);
        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, "Data_Arsip");

        // 4. Generate nama file dengan tanggal & jam saat ini
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const fileName = `E-Arsip_DaKOPen_${year}${month}${day}_${hours}${minutes}.xlsx`;

        // 5. Eksekusi Download otomatis
        XLSX.writeFile(workbook, fileName);

    } catch (e) {
        console.error("Error Export Excel:", e);
        dakToastAlert("Gagal mengekspor data: " + e.message);
    } finally {
        // Kembalikan tombol ke semula
        btn.innerHTML = originalText;
        btn.disabled = false;
    }
}

// --- FUNGSI CHECKLIST ---
function toggleSelect(loanId, checkbox) {
    if (checkbox.checked) selectedLabels.add(loanId);
    else selectedLabels.delete(loanId);
    updatePrintButton();
    
    // Highlight parent card (Optimistic UI Update)
    const card = checkbox.closest('.group');
    if (card) {
        if (checkbox.checked) card.classList.add('ring-2', 'ring-blue-500', 'bg-blue-50/50', 'z-10');
        else card.classList.remove('ring-2', 'ring-blue-500', 'bg-blue-50/50', 'z-10');
    }
}

function updatePrintButton() {
    const fbar = document.getElementById('dakArchiveFloatBar');
    const fnum = document.getElementById('dakArcFloatNum');
    if (fbar && fnum) {
        fnum.textContent = String(selectedLabels.size);
        fbar.hidden = selectedLabels.size === 0;
    }
    const btn = document.getElementById('btnPrintSelected');
    const count = document.getElementById('countSelected');
    if (btn && count) {
        if (selectedLabels.size > 0) {
            btn.classList.remove('hidden');
            count.innerText = selectedLabels.size;
        } else {
            btn.classList.add('hidden');
        }
    }
}

// --- FUNGSI CETAK LABEL ---
function printSingleLabel(noUrut, loan, nama, jenis, tgl, cabang) {
    const theme = getCreditColorTheme(jenis);
    const branchName = (cabang && String(cabang) !== 'undefined') ? cabang : 'BANKALTIMTARA';
    const safeJenis = (jenis || 'UMUM').substring(0, 25); 
    
    const w = window.open('', '_blank', 'width=800,height=300');
    
    const htmlContent = `
        <html>
        <head>
            <title>Label ${noUrut}</title>
            <style>
                @import url('https://fonts.googleapis.com/css2?family=Oswald:wght@500;700&family=Roboto:wght@400;700;900&display=swap');
                @page { size: 12cm 2cm; margin: 0; } 
                body { margin: 0; padding: 0; font-family: 'Roboto', sans-serif; background: #fff; display: flex; justify-content: center; align-items: center; height: 100vh; }
                .label-container { width: 12cm; height: 2cm; background: white; border: 1px solid #ccc; display: flex; flex-direction: row; overflow: hidden; box-sizing: border-box; position: relative; }
                .zone-number { width: 2.8cm; background-color: ${theme.hex} !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; color: white; display: flex; flex-direction: column; justify-content: center; align-items: center; position: relative; }
                .zone-number .label-small { font-family: 'Oswald', sans-serif; font-size: 5pt; letter-spacing: 1px; opacity: 0.9; margin-bottom: -3px; }
                .zone-number .big-digit { font-family: 'Oswald', sans-serif; font-size: 32pt; font-weight: 700; line-height: 1; z-index: 2; }
                .zone-number::after { content: ''; position: absolute; right: -6px; top: 50%; transform: translateY(-50%); border-top: 6px solid transparent; border-bottom: 6px solid transparent; border-left: 6px solid ${theme.hex}; z-index: 1; }
                .zone-info { flex: 1; padding: 2px 8px 2px 14px; display: flex; flex-direction: column; justify-content: center; border-bottom: 3px solid ${theme.hex}; }
                .info-loan { font-family: 'Oswald', sans-serif; font-size: 18pt; font-weight: 700; color: ${theme.hex}; line-height: 1; margin-bottom: 1px; letter-spacing: 0.5px; }
                .info-name { font-size: 9pt; font-weight: 900; text-transform: uppercase; color: #333; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 6cm; }
                .info-type { display: inline-block; font-size: 5pt; font-weight: 700; text-transform: uppercase; background-color: #f0f0f0; color: #555; padding: 1px 4px; border-radius: 2px; margin-top: 1px; }
                .zone-meta { width: 2.8cm; background-color: #fafafa; border-left: 1px dashed #ddd; border-bottom: 3px solid ${theme.hex}; display: flex; flex-direction: column; justify-content: space-between; padding: 4px; text-align: right; }
                .meta-branch { font-size: 5pt; font-weight: 900; color: #1e3a8a; text-transform: uppercase; line-height: 1.1; }
                .meta-label { font-size: 4pt; color: #888; font-weight: bold; }
                .meta-value { font-size: 8pt; font-weight: 700; color: #333; }
                @media print { body { background: none; height: auto; display: block; } .label-container { border: none; page-break-inside: avoid; } }
            </style>
        </head>
        <body>
            <div class="label-container">
                <div class="zone-number">
                    <div class="label-small">ARSIP</div>
                    <div class="big-digit">${noUrut}</div>
                </div>
                <div class="zone-info">
                    <div class="info-loan">${loan}</div>
                    <div class="info-name">${nama}</div>
                    <div><span class="info-type">${safeJenis}</span></div>
                </div>
                <div class="zone-meta">
                    <div class="meta-branch">${branchName}</div>
                    <div class="meta-date-group">
                        <span class="meta-label">REALISASI</span>
                        <span class="meta-value">${tgl}</span>
                    </div>
                </div>
            </div>
            <script>
                window.onload = function() { setTimeout(() => { window.print(); }, 800); };
                window.onafterprint = function() { window.close(); };
            <\\/script>
        </body>
        </html>
    `;
    const finalHtmlContent = htmlContent.replace('<\\\\/script>', '<\\/script>');
    w.document.open(); w.document.write(finalHtmlContent); w.document.close();
}

// =================================================================
// 1. FLOATING ACTION BAR (PENGENDALI TOMBOL CETAK MELAYANG)
// =================================================================
window.updateFloatingPrintBar = function() {
    let bar = document.getElementById('floating-print-bar');
    const container = document.getElementById('view-archive');

    // Jika elemen bar belum ada, JS akan merakitnya secara dinamis!
    if (!bar && container) {
        bar = document.createElement('div');
        bar.id = 'floating-print-bar';
        // Styling Glassmorphism melayang di bawah layar
        bar.className = 'fixed bottom-24 md:bottom-10 left-1/2 transform -translate-x-1/2 z-[150] bg-slate-900/95 backdrop-blur-xl border border-slate-700 p-3 md:p-4 rounded-[1.5rem] shadow-[0_20px_50px_rgba(0,0,0,0.5)] flex items-center justify-between gap-4 transition-all duration-500 translate-y-32 opacity-0 pointer-events-none w-[90%] max-w-sm';
        bar.innerHTML = `
            <div class="flex items-center gap-3 pl-2">
                <div class="w-10 h-10 rounded-full bg-blue-500/20 text-blue-400 flex items-center justify-center animate-pulse border border-blue-500/30">
                    <i class="fas fa-check-double"></i>
                </div>
                <div>
                    <div class="text-white font-black text-sm md:text-base leading-none"><span id="print-selected-count">0</span> Berkas</div>
                    <div class="text-[10px] md:text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-1">Siap Dicetak</div>
                </div>
            </div>
            <button onclick="if(window.app && window.app.printSelectedLabels) window.app.printSelectedLabels()" id="btnPrintSelected" class="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white px-5 py-2.5 rounded-xl text-[10px] md:text-xs font-black uppercase tracking-widest shadow-lg shadow-blue-500/30 transition-all active:scale-95 flex items-center gap-2 border border-blue-400/50">
                <i class="fas fa-print"></i> Cetak Label
            </button>
        `;
        container.appendChild(bar);
    }

    if (!bar) return;

    // Ambil jumlah item yang dicentang dari set global
    if (!window.selectedLabels) window.selectedLabels = new Set();
    const count = window.selectedLabels.size;
    
    const countText = document.getElementById('print-selected-count');
    if(countText) countText.innerText = count;

    // Tampilkan bar jika > 0, sembunyikan jika 0
    if (count > 0) {
        bar.classList.remove('translate-y-32', 'opacity-0', 'pointer-events-none');
        bar.classList.add('translate-y-0', 'opacity-100', 'pointer-events-auto');
    } else {
        bar.classList.add('translate-y-32', 'opacity-0', 'pointer-events-none');
        bar.classList.remove('translate-y-0', 'opacity-100', 'pointer-events-auto');
    }
};

// =================================================================
// 2. OVERRIDE FUNGSI TOGGLE CHECKBOX MANUAL
// =================================================================
window.toggleSelect = function(loanId, checkboxEl) {
    if (!window.selectedLabels) window.selectedLabels = new Set();
    
    if (checkboxEl.checked) {
        window.selectedLabels.add(loanId);
        checkboxEl.closest('.group').classList.add('ring-2', 'ring-blue-500', 'bg-blue-50/50', 'z-10');
    } else {
        window.selectedLabels.delete(loanId);
        checkboxEl.closest('.group').classList.remove('ring-2', 'ring-blue-500', 'bg-blue-50/50', 'z-10');
    }
    
    // [KUNCI]: Panggil Floating Bar setiap ada perubahan centang
    window.updateFloatingPrintBar();
};

// =================================================================
// 3. OVERRIDE FUNGSI SELECT ALL / CETAK OTOMATIS
// =================================================================
window.selectAllForPrint = function() {
    const checkboxes = document.querySelectorAll('#archive-grid input[type="checkbox"].page-checkbox');
    let count = 0;
    
    checkboxes.forEach(chk => {
        if(!chk.checked) {
            chk.click(); // Akan otomatis men-trigger window.toggleSelect
            count++;
        }
    });
    
    if(count > 0) {
        // Beri efek highlight/denyut pada tombol Cetak agar User sadar
        setTimeout(() => {
            const btn = document.getElementById('btnPrintSelected');
            if(btn) {
                btn.classList.add('ring-4', 'ring-blue-400');
                setTimeout(() => btn.classList.remove('ring-4', 'ring-blue-400'), 1000);
            }
        }, 400);
    } else {
        dakToastAlert("Semua berkas yang tampil di halaman ini sudah dicentang.");
    }
};

// =================================================================
// 4. GENERATOR JENDELA CETAK (TIDAK BERUBAH DARI MILIK ANDA)
// =================================================================
window.printSelectedLabels = function() {
    if (!window.selectedLabels) return;
    const ids = Array.from(window.selectedLabels);
    if(ids.length === 0) return dakToastAlert("Silakan centang minimal satu berkas!");
    
    // Ambil dari cache/state arsip Anda
    const archiveCache = app.state && app.state.archive_list ? app.state.archive_list : window.allArchiveData; 
    if(!archiveCache) return dakToastAlert("Data arsip belum termuat sempurna.");

    const itemsToPrint = archiveCache.filter(item => ids.includes(item.loan));
    if(itemsToPrint.length === 0) return;

    const w = window.open('', '_blank');
    let labelsHTML = '';
    
    itemsToPrint.forEach(item => {
        // Fallback tema jika getCreditColorTheme tidak tersedia global
        const t = item._theme || (typeof getCreditColorTheme === 'function' ? getCreditColorTheme(item.jenis_kredit) : {hex:'#0f172a'});
        const branchName = item.cabang || 'BANKALTIMTARA';
        const safeJenis = (item.jenis_kredit || 'UMUM').substring(0, 25); 
        const tglFix = item._tglFix || item.tgl_mulai || '-';

        labelsHTML += `
        <div class="label-wrapper">
            <div class="label-container">
                <div class="zone-number" style="background-color: ${t.hex} !important;">
                    <div class="label-small">ARSIP</div>
                    <div class="big-digit">${item.no_urut || '-'}</div>
                </div>
                <div class="zone-info" style="border-bottom: 3px solid ${t.hex};">
                    <div class="info-loan" style="color: ${t.hex} !important;">${item.loan}</div>
                    <div class="info-name">${item.nama}</div>
                    <div style="margin-top:1px;"><span class="info-type">${safeJenis}</span></div>
                </div>
                <div class="zone-meta" style="border-bottom: 3px solid ${t.hex};">
                    <div class="meta-branch">${branchName}</div>
                    <div class="meta-date-group">
                        <span class="meta-label">REALISASI</span>
                        <span class="meta-value">${tglFix}</span>
                    </div>
                </div>
            </div>
            <div class="cut-line">✂ Potong Disini</div>
        </div>
        `;
    });

    const htmlContent = `
        <html>
        <head>
            <title>Cetak Label Arsip</title>
            <style>
                @import url('https://fonts.googleapis.com/css2?family=Oswald:wght@500;700&family=Roboto:wght@400;700;900&display=swap');
                @page { size: A4 portrait; margin: 1cm; }
                body { margin: 0; padding: 0; font-family: 'Roboto', sans-serif; background: white; }
                .label-wrapper { page-break-inside: avoid; margin-bottom: 15px; }
                .label-container { width: 12cm; height: 2cm; background: white; border: 1px solid #333; display: flex; flex-direction: row; overflow: hidden; box-sizing: border-box; margin: 0 auto; }
                .zone-number { width: 2.8cm; -webkit-print-color-adjust: exact; print-color-adjust: exact; color: white; display: flex; flex-direction: column; justify-content: center; align-items: center; position: relative; }
                .zone-number .label-small { font-family: 'Oswald', sans-serif; font-size: 5pt; letter-spacing: 1px; opacity: 0.9; margin-bottom: -3px; }
                .zone-number .big-digit { font-family: 'Oswald', sans-serif; font-size: 32pt; font-weight: 700; line-height: 1; z-index: 2; }
                .zone-number::after { content: ''; position: absolute; right: -6px; top: 50%; transform: translateY(-50%); border-top: 6px solid transparent; border-bottom: 6px solid transparent; border-left: 6px solid inherit; z-index: 1; }
                .zone-info { flex: 1; padding: 2px 8px 2px 14px; display: flex; flex-direction: column; justify-content: center; overflow: hidden; border-bottom: 3px solid #ccc; }
                .info-loan { font-family: 'Oswald', sans-serif; font-size: 18pt; font-weight: 700; line-height: 1; margin-bottom: 1px; letter-spacing: 0.5px; }
                .info-name { font-size: 9pt; font-weight: 900; text-transform: uppercase; color: #333; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 6cm; }
                .info-type { display: inline-block; font-size: 5pt; font-weight: 700; text-transform: uppercase; background-color: #eee; color: #555; padding: 1px 4px; border-radius: 2px; }
                .zone-meta { width: 2.8cm; background-color: #fafafa; border-left: 1px dashed #ccc; display: flex; flex-direction: column; justify-content: space-between; padding: 4px; text-align: right; border-bottom: 3px solid #ccc; }
                .meta-branch { font-size: 5pt; font-weight: 900; color: #1e3a8a; text-transform: uppercase; }
                .meta-label { font-size: 4pt; color: #888; font-weight: bold; }
                .meta-value { font-size: 8pt; font-weight: 700; color: #333; }
                .cut-line { width: 12cm; margin: 2px auto 0 auto; border-top: 1px dashed #bbb; color: #bbb; font-size: 6pt; text-align: right; display: block; }
                @media print { body { -webkit-print-color-adjust: exact; } }
            </style>
        </head>
        <body>
            <div style="text-align:center; margin-bottom:20px; font-weight:bold; font-family:sans-serif;">DAFTAR LABEL (${ids.length})</div>
            ${labelsHTML}
            <script>
                window.onload = function() { setTimeout(() => { window.print(); }, 800); };
                window.onafterprint = function() { window.close(); };
            <\\/script>
        </body>
        </html>
    `;
    const finalHtmlContent = htmlContent.replace('<\\\\/script>', '<\\/script>');
    w.document.open(); w.document.write(finalHtmlContent); w.document.close();
};

function changePage(step) {
    currentPage += step;
    filterArchive(false); 
    const grid = document.getElementById('archive-grid');
    if(grid) grid.scrollIntoView({behavior: 'auto', block: 'start'});
}

// =================================================================
// 2. OVERRIDE FUNGSI MASTER CHECKBOX & SELECT ALL
// =================================================================

// Fungsi untuk menangani klik kotak "Pilih Hal" (Select All)
window.togglePageSelection = function(masterCheckbox) {
    if (!window.selectedLabels) window.selectedLabels = new Set();
    const checkboxes = document.querySelectorAll('#archive-grid input[type="checkbox"].page-checkbox');
    
    checkboxes.forEach(chk => {
        // Samakan status centang dengan master checkbox
        chk.checked = masterCheckbox.checked;
        const loanId = chk.id.replace('chk_', '');
        
        // Tambah atau Hapus dari memori
        if (masterCheckbox.checked) {
            window.selectedLabels.add(loanId);
            chk.closest('.group').classList.add('ring-2', 'ring-blue-500', 'bg-blue-50/50', 'z-10');
        } else {
            window.selectedLabels.delete(loanId);
            chk.closest('.group').classList.remove('ring-2', 'ring-blue-500', 'bg-blue-50/50', 'z-10');
        }
    });
    
    // [KUNCI]: Panggil Bilah Melayang
    if (typeof window.updateFloatingPrintBar === 'function') {
        window.updateFloatingPrintBar();
    }
};

// Fungsi agar Master Checkbox menyesuaikan diri (Otomatis tercentang jika semua dipilih manual)
window.updatePageCheckboxState = function() {
    const masterChk = document.getElementById('checkAllPage');
    const checkboxes = document.querySelectorAll('#archive-grid input[type="checkbox"].page-checkbox');
    
    if (!masterChk || checkboxes.length === 0) return;
    
    // Cek apakah semua anak checkbox tercentang
    const allChecked = Array.from(checkboxes).every(chk => chk.checked);
    masterChk.checked = allChecked;
};


// =================================================================
// FITUR SINKRONISASI MANUAL E-ARSIP (TRIGGER BACKEND)
// =================================================================
window.syncArchiveData = function(btnEl) {
    // 1. Matikan tombol dan putar ikon Sync
    if (btnEl) {
        btnEl.classList.add('opacity-50', 'cursor-not-allowed', 'pointer-events-none');
        btnEl.innerHTML = `<i class="fas fa-sync-alt fa-spin"></i> Memproses...`;
    }

    // 2. Munculkan Global Loader dengan targeting ID yang tepat
    const loader = document.getElementById('loader');
    const loaderText = document.getElementById('loader-text');
    
    if (loader) loader.style.display = 'flex';
    if (loaderText) loaderText.innerText = "Menyinkronkan Portofolio...";

    // 3. Panggil fungsi sapu jagat di Server (Code.gs)
    google.script.run
        .withSuccessHandler(function(res) {
            if(res && res.status === "error") {
                dakToastAlert("Gagal Sinkronisasi: " + res.message);
                window.resetSyncButton(btnEl);
                if (loader) loader.style.display = 'none';
            } else {
                // Berhasil! Ubah teks loader
                if (loaderText) loaderText.innerText = "Memproses Data...";
                
                // Eksekusi penarikan data ulang secara langsung (tanpa window.)
                if (typeof loadArchiveData === 'function') {
                    loadArchiveData(); // Fungsi ini akan otomatis mematikan loader saat selesai
                } else {
                    if (loader) loader.style.display = 'none';
                }
                
                window.resetSyncButton(btnEl);
            }
        })
        .withFailureHandler(function(err) {
            dakToastAlert("Koneksi ke server terputus: " + err.message);
            window.resetSyncButton(btnEl);
            if (loader) loader.style.display = 'none';
        })
        .manualTriggerSync();
};

// Fungsi pembantu untuk mereset tombol Sync
window.resetSyncButton = function(btnEl) {
    if (btnEl) {
        btnEl.classList.remove('opacity-50', 'cursor-not-allowed', 'pointer-events-none');
        btnEl.innerHTML = `<i class="fas fa-sync-alt"></i> Sync`;
    }
};

    
// --- FUNGSI UBAH STATUS ---
async function changeStatus(loanId, newStatus) {
    if(!await dakConfirm(`Pindahkan berkas ini ke Rak ${newStatus.replace('_', ' ')}?`)) return;
    
    const itemIdx = archiveCache.findIndex(x => x.loan === loanId);
    if(itemIdx > -1) {
        archiveCache[itemIdx].status = newStatus;
        filterArchive(); 
    }

    google.script.run.withSuccessHandler(res => {
        if(!res.success) dakToastAlert("Gagal update status: " + res.message);
    }).setArchiveStatus(loanId, newStatus);
}

// 5. JEMBATAN DETAIL
function openDetailFromArchive(loanId) {
    document.getElementById('view-archive').classList.add('hidden');
    document.getElementById('view-journey').classList.remove('hidden');
    if(typeof toggleJourneyView === 'function') toggleJourneyView('list');
    
    if(typeof showJourneyDetail === 'function') {
        setTimeout(() => {
            showJourneyDetail(loanId);
            const detailArea = document.getElementById('detailJourneyArea');
            if(detailArea) detailArea.scrollIntoView({behavior: 'smooth'});
        }, 100);
    } else {
        dakToastAlert("Modul Journey belum dimuat.");
    }
}

// LOGIKA WARNA 
function getCreditColorTheme(type) {
    type = (type || "").toUpperCase();
    if (type.includes('KUR') || type.includes('MIKRO')) return { border: 'border-emerald-500', bg: 'bg-emerald-50', text: 'text-emerald-700', badge: 'bg-emerald-500', hex: '#10b981' };
    if (type.includes('KONSUM') || type.includes('GUNA') || type.includes('PNS') || type.includes('PEGAWAI') || type.includes('KPRS')) return { border: 'border-blue-500', bg: 'bg-blue-50', text: 'text-blue-700', badge: 'bg-blue-500', hex: '#3b82f6' };
    if (type.includes('MODAL') || type.includes('KONSTRUKSI') || type.includes('KMK')) return { border: 'border-orange-500', bg: 'bg-orange-50', text: 'text-orange-700', badge: 'bg-orange-500', hex: '#f97316' };
    if (type.includes('INVESTASI') || type.includes('KI ') || type.includes('KI-') || type === 'KI') return { border: 'border-violet-500', bg: 'bg-violet-50', text: 'text-violet-700', badge: 'bg-violet-500', hex: '#8b5cf6' };
    return { border: 'border-slate-400', bg: 'bg-slate-50', text: 'text-slate-600', badge: 'bg-slate-500', hex: '#64748b' };
}

// --- HELPER UNTUK SHORTCUT MENU ---
function filterNewFiles() {
    const searchInput = document.getElementById('searchArchive');
    if(searchInput) searchInput.value = '';
    const filterCat = document.getElementById('filterCategory');
    if(filterCat) filterCat.value = 'ALL';
    
    const newItems = archiveCache.filter(x => x.is_new);
    renderArchiveList(newItems);
    dakToastAlert(`Menampilkan ${newItems.length} berkas baru bulan ini.`);
}



// --- FUNGSI MANAJEMEN SHEET (HAPUS DATA) ---

// 1. Menampilkan daftar sheet ke dalam UI
function renderSheetManager() {
    const badge = document.getElementById('dakSheetCountBadge');
    if (badge) badge.textContent = String((s && s.snaps && s.snaps.length) || 0);
    const container = document.getElementById('sheetManagerList');
    if(!container) return;
    
    // Kita gunakan data 'snaps' (snapshot) yang sudah di-load oleh aplikasi di awal
    if(!s.snaps || s.snaps.length === 0) {
        container.innerHTML = '<div class="p-4 text-center text-xs font-bold text-slate-400">Tidak ada sheet data.</div>';
        return;
    }

    let html = '';
    // Sort dari yang paling tua (opsional, karena biasanya data lama yang ingin dihapus)
    let reversedSnaps = [...s.snaps].reverse(); 

    reversedSnaps.forEach(snap => {
        // Rekonstruksi nama sheet: "2026-02-05" -> "DATA_20260205"
        let sheetName = 'DATA_' + snap.date.replace(/-/g, '');
        
        html += `
        <label data-snap-date="${snap.date}" class="dak-sheet-row flex items-center justify-between p-3 hover:bg-white dark:hover:bg-slate-800 rounded-lg cursor-pointer transition-colors group">
            <div class="flex items-center gap-3">
                <input type="checkbox" value="${sheetName}" onchange="app.updateDeleteCount()" class="sheet-delete-cb w-4 h-4 text-red-600 rounded border-slate-300 focus:ring-red-500 cursor-pointer">
                <div>
                    <div class="font-bold text-sm text-slate-700 dark:text-slate-200 group-hover:text-red-600 transition-colors">${snap.label}</div>
                    <div class="text-[10px] text-slate-400 font-mono">${sheetName}</div>
                </div>
            </div>
        </label>`;
    });
    
    container.innerHTML = html;
    updateDeleteCount(); // Reset hitungan tombol
}

// 2. Mengupdate counter pada tombol Hapus
function updateDeleteCount() {
    const checked = document.querySelectorAll('.sheet-delete-cb:checked');
    const btn = document.getElementById('btnDeleteSheets');
    const counter = document.getElementById('countDelete');
    
    if(checked.length > 0) {
        btn.classList.remove('hidden');
        counter.innerText = checked.length;
    } else {
        btn.classList.add('hidden');
    }
}

// 3. Mengeksekusi Penghapusan ke Server
async function executeDeleteSheets() {
    const checked = document.querySelectorAll('.sheet-delete-cb:checked');
    if(checked.length === 0) return;

    let sheetNames = Array.from(checked).map(cb => cb.value);
    
    // Keamanan Ganda (Konfirmasi)
    let konfirmasi = await dakConfirm(`⚠️ PERINGATAN BAHAYA!\n\nAnda akan menghapus ${sheetNames.length} sheet database PERMANEN.\nData yang dihapus tidak akan dapat dikembalikan.\n\nApakah Anda benar-benar yakin ingin melanjutkan?`);
    
    if(!konfirmasi) return;

    const btn = document.getElementById('btnDeleteSheets');
    const btnTextOriginal = btn.innerHTML;
    
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> SEDANG MENGHAPUS...';
    btn.disabled = true;
    btn.classList.remove('hover:bg-red-600', 'hover:text-white', 'text-red-600');
    btn.classList.add('bg-slate-300', 'text-white', 'cursor-not-allowed');

    google.script.run.withSuccessHandler(res => {
        if(res.success) {
            dakToastAlert(res.message);
            // Refresh halaman paksa agar memori aplikasi tidak memanggil sheet yang sudah ga ada
            location.reload(); 
        } else {
            dakToastAlert("Gagal: " + res.message);
            btn.innerHTML = btnTextOriginal;
            btn.disabled = false;
        }
    }).withFailureHandler(err => {
        dakToastAlert("Error Koneksi: " + err);
        btn.innerHTML = btnTextOriginal;
        btn.disabled = false;
    }).deleteDatabaseSheets(sheetNames);
}

// --- FUNGSI RESET SLIDER SIMULASI ---
  function resetSimSliders() {
      const types = ['ALL', 'KUR', 'KONS', 'PROD'];
      
      types.forEach(type => {
          const slider = document.getElementById('slide_os_' + type);
          if (slider) slider.value = 0;

          // PENYESUAIAN ID (Case Sensitive Fix)
          let ratioIdSuffix = type;
          if (type === 'KONS') ratioIdSuffix = 'Kons';
          if (type === 'PROD') ratioIdSuffix = 'Prod';

          const ratioEl = document.getElementById('k_npl_rat_' + ratioIdSuffix);
          if (ratioEl) {
              delete ratioEl.dataset.original; 
              ratioEl.style.color = ''; 
          }

          const osBadge = document.getElementById('sim_os_' + type);
          if (osBadge) osBadge.innerText = "Geser Slider 👉";

          const pctBadge = document.getElementById('sim_pct_' + type);
          if (pctBadge) {
              pctBadge.innerText = "0%";
              pctBadge.className = 'text-white bg-white/10 px-3 py-1 rounded-full border border-white/10 shadow-inner';
          }
          
          const diffBadge = document.getElementById('sim_diff_' + type);
          if (diffBadge) diffBadge.innerHTML = '';
      });
  }

  // --- FUNGSI SIMULASI NPL RATIO (WHAT-IF ANALYSIS) ---
  function calcSim(type) {
      const slider = document.getElementById('slide_os_' + type);
      if(!slider) return;
      
      const pct = parseInt(slider.value);
      
      // 1. Dapatkan OS Asli & NPL Asli
      let osText = '';
      let nplText = '';
      
      if(type === 'ALL') {
          osText = document.getElementById('k_all_tot')?.innerText || '0';
          nplText = document.getElementById('k_all_npl')?.innerText || '0';
      } else if(type === 'KUR') {
          let m = document.getElementById('k_mikro')?.innerText || '0';
          let k = document.getElementById('k_kecil')?.innerText || '0';
          let valM = parseInt(m.replace(/[^\d]/g, '')) || 0;
          let valK = parseInt(k.replace(/[^\d]/g, '')) || 0;
          osText = (valM + valK).toString(); 
          nplText = document.getElementById('k_kur_npl')?.innerText || '0';
      } else if(type === 'KONS') {
          osText = document.getElementById('k_kons_tot')?.innerText || '0';
          nplText = document.getElementById('k_kons_npl')?.innerText || '0';
      } else if(type === 'PROD') {
          osText = document.getElementById('k_prod_tot')?.innerText || '0';
          nplText = document.getElementById('k_prod_npl')?.innerText || '0';
      }

      const baseOS = parseInt(osText.replace(/[^\d]/g, '')) || 0;
      const baseNPL = parseInt(nplText.replace(/[^\d]/g, '')) || 0;
      
      if(baseOS === 0) return;

      // PENYESUAIAN ID (Case Sensitive Fix)
      let ratioIdSuffix = type;
      if (type === 'KONS') ratioIdSuffix = 'Kons';
      if (type === 'PROD') ratioIdSuffix = 'Prod';

      const ratioEl = document.getElementById('k_npl_rat_' + ratioIdSuffix);
      if(!ratioEl) return; // Mencegah error jika elemen tetap tidak ditemukan

      if(!ratioEl.dataset.original) {
          ratioEl.dataset.original = ratioEl.innerText; 
      }

      const diffBadge = document.getElementById('sim_diff_' + type);

      // 2. Jika Slider Kembali ke Tengah (0%)
      if(pct === 0) {
          ratioEl.innerText = ratioEl.dataset.original;
          ratioEl.style.color = '';
          document.getElementById('sim_os_' + type).innerText = "Geser Slider 👉";
          document.getElementById('sim_pct_' + type).innerText = "0%";
          document.getElementById('sim_pct_' + type).classList.replace('bg-emerald-500', 'bg-white/10');
          document.getElementById('sim_pct_' + type).classList.replace('bg-red-500', 'bg-white/10');
          if (diffBadge) diffBadge.innerHTML = '';
          if (typeof updateSimStats === 'function') updateSimStats(ratioIdSuffix);
          return;
      }

      // 3. Kalkulasi Matematis (Proyeksi OS & Selisih)
      const newOS = baseOS + (baseOS * (pct / 100));
      const diffOS = newOS - baseOS; 
      let newRatio = 0;
      if(newOS > 0) newRatio = (baseNPL / newOS) * 100;

      // 4. Update UI Angka Persentase & Proyeksi OS
      const badge = document.getElementById('sim_pct_' + type);
      badge.innerText = (pct > 0 ? '+' : '') + pct + '%';
      badge.className = `text-white px-3 py-1 rounded-full border border-white/10 shadow-inner ${pct > 0 ? 'bg-emerald-500' : 'bg-red-500'}`;
      
      const formatRupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
      document.getElementById('sim_os_' + type).innerText = formatRupiah.format(newOS);
      ratioEl.innerText = newRatio.toFixed(2) + '%';
      
      // 5. Update UI Selisih Penambahan / Pengurangan
      if (diffBadge) {
          if (diffOS > 0) {
              diffBadge.innerHTML = `<span class="text-emerald-300">Ekspansi OS: +${formatRupiah.format(Math.abs(diffOS))}</span>`;
          } else {
              diffBadge.innerHTML = `<span class="text-red-300">Run-off OS: -${formatRupiah.format(Math.abs(diffOS))}</span>`;
          }
      }
      
      // 6. Efek Warna NPL Ratio Berubah
      const baseRatio = (baseNPL / baseOS) * 100;
      if (newRatio > baseRatio) {
          ratioEl.style.color = '#fda4af'; // Memburuk (Merah Muda)
      } else if (newRatio < baseRatio) {
          ratioEl.style.color = '#86efac'; // Membaik (Hijau Muda)
      }
      if (typeof updateSimStats === 'function') updateSimStats(ratioIdSuffix);
  }


// =================================================================
// ================================================================
// PORTFOLIO DRILL-DOWN CENTER — NPL INTELLIGENCE
// Semua KPI membuka daftar debitur sesuai kategori, lengkap sektor ekonomi.
// ================================================================
window.openPortfolioDrilldown = function(modeKey) {
  const modal=document.getElementById('modalSector');
  const title=document.getElementById('modalSectorTitle');
  const eyebrow=document.getElementById('modalSectorEyebrow');
  if(!modal||!title)return;

  const all=(window.app&&app.state&&app.state.data&&Array.isArray(app.state.data.all_list))
    ? app.state.data.all_list : (Array.isArray(window.allCreditData)?window.allCreditData:[]);
  const defs={
    all:{title:'SELURUH PORTOFOLIO',label:'Seluruh fasilitas aktif',test:r=>true},
    all_npl:{title:'NPL TOTAL',label:'Kolektibilitas 3–5',test:r=>Number(r.kol)>=3},
    all_kkr:{title:'KKR TOTAL',label:'Kolektibilitas 2–5',test:r=>Number(r.kol)>=2&&Number(r.kol)<=5},
    prod:{title:'PRODUKTIF',label:'Seluruh fasilitas produktif',test:r=>(r.tags||[]).includes('Prod')},
    prod_npl:{title:'NPL PRODUKTIF',label:'Produktif · KOL 3–5',test:r=>(r.tags||[]).includes('Prod')&&Number(r.kol)>=3},
    prod_kkr:{title:'KKR PRODUKTIF',label:'Produktif · KOL 2–5',test:r=>(r.tags||[]).includes('Prod')&&Number(r.kol)>=2&&Number(r.kol)<=5},
    kons:{title:'KONSUMTIF',label:'Seluruh fasilitas konsumtif',test:r=>(r.tags||[]).includes('Kons')},
    kons_npl:{title:'NPL KONSUMTIF',label:'Konsumtif · KOL 3–5',test:r=>(r.tags||[]).includes('Kons')&&Number(r.kol)>=3},
    kons_kkr:{title:'KKR KONSUMTIF',label:'Konsumtif · KOL 2–5',test:r=>(r.tags||[]).includes('Kons')&&Number(r.kol)>=2&&Number(r.kol)<=5},
    kur_mikro:{title:'KUR MIKRO',label:'KUR Mikro · seluruh KOL',test:r=>(r.tags||[]).includes('KUR_MIKRO')},
    kur_kecil:{title:'KUR KECIL',label:'KUR Kecil · seluruh KOL',test:r=>(r.tags||[]).includes('KUR_KECIL')},
    kur_npl:{title:'NPL KUR',label:'KUR · KOL 3–5',test:r=>(r.tags||[]).includes('KUR')&&Number(r.kol)>=3},
    kur_kkr:{title:'KKR KUR',label:'KUR · KOL 2–5',test:r=>(r.tags||[]).includes('KUR')&&Number(r.kol)>=2&&Number(r.kol)<=5}
  };
  const def=typeof modeKey==='object'&&modeKey?modeKey:(defs[modeKey]||defs.all);
  const base=all.filter(r=>{
    if(def.test&&!def.test(r))return false;
    if(def.sector&&String(r.sektor||'').trim().toUpperCase()!==String(def.sector).trim().toUpperCase())return false;
    return true;
  }).map(r=>Object.assign({},r));

  window.appState=window.appState||{};
  window.appState.drillMode=def;
  window.appState.drillBaseData=base;
  window.appState.currentSectorData=base.slice();
  window.appState.sectorSort={key:'os',asc:false};
  window.appState.drillPage=1;

  title.textContent=def.title||'RINCIAN DEBITUR';
  if(eyebrow)eyebrow.textContent=def.sector?'Sektor Ekonomi':(def.label||'Rincian Portofolio');

  const search=document.getElementById('drillSearch');
  const kol=document.getElementById('drillKolFilter');
  const sector=document.getElementById('drillSectorFilter');
  if(search)search.value='';
  if(kol)kol.value='';
  if(sector){
    const sectors=Array.from(new Set(base.map(r=>String(r.sektor||'LAINNYA').trim()).filter(Boolean))).sort((a,b)=>a.localeCompare(b,'id'));
    sector.innerHTML='<option value="">Semua sektor ekonomi</option>'+sectors.map(s=>'<option value="'+window.escapeDrillHtml_(s)+'">'+window.escapeDrillHtml_(s)+'</option>').join('');
    sector.value=def.sector||'';
  }
  window.applyPortfolioDrilldownFilters();
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden','false');
};

window.escapeDrillHtml_=function(value){
  return String(value==null?'':value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
};

window.openSectorModal=function(sectorName){
  return window.openPortfolioDrilldown({
    title:String(sectorName||'SEKTOR').toUpperCase(),
    label:'Debitur pada sektor ekonomi',
    sector:String(sectorName||'').trim(),
    test:r=>true
  });
};

window.resetPortfolioDrilldownFilters=function(){
  const s=document.getElementById('drillSearch'),k=document.getElementById('drillKolFilter'),e=document.getElementById('drillSectorFilter');
  if(s)s.value='';
  if(k)k.value='';
  if(e)e.value=window.appState&&window.appState.drillMode&&window.appState.drillMode.sector||'';
  window.applyPortfolioDrilldownFilters();
};

window.applyPortfolioDrilldownFilters=function(){
  if(!window.appState)return;
  const base=window.appState.drillBaseData||[];
  const q=(document.getElementById('drillSearch')?.value||'').trim().toLowerCase();
  const sector=document.getElementById('drillSectorFilter')?.value||'';
  const kol=document.getElementById('drillKolFilter')?.value||'';
  const data=base.filter(r=>{
    if(sector&&String(r.sektor||'').trim()!==sector)return false;
    const rKol=parseInt(r.kol)||1;if(kol==='KKR'){if(rKol<2||rKol>5)return false;}else if(kol==='NPL'){if(rKol<3||rKol>5)return false;}else if(kol&&String(rKol)!==kol)return false;
    if(q){
      const hay=[r.nama,r.loan,r.pk,r.br,r.sektor,r.gol].join(' ').toLowerCase();
      if(!hay.includes(q))return false;
    }
    return true;
  });
  window.appState.currentSectorData=data;
  window.appState.drillPage=1;
  if(window.dakModalSuite&&window.dakModalSuite.syncDrillKpiState) window.dakModalSuite.syncDrillKpiState(kol);
  if(window.dakModalSuite&&window.dakModalSuite.sortCurrentDrillData) window.dakModalSuite.sortCurrentDrillData();
  window.updatePortfolioDrilldownSummary_(window.appState.currentSectorData);
  window.renderPortfolioDrilldownPage_();
};

window.updatePortfolioDrilldownSummary_=function(data){
  const fmt=v=>'Rp '+new Intl.NumberFormat('id-ID',{maximumFractionDigits:0}).format(v||0);
  let os=0,kkr=0,npl=0;const bySector={};
  data.forEach(r=>{
    const v=Number(r.os)||0,k=Number(r.kol)||1,s=String(r.sektor||'LAINNYA');
    os+=v;if(k>=2&&k<=5)kkr+=v;if(k>=3&&k<=5)npl+=v;
    bySector[s]=(bySector[s]||0)+v;
  });
  const put=(id,v)=>{const e=document.getElementById(id);if(e)e.textContent=v;};
  const fmtMob=v=>{const a=Math.abs(v||0);if(a>=1e12)return 'Rp '+(v/1e12).toFixed(2).replace('.',',')+' T';if(a>=1e9)return 'Rp '+(v/1e9).toFixed(2).replace('.',',')+' M';if(a>=1e6)return 'Rp '+(v/1e6).toFixed(1).replace('.',',')+' Jt';return fmt(v);};
  const putAmt=(id,val)=>{const e=document.getElementById(id);if(e){e.textContent=(window.innerWidth<640?fmtMob(val):fmt(val));e.title=fmt(val);}};
  putAmt('sec-sum-os',os);putAmt('sec-sum-kkr',kkr);putAmt('sec-sum-npl',npl);
  put('drillResultCount',data.length.toLocaleString('id-ID')+' debitur');
  put('drillResultScope',(window.appState.drillMode&&window.appState.drillMode.label)||'Hasil pencarian');
  const chips=document.getElementById('drillSectorSummary');
  if(chips){
    const top=Object.entries(bySector).sort((a,b)=>b[1]-a[1]).slice(0,4);
    chips.innerHTML=top.map(([s,v])=>`<button type="button" onclick="window.setPortfolioSectorFilter('${encodeURIComponent(s)}')" class="px-2 py-1 rounded-full bg-violet-50 dark:bg-violet-900/30 text-violet-700 dark:text-violet-300 font-bold">${window.escapeDrillHtml_(s)} · ${fmt(v)}</button>`).join('');
  }
};

window.setPortfolioSectorFilter=function(encoded){
  const select=document.getElementById('drillSectorFilter');
  if(select){select.value=decodeURIComponent(encoded||'');window.applyPortfolioDrilldownFilters();}
};

window.changePortfolioDrilldownPage=function(delta){
  if(!window.appState)return;
  const data=window.appState.currentSectorData||[];
  const pages=Math.max(1,Math.ceil(data.length/40));
  window.appState.drillPage=Math.max(1,Math.min(pages,(window.appState.drillPage||1)+delta));
  window.renderPortfolioDrilldownPage_();
};

window.renderPortfolioDrilldownPage_=function(){
  const data=window.appState&&window.appState.currentSectorData||[];
  const page=window.appState.drillPage||1,perPage=40,pages=Math.max(1,Math.ceil(data.length/perPage));
  const pageData=data.slice((page-1)*perPage,page*perPage);
  window.renderSectorRows(pageData);
  const info=document.getElementById('drillPageInfo');
  if(info)info.textContent='Halaman '+page+' / '+pages+' · '+data.length.toLocaleString('id-ID')+' debitur';
};

window.sortSector=function(key,isInit=false){
  if(!window.appState||!window.appState.currentSectorData)return;
  const state=window.appState.sectorSort||{key:'os',asc:false};
  if(!isInit){
    if(state.key===key)state.asc=!state.asc;
    else{state.key=key;state.asc=false;}
  }
  window.appState.sectorSort=state;
  const data=window.appState.currentSectorData;
  data.sort((a,b)=>{
    let result=0;
    if(key==='os')result=(Number(a.os)||0)-(Number(b.os)||0);
    else if(key==='kol')result=(Number(a.kol)||1)-(Number(b.kol)||1);
    else result=String(a.nama||'').localeCompare(String(b.nama||''),'id');
    return state.asc?result:-result;
  });
  window.appState.drillPage=1;
  window.renderPortfolioDrilldownPage_();
};

window.renderSectorRows=function(data){
  const tbody=document.getElementById('modalSectorContent');
  if(!tbody)return;
  const esc=window.escapeDrillHtml_;
  const fmt=v=>'Rp '+new Intl.NumberFormat('id-ID',{maximumFractionDigits:0}).format(Number(v)||0);
  if(!data.length){
    tbody.innerHTML='<tr><td colspan="6" class="p-12 text-center text-slate-400 font-bold text-xs"><i class="fas fa-folder-open text-3xl mb-3 block opacity-50"></i>Tidak ada debitur sesuai filter</td></tr>';
    return;
  }
  tbody.innerHTML=data.map((r,i)=>{
    const kol=parseInt(r.kol)||1,loan=String(r.loan||r.pk||'-'),safeLoan=encodeURIComponent(loan);
    let color='bg-emerald-100 text-emerald-700 border-emerald-200';
    if(kol===5)color='bg-red-500 text-white border-red-600';
    else if(kol===4)color='bg-rose-100 text-rose-700 border-rose-200';
    else if(kol===3)color='bg-orange-100 text-orange-700 border-orange-200';
    else if(kol===2)color='bg-amber-100 text-amber-700 border-amber-200';
    return `<tr class="hover:bg-violet-50/70 dark:hover:bg-slate-800/60 transition-colors group cursor-pointer border-b border-slate-100/50 dark:border-slate-800/50" onclick="if(window.app&&window.app.fetchDetail)window.app.fetchDetail(decodeURIComponent('${safeLoan}'))">
      <td data-label="Debitur" class="p-2.5 md:p-3"><div class="font-black text-xs text-slate-800 dark:text-white truncate max-w-[210px] md:max-w-[240px]">${esc(r.nama||'Tanpa Nama')}</div><div class="text-[10px] font-bold text-slate-400 font-mono mt-0.5">${esc(loan)}</div></td>
      <td data-label="Unit" class="p-2.5 md:p-3 text-center hidden md:table-cell"><span class="text-[10px] font-bold text-slate-500 uppercase bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md">${esc(r.br||'-')}</span></td>
      <td data-label="Sektor" class="p-2.5 md:p-3 hidden sm:table-cell"><span class="text-[10px] font-bold text-violet-700 dark:text-violet-300 whitespace-normal">${esc(r.sektor||'LAINNYA')}</span></td>
      <td data-label="KOL" class="p-2.5 md:p-3 text-center"><span class="px-2 py-0.5 text-[10px] font-black rounded border ${color}">KOL ${kol}</span></td>
      <td data-label="Plafon" class="p-2.5 md:p-3 text-right hidden lg:table-cell font-mono text-[10px]">${fmt(r.plafond)}</td>
      <td data-label="Baki Debet" class="p-2.5 md:p-3 text-right font-mono font-black text-slate-700 dark:text-slate-200 text-[10px] md:text-xs">${fmt(r.os)}</td>
    </tr>`;
  }).join('');
};

// Backward-compatible alias used by the older sector chart.
window.renderSectorRows = window.renderSectorRows;

// --- FUNGSI MODAL KOMPARASI CABANG (SUPER BENTO COMPACT) ---
function openBranchModal() {
    let stats = null;
    if (typeof s !== 'undefined' && s.branch_perf) stats = s.branch_perf;
    else if (typeof app !== 'undefined' && app.state && app.state.branch_perf) stats = app.state.branch_perf;

    if(!stats || Object.keys(stats).length === 0) {
        dakToastAlert("Data komparasi unit belum tersedia. Pastikan sinkronisasi data berhasil.");
        return;
    }

    const container = document.getElementById('list-modal-branch');
    if (!container) return;
    
    let html = '';
    const fmtIDR = v => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v || 0);
    
    // Format Singkat (Miliar / Juta) untuk badge selisih
    const fmtShort = (v) => {
        if(v === 0) return '0';
        let abs = Math.abs(v);
        if(abs >= 1e9) return (abs/1e9).toFixed(2).replace(/\.00$/, '') + 'M';
        if(abs >= 1e6) return (abs/1e6).toFixed(0) + 'Jt';
        return new Intl.NumberFormat('id-ID').format(abs);
    };

    // Helper Badge Selisih
    const getDiff = (now, prev, isBadIfUp = false, isRupiah = true) => {
        let diff = now - (prev || 0);
        let pct = prev ? (diff / prev * 100).toFixed(1) : (now > 0 ? 100 : 0);
        if(diff === 0) return `<span class="inline-block px-1.5 py-0.5 rounded border border-transparent bg-slate-100/50 dark:bg-slate-700/50 text-slate-400 text-[10px] md:text-[10px] font-black shadow-sm">Tetap</span>`;
        
        let sign = diff > 0 ? '+' : '';
        let arrow = diff > 0 ? '▲' : '▼';
        let isBad = isBadIfUp ? diff > 0 : diff < 0;
        let color = isBad ? 'text-rose-600 bg-rose-100/60 border-rose-200 dark:bg-rose-900/30 dark:border-rose-800/50' : 'text-emerald-600 bg-emerald-100/60 border-emerald-200 dark:bg-emerald-900/30 dark:border-emerald-800/50';
        let valStr = isRupiah ? 'Rp ' + fmtShort(diff) : fmtShort(diff);
        
        return `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border shadow-sm text-[10px] md:text-[10px] font-black ${color}">
                    <span>${arrow}</span> <span>${sign}${valStr} (${sign}${pct}%)</span>
                </span>`;
    };

    // Urutkan dari Eksposur paling besar
    const sortedBranches = Object.keys(stats).sort((a,b) => (stats[b].os || 0) - (stats[a].os || 0));
    
    let globalOs = 0;
    Object.values(stats).forEach(v => globalOs += (v.os || 0));

    sortedBranches.forEach((br, i) => {
        const d = stats[br];
        const pNpl = d.os > 0 ? (d.npl / d.os * 100).toFixed(2) : 0;
        const pKkr = d.os > 0 ? (d.kkr / d.os * 100).toFixed(2) : 0;
        const pPort = globalOs > 0 ? (d.os / globalOs * 100).toFixed(1) : 0;

        // Tarik Data Diff
        let noaDiff = getDiff(d.noa, d.prev_noa, false, false);
        let osDiff = getDiff(d.os, d.prev_os, false, true);
        let prodDiff = getDiff(d.prod, d.prev_prod, false, true);
        let konsDiff = getDiff(d.kons, d.prev_kons, false, true);
        let kurDiff = getDiff(d.kur, d.prev_kur, false, true);
        let kkrDiff = getDiff(d.kkr, d.prev_kkr, true, true);
        let nplDiff = getDiff(d.npl, d.prev_npl, true, true);

        let badgeNPL = pNpl > 5 ? 'bg-red-500 text-white shadow-sm border-transparent animate-pulse' : (pNpl > 0 ? 'bg-orange-100 text-orange-700 border-orange-200' : 'bg-emerald-100 text-emerald-700 border-emerald-200');

        html += `
        <div class="bg-white/90 dark:bg-slate-800/90 rounded-[1.5rem] p-4 shadow-sm border border-slate-200 dark:border-slate-700 hover:shadow-md hover:border-purple-300 transition-all animate-pop-in flex flex-col gap-3" style="animation-delay: ${i * 40}ms; animation-fill-mode: forwards;">
            
            <!-- ROW 1: Header Cabang & OS -->
            <div class="flex justify-between items-start border-b border-dashed border-slate-200 dark:border-slate-700 pb-3">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-900/30 text-purple-600 flex items-center justify-center font-black shadow-inner border border-purple-200 dark:border-purple-800/50 shrink-0">
                        <i class="fas fa-building text-sm"></i>
                    </div>
                    <div class="min-w-0">
                        <div class="font-black text-sm text-slate-800 dark:text-white uppercase tracking-tight truncate">${br}</div>
                        <div class="text-[10px] font-bold text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap">
                            <span class="flex items-center gap-1"><i class="fas fa-users text-blue-400"></i> ${d.noa || 0} NOA ${noaDiff}</span>
                            <span class="opacity-50">|</span>
                            <span>Porsi: ${pPort}%</span>
                        </div>
                    </div>
                </div>
                <div class="text-right shrink-0 ml-2">
                    <div class="font-mono font-black text-blue-600 dark:text-blue-400 text-[13px] md:text-sm leading-tight">${fmtIDR(d.os)}</div>
                    <div class="mt-1">${osDiff}</div>
                </div>
            </div>

            <!-- ROW 2: Segmen Kredit (Prod, Kons, KUR) -->
            <div class="grid grid-cols-3 gap-2">
                <div class="bg-slate-50 dark:bg-slate-900/40 p-2 rounded-xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center text-center shadow-inner">
                    <span class="text-[10px] font-black text-teal-600 uppercase tracking-widest mb-1">Produktif</span>
                    <span class="font-mono font-black text-slate-700 dark:text-slate-200 text-[10px] mb-1">${fmtIDR(d.prod)}</span>
                    ${prodDiff}
                </div>
                <div class="bg-slate-50 dark:bg-slate-900/40 p-2 rounded-xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center text-center shadow-inner">
                    <span class="text-[10px] font-black text-indigo-600 uppercase tracking-widest mb-1">Konsumtif</span>
                    <span class="font-mono font-black text-slate-700 dark:text-slate-200 text-[10px] mb-1">${fmtIDR(d.kons)}</span>
                    ${konsDiff}
                </div>
                <div class="bg-slate-50 dark:bg-slate-900/40 p-2 rounded-xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center text-center shadow-inner">
                    <span class="text-[10px] font-black text-emerald-600 uppercase tracking-widest mb-1">KUR</span>
                    <span class="font-mono font-black text-slate-700 dark:text-slate-200 text-[10px] mb-1">${fmtIDR(d.kur)}</span>
                    ${kurDiff}
                </div>
            </div>

            <!-- ROW 3: Mutasi & Risiko -->
            <div class="grid grid-cols-2 gap-3 mt-1">
                <!-- Col 1: Mutasi Cair Lunas -->
                <div class="flex flex-col gap-2">
                    <div class="flex-1 bg-emerald-50 dark:bg-emerald-900/10 p-2 rounded-lg border border-emerald-100 dark:border-emerald-800/50 flex justify-between items-center">
                        <span class="text-[10px] font-black text-emerald-700 dark:text-emerald-400 uppercase flex items-center gap-1"><i class="fas fa-plus-circle"></i> Cair</span>
                        <div class="text-right">
                            <div class="font-mono font-black text-emerald-700 dark:text-emerald-400 text-[10px]">+${fmtIDR(d.cair_os || 0)}</div>
                            <div class="text-[10px] font-bold text-emerald-600 mt-0.5">${d.cair_noa || 0} Rek</div>
                        </div>
                    </div>
                    <div class="flex-1 bg-rose-50 dark:bg-rose-900/10 p-2 rounded-lg border border-rose-100 dark:border-rose-800/50 flex justify-between items-center">
                        <span class="text-[10px] font-black text-rose-700 dark:text-rose-400 uppercase flex items-center gap-1"><i class="fas fa-check-double"></i> Lunas</span>
                        <div class="text-right">
                            <div class="font-mono font-black text-rose-700 dark:text-rose-400 text-[10px]">-${fmtIDR(d.lunas_os || 0)}</div>
                            <div class="text-[10px] font-bold text-rose-600 mt-0.5">${d.lunas_noa || 0} Rek</div>
                        </div>
                    </div>
                </div>

                <!-- Col 2: Kinerja NPL KKR -->
                <div class="flex flex-col gap-2">
                    <div class="bg-orange-50/50 dark:bg-orange-900/20 p-2 rounded-lg border border-orange-100 dark:border-orange-800/40 flex flex-col justify-center relative overflow-hidden">
                        <div class="flex justify-between items-center mb-1">
                            <span class="text-[10px] font-black text-orange-600 uppercase tracking-widest">KKR (2-5)</span>
                            <span class="text-[10px] font-bold text-orange-700 bg-orange-100 dark:bg-orange-900/60 border border-orange-200 dark:border-orange-800 px-1 py-0.5 rounded shadow-sm">${pKkr}%</span>
                        </div>
                        <div class="font-mono font-black text-orange-600 dark:text-orange-400 text-[10px] mb-1">${fmtIDR(d.kkr)}</div>
                        <div>${kkrDiff}</div>
                    </div>
                    <div class="bg-red-50/50 dark:bg-red-900/20 p-2 rounded-lg border border-red-100 dark:border-red-800/40 flex flex-col justify-center relative overflow-hidden">
                        <div class="flex justify-between items-center mb-1">
                            <span class="text-[10px] font-black text-red-600 uppercase tracking-widest">NPL (3-5)</span>
                            <span class="text-[10px] font-bold border px-1 py-0.5 rounded ${badgeNPL}">${pNpl}%</span>
                        </div>
                        <div class="font-mono font-black text-red-600 dark:text-red-400 text-[10px] mb-1">${fmtIDR(d.npl)}</div>
                        <div>${nplDiff}</div>
                    </div>
                </div>
            </div>

        </div>
        `;
    });

    window.__dakBranchStatsCache = stats;
    if (window.dakModalSuite && typeof window.dakModalSuite.renderBranchView === 'function') { window.dakModalSuite.renderBranchView(); } else { container.innerHTML = html; }

    // Animate Modal Entry
    const modal = document.getElementById('modal-branch');
    const backdrop = document.getElementById('modal-branch-backdrop');
    const content = document.getElementById('modal-branch-content');

    if(modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
        modal.style.display = 'flex'; 

        if (navigator.vibrate) navigator.vibrate(10);

        requestAnimationFrame(() => {
            if(backdrop) backdrop.classList.remove('opacity-0');
            if(content) content.classList.remove('translate-y-full'); 
        });
    }
}

function closeBranchModal() {
    const modal = document.getElementById('modal-branch');
    const backdrop = document.getElementById('modal-branch-backdrop');
    const content = document.getElementById('modal-branch-content');

    if(!modal || modal.classList.contains('hidden')) return;

    backdrop.classList.add('opacity-0');
    content.style.transform = ''; 
    content.classList.add('translate-y-full'); 
    
    setTimeout(() => {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
        modal.style.display = '';
    }, 300);
}

// --- FISIKA BOTTOM SHEET (SWIPE TO DISMISS & RUBBER BAND) ---
// Note: Kode ini menyatukan logika drag agar bisa dipakai banyak modal
function attachPhysicsToModal(handleId, contentId, closeFunc) {
    const handle = document.getElementById(handleId);
    const content = document.getElementById(contentId);
    if(!handle || !content) return;

    let startY = 0; let currentY = 0; let isDragging = false;

    handle.addEventListener('touchstart', (e) => {
        startY = e.touches[0].clientY;
        isDragging = true;
        content.style.transition = 'none'; 
    }, { passive: true });

    handle.addEventListener('touchmove', (e) => {
        if (!isDragging) return;
        currentY = e.touches[0].clientY;
        const deltaY = currentY - startY;
        
        if (deltaY > 0) {
            content.style.transform = `translateY(${deltaY}px)`;
        } else {
            // UX Magic: Rubber Band effect jika ditarik ke atas (terasa mentok)
            content.style.transform = `translateY(${deltaY * 0.15}px)`; 
        }
    }, { passive: false });

    handle.addEventListener('touchend', (e) => {
        if (!isDragging) return;
        isDragging = false;
        
        content.style.transition = 'transform 0.3s cubic-bezier(0.25, 1, 0.5, 1)';
        const deltaY = currentY - startY;
        
        if (deltaY > 100) {
            if (navigator.vibrate) navigator.vibrate(30); 
            closeFunc(); // Tutup modal jika ditarik cukup jauh ke bawah
        } else {
            content.style.transform = 'translateY(0)'; // Membal ke posisi semula
        }
    });
}

function initBottomSheetPhysics() {
    attachPhysicsToModal('modal-sector-handle', 'modal-sector-content', closeSectorModal);
    attachPhysicsToModal('modal-branch-handle', 'modal-branch-content', closeBranchModal);
}

// --- FUNGSI EKSPOR WA: KOMPARASI CABANG (LENGKAP & SIAP FORWARD) ---
function exportBranchWA() {
    const stats = app.state.branch_perf;
    if (!stats || Object.keys(stats).length === 0) return dakToastAlert("Data komparasi tidak tersedia.");
    
    const fmt = v => new Intl.NumberFormat('id-ID').format(v || 0);
    const dateStr = document.getElementById('headerDate') ? document.getElementById('headerDate').innerText : new Date().toLocaleDateString('id-ID');
    
    let msg = `*📊 EXECUTIVE SUMMARY KINERJA UNIT*\n_Posisi Data: ${dateStr}_\n\n`;

    const sortedBranches = Object.keys(stats).sort((a,b) => (stats[b].os || 0) - (stats[a].os || 0));
    
    sortedBranches.forEach((br, i) => {
        const d = stats[br];
        
        // Helper Perhitungan Selisih
        const calcDiff = (now, prev) => {
            let diff = (now || 0) - (prev || 0);
            let pct = prev ? (diff / prev * 100).toFixed(2) : ((now || 0) > 0 ? 100 : 0);
            let sign = diff >= 0 ? '+' : '';
            return { diff, pct, sign };
        };

        let os = calcDiff(d.os, d.prev_os);
        let noa = calcDiff(d.noa, d.prev_noa);
        let npl = calcDiff(d.npl, d.prev_npl);
        let kkr = calcDiff(d.kkr, d.prev_kkr);

        let nplRatio = d.os > 0 ? (d.npl / d.os * 100).toFixed(2) : 0;
        let kkrRatio = d.os > 0 ? (d.kkr / d.os * 100).toFixed(2) : 0;

        // Emoji indikator (Naik Hijau untuk OS, Turun Hijau untuk NPL)
        let iconOs = os.diff >= 0 ? '🟢' : '🔴';
        let iconNpl = npl.diff <= 0 ? '🟢' : '🔴';
        let iconKkr = kkr.diff <= 0 ? '🟢' : '🔴';

        msg += `*${i+1}. ${br}*\n`;
        msg += `📈 *Baki Debet:* Rp ${fmt(d.os)}\n`;
        msg += `      _Selisih: ${iconOs} ${os.sign}Rp ${fmt(Math.abs(os.diff))} (${os.sign}${os.pct}%)_\n`;
        
        msg += `👥 *Debitur:* ${fmt(d.noa)} NOA\n`;
        msg += `      _Selisih: ${noa.sign}${fmt(Math.abs(noa.diff))} NOA (${noa.sign}${noa.pct}%)_\n`;
        
        msg += `⚠️ *NPL (3-5):* Rp ${fmt(d.npl)} (${nplRatio}%)\n`;
        msg += `      _Selisih: ${iconNpl} ${npl.sign}Rp ${fmt(Math.abs(npl.diff))} (${npl.sign}${npl.pct}%)_\n`;
        
        msg += `👀 *KKR (2-5):* Rp ${fmt(d.kkr)} (${kkrRatio}%)\n`;
        msg += `      _Selisih: ${iconKkr} ${kkr.sign}Rp ${fmt(Math.abs(kkr.diff))} (${kkr.sign}${kkr.pct}%)_\n`;
        
        msg += `💸 *Pencairan:* Rp ${fmt(d.cair_os)} (${d.cair_noa} Rek)\n`;
        msg += `💳 *Pelunasan:* Rp ${fmt(d.lunas_os)} (${d.lunas_noa} Rek)\n`;
        msg += `➖➖➖➖➖➖➖➖➖➖\n`;
    });

    msg += `\n_🤖 Dokumen otomatis dihasilkan oleh DaKOPen_`;
    
    // Buka aplikasi WhatsApp (Universal link agar langsung masuk ke App di HP/Web)
    const waUrl = 'https://api.whatsapp.com/send?text=' + encodeURIComponent(msg);
    window.open(waUrl, '_blank');
}

// --- FUNGSI EKSPOR PDF: KOMPARASI CABANG (ANTI BLANK PUTIH) ---
function exportBranchPDF() {
    const stats = app.state.branch_perf;
    if (!stats || Object.keys(stats).length === 0) return dakToastAlert("Data komparasi tidak tersedia.");
    
    // Tampilkan loading screen
    if (document.getElementById('loader')) document.getElementById('loader').style.display = 'flex';

    const fmtIDR = v => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v || 0);
    const dateStr = document.getElementById('headerDate') ? document.getElementById('headerDate').innerText : new Date().toLocaleDateString('id-ID');

    // KUNCI PERBAIKAN: Buat HTML langsung dalam bentuk String. 
    // html2pdf akan merender string ini di mesin virtualnya, sehingga tidak ada error blank karena div off-screen.
    let htmlString = `
    <div style="padding: 10mm; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; background-color: #ffffff; color: #0f172a;">
        <div style="border-bottom: 3px solid #1e3a8a; padding-bottom: 15px; margin-bottom: 25px; display: flex; justify-content: space-between; align-items: flex-end;">
            <div>
                <h1 style="color: #1e3a8a; font-size: 22pt; font-weight: 900; margin: 0; text-transform: uppercase; letter-spacing: -0.5px;">Komparasi Kinerja Unit Kerja</h1>
                <p style="color: #64748b; font-size: 10pt; font-weight: bold; margin: 4px 0 0 0; text-transform: uppercase; letter-spacing: 1px;">Growth, Mutasi, & Risiko</p>
            </div>
            <div style="text-align: right;">
                <p style="background-color: #1e293b; color: #ffffff; padding: 4px 10px; border-radius: 4px; font-size: 9pt; font-weight: bold; margin: 0 0 6px 0; display: inline-block;">POSISI: ${dateStr}</p>
                <p style="color: #94a3b8; font-size: 8pt; margin: 0;">DaKOPen - Dicetak ${new Date().toLocaleDateString('id-ID')}</p>
            </div>
        </div>

        <table style="width: 100%; border-collapse: collapse; font-size: 8pt;">
            <thead>
                <tr style="background-color: #1e293b; color: #ffffff; text-transform: uppercase;">
                    <th style="padding: 10px; text-align: center; border: 1px solid #cbd5e1;">#</th>
                    <th style="padding: 10px; text-align: left; border: 1px solid #cbd5e1;">Unit Kerja</th>
                    <th style="padding: 10px; text-align: right; border: 1px solid #cbd5e1;">Outstanding (OS)</th>
                    <th style="padding: 10px; text-align: right; border: 1px solid #cbd5e1;">Cair (Inflow)</th>
                    <th style="padding: 10px; text-align: right; border: 1px solid #cbd5e1;">Lunas (Outflow)</th>
                    <th style="padding: 10px; text-align: right; border: 1px solid #cbd5e1;">KKR (Kol 2-5)</th>
                    <th style="padding: 10px; text-align: right; border: 1px solid #cbd5e1;">NPL (Kol 3-5)</th>
                </tr>
            </thead>
            <tbody>
    `;

    const sortedBranches = Object.keys(stats).sort((a,b) => (stats[b].os || 0) - (stats[a].os || 0));

    sortedBranches.forEach((br, i) => {
        const d = stats[br];
        
        // Helper Perhitungan untuk PDF
        const calc = (now, prev) => {
            let diff = (now || 0) - (prev || 0);
            let pct = prev ? (diff / prev * 100).toFixed(1) : ((now || 0) > 0 ? 100 : 0);
            let sign = diff >= 0 ? '+' : '';
            return { diff, pct, sign };
        };

        let os = calc(d.os, d.prev_os);
        let npl = calc(d.npl, d.prev_npl);
        let kkr = calc(d.kkr, d.prev_kkr);

        let nplPct = d.os > 0 ? (d.npl / d.os * 100).toFixed(2) : 0;
        let kkrPct = d.os > 0 ? (d.kkr / d.os * 100).toFixed(2) : 0;
        
        let bgRow = i % 2 === 0 ? '#ffffff' : '#f8fafc';

        // Penentuan Warna (Naik hijau untuk OS, Naik Merah untuk NPL)
        let colorOs = os.diff >= 0 ? '#15803d' : '#e11d48';
        let colorNpl = npl.diff > 0 ? '#e11d48' : '#15803d';
        let colorKkr = kkr.diff > 0 ? '#e11d48' : '#15803d';

        htmlString += `
        <tr style="background-color: ${bgRow};">
            <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: center; color: #64748b;">${i+1}</td>
            <td style="padding: 10px; border: 1px solid #cbd5e1; font-weight: bold; color: #0f172a;">
                ${br}<br><span style="font-size:7pt; font-weight:normal; color:#64748b;">${d.noa} NOA</span>
            </td>
            <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: right; font-family: monospace;">
                <div style="font-weight: bold; font-size: 10pt;">${fmtIDR(d.os)}</div>
                <div style="font-size: 7.5pt; color: ${colorOs}; margin-top: 2px;">${os.sign}${fmtIDR(Math.abs(os.diff))} (${os.sign}${os.pct}%)</div>
            </td>
            <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: right; font-family: monospace;">
                <div style="font-weight: bold; color: #047857;">+${fmtIDR(d.cair_os)}</div>
                <div style="font-size: 7pt; color: #64748b; margin-top: 2px;">${d.cair_noa} Rek</div>
            </td>
            <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: right; font-family: monospace;">
                <div style="font-weight: bold; color: #be123c;">-${fmtIDR(d.lunas_os)}</div>
                <div style="font-size: 7pt; color: #64748b; margin-top: 2px;">${d.lunas_noa} Rek</div>
            </td>
            <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: right; font-family: monospace;">
                <div style="font-weight: bold; color: #c2410c;">${fmtIDR(d.kkr)}</div>
                <div style="font-size: 7.5pt; margin-top: 2px;">
                    <span style="background-color: #ffedd5; padding: 2px 4px; border-radius: 3px; color: #c2410c;">${kkrPct}%</span>
                    <span style="color: ${colorKkr}; margin-left: 4px;">${kkr.sign}${fmtIDR(Math.abs(kkr.diff))}</span>
                </div>
            </td>
            <td style="padding: 10px; border: 1px solid #cbd5e1; text-align: right; font-family: monospace;">
                <div style="font-weight: bold; color: #b91c1c;">${fmtIDR(d.npl)}</div>
                <div style="font-size: 7.5pt; margin-top: 2px;">
                    <span style="background-color: #fee2e2; padding: 2px 4px; border-radius: 3px; color: #b91c1c;">${nplPct}%</span>
                    <span style="color: ${colorNpl}; margin-left: 4px;">${npl.sign}${fmtIDR(Math.abs(npl.diff))}</span>
                </div>
            </td>
        </tr>`;
    });

    htmlString += `
            </tbody>
        </table>
        <table style="width: 100%; text-align: center; margin-top: 40px; font-size: 9pt; border: none;">
            <tr>
                <td style="width: 50%; border: none;">
                    <div style="margin-bottom: 60px;">Mengetahui,<br><b>Pemimpin Cabang</b></div>
                    <div style="font-weight: bold; border-top: 1px solid #000; display: inline-block; padding-top: 2px; width: 180px;"></div>
                </td>
                <td style="width: 50%; border: none;">
                    <div style="margin-bottom: 60px;">Disiapkan Oleh,<br><b>Penyelia / Admin Kredit</b></div>
                    <div style="font-weight: bold; border-top: 1px solid #000; display: inline-block; padding-top: 2px; width: 180px;"></div>
                </td>
            </tr>
        </table>
    </div>
    `;

    // 2. Eksekusi Print menggunakan HTML2PDF (Langsung dari htmlString)
    const opt = {
        margin:       10,
        filename:     `Kinerja_Unit_${dateStr.replace(/[^a-zA-Z0-9]/g, '')}.pdf`,
        image:        { type: 'jpeg', quality: 0.98 },
        html2canvas:  { scale: 2, useCORS: true },
        jsPDF:        { unit: 'mm', format: 'a4', orientation: 'landscape' } // Landscape agar tidak desak-desakan
    };

    setTimeout(() => {
        html2pdf().set(opt).from(htmlString).save().then(() => {
            if(document.getElementById('loader')) document.getElementById('loader').style.display = 'none';
        });
    }, 500);
}

    



 
  function toggleTheme() {
    const dark = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('theme', dark ? 'dark' : 'light');
    document.querySelectorAll('#themeIcon').forEach(icon => { icon.className = `fas ${dark ? 'fa-sun' : 'fa-moon'} text-xs group-hover:rotate-12 transition-transform`; });
    document.querySelectorAll('[data-theme-toggle] i').forEach(icon => { icon.className = `fas ${dark ? 'fa-sun' : 'fa-moon'}`; });
    document.dispatchEvent(new CustomEvent('dakopen:themechange', {detail:{theme:dark?'dark':'light'}}));
  }
  function syncThemeControls() {
    const dark = document.documentElement.classList.contains('dark');
    document.querySelectorAll('#themeIcon').forEach(icon => { icon.className = `fas ${dark ? 'fa-sun' : 'fa-moon'} text-xs group-hover:rotate-12 transition-transform`; });
  }
  document.addEventListener('DOMContentLoaded', syncThemeControls);
  // --- PUBLIC API EXPORT ---
  // --- PUBLIC API EXPORT ---



 // =================================================================
// FUNGSI RENDER TABEL GLOBAL (MEMPERBAIKI ERROR renderTableRaw)
// =================================================================
window.renderTableRaw = function(tableId, rows) {
    const body = document.getElementById(tableId); 
    if(!body) return;
    
    const fmtIDR = (v) => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(v || 0);

    if(!rows || rows.length === 0) { 
        body.innerHTML = `<tr><td colspan="10" class="p-8 text-center text-[10px] font-black uppercase tracking-widest text-slate-400 bg-slate-50/50 dark:bg-slate-900/50 rounded-b-xl"><i class="fas fa-ghost text-xl mb-2 block"></i> Data Bersih / Kosong</td></tr>`; 
        return;
    }

    body.innerHTML = rows.map((r, idx) => { 
        let k = parseInt(r.kol) || 1;
        
        // Konfigurasi Warna Badge Kolektibilitas
        let bgKol = k >= 3 ? 'bg-red-100 dark:bg-red-900/40 text-red-600 border-red-200' : (k == 2 ? 'bg-orange-100 dark:bg-orange-900/40 text-orange-600 border-orange-200' : 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 border-emerald-200');
        
        // Membersihkan nama dari tanda kutip agar tidak merusak fungsi klik
        let safeNama = String(r.nama || '-').replace(/'/g, "\\'");

        return `
        <tr class="hover:bg-blue-50/50 dark:hover:bg-slate-800/80 transition-colors group cursor-pointer animate-fade-in border-b border-slate-100/50 dark:border-slate-800/50" style="animation-delay: ${Math.min(idx * 20, 400)}ms" onclick="if(window.app && window.app.fetchDetail) window.app.fetchDetail('${r.loan}')">
            
            <td data-label="Nama / Loan" class="p-2.5 md:p-3 align-middle">
                <div class="font-black text-[11px] md:text-xs text-slate-800 dark:text-white group-hover:text-blue-600 transition-colors truncate w-full md:w-auto uppercase">${window.escapeHTML ? window.escapeHTML(r.nama || '-') : (r.nama || '-')}</div>
                <div class="text-[10px] font-bold text-slate-500 mt-0.5 font-mono flex items-center gap-1"><i class="fas fa-fingerprint opacity-50 text-blue-400"></i>${r.loan}</div>
            </td>
            
            <td data-label="Unit" class="p-2.5 md:p-3 text-center align-middle hidden sm:table-cell">
                <span class="inline-block text-[10px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wide bg-slate-50 dark:bg-slate-800/80 px-2 py-0.5 rounded-md border border-slate-200/60 dark:border-slate-700">${r.br || '-'}</span>
            </td>
            
            <td data-label="Kol" class="p-2.5 md:p-3 text-center align-middle">
                <span class="inline-flex items-center justify-center w-fit px-2 py-0.5 rounded-md shadow-sm text-[10px] font-black border ${bgKol}">
                    KOL ${k}
                </span>
            </td>
            
            <td data-label="Plafond" class="p-2.5 md:p-3 text-right align-middle hidden lg:table-cell">
                <div class="text-[11px] font-bold text-slate-500 dark:text-slate-400 font-mono tracking-tight">${fmtIDR(r.plafond)}</div>
            </td>
            
            <td data-label="Baki Debet" class="p-2.5 md:p-3 text-right align-middle">
                <div class="font-mono font-black text-slate-800 dark:text-white text-xs group-hover:scale-105 group-hover:text-blue-600 transition-all origin-right tracking-tight">${fmtIDR(r.os)}</div>
            </td>
            
        </tr>`; 
    }).join('');
};
    
  return {
    state: s, 

    // 1. Core Functions
    init: init, 
    refresh: refresh, 
    
    // 2. Event Handlers
    onDateChange: function() { 
        s.filter.d = document.getElementById('selDate').value; 
        // v1580: pembanding otomatis mengikuti bulan sebelumnya dari tanggal yang dipilih
        try {
            const sc = document.getElementById('selComp');
            const ym = String(s.filter.d).slice(0, 7);
            const prev = (s.snaps || []).filter(x => String(x.date).slice(0, 7) < ym).sort((a, b) => a.date < b.date ? 1 : -1)[0];
            if (sc) { sc.value = prev ? prev.date : ''; s.filter.c = sc.value; }
        } catch (e) { console.warn('auto banding:', e); }
        loadBranches(); 
    },

    toggleTheme: toggleTheme,
    toggleNativeMenu: toggleNativeMenu,
    toggleSpecificSheet: toggleSpecificSheet,
    internalCloseAll: internalCloseAll,
    toggleSidebar: toggleSidebar,

    // FIX 1: Penutupan total overlay, laci, dan SIDEBAR KIRI HP
      closeAllSheets: function() {
          // 1. Tutup semua laci bawah (Bottom Sheets)
          document.querySelectorAll('.custom-bottom-sheet').forEach(sheet => {
              sheet.classList.remove('open');
          });
          
          // 2. Tutup Master Menu
          const menu = document.getElementById('nativeMenuSheet');
          if (menu) menu.classList.add('translate-y-full');
          
          // 3. Sembunyikan Overlay Gelap
          const overlay = document.getElementById('nativeOverlay');
          if (overlay) overlay.classList.add('hidden');
          
          const sideOverlay = document.getElementById('sidebarOverlay');
          if (sideOverlay) sideOverlay.classList.add('hidden');

          // Tutup drawer hanya pada perangkat/viewport sentuh; jangan mengubah sidebar desktop.
          const mobileNav = window.matchMedia('(max-width: 1023px), (hover: none) and (pointer: coarse)').matches;
          if (mobileNav) {
              toggleSidebar(true);
          } else {
              document.body.classList.remove('sidebar-open');
          }
      },

    // FIX 2: Perbaikan fungsi switchTab (Tutup laci SEBELUM pindah halaman)
    openUnifiedCenter: dakOpenUnifiedCenter,
    switchTab: function(id) {
        this.closeAllSheets(); // Membersihkan menu yang menumpuk

        if(id === 'npl-menu') { toggleSheet(); return; }

        document.querySelectorAll('.tab-view').forEach(e => e.classList.add('hidden')); 
        const target = document.getElementById(id);
        if(target) target.classList.remove('hidden');

        this.refresh(id);
        if (typeof dakRenderUnifiedNav === 'function') dakRenderUnifiedNav(id);
        if (typeof syncNPLCategoryNav === 'function') syncNPLCategoryNav();
    },

    // FIX 3: Fungsi pembuka Upload Modal dengan delay (Anti-Tumpuk & Z-Index Safety)
    openUploadModal: function() {
        this.closeAllSheets(); // Bersihkan laci utilitas dulu
        const sidebar = document.getElementById('sidebar');
        if (sidebar && !sidebar.classList.contains('-translate-x-full')) toggleSidebar(true);
        
        // Jeda agar laci turun sempurna, baru modal muncul di atas
        setTimeout(() => {
            const modal = document.getElementById('modalUpload');
            if(modal) {
                modal.classList.remove('hidden');
                modal.setAttribute('aria-hidden', 'false');
                // Reset input tanggal & auto-load Manajemen DB (v1607)
                const upDate = document.getElementById('upDate');
                if(upDate) upDate.value = "";
                if (typeof renderSheetManager === 'function') renderSheetManager();
                if (window.dakUploadSuite && typeof window.dakUploadSuite.onOpen === 'function') window.dakUploadSuite.onOpen();
            }
        }, 300);
    },



    // 3. Data Operations
    togSimSpecific: togSimSpecific, 
    sortKredit: sortKredit, 
    fetchDetail: fetchDetail, 
    detectDateFromFile: detectDateFromFile,
    doUpload: doUpload,
    renderSheetManager: renderSheetManager,
    updateDeleteCount: updateDeleteCount,
    executeDeleteSheets: executeDeleteSheets,
    
    // 4. Simulation & Tools
    updateStress: updateStress, 
    initStressTest: initStressTest, 
    toggleSim: toggleSim,
    setProdScope: setProdScope,
    setProdSector: setProdSector,
    setNPLCategory: setNPLCategory,
    openNPLCenter: openNPLCenter,
    
    // 5. WhatsApp Helpers
    getWA: getWA,      
    copyWA: copyWA,    
    sendWA: sendWA,    
    copyAndOpenWA: copyAndOpenWA, 
    actionWA : actionWA,
    
    // 6. Report & Print
    renderReportPage: renderReportPage, 
    printPDF: printPDF, 
    downloadPDF: downloadPDF,
    downloadNativePDF: downloadNativePDF, 
    renderReportPreview: renderReportPreview, 
    refreshReport: refreshReport, 
    
    // 7. Render Pages (View)
    renderDashboard: renderDashboard,
    renderMaturityPage: renderMaturityPage, 
    renderWriteOffPage: renderWriteOffPage, 
    renderFreshDropPage: renderFreshDropPage,
    renderMapPage: renderMapPage,
    renderJourneyPage: renderJourneyPage,
    showJourneyDetail: showJourneyDetail,
    openMitigationForm: openMitigationForm,
    closeMitigasiModal: closeMitigasiModal,
    submitMitigasi: submitMitigasi,
    exportJourneyResume: exportJourneyResume,
    generateResumeFinal: generateResumeFinal,
    addDasarText: addDasarText,
    toggleDasarCheck: toggleDasarCheck,
    addNewDasarItem: addNewDasarItem,
    removeDasarItem: removeDasarItem,
    updateStatusKomitmen: updateStatusKomitmen,
    setTemplateSolusi: setTemplateSolusi,
    searchDebtorJourney: searchDebtorJourney,
    toggleJourneyView: toggleJourneyView,
    changeCalendarMonth: changeCalendarMonth,
    showCalendarDetail: showCalendarDetail,
    openDetailFromCalendar: openDetailFromCalendar,
    printDailyReport: printDailyReport,
    saveDailyPDF: saveDailyPDF,
    openReportModal: openReportModal,
    generatePeriodicReport: generatePeriodicReport,
    savePeriodicPDF: savePeriodicPDF,
    printResumeCustom: printResumeCustom,
    formatRupiahInput: formatRupiahInput,
    editLog: editLog, 
    deleteLog: deleteLog,
    loadArchiveData: loadArchiveData,
    filterArchive: filterArchive,
    exportArchiveData: exportArchiveData,
    printSingleLabel: printSingleLabel,
    openDetailFromArchive: openDetailFromArchive,
    filterNewFiles: filterNewFiles,
    selectAllForPrint: window.selectAllForPrint,
    printSelectedLabels: window.printSelectedLabels,
    resetSyncButton: window.resetSyncButton,
    toggleSelect: window.toggleSelect,
    togglePageSelection: window.togglePageSelection,
    updatePageCheckboxState: window.updatePageCheckboxState,
    syncArchiveData: window.syncArchiveData,
    changeStatus: changeStatus,
    changePage: changePage,
    calcSim: calcSim,
    resetSimSliders: resetSimSliders,
    openSectorModal: window.openSectorModal,
    sortSector: window.sortSector,
    openBranchModal: openBranchModal,
    closeBranchModal: closeBranchModal,
    exportBranchWA: exportBranchWA,        
    exportBranchPDF: exportBranchPDF,
    handleSearchEnter: window.handleSearchEnter,
    handleCreditLiveSearch: window.handleCreditLiveSearch,
    runCreditLiveSearch: window.runCreditLiveSearch,
    clearCreditChartFilter: window.clearCreditChartFilter,
    resetSearchCredit: window.resetSearchCredit,
    sortKredit: window.sortKredit,
    closeModal: function(id) {
        if (id === 'modalDetail') detailRequestSequence++;
        const modal = document.getElementById(id);
        if (modal) {
            modal.classList.add('hidden');
            modal.setAttribute('aria-hidden', 'true');
        }
        const overlay = document.getElementById('nativeOverlay');
        if (overlay) overlay.classList.add('hidden');
    }
  };   

})(); // Tutup IIFE

// Modal UX global: Escape closes the topmost modal; clicking the backdrop closes standard dialogs.
document.addEventListener('keydown', function(event) {
    if (event.key !== 'Escape') return;
    const branch = document.getElementById('modal-branch');
    if (branch && !branch.classList.contains('hidden')) {
        if (window.app && typeof window.app.closeBranchModal === 'function') window.app.closeBranchModal();
        return;
    }
    const ids = ['modalSector', 'modalUpload', 'modalDetail'];
    const active = ids.map(id => document.getElementById(id)).find(node => node && !node.classList.contains('hidden'));
    if (active && window.app && typeof window.app.closeModal === 'function') window.app.closeModal(active.id);
});
document.addEventListener('click', function(event) {
    const modal = event.target;
    if (!modal || !['modalDetail', 'modalUpload', 'modalSector'].includes(modal.id)) return;
    if (window.app && typeof window.app.closeModal === 'function') window.app.closeModal(modal.id);
});

// Init Listener
document.addEventListener("DOMContentLoaded", function() { 
    window.dakStartAuth(); 
});

// DaKOPen V64 Authentication UX and per-menu access control
window.DAK_AUTH = {token: localStorage.getItem('dakopen_token_v64') || '', user: null};
window.dakApplySession = function(session) {
  window.DAK_AUTH.token=session.token; window.DAK_AUTH.user=session.user;
  localStorage.setItem('dakopen_token_v64',session.token);
  const overlay=document.getElementById('dak-login-screen'); if(overlay) overlay.remove();
  window.dakApplyPermissions();
  const label=document.getElementById('dak-user-label'); if(label) label.textContent=(session.user.name||session.user.username)+' · '+(session.user.role==='admin'?'Administrator':'Pengguna');
  if(window.app && window.app.init && !window.__dakInitialized) { window.__dakInitialized=true; window.app.init(); }
};
window.dakStartAuth = function() {
  const token=localStorage.getItem('dakopen_token_v64');
  if(token) {
    window.DAK_AUTH.token=token;
    // Validate session with server before exposing application content.
    fetch(GAS_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'authMe',args:[],token})})
      .then(r=>r.json()).then(r=>{ if(r.status==='success'){ window.dakApplySession({token,user:r.data}); } else { localStorage.removeItem('dakopen_token_v64'); window.DAK_AUTH.token=''; window.dakShowLogin(); } })
      .catch(()=>window.dakShowLogin());
  } else window.dakShowLogin();
};
window.dakShowLogin = function() {
  if(document.getElementById('dak-login-screen')) return;
  const el=document.createElement('div'); el.id='dak-login-screen'; el.className='dak-login-screen'; el.innerHTML=`<div class="dak-login-shell"><section class="dak-login-visual"><div class="dak-login-brand"><span class="dak-brand-mark"><i class="fas fa-chart-pie"></i></span><span>DaKOPen <b>PPU</b></span></div><div class="dak-login-visual-copy"><span class="dak-eyebrow">CREDIT PORTFOLIO INTELLIGENCE</span><h1>Keputusan kredit.<br><em>Lebih tajam.</em></h1><p>Ruang kerja analisis, pemantauan risiko, dan pengelolaan portofolio kredit dalam satu dashboard terpadu.</p><div class="dak-login-metrics"><div><i class="fas fa-shield-halved"></i><span><b>Akses terkontrol</b><small>Berbasis peran dan cabang</small></span></div><div><i class="fas fa-chart-line"></i><span><b>Insight terintegrasi</b><small>Data dan risiko dalam satu tempat</small></span></div></div></div><div class="dak-login-visual-foot">BANKING WORKSPACE <span>•</span> PPU</div></section><form class="dak-login-card" id="dak-login-form"><div class="dak-login-mobile-brand"><span class="dak-brand-mark"><i class="fas fa-chart-pie"></i></span><b>DaKOPen PPU</b></div><div class="dak-login-heading"><span class="dak-eyebrow">SELAMAT DATANG KEMBALI</span><h2>Masuk ke akun Anda</h2><p>Gunakan kredensial yang diberikan Administrator.</p></div><label for="dak-login-user">Username</label><div class="dak-login-input-wrap"><i class="fas fa-user"></i><input id="dak-login-user" autocomplete="username" required maxlength="40" placeholder="Masukkan username"></div><label for="dak-login-pass">Password</label><div class="dak-login-input-wrap"><i class="fas fa-lock"></i><input id="dak-login-pass" type="password" autocomplete="current-password" required placeholder="Masukkan password"><button type="button" id="dak-toggle-password" aria-label="Tampilkan password"><i class="fas fa-eye"></i></button></div><div id="dak-login-error" role="alert"></div><button class="dak-login-submit" id="dak-login-submit" type="submit"><span>Masuk ke dashboard</span><i class="fas fa-arrow-right"></i></button><div class="dak-login-secure"><i class="fas fa-shield-halved"></i><span>Sesi aman · Akses sesuai hak pengguna</span></div><small class="dak-login-help">Jaga kerahasiaan password Anda. Aktivitas dilakukan sesuai otorisasi akun.</small></form></div>`;
  document.body.appendChild(el);
  const toggle=document.getElementById('dak-toggle-password'); if(toggle) toggle.addEventListener('click',()=>{const input=document.getElementById('dak-login-pass');const visible=input.type==='password';input.type=visible?'text':'password';toggle.innerHTML=visible?'<i class="fas fa-eye-slash"></i>':'<i class="fas fa-eye"></i>';toggle.setAttribute('aria-label',visible?'Sembunyikan password':'Tampilkan password');});
  document.getElementById('dak-login-form').addEventListener('submit',function(e){e.preventDefault();const btn=document.getElementById('dak-login-submit'),err=document.getElementById('dak-login-error');btn.disabled=true;btn.textContent='Memverifikasi…';err.textContent='';fetch(GAS_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'authLogin',args:[document.getElementById('dak-login-user').value,document.getElementById('dak-login-pass').value]})}).then(r=>r.json()).then(r=>{if(r.status!=='success')throw new Error(r.message||'Login gagal');window.dakApplySession(r.data);}).catch(e=>{err.textContent=e.message||'Login gagal. Periksa koneksi.';btn.disabled=false;btn.innerHTML='Masuk <i class="fas fa-arrow-right"></i>';});});
};
window.dakApplyPermissions = function() {
  const user=window.DAK_AUTH.user; if(!user) return;
  const ids={'view-dash':'dashboard','view-journey':'journey','view-archive':'archive','view-report':'report','view-map':'map','view-nplall':'nplall','view-nplkur':'nplkur','view-nplkonsumtif':'nplkonsumtif','view-nplprod':'nplprod','view-collection':'collection','view-watchlist':'watchlist','view-freshdrop':'freshdrop','view-maturity':'maturity','view-writeoff':'writeoff','view-top':'top','view-risk':'risk','view-vintage':'vintage','view-stress':'stress','view-ckpn':'ckpn','view-proyeksi':'ckpn','view-kredit':'kredit','view-mutasi':'mutasi'};
  document.querySelectorAll('#sidebar .nav-btn').forEach(btn=>{if(btn.dataset.centerNav)return;const m=btn.getAttribute('onclick')||'';const match=m.match(/view-[a-z0-9-]+/);if(!match)return;const key=ids[match[0]];if(key && user.role!=='admin' && !(user.permissions&&user.permissions[key]))btn.classList.add('hidden');else btn.classList.remove('hidden');});
  const centerPerms={ops:['collection','watchlist','freshdrop','maturity','writeoff'],executive:['top','risk','vintage','stress','ckpn'],data:['kredit','mutasi','archive','journey']};
  document.querySelectorAll('[data-center-nav]').forEach(btn=>{const keys=centerPerms[btn.dataset.centerNav]||[];btn.classList.toggle('hidden',user.role!=='admin'&&!keys.some(k=>user.permissions&&user.permissions[k]));});
  const upload=document.querySelector('#sidebar button[onclick*="openUploadModal"]'); if(upload) upload.classList.toggle('hidden',user.role!=='admin' && !(user.permissions&&user.permissions.upload));
  const ensureAdminButton=(id,host,extraClass)=>{
    if(!host)return;
    let b=document.getElementById(id);
    if(!b){b=document.createElement('button');b.id=id;b.type='button';b.innerHTML='<i class="fas fa-sliders w-6 mr-2" aria-hidden="true"></i><span>Pengaturan Aplikasi</span>';b.onclick=()=>{window.dakOpenSettingsCenter();};host.appendChild(b);}
    b.className=extraClass;
    b.classList.toggle('hidden',user.role!=='admin');
  };
  ensureAdminButton('dak-admin-nav-btn',document.querySelector('#sidebar nav'),'nav-btn w-full flex items-center px-4 py-3 rounded-xl text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-900/40 font-semibold mt-3');

  if(!document.getElementById('dak-session-toolbar')){const toolbar=document.createElement('div');toolbar.id='dak-session-toolbar';toolbar.className='dak-session-toolbar';toolbar.innerHTML='<span class="dak-profile-avatar" aria-hidden="true"><i class="fas fa-user"></i></span><span class="dak-profile-copy"><small class="dak-profile-eyebrow">SESI AKTIF</small><span id="dak-user-label"></span></span><button type="button" id="dak-logout"><i class="fas fa-arrow-right-from-bracket" aria-hidden="true"></i><span>Keluar</span></button>';const header=document.querySelector('main>div:first-child>header');if(header){header.appendChild(toolbar);}else{document.body.appendChild(toolbar);}document.getElementById('dak-logout').onclick=()=>{fetch(GAS_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'authLogout',args:[],token:window.DAK_AUTH.token})}).finally(()=>{localStorage.removeItem('dakopen_token_v64');window.location.reload();});};}
};
window.dakOpenSettingsCenter = function(){
 if(!window.DAK_AUTH||!window.DAK_AUTH.user||window.DAK_AUTH.user.role!=='admin'){window.showAppNotice('Pengaturan ini hanya tersedia untuk Administrator.','error');return;}
 if(window.matchMedia('(max-width: 1023px), (hover: none) and (pointer: coarse)').matches) window.app?.toggleSidebar(true);
 const old=document.getElementById('dak-settings-center');if(old)old.remove();
 const wrap=document.createElement('div');wrap.id='dak-settings-center';wrap.className='dak-admin-backdrop';
 const userLabel=(window.DAK_AUTH.user.name||window.DAK_AUTH.user.username||'Admin');
 const onlineTxt=navigator.onLine?'Online':'Offline';
 wrap.innerHTML=`<section class="dak-settings-shell" role="dialog" aria-modal="true" aria-labelledby="dak-settings-title">
   <header>
     <div>
       <span class="dak-settings-eyebrow">SYSTEM CONTROL CENTER · v1620</span>
       <h2 id="dak-settings-title">Pengaturan Aplikasi</h2>
       <p>Pusat kendali Administrator untuk akses pengguna, automasi Telegram, upload data, dan utilitas sistem.</p>
     </div>
     <button type="button" id="dak-settings-close" aria-label="Tutup">×</button>
   </header>
   <div class="dak-settings-grid">
     <button type="button" data-settings-open="users">
       <span class="dak-settings-icon users"><i class="fas fa-users-gear"></i></span>
       <b>Pengguna &amp; Hak Akses</b>
       <small>Kelola akun, status, cakupan cabang, preset peran, dan izin modul pusat kerja.</small>
       <span class="dak-settings-link">Kelola pengguna <i class="fas fa-arrow-right"></i></span>
     </button>
     <button type="button" data-settings-open="telegram">
       <span class="dak-settings-icon telegram"><i class="fab fa-telegram"></i></span>
       <b>Automasi Laporan Telegram</b>
       <small>Kelola bot, grup, topik, registrasi personal, jadwal backend, dan audit pengiriman.</small>
       <span class="dak-settings-link">Buka Telegram Center <i class="fas fa-arrow-right"></i></span>
     </button>
     <button type="button" data-settings-open="upload">
       <span class="dak-settings-icon upload"><i class="fas fa-cloud-arrow-up"></i></span>
       <b>Upload Data &amp; Manajemen Sheet</b>
       <small>Unggah snapshot harian Excel/CSV, kelola arsip tanggal, dan sinkronisasi data.</small>
       <span class="dak-settings-link">Buka Upload Data <i class="fas fa-arrow-right"></i></span>
     </button>
     <button type="button" data-settings-open="segments">
       <span class="dak-settings-icon segments"><i class="fas fa-layer-group"></i></span>
       <b>Segmentasi Kredit (L0LNTY · LYTITL · ECNAME · FSGOKR)</b>
       <small>Atur aturan KUR Mikro/Kecil, KPR, Karyawan, KMK, KI, atau tambah segmen baru ke seluruh DaKOPen.</small>
       <span class="dak-settings-link">Atur Segmentasi <i class="fas fa-arrow-right"></i></span>
     </button>
     <button type="button" data-settings-open="system" id="dak-settings-sysbtn">
       <span class="dak-settings-icon system"><i class="fas fa-microchip"></i></span>
       <b>Status Sistem &amp; Utilitas</b>
       <small>Cek latensi server Apps Script, status koneksi (${onlineTxt}), dan bersihkan cache PWA.</small>
       <span class="dak-settings-link">Buka utilitas <i class="fas fa-chevron-down"></i></span>
     </button>
   </div>
   <div id="dak-settings-syspanel" class="dak-settings-syspanel" hidden>
     <div class="dak-sys-meta">
       <span><i class="fas fa-user-shield"></i> Sesi: <b>${String(userLabel).replace(/</g,'&lt;')}</b></span>
       <span><i class="fas fa-code-branch"></i> Versi: <b>v1620</b></span>
       <span id="dak-sys-net"><i class="fas fa-wifi"></i> Status: <b>${onlineTxt}</b></span>
       <span id="dak-sys-ping"><i class="fas fa-bolt"></i> Server: <b>Belum diuji</b></span>
     </div>
     <div class="dak-sys-actions">
       <button type="button" id="dak-sys-testping" class="dak-sys-btn is-primary"><i class="fas fa-stethoscope"></i> Cek Koneksi Server</button>
       <button type="button" id="dak-sys-clearcache" class="dak-sys-btn is-danger"><i class="fas fa-broom"></i> Bersihkan Cache PWA &amp; Muat Ulang</button>
     </div>
   </div>
   <div class="dak-settings-foot"><i class="fas fa-shield-halved"></i> Seluruh perubahan mengikuti otorisasi Administrator aktif.</div>
 </section>`;
 document.body.appendChild(wrap);
 wrap.querySelector('#dak-settings-close').onclick=()=>wrap.remove();
 wrap.addEventListener('click',e=>{if(e.target===wrap)wrap.remove();});
 wrap.querySelectorAll('[data-settings-open]').forEach(b=>b.onclick=()=>{
   const type=b.dataset.settingsOpen;
   if(type==='system'){
     const p=document.getElementById('dak-settings-syspanel');
     if(p){p.hidden=!p.hidden;if(!p.hidden)p.scrollIntoView({behavior:'smooth',block:'nearest'});}
     return;
   }
   wrap.remove();
   if(type==='users')window.dakOpenAdmin();
   else if(type==='telegram')window.dakOpenTelegramConfig();
   else if(type==='segments')window.dakOpenSegmentationManager();
   else if(type==='upload'){if(window.app&&typeof window.app.openUploadModal==='function')window.app.openUploadModal();}
 });
 const pingBtn=wrap.querySelector('#dak-sys-testping');
 if(pingBtn) pingBtn.onclick=()=>{
   const out=wrap.querySelector('#dak-sys-ping');
   if(out) out.innerHTML='<i class="fas fa-spinner fa-spin"></i> Server: <b>Menguji…</b>';
   const t0=performance.now();
   window.google.script.run.withSuccessHandler(()=>{
     const ms=Math.round(performance.now()-t0);
     if(out) out.innerHTML=`<i class="fas fa-circle-check text-emerald-500"></i> Server: <b>Terhubung (${ms} ms)</b>`;
     if(window.showToast) window.showToast('Koneksi server normal ('+ms+' ms).','success');
   }).withFailureHandler(err=>{
     if(out) out.innerHTML='<i class="fas fa-triangle-exclamation text-rose-500"></i> Server: <b>Gagal terhubung</b>';
     if(window.showToast) window.showToast('Gagal menghubungi server: '+(err&&err.message?err.message:err),'error');
   }).getAvailableSnapshots();
 };
 const cacheBtn=wrap.querySelector('#dak-sys-clearcache');
 if(cacheBtn) cacheBtn.onclick=async()=>{
   try{
     if('caches' in window){const keys=await caches.keys();await Promise.all(keys.map(k=>caches.delete(k)));}
     if('serviceWorker' in navigator){const regs=await navigator.serviceWorker.getRegistrations();await Promise.all(regs.map(r=>r.unregister()));}
     if(window.showToast) window.showToast('Cache PWA dibersihkan. Memuat ulang…','success');
     setTimeout(()=>window.location.reload(),400);
   }catch(e){window.location.reload();}
 };
};
window.dakOpenTelegramConfig = function() {
  if(!window.DAK_AUTH || !window.DAK_AUTH.user || window.DAK_AUTH.user.role!=='admin'){window.showAppNotice('Hanya Administrator yang dapat mengelola Telegram.','error');return;}
  const old=document.getElementById('dak-tg-modal');if(old)old.remove();
  const wrap=document.createElement('div');wrap.id='dak-tg-modal';wrap.className='dak-admin-backdrop';
  wrap.innerHTML=`<section class="dak-admin-card dak-tg-card"><header><div class="dak-adm-hdr-l"><button type="button" class="dak-back-settings-btn is-dark" onclick="var m=document.getElementById('dak-tg-modal');if(m)m.remove();if(window.dakOpenSettingsCenter)window.dakOpenSettingsCenter();"><i class="fas fa-arrow-left"></i> Pengaturan</button><div><span class="text-xs font-black text-sky-300 uppercase">Automasi laporan</span><h2>Telegram Center · DaKOPen</h2><p>Kelola beberapa bot, grup, topik, jenis laporan, cakupan cabang, jadwal backend, pengujian koneksi, dan audit pengiriman. Token disimpan di Script Properties dan tidak pernah ditampilkan kembali.</p></div></div><button type="button" id="dak-tg-close" aria-label="Tutup">×</button></header>
  <section class="dak-tg-ux-overview" aria-label="Ringkasan Telegram Center"><div class="dak-tg-ux-head"><div><span>UNIFIED TELEGRAM CONTROL</span><h3>Ringkasan operasional</h3><p>Kelola bot, grup, topic, akses, dan laporan dari satu tempat.</p></div><button type="button" id="dak-tg-diagnostics-refresh" class="secondary">↻ Periksa sistem</button></div><div class="dak-tg-ux-stats"><article><small>Konfigurasi aktif</small><b id="dak-tg-stat-config">—</b></article><article><small>Bot terhubung</small><b id="dak-tg-stat-bots">—</b></article><article><small>Registrasi menunggu</small><b id="dak-tg-stat-pending">—</b></article><article><small>Pending updates</small><b id="dak-tg-stat-updates">—</b></article></div><div id="dak-tg-diagnostics-status" class="dak-tg-diagnostics-status" role="status">Memuat diagnosis Telegram…</div><div id="dak-tg-bot-diagnostics" class="dak-tg-bot-diagnostics"></div><section class="dak-tg-cleanup-diagnostics"><div class="dak-tg-ux-head"><div><h3>Smart Auto Cleanup · Session Monitor</h3><p>Ringkasan registry pesan interaktif, hasil penghapusan, dan sesi aktif.</p></div><button type="button" id="dak-tg-cleanup-refresh" class="secondary">↻ Periksa cleanup</button></div><div id="dak-tg-cleanup-status" role="status">Memuat diagnostik cleanup…</div><div class="dak-tg-ux-stats"><article><small>Sesi aktif</small><b id="dak-tg-cleanup-sessions">—</b></article><article><small>Pesan tercatat</small><b id="dak-tg-cleanup-tracked">—</b></article><article><small>Berhasil dihapus</small><b id="dak-tg-cleanup-deleted">—</b></article><article><small>Gagal dihapus</small><b id="dak-tg-cleanup-failed">—</b></article></div><small id="dak-tg-cleanup-last"></small><div class="dak-tg-cleanup-failures"><h4>Cleanup Failure Inspector</h4><p>Alasan kegagalan penghapusan terbaru. Data dibatasi untuk Administrator.</p><div id="dak-tg-cleanup-failure-list" role="status">Belum ada data kegagalan.</div></div></section></section>
  <nav class="dak-tg-quicknav dak-tg-tabs" role="tablist" aria-label="Tab Telegram Center">
  <button type="button" role="tab" class="dak-tg-tab is-on" data-tg-tabbtn="overview"><i class="fas fa-heart-pulse"></i> Ringkasan &amp; Diagnostik</button>
  <button type="button" role="tab" class="dak-tg-tab" data-tg-tabbtn="reg"><i class="fas fa-user-check"></i> Registrasi &amp; Personal</button>
  <button type="button" role="tab" class="dak-tg-tab" data-tg-tabbtn="config"><i class="fas fa-sliders"></i> Konfigurasi &amp; Jadwal</button>
  <button type="button" role="tab" class="dak-tg-tab" data-tg-tabbtn="audit"><i class="fas fa-paper-plane"></i> Kirim &amp; Audit</button>
</nav>
  <section class="dak-tg-discovery dak-tg-discovery-panel" aria-labelledby="dak-tg-pending-title"><div class="dak-tg-discovery-heading"><div><h3 id="dak-tg-pending-title">Registrasi grup otomatis · V145</h3><p>Admin grup mengetik <code>/daftar</code>. Chat ID dan Topic ID dibaca otomatis. Tinjau permintaan sebelum mengaktifkan akses.</p></div><button type="button" id="dak-tg-pending-refresh" class="secondary">Muat permintaan</button></div><div id="dak-tg-pending-list" role="status">Memuat permintaan registrasi…</div></section>
  <section class="dak-tg-discovery dak-tg-discovery-panel" aria-labelledby="dak-tg-personal-title"><div class="dak-tg-discovery-heading"><div><h3 id="dak-tg-personal-title">Personal User Management · V150</h3><p>Setujui registrasi chat pribadi dengan memetakan Telegram User ID ke akun pegawai DaKOPen yang aktif dan memiliki tepat satu cabang penugasan. Cabang tidak dapat dipilih manual.</p></div><button type="button" id="dak-tg-personal-refresh" class="secondary">↻ Muat pengguna</button></div><div class="dak-tg-personal-columns"><div><h4>Permohonan menunggu</h4><div id="dak-tg-personal-requests" role="status">Memuat permohonan personal…</div></div><div><h4>Pengguna personal aktif</h4><div id="dak-tg-personal-users" role="status">Memuat pengguna…</div></div></div></section>
  <section class="dak-tg-discovery dak-tg-discovery-panel" aria-labelledby="dak-tg-discovery-title"><div class="dak-tg-discovery-heading"><div><h3 id="dak-tg-discovery-title">Deteksi otomatis tujuan Telegram</h3><p>Masukkan token bot, kirim pesan baru ke grup/topik, lalu deteksi Chat ID dan Topic ID.</p><label class="dak-tg-discovery-token">Token bot Telegram<input id="dak-tg-token" type="password" autocomplete="new-password" placeholder="Tempel token bot di sini; token tersimpan tidak ditampilkan"></label></div><button type="button" id="dak-tg-discover" class="secondary"><i class="fas fa-radar"></i> Deteksi tujuan</button></div><p id="dak-tg-discovery-note" role="status" aria-live="polite">Bot harus menjadi anggota grup dan memiliki izin membaca pesan.</p><div id="dak-tg-discovery-results"></div></section>
  <div class="dak-tg-layout"><aside><h3>Tujuan Telegram</h3><div id="dak-tg-list">Memuat konfigurasi…</div><button type="button" id="dak-tg-new" class="secondary">＋ Konfigurasi baru</button><button type="button" id="dak-tg-delete" class="secondary">Hapus konfigurasi terpilih</button><h3>Riwayat & audit</h3><div id="dak-tg-logs" class="dak-tg-logs">Memuat riwayat…</div></aside>
  <form id="dak-tg-form"><input type="hidden" id="dak-tg-id"><h3>1 · Identitas & kredensial</h3><div class="dak-admin-fields"><label>Nama konfigurasi<input id="dak-tg-name" required maxlength="80" placeholder="Laporan Risiko Direksi"></label><label>Nama bot / label<input id="dak-tg-label" maxlength="80" placeholder="Bot Monitoring Kredit"></label><p class="dak-tg-token-help">Token bot dikelola pada panel deteksi di atas. Token tidak ditampilkan kembali setelah disimpan.</p><label>Chat ID grup / kanal<input id="dak-tg-chat" required inputmode="numeric" placeholder="-1001234567890"><small>Bot harus menjadi anggota tujuan dan punya izin mengirim pesan/dokumen.</small></label><label>Topic ID / message_thread_id (opsional)<input id="dak-tg-topic" inputmode="numeric" placeholder="Contoh: 4160"><small>Kosongkan untuk percakapan utama. Satu konfigurasi = satu grup/topic; buat konfigurasi terpisah bila satu grup memakai beberapa topic.</small></label></div>
  <h3>2 · Interactive Bot & pengaturan akses tujuan</h3><p class="dak-tg-help-note">Aktifkan menu untuk grup/topic ini, lalu pilih fitur yang boleh digunakan anggota. Pengguna cukup mengetik /menu atau menekan tombol Cari Debitur.</p><label class="dak-tg-active"><input type="checkbox" id="dak-tg-interactive-enabled"> Aktifkan Interactive Bot pada grup/topic ini</label><div class="dak-tg-checks dak-tg-menu-permissions"><label><input type="checkbox" data-tg-menu-permission="dash" checked><span><b>Dashboard</b><small>Ringkasan portofolio agregat</small></span></label><label><input type="checkbox" data-tg-menu-permission="npl" checked><span><b>Monitoring NPL</b><small>Ringkasan kualitas NPL</small></span></label><label><input type="checkbox" data-tg-menu-permission="move" checked><span><b>Mutasi Kredit</b><small>Ringkasan pencairan dan pelunasan</small></span></label><label><input type="checkbox" data-tg-menu-permission="collect" checked><span><b>Penagihan</b><small>Statistik kandidat penagihan</small></span></label><label><input type="checkbox" data-tg-menu-permission="mature" checked><span><b>Jatuh Tempo</b><small>Ringkasan jatuh tempo</small></span></label><label><input type="checkbox" data-tg-menu-permission="quality" checked><span><b>Kualitas Kredit</b><small>Rasio dan posisi kualitas</small></span></label><label><input type="checkbox" data-tg-menu-permission="concentration" checked><span><b>Konsentrasi</b><small>Ringkasan eksposur risiko</small></span></label><label><input type="checkbox" data-tg-menu-permission="reports" checked><span><b>Pusat Laporan</b><small>Pintasan informasi laporan</small></span></label></div>
  <div class="dak-tg-active"><label><input type="checkbox" id="dak-tg-group-search" checked> Izinkan seluruh anggota group mencari debitur (/cari)</label><label><input type="checkbox" id="dak-tg-group-detail" checked> Izinkan detail debitur lengkap tampil di group</label><small>Semua anggota group dapat membaca hasil. Aktifkan hanya untuk group internal yang berwenang menerima data kredit.</small></div><h3>3 · Jenis laporan yang dikirim ke tujuan ini</h3><div class="dak-tg-checks"><label><input type="checkbox" data-tg-report="credit" checked> <span><b>PDF Kredit Utama</b><small>PDF asli DaKOPen, dirender browser; pengiriman manual.</small></span></label><label><input type="checkbox" data-tg-report="morning"> <span><b>Risiko Pagi (kompatibilitas lama)</b><small>Alias laporan NPL Total untuk konfigurasi lama.</small></span></label><label><input type="checkbox" data-tg-report="npl_total"> <span><b>Laporan NPL Total</b><small>Generator laporan backend DaKOPen.</small></span></label><label><input type="checkbox" data-tg-report="npl_kur"> <span><b>Laporan NPL KUR</b><small>Generator laporan backend DaKOPen.</small></span></label><label><input type="checkbox" data-tg-report="npl_segments"> <span><b>Laporan NPL Konsumtif dan Produktif</b><small>Generator laporan backend DaKOPen.</small></span></label><label><input type="checkbox" data-tg-report="movement"> <span><b>Laporan Mutasi Kredit</b><small>Generator laporan backend DaKOPen.</small></span></label><label><input type="checkbox" data-tg-report="collection_ews"> <span><b>Laporan Penagihan dan Early Warning</b><small>Generator laporan backend DaKOPen.</small></span></label><label><input type="checkbox" data-tg-report="maturity"> <span><b>Laporan Jatuh Tempo</b><small>Generator laporan backend DaKOPen.</small></span></label><label><input type="checkbox" data-tg-report="quality_change"> <span><b>Laporan Perubahan Kualitas</b><small>Generator laporan backend DaKOPen.</small></span></label><label><input type="checkbox" data-tg-report="concentration"> <span><b>Laporan Konsentrasi Debitur</b><small>Generator laporan backend DaKOPen.</small></span></label><label><input type="checkbox" data-tg-report="ckpn"> <span><b>Laporan Proyeksi CKPN</b><small>Generator laporan backend DaKOPen.</small></span></label></div>
  <h3>4 · Cakupan cabang & pengamanan data</h3><div class="dak-tg-checks"><label><input type="radio" name="dak-tg-mode" value="all"> <span><b>Seluruh cabang</b><small>Mengirim konsolidasi dan seluruh rincian unit.</small></span></label><label><input type="radio" name="dak-tg-mode" value="selected"> <span><b>Cabang tertentu</b><small>Hanya rincian cabang terpilih; ringkasan konsolidasi global tidak dikirim ke tujuan ini.</small></span></label><label><input type="radio" name="dak-tg-mode" value="current" checked> <span><b>Mode kompatibilitas</b><small>Menerima laporan backend lengkap. Filter PDF manual tetap mengikuti filter aplikasi.</small></span></label></div><div id="dak-tg-branches" class="dak-branch-grid">Memuat daftar cabang…</div>
  <h3>5 · Mekanisme pengiriman laporan</h3><div class="dak-admin-fields"><label>Frekuensi<select id="dak-tg-schedule"><option value="manual">Manual saja</option><option value="daily">Setiap hari</option><option value="weekdays">Hari kerja (Senin–Jumat)</option><option value="weekly">Mingguan (Senin)</option></select></label><label>Jam eksekusi (zona waktu project)<select id="dak-tg-hour">${Array.from({length:24},(_,h)=>`<option value="${h}">${String(h).padStart(2,'0')}:00</option>`).join('')}</select></label></div><label class="dak-tg-active"><input type="checkbox" id="dak-tg-schedule-enabled"> Aktifkan jadwal laporan backend</label><label class="dak-tg-active"><input type="checkbox" id="dak-tg-event-enabled"> Antrekan laporan otomatis setelah upload data selesai (event)</label><div class="dak-tg-schedule-note"><b>Mode ganda V143:</b> <b>Event</b> memasukkan laporan terpilih ke antrean setelah finalisasi upload; worker memproses antrean maksimal sekitar 5 menit. <b>Jadwal Harian</b> memeriksa snapshot setiap 5 menit dan hanya mengirim jika fingerprint data berubah. <b>Hari Kerja/Mingguan</b> memeriksa pada jam yang dipilih. Deduplikasi mencegah event dan scheduler mengirim snapshot yang sama dua kali. PDF Kredit Utama tetap manual. Trigger Apps Script harus diotorisasi Administrator.</div>
  <label class="dak-tg-active"><input type="checkbox" id="dak-tg-active" checked> Konfigurasi aktif</label><div class="dak-admin-actions"><button type="button" id="dak-tg-test" class="secondary">Uji bot + tujuan</button><button type="button" id="dak-tg-webhook-all" class="secondary">Aktifkan webhook semua bot</button><button type="submit" class="primary">Simpan konfigurasi</button></div><h3>6 · Jalankan laporan backend sekarang</h3><div class="dak-admin-actions dak-tg-run-grid"><button type="button" data-tg-run="npl_total" class="secondary">Kirim NPL Total</button><button type="button" data-tg-run="npl_kur" class="secondary">Kirim NPL KUR</button><button type="button" data-tg-run="npl_segments" class="secondary">Kirim NPL Konsumtif & Produktif</button><button type="button" data-tg-run="movement" class="secondary">Kirim Mutasi Kredit</button><button type="button" data-tg-run="collection_ews" class="secondary">Kirim Penagihan & EWS</button><button type="button" data-tg-run="maturity" class="secondary">Kirim Jatuh Tempo</button><button type="button" data-tg-run="quality_change" class="secondary">Kirim Perubahan Kualitas</button><button type="button" data-tg-run="concentration" class="secondary">Kirim Konsentrasi Debitur</button><button type="button" data-tg-run="ckpn" class="secondary">Kirim Proyeksi CKPN</button></div><div class="dak-admin-actions"><button type="button" id="dak-tg-send" class="primary">Buat PDF Kredit Utama & kirim</button></div><div id="dak-tg-message" role="status" class="dak-tg-message" aria-live="polite"></div></form></div></section>`;
  document.body.appendChild(wrap);
  wrap.setAttribute('data-tg-tab', 'overview');
  wrap.querySelectorAll('[data-tg-tabbtn]').forEach(btn => btn.addEventListener('click', () => {
    const t = btn.dataset.tgTabbtn;
    wrap.setAttribute('data-tg-tab', t);
    wrap.querySelectorAll('[data-tg-tabbtn]').forEach(b => b.classList.toggle('is-on', b.dataset.tgTabbtn === t));
    const card = wrap.querySelector('.dak-tg-card');
    if (card) card.scrollTo({ top: 0, behavior: 'smooth' });
  }));
  // Quick Search for Tujuan Telegram & Personal Users
  (function injectTgSearches() {
    const tgList = wrap.querySelector('#dak-tg-list');
    if (tgList && !wrap.querySelector('#dak-tg-list-q')) {
      const box = document.createElement('div');
      box.className = 'dak-ul-search mb-2';
      box.innerHTML = '<i class="fas fa-magnifying-glass"></i><input type="search" id="dak-tg-list-q" placeholder="Cari grup / tujuan Telegram…" autocomplete="off">';
      tgList.parentNode.insertBefore(box, tgList);
      box.querySelector('input').addEventListener('input', e => {
        const q = e.target.value.toLowerCase().trim();
        tgList.querySelectorAll('button, .dak-user-item, .dak-tg-item').forEach(el => {
          el.hidden = !!q && (el.textContent || '').toLowerCase().indexOf(q) < 0;
        });
      });
    }
    const pUsers = wrap.querySelector('#dak-tg-personal-users');
    if (pUsers && !wrap.querySelector('#dak-tg-pu-q')) {
      const box2 = document.createElement('div');
      box2.className = 'dak-ul-search mb-2';
      box2.innerHTML = '<i class="fas fa-magnifying-glass"></i><input type="search" id="dak-tg-pu-q" placeholder="Cari pengguna personal…" autocomplete="off">';
      pUsers.parentNode.insertBefore(box2, pUsers);
      box2.querySelector('input').addEventListener('input', e => {
        const q = e.target.value.toLowerCase().trim();
        Array.from(pUsers.children).forEach(el => {
          el.hidden = !!q && (el.textContent || '').toLowerCase().indexOf(q) < 0;
        });
      });
    }
  })();
  const $=id=>wrap.querySelector('#'+CSS.escape(id)); let configs=[],branches=[]; const message=(m,err=false)=>{const node=$('dak-tg-message');if(!node||!wrap.isConnected)return;node.textContent=String(m??'');node.className='dak-tg-message '+(err?'error':'');};
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function reset(){ $('dak-tg-id').value='';$('dak-tg-name').value='';$('dak-tg-label').value='Bot Telegram';$('dak-tg-token').value='';$('dak-tg-token').placeholder='Token bot wajib untuk konfigurasi baru';$('dak-tg-chat').value='';$('dak-tg-topic').value='';$('dak-tg-active').checked=true;$('dak-tg-interactive-enabled').checked=false;$('dak-tg-group-search').checked=true;$('dak-tg-group-detail').checked=true;$('dak-tg-event-enabled').checked=false;$('dak-tg-schedule-enabled').checked=false;$('dak-tg-schedule').value='manual';$('dak-tg-hour').value='7';wrap.querySelectorAll('[data-tg-menu-permission]').forEach(x=>x.checked=true);wrap.querySelectorAll('[data-tg-report]').forEach(x=>x.checked=x.dataset.tgReport==='credit');wrap.querySelectorAll('[name="dak-tg-mode"]').forEach(x=>x.checked=x.value==='current');wrap.querySelectorAll('[data-tg-branch]').forEach(x=>x.checked=false);message(''); }
  function form(c){reset();if(!c)return;$('dak-tg-id').value=c.id;$('dak-tg-name').value=c.name||'';$('dak-tg-label').value=c.botLabel||'';$('dak-tg-chat').value=c.chatId||'';$('dak-tg-topic').value=c.topicId||'';$('dak-tg-active').checked=c.active!==false;$('dak-tg-interactive-enabled').checked=!!c.interactiveEnabled;$('dak-tg-group-search').checked=c.groupSearchEnabled!==false;$('dak-tg-group-detail').checked=c.groupFullDetailEnabled!==false;$('dak-tg-event-enabled').checked=!!c.eventEnabled;$('dak-tg-schedule-enabled').checked=!!c.scheduleEnabled;$('dak-tg-schedule').value=c.schedule||'manual';$('dak-tg-hour').value=String(c.scheduleHour??7);$('dak-tg-token').placeholder=c.hasToken?'Token tersimpan; isi hanya untuk mengganti':'Token bot wajib diisi';wrap.querySelectorAll('[data-tg-menu-permission]').forEach(x=>x.checked=(c.interactivePermissions||[]).includes(x.dataset.tgMenuPermission));wrap.querySelectorAll('[data-tg-report]').forEach(x=>x.checked=(c.reportTypes||[]).includes(x.dataset.tgReport));wrap.querySelectorAll('[name="dak-tg-mode"]').forEach(x=>x.checked=x.value===(c.branchMode||'current'));wrap.querySelectorAll('[data-tg-branch]').forEach(x=>x.checked=(c.branches||[]).includes(x.dataset.tgBranch)); }
  function renderList(){ $('dak-tg-list').innerHTML=configs.length?configs.map(c=>`<button type="button" class="dak-tg-config-item" data-tg-id="${esc(c.id)}"><b>${esc(c.name)}</b><small>${esc(c.botLabel||'Bot')} · ${esc(c.chatId)}${c.topicId?' · Topik '+esc(c.topicId):''} · ${c.active?'Aktif':'Nonaktif'}</small><span>${(c.reportTypes||[]).map(t=>({credit:'PDF Kredit',morning:'Risiko Pagi (legacy)',npl_total:'NPL Total',npl_kur:'NPL KUR',npl_segments:'NPL Konsumtif & Produktif',movement:'Mutasi',collection_ews:'Penagihan & EWS',maturity:'Jatuh Tempo',quality_change:'Perubahan Kualitas',concentration:'Konsentrasi Debitur',ckpn:'Proyeksi CKPN'}[t]||t)).map(esc).join(' · ')}<br>${c.interactiveEnabled?'Interactive aktif · ':''}${c.eventEnabled?'Event aktif · ':''}${c.scheduleEnabled?(c.schedule==='daily'?'Harian · cek 5 menit':('Jadwal '+esc(c.schedule)+' pukul '+String(c.scheduleHour??7).padStart(2,'0')+':00')):'Manual'}</span></button>`).join(''):'<p>Belum ada konfigurasi.</p>'; $('dak-tg-list').querySelectorAll('[data-tg-id]').forEach(b=>b.onclick=()=>form(configs.find(c=>c.id===b.dataset.tgId))); }
  function loadPending(){const box=$('dak-tg-pending-list');if(!box)return;box.textContent='Memuat permintaan registrasi…';window.google.script.run.withSuccessHandler(rows=>{if(!wrap.isConnected)return;rows=rows||[];box.innerHTML=rows.length?rows.map((r,i)=>`<div class=\"dak-tg-found\"><div><b>${esc(r.chatTitle||'Grup Telegram')}</b><small>${esc(r.chatType||'')} · Chat ID: ${esc(r.chatId)} · Topic ID: ${esc(r.topicId||'(utama)')}</small><small>Diminta oleh ${esc(r.requestedByName||r.requestedBy||'-')} · ${esc(r.requestedAt||'')}</small></div><button type=\"button\" data-tg-approve=\"${esc(r.id)}\">Setujui</button><button type=\"button\" data-tg-reject=\"${esc(r.id)}\" class=\"secondary\">Tolak</button></div>`).join(''):'Tidak ada permintaan registrasi yang menunggu.';box.querySelectorAll('[data-tg-approve]').forEach(b=>b.onclick=async()=>{if(!await dakConfirm('Setujui grup ini dengan menu awal Dashboard dan NPL, pencarian serta detail debitur nonaktif, dan cakupan cabang mode kompatibilitas? Anda dapat mengubah izinnya setelah registrasi.'))return;message('Mengaktifkan grup…');window.google.script.run.withSuccessHandler(()=>{message('Grup berhasil diaktifkan.');loadPending();reload();}).withFailureHandler(e=>message(e.message,true)).telegramAdminApproveRegistration(b.dataset.tgApprove,{branchMode:'current',interactivePermissions:['dash','npl'],groupSearchEnabled:false,groupFullDetailEnabled:false});});box.querySelectorAll('[data-tg-reject]').forEach(b=>b.onclick=async()=>{if(!await dakConfirm('Tolak permintaan registrasi ini?'))return;window.google.script.run.withSuccessHandler(()=>{message('Permintaan ditolak.');loadPending();}).withFailureHandler(e=>message(e.message,true)).telegramAdminRejectRegistration(b.dataset.tgReject);});}).withFailureHandler(e=>{box.textContent=e.message||'Gagal memuat permintaan.';}).telegramAdminListPendingRegistrations();}
  $('dak-tg-pending-refresh').onclick=loadPending;
  function loadPersonalUsers(){
    const reqBox=$('dak-tg-personal-requests'),userBox=$('dak-tg-personal-users');
    if(!reqBox||!userBox)return;
    reqBox.textContent='Memuat permohonan personal…';userBox.textContent='Memuat pengguna personal…';
    window.google.script.run.withSuccessHandler(rows=>{
      if(!wrap.isConnected)return;rows=rows||[];
      reqBox.innerHTML=rows.length?rows.map(r=>`<article class="dak-tg-found dak-tg-personal-row"><div><b>${esc((r.firstName||'')+' '+(r.lastName||''))}</b><small>Telegram ID: ${esc(r.telegramUserId)}</small><small>${r.telegramUsername?'@'+esc(r.telegramUsername)+' · ':''}${esc(r.requestedAt||'')}</small><label>Akun pegawai DaKOPen<select data-personal-account="${esc(r.telegramUserId)}"><option value="">Pilih akun pegawai…</option></select></label><small class="dak-tg-personal-preview" data-personal-preview="${esc(r.telegramUserId)}">Pilih akun untuk melihat cabang dan kelayakan.</small></div><div class="dak-tg-personal-actions"><button type="button" data-personal-approve="${esc(r.telegramUserId)}">Setujui</button><button type="button" class="secondary" data-personal-reject="${esc(r.telegramUserId)}">Tolak</button></div></article>`).join(''):'Tidak ada permohonan personal yang menunggu.';
      window.google.script.run.withSuccessHandler(accounts=>{
        if(!wrap.isConnected)return;accounts=(accounts||[]).filter(a=>a.active&&a.role!=='admin'&&a.branchScope==='selected'&&(a.branches||[]).length===1);
        reqBox.querySelectorAll('[data-personal-account]').forEach(sel=>{accounts.forEach(a=>{const opt=document.createElement('option');opt.value=a.username;opt.textContent=(a.name||a.username)+' · '+a.branches[0];sel.appendChild(opt);});sel.addEventListener('change',()=>{const a=accounts.find(x=>x.username===sel.value),pv=reqBox.querySelector('[data-personal-preview="'+sel.dataset.personalAccount+'"]');if(pv)pv.textContent=a?'Cabang penugasan: '+a.branches[0]+' · Peran: '+(a.role||'user'):'Pilih akun untuk melihat cabang dan kelayakan.';});});
        reqBox.querySelectorAll('[data-personal-approve]').forEach(btn=>btn.onclick=async()=>{const uid=btn.dataset.personalApprove,sel=reqBox.querySelector('[data-personal-account="'+uid+'"]'),username=sel&&sel.value;if(!username){message('Pilih akun pegawai DaKOPen terlebih dahulu.',true);return;}const account=accounts.find(a=>a.username===username);if(!account||!account.active||account.role==='admin'||account.branchScope!=='selected'||(account.branches||[]).length!==1){message('Akun harus aktif dan memiliki tepat satu cabang penugasan.',true);return;}if(!await dakConfirm('Setujui Telegram User ID '+uid+' sebagai '+account.name+' pada cabang '+account.branches[0]+'?'))return;message('Memproses persetujuan personal…');window.google.script.run.withSuccessHandler(result=>{message('Akses personal disetujui untuk '+(result.user.employeeName||account.name)+' · '+result.user.branch+'.');loadPersonalUsers();}).withFailureHandler(e=>message(e.message,true)).telegramAdminApprovePersonalUser(uid,username);});
        reqBox.querySelectorAll('[data-personal-reject]').forEach(btn=>btn.onclick=async()=>{const uid=btn.dataset.personalReject;if(!await dakConfirm('Tolak permohonan akses personal '+uid+'?'))return;window.google.script.run.withSuccessHandler(()=>{message('Permohonan personal ditolak.');loadPersonalUsers();}).withFailureHandler(e=>message(e.message,true)).telegramAdminRejectPersonalUser(uid,'Ditolak Administrator');});
      }).withFailureHandler(e=>{reqBox.textContent='Gagal memuat akun pegawai: '+(e.message||e);}).adminListUsers();
    }).withFailureHandler(e=>{reqBox.textContent='Gagal memuat permohonan personal: '+(e.message||e);}).telegramAdminListPersonalRequests();
    window.google.script.run.withSuccessHandler(rows=>{if(!wrap.isConnected)return;rows=(rows||[]);const menuOptions=[['dash','Dashboard'],['npl','Monitoring NPL'],['move','Mutasi Kredit'],['collect','Penagihan'],['mature','Jatuh Tempo'],['quality','Perubahan Kualitas'],['concentration','Konsentrasi Debitur'],['reports','Pusat Laporan']];const reportOptions=[['npl_total','NPL Total'],['npl_kur','NPL KUR'],['npl_segments','NPL Konsumtif & Produktif'],['movement','Mutasi Kredit'],['collection_ews','Penagihan & Early Warning'],['maturity','Jatuh Tempo'],['quality_change','Perubahan Kualitas'],['concentration','Konsentrasi Debitur'],['ckpn','Estimasi CKPN']];userBox.innerHTML=rows.length?rows.map(u=>`<article class="dak-tg-found dak-tg-personal-row"><div><b>${esc(u.employeeName||u.appUsername||u.telegramUserId)}</b><small>Telegram ID: ${esc(u.telegramUserId)}${u.telegramUsername?' · @'+esc(u.telegramUsername):''}</small><small>Akun: ${esc(u.appUsername||'-')} · Cabang penugasan: ${esc(u.branch||'-')}</small><small>Cakupan Telegram: <b>${u.branchMode==='all'?'Semua cabang':u.branchMode==='selected'?'Cabang tertentu':'Cabang penugasan'}</b> · Status: ${esc(u.status||'-')}</small>${u.status==='approved'?`<details class="dak-tg-personal-access"><summary>⚙️ Pengaturan akses per pengguna</summary><label>Cakupan cabang Telegram<select data-personal-scope="${esc(u.telegramUserId)}"><option value="assigned" ${u.branchMode==='assigned'?'selected':''}>Cabang penugasan</option><option value="selected" ${u.branchMode==='selected'?'selected':''}>Cabang tertentu</option><option value="all" ${u.branchMode==='all'?'selected':''}>Semua cabang</option></select></label><label data-personal-branch-wrap="${esc(u.telegramUserId)}" ${u.branchMode==='selected'?'':'hidden'}>Pilih cabang yang boleh dipilih pengguna di Telegram<select multiple size="5" data-personal-branches="${esc(u.telegramUserId)}">${(u.availableBranches||[]).map(b=>'<option value="'+esc(b)+'" '+((u.allowedBranches||[]).includes(b)?'selected':'')+'>'+esc(b)+'</option>').join('')}</select></label><small>Cabang penugasan membatasi ke cabang pegawai; Cabang tertentu memberi pilihan beberapa cabang; Semua cabang memberi pilihan semua cabang. Pengaturan ini hanya berlaku di Telegram.</small><b>Hak akses menu</b><div class="dak-tg-personal-checks">${menuOptions.map(([k,l])=>`<label><input type="checkbox" data-personal-menu="${esc(u.telegramUserId)}" value="${k}" ${(u.menuPermissions||[]).includes(k)?'checked':''}>${l}</label>`).join('')}</div><b>Jenis laporan</b><div class="dak-tg-personal-checks">${reportOptions.map(([k,l])=>`<label><input type="checkbox" data-personal-report="${esc(u.telegramUserId)}" value="${k}" ${(u.reportTypes||[]).includes(k)?'checked':''}>${l}</label>`).join('')}</div><b>Fitur interaksi</b><div class="dak-tg-personal-checks"><label><input type="checkbox" data-personal-search="${esc(u.telegramUserId)}" ${u.searchEnabled!==false?'checked':''}>Izinkan pencarian debitur</label><label><input type="checkbox" data-personal-detail="${esc(u.telegramUserId)}" ${u.fullDetailEnabled!==false?'checked':''}>Izinkan detail debitur lengkap</label></div><button type="button" data-personal-save="${esc(u.telegramUserId)}">Simpan pengaturan akses</button></details><button type="button" class="secondary" data-personal-revoke="${esc(u.telegramUserId)}">Cabut akses</button>`:''}</div></article>`).join(''):'Belum ada pengguna personal.';userBox.querySelectorAll('[data-personal-scope]').forEach(sel=>sel.addEventListener('change',()=>{const uid=sel.dataset.personalScope,box=userBox.querySelector('[data-personal-branch-wrap="'+uid+'"]');if(box)box.hidden=sel.value!=='selected';}));userBox.querySelectorAll('[data-personal-save]').forEach(btn=>btn.onclick=async()=>{const uid=btn.dataset.personalSave,scope=userBox.querySelector('[data-personal-scope="'+uid+'"]')?.value||'assigned',branches=Array.from(userBox.querySelector('[data-personal-branches="'+uid+'"]')?.selectedOptions||[]).map(x=>x.value),menuPermissions=Array.from(userBox.querySelectorAll('[data-personal-menu="'+uid+'"]:checked')).map(x=>x.value),reportTypes=Array.from(userBox.querySelectorAll('[data-personal-report="'+uid+'"]:checked')).map(x=>x.value),searchEnabled=!!userBox.querySelector('[data-personal-search="'+uid+'"]')?.checked,fullDetailEnabled=!!userBox.querySelector('[data-personal-detail="'+uid+'"]')?.checked;if(scope==='selected'&&!branches.length){message('Pilih minimal satu cabang yang boleh diakses.',true);return;}if(scope==='all'&&!await dakConfirm('Berikan akses SEMUA CABANG kepada Telegram User ID '+uid+'? Pengguna akan dapat memilih seluruh cabang melalui chat pribadi.'))return;if(!await dakConfirm('Simpan hak akses menu dan laporan untuk pengguna '+uid+'?'))return;message('Menyimpan pengaturan akses personal…');window.google.script.run.withSuccessHandler(()=>{message('Pengaturan akses personal berhasil disimpan.');loadPersonalUsers();}).withFailureHandler(e=>message(e.message,true)).telegramAdminUpdatePersonalUserAccess(uid,{branchMode:scope,branches:branches,menuPermissions:menuPermissions,reportTypes:reportTypes,searchEnabled:searchEnabled,fullDetailEnabled:fullDetailEnabled});});userBox.querySelectorAll('[data-personal-revoke]').forEach(btn=>btn.onclick=async()=>{const uid=btn.dataset.personalRevoke;if(!await dakConfirm('Cabut akses Personal Workspace untuk Telegram User ID '+uid+'?'))return;window.google.script.run.withSuccessHandler(()=>{message('Akses personal berhasil dicabut.');loadPersonalUsers();}).withFailureHandler(e=>message(e.message,true)).telegramAdminRevokePersonalUser(uid,'Dicabut melalui Telegram Center');});}).withFailureHandler(e=>{userBox.textContent='Gagal memuat pengguna: '+(e.message||e);}).telegramAdminListPersonalUsers();
  }
  $('dak-tg-personal-refresh').onclick=loadPersonalUsers;

  function loadDiagnostics(){const status=$("dak-tg-diagnostics-status"),list=$("dak-tg-bot-diagnostics");if(status)status.textContent='Memeriksa webhook, antrean, dan konfigurasi…';window.google.script.run.withSuccessHandler(r=>{if(!wrap.isConnected)return;const x=r||{},m=x.summary||{};$('dak-tg-stat-config').textContent=Number(m.activeConfigurations||0);$('dak-tg-stat-bots').textContent=Number(m.bots||0);$('dak-tg-stat-pending').textContent=Number(m.pendingRegistrations||0);$('dak-tg-stat-updates').textContent=Number(m.pendingUpdates||0);const errors=Number(m.webhookErrors||0);status.textContent=errors?'Perlu perhatian: '+errors+' bot memiliki error atau gagal diperiksa.':'Pemeriksaan selesai. Tidak ada error webhook yang dilaporkan.';status.className='dak-tg-diagnostics-status '+(errors?'is-warning':'is-ok');list.innerHTML=(x.bots||[]).map(b=>{const w=b.webhook||{};const ok=!b.error&&!!w.active&&!w.lastErrorMessage;return `<article class="dak-tg-bot-health"><b>${esc(b.label||'Bot Telegram')}</b><span class="${ok?'ok':'warn'}">${ok?'Webhook aktif':b.error?'Gagal diperiksa':w.lastErrorMessage?'Ada error webhook':'Webhook belum aktif'}</span><small>${esc(w.url||b.error||'URL webhook belum tersedia')}</small><small>Antrean: ${Number(w.pending||0)}${w.lastErrorMessage?' · '+esc(w.lastErrorMessage):''}</small></article>`;}).join('')||'<small>Belum ada bot aktif yang dapat diperiksa.</small>';}).withFailureHandler(e=>{if(status)status.textContent='Diagnosis gagal: '+(e.message||e);}).telegramAdminGetDiagnostics();}
  $('dak-tg-diagnostics-refresh').onclick=loadDiagnostics;
  function loadCleanupDiagnostics(){const status=$('dak-tg-cleanup-status');if(status)status.textContent='Memeriksa registry sesi dan hasil penghapusan…';window.google.script.run.withSuccessHandler(r=>{if(!wrap.isConnected)return;const x=r||{};$('dak-tg-cleanup-sessions').textContent=Number(x.activeSessions||0);$('dak-tg-cleanup-tracked').textContent=Number(x.trackedMessages||0);$('dak-tg-cleanup-deleted').textContent=Number(x.deleted||0);$('dak-tg-cleanup-failed').textContent=Number(x.failed||0);$('dak-tg-cleanup-last').textContent='Pemeriksaan: '+(window.dakFmtTime?window.dakFmtTime(x.checkedAt):(x.checkedAt||'-'))+' · Retensi '+Number(x.policy&&x.policy.retentionHours||48)+' jam · Maksimal '+Number(x.policy&&x.policy.maxTrackedPerSession||40)+' pesan/sesi';status.textContent=Number(x.failed||0)>0?'Ada kegagalan penghapusan tercatat. Lihat Failure Inspector di bawah.':'Diagnostik selesai. Tidak ada kegagalan penghapusan yang tercatat.';status.className='dak-tg-diagnostics-status '+(Number(x.failed||0)>0?'is-warning':'is-ok');const box=$('dak-tg-cleanup-failure-list'),items=Array.isArray(x.recentFailures)?x.recentFailures:[];if(box)box.innerHTML=items.length?items.map(f=>{const labels={NOT_FOUND:'Pesan sudah tidak ditemukan',TOO_OLD_OR_UNDELETABLE:'Pesan terlalu lama atau tidak dapat dihapus',MISSING_DELETE_PERMISSION:'Bot tidak memiliki izin menghapus pesan',INVALID_MESSAGE_ID:'ID pesan tidak valid',CHAT_NOT_FOUND:'Chat tidak ditemukan',TELEGRAM_API_ERROR:'Telegram API menolak penghapusan'};return `<article class="dak-tg-cleanup-failure"><div><b>${esc(labels[f.code]||f.code||'Gagal menghapus')}</b><small>${esc(f.at||'')} · ${esc(f.kind||'pesan')} · Chat ${esc(f.chatId||'-')} · User ${esc(f.userId||'-')}</small></div><p>${esc(f.reason||'Alasan tidak tersedia')}</p><small>Message ID: ${esc(f.messageId||'-')} · Topic: ${esc(f.topicId||'-')}</small></article>`;}).join(''):'<small>Tidak ada rincian kegagalan yang tercatat sejak Failure Inspector dipasang.</small>';}).withFailureHandler(e=>{if(status)status.textContent='Diagnostik cleanup gagal: '+(e.message||e);}).telegramAdminGetCleanupDiagnostics();}
  $('dak-tg-cleanup-refresh').onclick=loadCleanupDiagnostics;
  async function reload(){loadDiagnostics();loadCleanupDiagnostics();loadPending();loadPersonalUsers();window.google.script.run.withSuccessHandler(r=>{if(!wrap.isConnected)return;configs=r||[];renderList();}).withFailureHandler(e=>message(e.message,true)).telegramAdminListConfigs();window.google.script.run.withSuccessHandler(r=>{if(!wrap.isConnected)return;branches=r||[];$('dak-tg-branches').innerHTML=branches.map(b=>`<label><input type="checkbox" data-tg-branch="${esc(b)}"><span>${esc(b)}</span></label>`).join('')||'<span>Daftar cabang tidak tersedia.</span>';}).withFailureHandler(()=>{$('dak-tg-branches').textContent='Daftar cabang belum dapat dimuat.';}).adminListBranches();window.google.script.run.withSuccessHandler(r=>{if(!wrap.isConnected)return;$('dak-tg-logs').innerHTML=(r||[]).slice(0,20).map(x=>`<div class="dak-tg-log"><b>${esc(x.action||'')}</b> · ${esc(x.status||'')}<small>${esc(x.name||x.fileName||x.configId||'')}<br>${esc(x.at||'')}<br>${esc(x.branch||'')} ${esc(x.detail||'')}</small></div>`).join('')||'Belum ada riwayat.';}).withFailureHandler(()=>{$('dak-tg-logs').textContent='Riwayat belum dapat dimuat.';}).telegramAdminListLogs();}
  $('dak-tg-close').onclick=()=>wrap.remove();wrap.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();wrap.remove();}});$('dak-tg-new').onclick=reset;$('dak-tg-delete').onclick=async()=>{const id=$('dak-tg-id').value;if(!id){message('Pilih konfigurasi yang akan dihapus.',true);return;}if(!await dakConfirm('Hapus konfigurasi Telegram ini?'))return;window.google.script.run.withSuccessHandler(()=>{message('Konfigurasi dihapus.');reset();reload();}).withFailureHandler(err=>message(err.message,true)).telegramAdminDeleteConfig(id);};
  $('dak-tg-form').onsubmit=e=>{e.preventDefault();const data={id:$('dak-tg-id').value,name:$('dak-tg-name').value,botLabel:$('dak-tg-label').value,token:$('dak-tg-token').value,chatId:$('dak-tg-chat').value,topicId:$('dak-tg-topic').value,active:$('dak-tg-active').checked,interactiveEnabled:$('dak-tg-interactive-enabled').checked,groupSearchEnabled:$('dak-tg-group-search').checked,groupFullDetailEnabled:$('dak-tg-group-detail').checked,interactivePermissions:Array.from(wrap.querySelectorAll('[data-tg-menu-permission]:checked')).map(x=>x.dataset.tgMenuPermission),eventEnabled:$('dak-tg-event-enabled').checked,reportTypes:Array.from(wrap.querySelectorAll('[data-tg-report]:checked')).map(x=>x.dataset.tgReport),branchMode:wrap.querySelector('[name="dak-tg-mode"]:checked')?.value||'current',branches:Array.from(wrap.querySelectorAll('[data-tg-branch]:checked')).map(x=>x.dataset.tgBranch),schedule:$('dak-tg-schedule').value,scheduleHour:Number($('dak-tg-hour').value),scheduleEnabled:$('dak-tg-schedule-enabled').checked};message('Menyimpan konfigurasi…');window.google.script.run.withSuccessHandler(c=>{message('Konfigurasi tersimpan.');$('dak-tg-id').value=c.id;$('dak-tg-token').value='';$('dak-tg-token').placeholder='Token tersimpan; isi hanya untuk mengganti';reload();}).withFailureHandler(err=>message(err.message,true)).telegramAdminSaveConfig(data);};
  $('dak-tg-test').onclick=async()=>{const id=$('dak-tg-id').value;if(!id){message('Simpan konfigurasi terlebih dahulu sebelum menguji bot.',true);return;}message('Memvalidasi token, bot, Chat ID, dan Topic ID…');window.google.script.run.withSuccessHandler(r=>message('Uji berhasil: '+(r.bot?'@'+r.bot:'bot terhubung')+'. Pesan uji terkirim ke tujuan.')).withFailureHandler(e=>message(e.message,true)).telegramAdminTestConfig(id);};
  $('dak-tg-webhook-all').onclick=()=>{if(!configs.some(c=>c.active&&c.interactiveEnabled)){message('Aktifkan Interactive Bot pada minimal satu konfigurasi, lalu simpan.',true);return;}message('Mengaktifkan webhook V145 dengan identitas unik per bot…');window.google.script.run.withSuccessHandler(r=>{message('Webhook diproses untuk '+(r||[]).length+' bot. Periksa log untuk status masing-masing.');reload();}).withFailureHandler(e=>message(e.message,true)).telegramAdminSetupWebhookV143();};
  $('dak-tg-discover').onclick=()=>{
    const token=$('dak-tg-token')?.value.trim()||'';const id=$('dak-tg-id')?.value||'';const credential=token||id;
    if(!credential){message('Masukkan token bot terlebih dahulu.',true);return;}
    const note=$('dak-tg-discovery-note'),results=$('dak-tg-discovery-results'),button=$('dak-tg-discover');if(!note||!results)return;
    button.disabled=true;button.classList.add('is-loading');message('Memeriksa update Telegram…');note.textContent='Mengambil pesan terbaru yang diterima bot…';results.innerHTML='';
    const finish=()=>{if(button&&button.isConnected){button.disabled=false;button.classList.remove('is-loading');}};
    window.google.script.run.withSuccessHandler(r=>{if(!wrap.isConnected)return;finish();const targets=(r&&r.targets)||[];note.textContent=(r&&r.message)||'Deteksi selesai.';
      if(!targets.length){results.textContent='Belum ada tujuan. Pastikan bot sudah ditambahkan ke grup dan kirim pesan baru di topik tujuan.';return;}
      results.innerHTML=targets.map((t,i)=>`<div class="dak-tg-found"><div><b>${esc(t.chatTitle)}</b><small>${esc(t.chatType)} · Chat ID: ${esc(t.chatId)}${t.topicId?' · Topic ID: '+esc(t.topicId):' · Percakapan utama'}${t.topicName?' · '+esc(t.topicName):''}</small><small>${esc(t.lastText||'')}</small></div><button type="button" data-tg-use="${i}">Gunakan</button></div>`).join('');
      results.querySelectorAll('[data-tg-use]').forEach(btn=>btn.onclick=()=>{const t=targets[Number(btn.dataset.tgUse)];$('dak-tg-chat').value=t.chatId;$('dak-tg-topic').value=t.topicId||'';if(!$('dak-tg-name').value)$('dak-tg-name').value=t.chatTitle+(t.topicId?' · '+(t.topicName||''):'');message('Chat ID dan Topic ID telah diisikan. Simpan konfigurasi untuk menerapkannya.');});
    }).withFailureHandler(e=>{if(!wrap.isConnected)return;finish();note.textContent=e&&e.message||'Deteksi gagal.';message(note.textContent,true);}).telegramAdminDiscoverTargets(token||id);
  };
  wrap.querySelectorAll('[data-tg-run]').forEach(btn=>btn.onclick=async()=>{const id=$('dak-tg-id').value;const c=configs.find(x=>x.id===id);const type=btn.dataset.tgRun;if(!c||!c.active){message('Pilih dan simpan konfigurasi aktif terlebih dahulu.',true);return;}if(!(c.reportTypes||[]).includes(type)){message('Jenis laporan ini belum diizinkan pada konfigurasi. Centang jenis laporan lalu simpan.',true);return;}if(!await dakConfirm('Jalankan laporan backend sekarang hanya untuk konfigurasi terpilih: '+(c.name||c.id)+'? Konfigurasi grup lain tidak akan menerima laporan ini.'))return;message('Menjalankan laporan hanya untuk konfigurasi terpilih…');window.google.script.run.withSuccessHandler(r=>{message(r.label+' selesai. Tujuan konfigurasi terpilih: '+(r.destinations||0)+'. '+(r.failed?'Ada '+r.failed+' pengiriman gagal.':'Pengiriman berhasil diproses.'));reload();}).withFailureHandler(e=>message(e.message,true)).telegramAdminRunReport(type,id);});
  $('dak-tg-send').onclick=async()=>{const id=$('dak-tg-id').value;if(!id){message('Pilih atau simpan konfigurasi terlebih dahulu.',true);return;}const c=configs.find(x=>x.id===id);if(!c||!c.active){message('Konfigurasi harus aktif.',true);return;}if(!(c.reportTypes||[]).includes('credit')){message('Konfigurasi ini tidak mengizinkan PDF Kredit Utama. Centang jenis laporan lalu simpan.',true);return;}const currentBranch=(window.app&&window.app.state&&window.app.state.filter&&window.app.state.filter.b)||'ALL';if(c.branchMode==='selected'&&currentBranch!=='ALL'&&!(c.branches||[]).includes(currentBranch)){message('Filter cabang saat ini tidak termasuk cabang yang dipilih pada konfigurasi.',true);return;}if(c.branchMode==='selected'&&currentBranch==='ALL'){message('PDF saat ini mencakup seluruh cabang, sedangkan konfigurasi membatasi cabang tertentu. Pilih satu cabang pada filter laporan terlebih dahulu.',true);return;}message('Membuat PDF asli DaKOPen…');if(typeof window.app.downloadNativePDF!=='function'){message('Fungsi ekspor PDF tidak tersedia.',true);return;}window.app.downloadNativePDF({onPdfReady:pdf=>{message('Mengirim PDF ke Telegram…');window.google.script.run.withSuccessHandler(r=>{message('Berhasil dikirim: '+r.fileName+' ('+Math.round(r.bytes/1024)+' KB).');reload();}).withFailureHandler(err=>message(err.message,true)).telegramSendPdf({configId:id,fileName:pdf.fileName,base64:pdf.base64,caption:'DaKOPen PPU • '+pdf.fileName+' • Posisi '+(pdf.date||'-')});}});};
  reload();
};
window.dakOpenAdmin = function(){
 if(window.matchMedia('(max-width: 1023px), (hover: none) and (pointer: coarse)').matches) window.app?.toggleSidebar(true);
 const old=document.getElementById('dak-admin-modal');if(old)old.remove();const wrap=document.createElement('div');wrap.id='dak-admin-modal';wrap.className='dak-admin-backdrop';wrap.innerHTML=`<section class="dak-admin-card"><header><div class="dak-adm-hdr-l"><button type="button" class="dak-back-settings-btn" onclick="var m=document.getElementById('dak-admin-modal');if(m)m.remove();if(window.dakOpenSettingsCenter)window.dakOpenSettingsCenter();"><i class="fas fa-arrow-left"></i> Pengaturan</button><div><span class="text-xs font-black text-blue-600 uppercase">Kontrol akses</span><h2>Pengaturan Administrator</h2><p>Atur pengguna, cakupan cabang, preset peran, dan izin modul.</p></div></div><button id="dak-admin-close" aria-label="Tutup">×</button></header><div class="dak-admin-layout"><aside id="dak-user-list"><p>Memuat pengguna…</p></aside><form id="dak-user-form"><div class="dak-admin-fields"><label>Username<input id="dak-u-username" required minlength="3" maxlength="40" pattern="[A-Za-z0-9._-]+"></label><label>Nama tampilan<input id="dak-u-name" required maxlength="100"></label><label>Password baru <small>(kosongkan saat mengedit agar tidak berubah)</small><div class="dak-pw-wrap"><input id="dak-u-password" type="password" minlength="10" autocomplete="new-password"><button type="button" id="dak-pw-eye" class="dak-pw-btn" title="Tampilkan/Sembunyikan" aria-label="Tampilkan password"><i class="fas fa-eye"></i></button><button type="button" id="dak-pw-gen" class="dak-pw-btn is-gen" title="Buat password acak 12 karakter"><i class="fas fa-wand-magic-sparkles"></i> Buat</button><button type="button" id="dak-pw-copy" class="dak-pw-btn" title="Salin password" aria-label="Salin password"><i class="fas fa-copy"></i></button></div></label><label class="dak-active-label"><input id="dak-u-active" type="checkbox" checked> Akun aktif</label></div><h3>Jangkauan cabang</h3><div class="dak-branch-scope"><label><input type="radio" name="dak-branch-scope" value="all" checked> Seluruh cabang</label><label><input type="radio" name="dak-branch-scope" value="selected"> Cabang tertentu</label></div><div id="dak-branch-grid" class="dak-branch-grid"><span class="dak-muted">Memuat daftar cabang…</span></div><h3>Hak akses per menu</h3><div class="dak-perm-presets" role="group" aria-label="Template hak akses"><button type="button" data-perm-preset="pimpinan"><i class="fas fa-chart-line"></i> Pimpinan / Analis</button><button type="button" data-perm-preset="ao"><i class="fas fa-headset"></i> AO / Collection</button><button type="button" data-perm-preset="arsip"><i class="fas fa-box-archive"></i> Admin Arsip</button><button type="button" data-perm-preset="all">Pilih Semua</button><button type="button" data-perm-preset="none">Kosongkan</button></div><div id="dak-permission-grid" class="dak-permission-grid"></div><div class="dak-admin-actions"><button type="button" id="dak-user-new" class="secondary">Pengguna baru</button><button type="submit" class="primary">Simpan pengguna</button></div><div id="dak-admin-message" role="status"></div></form></div></section>`;document.body.appendChild(wrap);
 const menuLabels={dashboard:'Dashboard',journey:'Data Center · Riwayat Debitur',archive:'Data Center · Arsip Kredit',report:'Cetak Laporan',map:'Peta Sebaran NPL',nplall:'NPL Center · Total',nplkur:'NPL Center · KUR',nplkonsumtif:'NPL Center · Konsumtif',nplprod:'NPL Center · Produktif',collection:'Operasional · Penagihan',watchlist:'Operasional · Early Warning',freshdrop:'Operasional · Perubahan Kualitas',maturity:'Operasional · Jatuh Tempo',writeoff:'Operasional · Hapus Buku',top:'Executive · Konsentrasi Debitur',risk:'Executive · Peta Risiko',vintage:'Executive · Kualitas Vintage',stress:'Executive · Simulasi Risiko',ckpn:'Executive · Proyeksi CKPN',kredit:'Data Center · Master Kredit',mutasi:'Data Center · Mutasi Kredit',upload:'Upload Data'};
 const grid=document.getElementById('dak-permission-grid');const branchGrid=document.getElementById('dak-branch-grid');let availableBranches=[];window.google.script.run.withSuccessHandler(list=>{availableBranches=list||[];branchGrid.innerHTML=availableBranches.map(b=>`<label><input type="checkbox" data-branch="${String(b).replace(/&/g,'&amp;').replace(/"/g,'&quot;')}"><span>${String(b).replace(/&/g,'&amp;').replace(/</g,'&lt;')}</span></label>`).join('')||'<span class="dak-muted">Tidak ada daftar cabang pada snapshot terbaru.</span>';if(selected)formUser(selected);}).withFailureHandler(()=>{branchGrid.innerHTML='<span class="dak-muted">Daftar cabang belum dapat dimuat.</span>';}).adminListBranches();(function(){const groups={};Object.entries(menuLabels).forEach(([k,v])=>{const p=v.split(' · ');const g=p.length>1?p[0]:'Umum';(groups[g]=groups[g]||[]).push([k,p.length>1?p.slice(1).join(' · '):v]);});Object.entries(groups).forEach(([g,items],gi)=>{const id='dak-pg-'+gi;grid.insertAdjacentHTML('beforeend',`<fieldset class="dak-perm-group"><legend><span>${g}</span><button type="button" class="dak-perm-all" data-group="${id}">Pilih semua</button></legend><div id="${id}" class="dak-perm-items">${items.map(([k,v])=>`<label><input type="checkbox" data-permission="${k}" checked> <span>${v}</span></label>`).join('')}</div></fieldset>`);});grid.querySelectorAll('.dak-perm-all').forEach(b=>b.addEventListener('click',()=>{const boxes=grid.querySelectorAll('#'+b.dataset.group+' input');const all=Array.from(boxes).every(x=>x.checked);boxes.forEach(x=>x.checked=!all);b.textContent=all?'Pilih semua':'Kosongkan';}));})();
 let users=[],selected=null;const list=document.getElementById('dak-user-list');function formUser(u){selected=u||null;document.getElementById('dak-u-username').value=u?u.username:'';document.getElementById('dak-u-username').readOnly=!!u;document.getElementById('dak-u-name').value=u?u.name:'';document.getElementById('dak-u-password').value='';document.getElementById('dak-u-active').checked=u?u.active:true;document.querySelectorAll('[name="dak-branch-scope"]').forEach(r=>r.checked=(u?u.branchScope||'all':'all')===r.value);branchGrid.querySelectorAll('[data-branch]').forEach(c=>c.checked=!!(u&&u.branches&&u.branches.includes(c.dataset.branch)));branchGrid.classList.toggle('is-disabled',(u?u.branchScope||'all':'all')==='all');grid.querySelectorAll('[data-permission]').forEach(c=>c.checked?c.checked=!u||!!(u.permissions&&u.permissions[c.dataset.permission]):c.checked=!!(u&&u.permissions&&u.permissions[c.dataset.permission]));document.getElementById('dak-admin-message').textContent='';}
 let uQuery='', uFilter='all';
 function renderList(){
   const filtered=users.filter(u=>{
     const okSt=uFilter==='all'?true:(uFilter==='active'?!!u.active:!u.active);
     const okQ=!uQuery||(String(u.name||'').toLowerCase().includes(uQuery)||String(u.username||'').toLowerCase().includes(uQuery));
     return okSt&&okQ;
   });
   list.innerHTML=`<div class="dak-ul-head"><h3>Daftar pengguna <span class="dak-ul-cnt">${filtered.length}/${users.length}</span></h3>
     <div class="dak-ul-search"><i class="fas fa-magnifying-glass"></i><input type="search" id="dak-ul-q" placeholder="Cari nama / username…" value="${uQuery.replace(/"/g,'&quot;')}" autocomplete="off"></div>
     <div class="dak-ul-pills">
       <button type="button" data-ul-f="all" class="${uFilter==='all'?'is-on':''}">Semua</button>
       <button type="button" data-ul-f="active" class="${uFilter==='active'?'is-on':''}">Aktif</button>
       <button type="button" data-ul-f="inactive" class="${uFilter==='inactive'?'is-on':''}">Nonaktif</button>
     </div></div><div class="dak-ul-items">`+(filtered.map(u=>`<button type="button" data-user="${u.username.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}" class="dak-user-item ${selected&&selected.username===u.username?'selected':''}"><strong>${u.name}</strong><small>@${u.username} · ${u.role==='admin'?'Administrator':u.active?'Aktif':'Nonaktif'}</small></button>`).join('')||'<p class="dak-muted text-xs py-3 text-center">Pengguna tidak ditemukan.</p>')+'</div>';
   const qEl=list.querySelector('#dak-ul-q');
   if(qEl){qEl.oninput=()=>{uQuery=qEl.value.toLowerCase().trim();const pos=qEl.selectionStart;renderList();const nq=list.querySelector('#dak-ul-q');if(nq){nq.focus();try{nq.setSelectionRange(pos,pos);}catch(e){}}};}
   list.querySelectorAll('[data-ul-f]').forEach(b=>b.onclick=()=>{uFilter=b.dataset.ulF;renderList();});
   list.querySelectorAll('[data-user]').forEach(b=>b.onclick=()=>{
     formUser(users.find(u=>u.username===b.dataset.user));renderList();
     if(window.innerWidth<768){const f=document.getElementById('dak-user-form');if(f)f.scrollIntoView({behavior:'smooth',block:'start'});}
   });
 }
 (function wireAdminExtras(){
   const pw=document.getElementById('dak-u-password');
   const eye=document.getElementById('dak-pw-eye');
   const gen=document.getElementById('dak-pw-gen');
   const cpy=document.getElementById('dak-pw-copy');
   if(eye&&pw) eye.onclick=()=>{const show=pw.type==='password';pw.type=show?'text':'password';eye.innerHTML=show?'<i class="fas fa-eye-slash"></i>':'<i class="fas fa-eye"></i>';};
   if(gen&&pw) gen.onclick=()=>{
     const chars='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#%!';
     let out='';for(let i=0;i<12;i++) out+=chars[Math.floor(Math.random()*chars.length)];
     pw.value=out;pw.type='text';if(eye)eye.innerHTML='<i class="fas fa-eye-slash"></i>';
     if(window.showToast) window.showToast('Password acak 12 karakter dibuat.','info');
   };
   if(cpy&&pw) cpy.onclick=()=>{
     if(!pw.value){if(window.showToast)window.showToast('Password masih kosong.','warning');return;}
     navigator.clipboard?.writeText(pw.value).then(()=>{if(window.showToast)window.showToast('Password disalin ke clipboard.','success');});
   };
   const PRESETS={
     pimpinan:['dashboard','nplall','nplkur','nplkonsumtif','nplprod','top','risk','vintage','stress','ckpn','report','map'],
     ao:['dashboard','mutasi','collection','watchlist','freshdrop','maturity','writeoff','kredit','journey','archive'],
     arsip:['dashboard','kredit','archive','journey','upload']
   };
   wrap.querySelectorAll('[data-perm-preset]').forEach(btn=>btn.onclick=()=>{
     const p=btn.dataset.permPreset;
     grid.querySelectorAll('[data-permission]').forEach(c=>{
       if(p==='all') c.checked=true;
       else if(p==='none') c.checked=false;
       else c.checked=(PRESETS[p]||[]).includes(c.dataset.permission);
     });
     if(window.showToast) window.showToast('Preset hak akses diterapkan: '+btn.textContent.trim(),'info');
   });
 })();
 function load(){window.google.script.run.withSuccessHandler(r=>{users=r||[];renderList();if(!selected)formUser(null);}).withFailureHandler(e=>{list.textContent=e.message;}) .adminListUsers();}
 document.querySelectorAll('[name="dak-branch-scope"]').forEach(r=>r.addEventListener('change',()=>branchGrid.classList.toggle('is-disabled',r.value!=='selected'||!r.checked)));document.getElementById('dak-admin-close').onclick=()=>wrap.remove();document.getElementById('dak-user-new').onclick=()=>{formUser(null);document.getElementById('dak-u-username').readOnly=false;renderList();};document.getElementById('dak-user-form').onsubmit=e=>{e.preventDefault();const data={username:document.getElementById('dak-u-username').value,name:document.getElementById('dak-u-name').value,password:document.getElementById('dak-u-password').value,active:document.getElementById('dak-u-active').checked,role:document.getElementById('dak-u-username').value.toLowerCase()==='admin'?'admin':'user',permissions:{}};grid.querySelectorAll('[data-permission]').forEach(c=>data.permissions[c.dataset.permission]=c.checked);data.branchScope=document.querySelector('[name="dak-branch-scope"]:checked')?.value||'all';data.branches=Array.from(branchGrid.querySelectorAll('[data-branch]:checked')).map(c=>c.dataset.branch);if(data.branchScope==='selected'&&!data.branches.length){document.getElementById('dak-admin-message').textContent='Pilih minimal satu cabang untuk mode Cabang tertentu.';return;}window.google.script.run.withSuccessHandler(()=>{document.getElementById('dak-admin-message').textContent='Pengguna berhasil disimpan.';selected=null;load();}).withFailureHandler(err=>document.getElementById('dak-admin-message').textContent=err.message).adminSaveUser(data);};load();
};


// V129 · Reliable mobile navigation + drawer lifecycle.
(function installDakMobileNavigationV129(){
  if (window.__dakMobileNavV129Installed) return;
  window.__dakMobileNavV129Installed = true;
  const isTouchDrawer = () => window.matchMedia('(max-width: 1023px), (hover: none) and (pointer: coarse)').matches;
  document.addEventListener('click', function(event){
    const navButton = event.target && event.target.closest ? event.target.closest('#sidebar nav button') : null;
    if (!navButton || !isTouchDrawer()) return;
    // Let the selected menu action run first, then close the drawer cleanly.
    window.setTimeout(function(){
      if (window.app && typeof window.app.toggleSidebar === 'function') {
        window.app.toggleSidebar(true);
      }
    }, 0);
  }, true);
  document.addEventListener('keydown', function(event){
    if (event.key === 'Escape' && isTouchDrawer() && document.body.classList.contains('sidebar-open')) {
      window.app?.toggleSidebar(true);
    }
  });
})();

/* V136 Telegram discovery layout and lifecycle fix */
document.addEventListener('click',function(){});


// =========================================================================
// DAKOPEN v1601 — INTERACTIVE NPL INTELLIGENCE CHARTS (CLIENT-SIDE ENGINE)
// =========================================================================
(function () {
  if (window.dakNplCharts) return;

  const store = {};
  const instances = {};

  const KOL_META = {
    2: { label: 'KOL 2 (DPK)', short: 'KOL 2', color: '#f59e0b', bg: 'rgba(245, 158, 11, 0.88)' },
    3: { label: 'KOL 3 (Kurang Lancar)', short: 'KOL 3', color: '#f97316', bg: 'rgba(249, 115, 22, 0.90)' },
    4: { label: 'KOL 4 (Diragukan)', short: 'KOL 4', color: '#ef4444', bg: 'rgba(239, 68, 68, 0.90)' },
    5: { label: 'KOL 5 (Macet)', short: 'KOL 5', color: '#991b1b', bg: 'rgba(153, 27, 27, 0.92)' }
  };

  const BAR_PALETTE = ['#ef4444', '#f97316', '#f59e0b', '#3b82f6', '#8b5cf6', '#06b6d4'];

  const isDark = () => document.documentElement.classList.contains('dark');
  const fmtRp = v => 'Rp ' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(Number(v) || 0));
  const fmtShort = v => {
    const n = Number(v) || 0, a = Math.abs(n);
    if (a >= 1e12) return 'Rp ' + (n / 1e12).toFixed(2).replace('.', ',') + ' T';
    if (a >= 1e9) return 'Rp ' + (n / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (a >= 1e6) return 'Rp ' + (n / 1e6).toFixed(1).replace('.', ',') + ' Jt';
    if (a >= 1e3) return 'Rp ' + (n / 1e3).toFixed(0) + ' Rb';
    return 'Rp ' + Math.round(n);
  };
  const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));

  function ensureState(type) {
    if (!store[type]) {
      store[type] = {
        mode: 'kol',     // 'kol' | 'dim' | 'sim'
        dim: 'sektor',   // 'sektor' | 'unit'
        metric: 'os',    // 'os' | 'noa'
        filter: null,    // { kind: 'kol'|'sektor'|'unit', value: any, label: string }
        nplRows: [],
        kkrRows: [],
        totalOs: 0,
        nplOs: 0,
        kkrOs: 0,
        ratio: 0,
        sim: null
      };
    }
    return store[type];
  }

  function applyTableFilter(type) {
    const st = ensureState(type);
    const f = st.filter;
    let npl = st.nplRows || [];
    let kkr = st.kkrRows || [];

    if (f) {
      const match = r => {
        if (f.kind === 'kol') return Number(r.kol) === Number(f.value);
        if (f.kind === 'sektor') return (String(r.sektor || 'Lainnya').trim() || 'Lainnya') === f.value;
        if (f.kind === 'unit') return (String(r.br || 'Lainnya').trim() || 'Lainnya') === f.value;
        return true;
      };
      npl = npl.filter(match);
      kkr = kkr.filter(match);
    }

    if (typeof renderSimTableHTML === 'function') {
      renderSimTableHTML('tbl' + type + 'Npl', npl, type, true, 'NPL');
      renderSimTableHTML('tbl' + type + 'Kkr', kkr, type, true, 'KKR');
    }

    const bar = document.getElementById('dakNplFilterBar_' + type);
    const txt = document.getElementById('dakNplFilterTxt_' + type);
    if (bar && txt) {
      if (f) {
        const totalVis = npl.length + kkr.length;
        txt.innerHTML = `<i class="fas fa-filter"></i> Filter aktif: <b>${esc(f.label)}</b> · ${totalVis} debitur`;
        bar.hidden = false;
      } else {
        bar.hidden = true;
      }
    }
  }

  function toggleFilter(type, kind, value, label) {
    const st = ensureState(type);
    if (st.filter && st.filter.kind === kind && String(st.filter.value) === String(value)) {
      st.filter = null;
    } else {
      st.filter = { kind, value, label };
    }
    applyTableFilter(type);
    render(type);
  }

  // Custom Plugin: Center KPI text for Doughnut
  const centerTextPlugin = {
    id: 'dakNplCenterText',
    afterDraw(chart) {
      const opts = chart.config.options && chart.config.options.plugins && chart.config.options.plugins.dakCenter;
      if (!opts || !opts.value) return;
      const { ctx, chartArea } = chart;
      if (!chartArea) return;
      const cx = (chartArea.left + chartArea.right) / 2;
      const cy = (chartArea.top + chartArea.bottom) / 2;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isDark() ? '#f8fafc' : '#0f172a';
      ctx.font = '800 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(opts.value, cx, cy - 7);
      ctx.fillStyle = isDark() ? '#94a3b8' : '#64748b';
      ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(opts.label || 'Rasio NPL', cx, cy + 12);
      ctx.restore();
    }
  };

  // Custom Plugin: Healthy & Warning Threshold Lines (3% & 5%) for Sim Bar
  const thresholdPlugin = {
    id: 'dakNplThreshold',
    afterDatasetsDraw(chart) {
      const opts = chart.config.options && chart.config.options.plugins && chart.config.options.plugins.dakThreshold;
      if (!opts || !opts.enabled) return;
      const { ctx, chartArea, scales } = chart;
      const yScale = scales && scales.y;
      if (!chartArea || !yScale) return;
      const drawLine = (val, color, text) => {
        if (val < yScale.min || val > yScale.max) return;
        const y = yScale.getPixelForValue(val);
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = color;
        ctx.moveTo(chartArea.left, y);
        ctx.lineTo(chartArea.right, y);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(text, chartArea.right - 4, y - 4);
        ctx.restore();
      };
      drawLine(3, '#10b981', 'Batas Sehat 3%');
      drawLine(5, '#ef4444', 'Batas Maks 5%');
    }
  };

  function syncButtons(type) {
    const st = ensureState(type);
    const root = document.getElementById('dakNplViz_' + type);
    if (!root) return;
    root.querySelectorAll('[data-viz-mode]').forEach(b => {
      const on = b.dataset.vizMode === st.mode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    root.querySelectorAll('[data-viz-dim]').forEach(b => b.classList.toggle('is-on', b.dataset.vizDim === st.dim));
    root.querySelectorAll('[data-viz-met]').forEach(b => b.classList.toggle('is-on', b.dataset.vizMet === st.metric));

    const dimToggle = document.getElementById('dakNplDimToggle_' + type);
    const metToggle = document.getElementById('dakNplMetToggle_' + type);
    const sub = document.getElementById('dakNplSub_' + type);
    if (dimToggle) dimToggle.hidden = st.mode !== 'dim';
    if (metToggle) metToggle.hidden = st.mode === 'sim';
    if (sub) {
      if (st.mode === 'kol') sub.textContent = 'Ketuk irisan atau kartu KOL untuk menyaring daftar debitur';
      else if (st.mode === 'dim') sub.textContent = 'Top 6 ' + (st.dim === 'sektor' ? 'Sektor Ekonomi' : 'Unit Kerja') + ' penyumbang NPL · ketuk batang untuk menyaring';
      else sub.textContent = 'Centang debitur pada daftar NPL / KKR di bawah untuk simulasi dampak real-time';
    }
  }

  function render(type) {
    const st = ensureState(type);
    syncButtons(type);

    const canvas = document.getElementById('dakNplCanvas_' + type);
    const side = document.getElementById('dakNplSide_' + type);
    if (!canvas || typeof Chart === 'undefined') return;

    if (instances[type]) {
      try { instances[type].destroy(); } catch (e) {}
      instances[type] = null;
    }

    const dark = isDark();
    const textCol = dark ? '#cbd5e1' : '#334155';
    const gridCol = dark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(148, 163, 184, 0.22)';
    const allRows = (st.kkrRows || []).concat(st.nplRows || []);
    const met = st.metric;

    // MODE 1: KOMPOSISI KUALITAS (KOL 2, 3, 4, 5)
    if (st.mode === 'kol') {
      const buckets = [2, 3, 4, 5].map(k => {
        const rows = allRows.filter(r => Number(r.kol) === k);
        const os = rows.reduce((a, r) => a + (Number(r.os) || 0), 0);
        return { kol: k, meta: KOL_META[k], os, noa: rows.length };
      });
      const vals = buckets.map(b => met === 'noa' ? b.noa : b.os);
      const totalVal = vals.reduce((a, b) => a + b, 0);

      if (side) {
        side.innerHTML = buckets.map(b => {
          const active = st.filter && st.filter.kind === 'kol' && Number(st.filter.value) === b.kol;
          const pct = totalVal > 0 ? ((met === 'noa' ? b.noa : b.os) / totalVal * 100).toFixed(1) : '0.0';
          return `<button type="button" class="dak-npl-legitem ${active ? 'is-active' : ''}" onclick="window.dakNplCharts.toggleFilter('${type}','kol',${b.kol},'${b.meta.short}')">
            <span class="dak-npl-legdot" style="background:${b.meta.color}"></span>
            <span class="dak-npl-legname"><b>${b.meta.short}</b><small>${b.noa} debitur · ${pct}%</small></span>
            <span class="dak-npl-legval">${met === 'noa' ? b.noa + ' NOA' : fmtShort(b.os)}</span>
          </button>`;
        }).join('');
      }

      instances[type] = new Chart(canvas, {
        type: 'doughnut',
        data: {
          labels: buckets.map(b => b.meta.label),
          datasets: [{
            data: totalVal > 0 ? vals : [1],
            backgroundColor: totalVal > 0 ? buckets.map(b => {
              const dimOut = st.filter && st.filter.kind === 'kol' && Number(st.filter.value) !== b.kol;
              return dimOut ? (dark ? 'rgba(71,85,105,0.35)' : 'rgba(203,213,225,0.55)') : b.meta.bg;
            }) : [dark ? '#334155' : '#e2e8f0'],
            borderColor: dark ? '#1e293b' : '#ffffff',
            borderWidth: 2,
            hoverOffset: 8
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '66%',
          onClick: (evt, els) => {
            if (!totalVal || !els || !els.length) return;
            const b = buckets[els[0].index];
            if (b) setTimeout(() => toggleFilter(type, 'kol', b.kol, b.meta.short), 0);
          },
          plugins: {
            legend: { display: false },
            dakCenter: { value: (Number(st.ratio) || 0).toFixed(2) + '%', label: 'Rasio NPL' },
            tooltip: {
              enabled: totalVal > 0,
              backgroundColor: dark ? 'rgba(15,23,42,0.95)' : 'rgba(15,23,42,0.92)',
              padding: 10,
              cornerRadius: 10,
              callbacks: {
                label: ctx => {
                  const b = buckets[ctx.dataIndex];
                  const pct = totalVal > 0 ? ((met === 'noa' ? b.noa : b.os) / totalVal * 100).toFixed(1) : '0.0';
                  return [
                    ' Baki Debet: ' + fmtRp(b.os),
                    ' Jumlah: ' + b.noa + ' Debitur (' + pct + '%)'
                  ];
                }
              }
            }
          }
        },
        plugins: [centerTextPlugin]
      });
      return;
    }

    // MODE 2: SEBARAN NPL PER SEKTOR / UNIT (HORIZONTAL BAR)
    if (st.mode === 'dim') {
      const src = st.nplRows && st.nplRows.length ? st.nplRows : allRows;
      const map = {};
      src.forEach(r => {
        const key = st.dim === 'sektor'
          ? (String(r.sektor || 'Lainnya').trim() || 'Lainnya')
          : (String(r.br || 'Lainnya').trim() || 'Lainnya');
        if (!map[key]) map[key] = { key, os: 0, noa: 0 };
        map[key].os += Number(r.os) || 0;
        map[key].noa += 1;
      });
      const list = Object.values(map)
        .sort((a, b) => (met === 'noa' ? b.noa - a.noa : b.os - a.os))
        .slice(0, 6);
      const totalVal = list.reduce((a, x) => a + (met === 'noa' ? x.noa : x.os), 0);

      if (side) {
        if (!list.length) {
          side.innerHTML = '<div class="dak-npl-empty">Tidak ada data NPL pada segmen ini.</div>';
        } else {
          side.innerHTML = list.map((item, idx) => {
            const active = st.filter && st.filter.kind === st.dim && st.filter.value === item.key;
            const pct = totalVal > 0 ? ((met === 'noa' ? item.noa : item.os) / totalVal * 100).toFixed(1) : '0.0';
            const col = BAR_PALETTE[idx % BAR_PALETTE.length];
            const safeVal = item.key.replace(/'/g, "\\'");
            return `<button type="button" class="dak-npl-legitem ${active ? 'is-active' : ''}" onclick="window.dakNplCharts.toggleFilter('${type}','${st.dim}','${safeVal}','${safeVal}')">
              <span class="dak-npl-legdot" style="background:${col}"></span>
              <span class="dak-npl-legname"><b>${esc(item.key)}</b><small>${item.noa} debitur · ${pct}%</small></span>
              <span class="dak-npl-legval">${met === 'noa' ? item.noa + ' NOA' : fmtShort(item.os)}</span>
            </button>`;
          }).join('');
        }
      }

      instances[type] = new Chart(canvas, {
        type: 'bar',
        data: {
          labels: list.map(x => x.key.length > 18 ? x.key.slice(0, 17) + '…' : x.key),
          datasets: [{
            label: met === 'noa' ? 'Jumlah Debitur (NOA)' : 'Baki Debet NPL',
            data: list.map(x => met === 'noa' ? x.noa : x.os),
            backgroundColor: list.map((x, idx) => {
              const dimOut = st.filter && st.filter.kind === st.dim && st.filter.value !== x.key;
              return dimOut ? (dark ? 'rgba(71,85,105,0.35)' : 'rgba(203,213,225,0.6)') : BAR_PALETTE[idx % BAR_PALETTE.length];
            }),
            borderRadius: 8,
            maxBarThickness: 24
          }]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          onClick: (evt, els) => {
            if (!els || !els.length) return;
            const item = list[els[0].index];
            if (item) setTimeout(() => toggleFilter(type, st.dim, item.key, item.key), 0);
          },
          scales: {
            x: {
              grid: { color: gridCol },
              ticks: {
                color: textCol,
                font: { size: 10, weight: '600' },
                callback: v => met === 'noa' ? v : fmtShort(v).replace('Rp ', '')
              }
            },
            y: {
              grid: { display: false },
              ticks: { color: textCol, font: { size: 10, weight: '700' } }
            }
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: 'rgba(15,23,42,0.94)',
              padding: 10,
              cornerRadius: 10,
              callbacks: {
                title: items => list[items[0].dataIndex] ? list[items[0].dataIndex].key : '',
                label: ctx => {
                  const item = list[ctx.dataIndex];
                  const pct = totalVal > 0 ? ((met === 'noa' ? item.noa : item.os) / totalVal * 100).toFixed(1) : '0.0';
                  return [
                    ' Baki Debet: ' + fmtRp(item.os),
                    ' Jumlah: ' + item.noa + ' Debitur (' + pct + '%)'
                  ];
                }
              }
            }
          }
        }
      });
      return;
    }

    // MODE 3: SIMULASI DAMPAK NPL (AKTUAL VS PROYEKSI LIVE)
    const sim = st.sim || {
      oldRatio: st.ratio || 0,
      newRatio: st.ratio || 0,
      realNpl: st.nplOs || 0,
      newNpl: st.nplOs || 0,
      totalHeal: 0,
      totalCrash: 0,
      diff: 0
    };
    const maxY = Math.max(6, Math.ceil(Math.max(sim.oldRatio, sim.newRatio) + 1.5));
    const projColor = sim.newRatio < sim.oldRatio ? '#10b981' : (sim.newRatio > sim.oldRatio ? '#ef4444' : '#3b82f6');

    if (side) {
      const dSign = sim.diff > 0 ? '+' : '';
      const dCls = sim.diff < 0 ? 'is-good' : (sim.diff > 0 ? 'is-bad' : '');
      side.innerHTML = `
        <div class="dak-npl-simcard">
          <div class="dak-npl-simrow"><span>NPL Aktual</span><b>${sim.oldRatio.toFixed(2)}% <small>(${fmtShort(sim.realNpl)})</small></b></div>
          <div class="dak-npl-simrow"><span>NPL Proyeksi</span><b class="${dCls}">${sim.newRatio.toFixed(2)}% <small>(${fmtShort(sim.newNpl)})</small></b></div>
          <div class="dak-npl-simrow"><span>Perubahan Rasio</span><b class="${dCls}">${dSign}${sim.diff.toFixed(2)} pp</b></div>
          <div class="dak-npl-simgrid">
            <div class="is-heal"><span>Diselamatkan</span><b>${fmtShort(sim.totalHeal)}</b></div>
            <div class="is-crash"><span>Potensi Jatuh</span><b>${fmtShort(sim.totalCrash)}</b></div>
          </div>
        </div>`;
    }

    instances[type] = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: ['NPL Aktual', 'NPL Proyeksi'],
        datasets: [{
          label: 'Rasio NPL (%)',
          data: [Number(sim.oldRatio.toFixed(2)), Number(sim.newRatio.toFixed(2))],
          backgroundColor: ['#64748b', projColor],
          borderRadius: 10,
          maxBarThickness: 52
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            beginAtZero: true,
            suggestedMax: maxY,
            grid: { color: gridCol },
            ticks: { color: textCol, font: { size: 10, weight: '600' }, callback: v => v + '%' }
          },
          x: {
            grid: { display: false },
            ticks: { color: textCol, font: { size: 11, weight: '700' } }
          }
        },
        plugins: {
          legend: { display: false },
          dakThreshold: { enabled: true },
          tooltip: {
            backgroundColor: 'rgba(15,23,42,0.94)',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: ctx => {
                const isProj = ctx.dataIndex === 1;
                const nom = isProj ? sim.newNpl : sim.realNpl;
                return [' Rasio: ' + ctx.parsed.y.toFixed(2) + '%', ' Nominal: ' + fmtRp(nom)];
              }
            }
          }
        }
      },
      plugins: [thresholdPlugin]
    });
  }

  // Auto-sync chart colors on Dark Mode toggle
  new MutationObserver(() => {
    Object.keys(store).forEach(t => {
      if (instances[t]) render(t);
    });
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  window.dakNplCharts = {
    setData(type, payload) {
      const st = ensureState(type);
      st.nplRows = Array.isArray(payload.nplRows) ? payload.nplRows : [];
      st.kkrRows = Array.isArray(payload.kkrRows) ? payload.kkrRows : [];
      st.totalOs = Number(payload.totalOs) || 0;
      st.nplOs = Number(payload.nplOs) || 0;
      st.kkrOs = Number(payload.kkrOs) || 0;
      st.ratio = Number(payload.ratio) || 0;
      st.filter = null;
      const bar = document.getElementById('dakNplFilterBar_' + type);
      if (bar) bar.hidden = true;
      render(type);
    },
    updateSim(type, simData) {
      const st = ensureState(type);
      st.sim = simData;
      if (st.mode === 'sim') render(type);
    },
    setMode(type, mode) {
      const st = ensureState(type);
      st.mode = mode;
      render(type);
    },
    setDim(type, dim) {
      const st = ensureState(type);
      st.dim = dim;
      render(type);
    },
    setMetric(type, metric) {
      const st = ensureState(type);
      st.metric = metric;
      render(type);
    },
    toggleFilter: toggleFilter,
    clearFilter(type) {
      const st = ensureState(type);
      st.filter = null;
      applyTableFilter(type);
      render(type);
    }
  };
})();


// =========================================================================
// DAKOPEN v1602 — NPL INTELLIGENCE INTERACTIVE SUITE (PRESETS, TARGET <3%, SEARCH, TOP 5)
// =========================================================================
(function () {
  if (window.dakNplSuite) return;

  const fmtShort = v => {
    const n = Number(v) || 0, a = Math.abs(n);
    if (a >= 1e12) return 'Rp ' + (n / 1e12).toFixed(2).replace('.', ',') + ' T';
    if (a >= 1e9) return 'Rp ' + (n / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (a >= 1e6) return 'Rp ' + (n / 1e6).toFixed(1).replace('.', ',') + ' Jt';
    if (a >= 1e3) return 'Rp ' + (n / 1e3).toFixed(0) + ' Rb';
    return 'Rp ' + Math.round(n);
  };

  function getBaseMetrics(simType) {
    const st = window.app && window.app.state;
    const key = simType === 'KUR' ? 'kur' : (simType === 'Kons' ? 'kons' : (simType === 'Prod' ? 'prod' : 'allnpl'));
    const base = st && st[key];
    if (!base) return null;
    if (simType === 'ALL') return { os: Number(base.total_os) || 0, npl: Number(base.npl_os) || 0 };
    if (simType === 'KUR') return { os: Number(base.kur_os) || 0, npl: Number(base.kur_npl) || 0 };
    if (simType === 'Kons') return { os: Number(base.cons_os) || 0, npl: Number(base.cons_npl) || 0 };
    if (simType === 'Prod') return { os: Number(base.prod_os) || 0, npl: Number(base.prod_npl) || 0 };
    return null;
  }

  window.dakNplSuite = {
    setPreset(slKey, pct) {
      const sl = document.getElementById('slide_os_' + slKey);
      if (!sl) return;
      sl.value = String(pct);
      if (window.app && typeof window.app.calcSim === 'function') window.app.calcSim(slKey);
      const simType = slKey === 'KONS' ? 'Kons' : (slKey === 'PROD' ? 'Prod' : slKey);
      if (window.dakNplCharts) window.dakNplCharts.setMode(simType, 'sim');
    },

    resetAll(simType, slKey) {
      const sl = document.getElementById('slide_os_' + slKey);
      if (sl) {
        sl.value = '0';
        if (window.app && typeof window.app.calcSim === 'function') window.app.calcSim(slKey);
      }
      this.clearSimSuffix(simType, 'NPL');
      this.clearSimSuffix(simType, 'KKR');
      if (window.dakKol1Sim && typeof window.dakKol1Sim.clear === 'function') window.dakKol1Sim.clear(simType, true);
      const box = document.getElementById('dakTargetBox_' + simType);
      if (box) box.hidden = true;
      if (window.showToast) window.showToast('Simulasi ' + simType + ' direset ke posisi aktual.', 'info');
    },

    calcTarget3(simType, slKey) {
      const box = document.getElementById('dakTargetBox_' + simType);
      if (!box) return;
      const m = getBaseMetrics(simType);
      if (!m || m.os <= 0) {
        if (window.showToast) window.showToast('Data belum termuat untuk menghitung target.', 'warning');
        return;
      }
      const k1 = (window.dakKol1Sim && window.dakKol1Sim.getTotals) ? window.dakKol1Sim.getTotals(simType) : { crash: 0, payoff: 0, count: 0 };
      const effNpl = Math.max(0, m.npl + (k1.crash || 0));
      const effOs = Math.max(1, m.os - (k1.payoff || 0));
      const curRatio = (effNpl / effOs) * 100;
      const target = 2.99;
      if (curRatio < 3.0) {
        box.innerHTML = `<div class="dak-target-ok"><i class="fas fa-circle-check"></i> <span>Rasio NPL saat ini <b>${curRatio.toFixed(2)}%</b> sudah berada di bawah batas sehat <b>3,00%</b>.</span> <button type="button" class="dak-target-close" onclick="this.closest('.dak-target-box').hidden=true">×</button></div>`;
        box.hidden = false;
        return;
      }
      // 1) Penyelamatan (NPL - X) / (OS - X) = t  =>  X = (NPL - t*OS) / (1 - t)
      const t = target / 100;
      const needHeal = Math.max(0, (effNpl - t * effOs) / (1 - t));
      // 2) Ekspansi (NPL) / (OS + Y) = t  =>  Y = (NPL / t) - OS
      const needExpand = Math.max(0, (effNpl / t) - effOs);

      box.innerHTML = `
        <div class="dak-target-head">
          <span><i class="fas fa-bullseye"></i> Strategi Turunkan NPL (${curRatio.toFixed(2)}% → &lt;3,00%)</span>
          <button type="button" class="dak-target-close" onclick="this.closest('.dak-target-box').hidden=true" aria-label="Tutup">×</button>
        </div>
        <div class="dak-target-grid">
          <div class="dak-target-opt">
            <small>Opsi 1 · Penyelamatan NPL</small>
            <b>${fmtShort(needHeal)}</b>
            <span>Pelunasan / restrukturisasi</span>
          </div>
          <div class="dak-target-opt">
            <small>Opsi 2 · Ekspansi Kredit Baru</small>
            <b>${fmtShort(needExpand)}</b>
            <span>Penambahan baki debet lancar</span>
          </div>
        </div>
        <button type="button" class="dak-target-auto" onclick="window.dakNplSuite.autoHealToTarget('${simType}', ${Math.ceil(needHeal)})">
          <i class="fas fa-wand-magic-sparkles"></i> Centang Otomatis Debitur Terbesar
        </button>`;
      box.hidden = false;
    },

    autoHealToTarget(simType, needHeal) {
      this.clearSimSuffix(simType, 'NPL');
      const tbody = document.getElementById('tbl' + simType + 'Npl');
      if (!tbody) return;
      const chks = Array.from(tbody.querySelectorAll('input[type="checkbox"][id^="chk_' + simType + '_NPL_"]'));
      if (!chks.length) {
        if (window.showToast) window.showToast('Tidak ada debitur NPL untuk disimulasikan.', 'warning');
        return;
      }
      let acc = 0, picked = 0;
      for (let i = 0; i < chks.length; i++) {
        if (acc >= needHeal) break;
        const chk = chks[i];
        const oc = chk.getAttribute('onclick') || '';
        const m = oc.match(/toggleSim\([^,]+,\s*\d+,\s*([\d.]+)/);
        const os = m ? Number(m[1]) : 0;
        if (!chk.checked) {
          chk.click();
          acc += os;
          picked++;
        }
      }
      if (window.dakNplCharts) window.dakNplCharts.setMode(simType, 'sim');
      if (window.showToast) window.showToast(`Otomatis memilih ${picked} debitur terbesar (${fmtShort(acc)}) untuk simulasi target <3%.`, 'success');
    },

    searchList(simType, suffix, query) {
      const id = 'tbl' + simType + (suffix === 'NPL' ? 'Npl' : 'Kkr');
      const tbody = document.getElementById(id);
      if (!tbody) return;
      const q = String(query || '').toLowerCase().trim();
      let vis = 0;
      tbody.querySelectorAll('tr').forEach(tr => {
        if (tr.classList.contains('dak-loadmore-row')) {
          tr.hidden = !!q;
          return;
        }
        const ok = !q || (tr.textContent || '').toLowerCase().indexOf(q) >= 0;
        tr.hidden = !ok;
        if (ok) vis++;
      });
      const cntEl = document.getElementById('dakCnt_' + simType + '_' + suffix);
      if (cntEl) cntEl.textContent = String(vis);
    },

    selectTop5(simType, suffix) {
      const id = 'tbl' + simType + (suffix === 'NPL' ? 'Npl' : 'Kkr');
      const tbody = document.getElementById(id);
      if (!tbody) return;
      const chks = Array.from(tbody.querySelectorAll('tr:not([hidden]) input[type="checkbox"][id^="chk_' + simType + '_' + suffix + '_"]')).slice(0, 5);
      if (!chks.length) {
        if (window.showToast) window.showToast('Tidak ada debitur yang dapat dipilih.', 'warning');
        return;
      }
      let count = 0;
      chks.forEach(c => { if (!c.checked) { c.click(); count++; } });
      if (window.dakNplCharts) window.dakNplCharts.setMode(simType, 'sim');
      if (window.showToast) {
        window.showToast(count > 0 ? `Memilih ${count} debitur terbesar ke simulasi ${suffix}.` : '5 debitur teratas sudah terpilih.', 'info');
      }
    },

    clearSimSuffix(simType, suffix) {
      const id = 'tbl' + simType + (suffix === 'NPL' ? 'Npl' : 'Kkr');
      const tbody = document.getElementById(id);
      if (!tbody) return;
      tbody.querySelectorAll('input[type="checkbox"][id^="chk_' + simType + '_' + suffix + '_"]:checked').forEach(c => c.click());
    }
  };
})();


// =========================================================================
// DAKOPEN v1603 — DEBTOR & PORTFOLIO DATA CENTER INTERACTIVE SUITE
// =========================================================================
(function () {
  if (window.dakDataSuite) return;

  function parseKolVal(r) {
    const k = Number(r && r.kol);
    return Number.isFinite(k) ? k : 1;
  }

  window.dakDataSuite = {
    syncCreditCounts(rows) {
      const list = Array.isArray(rows) ? rows : [];
      const c1 = list.filter(r => parseKolVal(r) === 1).length;
      const c2 = list.filter(r => parseKolVal(r) === 2).length;
      const cn = list.filter(r => parseKolVal(r) >= 3).length;
      const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v > 0 ? '(' + v + ')' : ''; };
      set('dakKrCntAll', list.length);
      set('dakKrCnt1', c1);
      set('dakKrCnt2', c2);
      set('dakKrCntNpl', cn);
    },

    filterCreditKol(kol) {
      if (window.dakMasterKredit && window.dakMasterKredit.hasLocal()) { window.dakMasterKredit.setKol(kol); return; }
      const src = window.__dakKrSourceRows || [];
      document.querySelectorAll('#dakKrToolbar [data-kr-kol]').forEach(b => {
        b.classList.toggle('is-on', b.dataset.krKol === kol);
      });
      let out = src;
      if (kol === '1') out = src.filter(r => parseKolVal(r) === 1);
      else if (kol === '2') out = src.filter(r => parseKolVal(r) === 2);
      else if (kol === 'NPL') out = src.filter(r => parseKolVal(r) >= 3);
      window.__dakKrFromFilter = true;
      try {
        if (typeof window.renderCreditRows === 'function') window.renderCreditRows(out);
      } finally {
        window.__dakKrFromFilter = false;
      }
    },

    exportCreditCSV() {
      const rows = window.__dakKrVisibleRows || window.__dakKrSourceRows || [];
      if (!rows.length) {
        if (window.showToast) window.showToast('Tidak ada data Master Kredit untuk diunduh.', 'warning');
        return;
      }
      const headers = ['No Loan', 'Nama Debitur', 'No PK', 'Unit', 'KOL', 'Plafond', 'Baki Debet', 'Tunggakan'];
      const escCsv = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const lines = [headers.join(',')];
      rows.forEach(r => {
        lines.push([
          escCsv(r.loan || ''),
          escCsv(r.nama || ''),
          escCsv(r.pk || ''),
          escCsv(r.br || ''),
          escCsv(r.kol || ''),
          Number(r.plafond || 0),
          Number(r.os || 0),
          Number(r.tgk || 0)
        ].join(','));
      });
      const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Master_Kredit_' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (window.showToast) window.showToast('Berhasil mengunduh ' + rows.length + ' data Master Kredit (CSV).', 'success');
    },

    setArchiveCat(cat) {
      document.querySelectorAll('#dakArchivePills [data-arc-cat]').forEach(b => {
        b.classList.toggle('is-on', b.dataset.arcCat === cat);
      });
      if (cat === 'NEW') {
        if (window.app && typeof window.app.filterNewFiles === 'function') window.app.filterNewFiles();
        return;
      }
      const sel = document.getElementById('filterCategory');
      if (sel) sel.value = cat;
      if (window.app && typeof window.app.filterArchive === 'function') window.app.filterArchive();
    },

    clearArchiveSel() {
      const chkAll = document.getElementById('checkAllPage');
      if (chkAll && chkAll.checked) {
        chkAll.checked = false;
        if (window.app && typeof window.app.togglePageSelection === 'function') window.app.togglePageSelection(chkAll);
      }
      document.querySelectorAll('#archive-grid input[type="checkbox"]:checked').forEach(c => c.click());
      const fbar = document.getElementById('dakArchiveFloatBar');
      if (fbar) fbar.hidden = true;
    },

    setJourneyFilter(f) {
      window.__dakJourneyFilter = f || 'ALL';
      document.querySelectorAll('#dakJourneyPills [data-jn-f]').forEach(b => {
        b.classList.toggle('is-on', b.dataset.jnF === window.__dakJourneyFilter);
      });
      if (typeof renderJourneyPage === 'function') renderJourneyPage();
    },

    openInArchive(nama) {
      if (window.app && typeof window.app.closeModal === 'function') window.app.closeModal('modalDetail');
      if (window.app && typeof window.app.switchTab === 'function') window.app.switchTab('view-archive');
      setTimeout(() => {
        const inp = document.getElementById('searchArchive');
        if (inp) {
          inp.value = String(nama || '').trim();
          if (window.app && typeof window.app.filterArchive === 'function') window.app.filterArchive();
        }
      }, 260);
    },

    openInJourney(loanId) {
      if (window.app && typeof window.app.closeModal === 'function') window.app.closeModal('modalDetail');
      if (window.app && typeof window.app.switchTab === 'function') window.app.switchTab('view-journey');
      setTimeout(() => {
        if (window.app && typeof window.app.showJourneyDetail === 'function') window.app.showJourneyDetail(loanId);
      }, 280);
    }
  };

  function injectDetailCrossLinks() {
    const modal = document.getElementById('modalDetail');
    if (!modal || modal.classList.contains('hidden')) return;
    const content = document.getElementById('detailContent') || modal.querySelector('.overflow-y-auto');
    if (!content || content.querySelector('.dak-cross-links') || content.querySelector('.dak-d-qchips')) return;
    const nameEl = modal.querySelector('#d_nama, .dd-name, h3');
    const loanEl = modal.querySelector('#d_loan, .dd-loan, .font-mono');
    const nama = nameEl ? nameEl.textContent.trim() : '';
    const loanMatch = loanEl ? (loanEl.textContent.match(/[A-Z0-9]{5,}/) || [''])[0] : '';
    if (!nama && !loanMatch) return;
    const bar = document.createElement('div');
    bar.className = 'dak-cross-links';
    const safeN = nama.replace(/'/g, "\\'");
    const safeL = loanMatch.replace(/'/g, "\\'");
    bar.innerHTML = `
      <span class="dak-cross-lbl"><i class="fas fa-link"></i> Akses Cepat Data:</span>
      <div class="dak-cross-btns">
        ${nama ? `<button type="button" class="dak-cross-btn" onclick="window.dakDataSuite.openInArchive('${safeN}')"><i class="fas fa-box-archive"></i> Posisi Arsip</button>` : ''}
        ${loanMatch ? `<button type="button" class="dak-cross-btn" onclick="window.dakDataSuite.openInJourney('${safeL}')"><i class="fas fa-route"></i> Timeline Riwayat</button>` : ''}
      </div>`;
    content.appendChild(bar);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const target = document.getElementById('detailContent') || document.getElementById('modalDetail');
    if (target) {
      new MutationObserver(() => setTimeout(injectDetailCrossLinks, 120)).observe(target, { childList: true, subtree: true });
    }
  });
})();


// =========================================================================
// DAKOPEN v1604 — PORTFOLIO INTELLIGENCE & CREDIT OPERATIONS INTERACTIVE SUITE
// =========================================================================
(function () {
  if (window.dakOpsExecSuite) return;

  const fmtRp = v => 'Rp ' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(Number(v) || 0));
  const fmtShort = v => {
    const n = Number(v) || 0, a = Math.abs(n);
    if (a >= 1e12) return 'Rp ' + (n / 1e12).toFixed(2).replace('.', ',') + ' T';
    if (a >= 1e9) return 'Rp ' + (n / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (a >= 1e6) return 'Rp ' + (n / 1e6).toFixed(1).replace('.', ',') + ' Jt';
    if (a >= 1e3) return 'Rp ' + (n / 1e3).toFixed(0) + ' Rb';
    return 'Rp ' + Math.round(n);
  };
  const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));
  const parseNum = s => {
    const n = Number(String(s || '').replace(/[^\d-]/g, ''));
    return Number.isFinite(n) ? n : 0;
  };
  const downloadCSV = (filename, headers, rows) => {
    if (!rows || !rows.length) {
      if (window.showToast) window.showToast('Tidak ada data untuk diunduh.', 'warning');
      return;
    }
    const escCsv = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const lines = [headers.join(',')].concat(rows.map(r => r.map(escCsv).join(',')));
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename + '_' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    if (window.showToast) window.showToast('Berhasil mengunduh ' + rows.length + ' baris (' + filename + '.csv).', 'success');
  };

  // --- Daily Collection Tracker (localStorage) ---
  const todayKey = () => 'dak_coll_done_' + new Date().toISOString().slice(0, 10);
  function getCollDone() {
    try { return new Set(JSON.parse(localStorage.getItem(todayKey()) || '[]')); } catch (e) { return new Set(); }
  }
  function saveCollDone(set) {
    try { localStorage.setItem(todayKey(), JSON.stringify(Array.from(set))); } catch (e) {}
  }

  // =========================================================================
  // A. PORTFOLIO INTELLIGENCE CENTER ENHANCERS
  // =========================================================================

  // 1. TOP OBLIGOR (view-top): Search + KOL Filter + Top Limit + CSV
  function enhanceTopObligor() {
    const view = document.getElementById('view-top');
    const wrap = view && view.querySelector('.bk-tablewrap');
    if (!view || !wrap || view.querySelector('#dakTopBar')) return;

    const bar = document.createElement('div');
    bar.id = 'dakTopBar';
    bar.className = 'dak-ops-bar';
    bar.innerHTML = `
      <div class="dak-ops-search"><i class="fas fa-magnifying-glass"></i><input type="search" id="dakTopQ" placeholder="Cari nama debitur / loan…" oninput="window.dakOpsExecSuite.filterTop()" autocomplete="off"/></div>
      <div class="dak-dc-pills is-compact" role="group">
        <button type="button" class="dak-dc-pill is-on" data-top-kol="ALL" onclick="window.dakOpsExecSuite.setTopKol('ALL')">Semua</button>
        <button type="button" class="dak-dc-pill" data-top-kol="1" onclick="window.dakOpsExecSuite.setTopKol('1')">KOL 1</button>
        <button type="button" class="dak-dc-pill" data-top-kol="2" onclick="window.dakOpsExecSuite.setTopKol('2')">KOL 2</button>
        <button type="button" class="dak-dc-pill" data-top-kol="NPL" onclick="window.dakOpsExecSuite.setTopKol('NPL')">NPL (3–5)</button>
      </div>
      <div class="dak-ops-right">
        <select id="dakTopLim" class="dak-ops-sel" onchange="window.dakOpsExecSuite.filterTop()" aria-label="Batas tampilan">
          <option value="999">Semua</option>
          <option value="10">Top 10</option>
          <option value="25">Top 25</option>
        </select>
        <button type="button" class="dak-kr-exportbtn" onclick="window.dakOpsExecSuite.exportTop()"><i class="fas fa-file-csv"></i> CSV</button>
      </div>`;
    wrap.parentNode.insertBefore(bar, wrap);
  }

  // 2. RISK MATRIX (view-risk): Interactive Threshold Bar (OS & Tenor)
  function enhanceRiskMatrix() {
    const view = document.getElementById('view-risk');
    if (!view || !window.__dakLastRisk || view.querySelector('#dakRiskBar')) return;
    const firstChild = view.firstElementChild;
    if (!firstChild) return;

    const bar = document.createElement('div');
    bar.id = 'dakRiskBar';
    bar.className = 'dak-ops-bar is-card';
    bar.innerHTML = `
      <div class="dak-ops-lbl"><i class="fas fa-sliders"></i> Batas Kuadran Risiko Tinggi:</div>
      <div class="dak-dc-pills is-compact">
        <span class="dak-ops-mini">OS &gt;</span>
        <button type="button" class="dak-dc-pill" data-rk-os="50000000" onclick="window.dakOpsExecSuite.setRiskThresh(50000000, null)">50 Jt</button>
        <button type="button" class="dak-dc-pill is-on" data-rk-os="100000000" onclick="window.dakOpsExecSuite.setRiskThresh(100000000, null)">100 Jt</button>
        <button type="button" class="dak-dc-pill" data-rk-os="250000000" onclick="window.dakOpsExecSuite.setRiskThresh(250000000, null)">250 Jt</button>
      </div>
      <div class="dak-dc-pills is-compact">
        <span class="dak-ops-mini">Tenor &gt;</span>
        <button type="button" class="dak-dc-pill" data-rk-tn="24" onclick="window.dakOpsExecSuite.setRiskThresh(null, 24)">24 Bln</button>
        <button type="button" class="dak-dc-pill is-on" data-rk-tn="36" onclick="window.dakOpsExecSuite.setRiskThresh(null, 36)">36 Bln</button>
        <button type="button" class="dak-dc-pill" data-rk-tn="60" onclick="window.dakOpsExecSuite.setRiskThresh(null, 60)">60 Bln</button>
      </div>
      <div class="dak-ops-statpill" id="dakRiskSummary"></div>`;
    firstChild.insertBefore(bar, firstChild.firstChild);
    window.__dakRiskOS = 100000000;
    window.__dakRiskTn = 36;
    window.dakOpsExecSuite.updateRiskSummary();
  }

  // 3. VINTAGE (view-vintage): Interactive Cohort Summary Bar
  function enhanceVintage() {
    const view = document.getElementById('view-vintage');
    const data = window.__dakLastVintage;
    if (!view || !data || !Array.isArray(data.list) || view.querySelector('#dakVintageBar')) return;
    const firstChild = view.firstElementChild;
    if (!firstChild) return;

    const bar = document.createElement('div');
    bar.id = 'dakVintageBar';
    bar.className = 'dak-ops-bar is-card';
    bar.innerHTML = `
      <div class="dak-ops-lbl"><i class="fas fa-layer-group"></i> Ringkasan Cohort Tahun Pencairan:</div>
      <div class="dak-dc-pills is-compact" id="dakVintagePills">
        ${data.list.map(x => `<button type="button" class="dak-dc-pill" onclick="window.dakOpsExecSuite.showVintageCohort('${esc(x.year)}')"><b>${esc(x.year)}</b> · ${(Number(x.npl_pct)||0).toFixed(2)}%</button>`).join('')}
      </div>
      <div class="dak-ops-statpill" id="dakVintageInfo" hidden></div>`;
    firstChild.insertBefore(bar, firstChild.children[1] || firstChild.firstChild);
  }

  // 4. STRESS TEST (view-stress): 1-Click Macro Scenario Presets
  function enhanceStress() {
    const view = document.getElementById('view-stress');
    if (!view || view.querySelector('#dakStressPresets')) return;
    const firstChild = view.firstElementChild;
    if (!firstChild) return;

    const bar = document.createElement('div');
    bar.id = 'dakStressPresets';
    bar.className = 'dak-ops-bar is-card';
    bar.innerHTML = `
      <div class="dak-ops-lbl"><i class="fas fa-gauge-high"></i> Skenario Makro Cepat:</div>
      <div class="dak-dc-pills is-compact">
        <button type="button" class="dak-dc-pill is-on" onclick="window.dakOpsExecSuite.runStressPreset('normal', this)">Normal (Baseline)</button>
        <button type="button" class="dak-dc-pill" onclick="window.dakOpsExecSuite.runStressPreset('moderate', this)">Moderat (+15%)</button>
        <button type="button" class="dak-dc-pill" onclick="window.dakOpsExecSuite.runStressPreset('severe', this)">Berat (+35%)</button>
        <button type="button" class="dak-dc-pill" onclick="window.dakOpsExecSuite.runStressPreset('crisis', this)">Krisis (+60%)</button>
      </div>`;
    firstChild.insertBefore(bar, firstChild.firstChild);
  }

  // 5. CKPN (view-ckpn): Interactive Rate Simulator
  function enhanceCKPN() {
    const view = document.getElementById('view-ckpn');
    const data = window.__dakLastCKPN;
    if (!view || !data || !Array.isArray(data.buckets) || view.querySelector('#dakCkpnSim')) return;
    const firstChild = view.firstElementChild;
    if (!firstChild) return;

    const baseRates = data.buckets.map(b => Number(b.rate) || 0);
    const totalOS = data.buckets.reduce((a, b) => a + (Number(b.os) || 0), 0);
    const baseProv = data.buckets.reduce((a, b) => a + (Number(b.prov) || 0), 0);

    const box = document.createElement('div');
    box.id = 'dakCkpnSim';
    box.className = 'dak-ops-bar is-card flex-col items-stretch';
    box.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 w-full">
        <div class="dak-ops-lbl"><i class="fas fa-calculator"></i> Simulasi Tarif Pencadangan CKPN (Interaktif)</div>
        <button type="button" class="dak-dc-pill" onclick="window.dakOpsExecSuite.resetCKPN()"><i class="fas fa-rotate-left"></i> Reset Standar</button>
      </div>
      <div class="dak-ckpn-grid">
        ${data.buckets.map((b, i) => `
          <label class="dak-ckpn-item">
            <span>KOL ${b.k} <small>(${fmtShort(b.os)})</small></span>
            <div class="dak-ckpn-inp">
              <input type="number" step="0.5" min="0" max="100" value="${Number(b.rate || 0)}" data-ckpn-idx="${i}" data-ckpn-os="${Number(b.os || 0)}" data-ckpn-base="${baseRates[i]}" oninput="window.dakOpsExecSuite.recalcCKPN()"/>
              <span>%</span>
            </div>
          </label>`).join('')}
      </div>
      <div class="dak-ckpn-res" id="dakCkpnRes" data-base-prov="${baseProv}" data-total-os="${totalOS}">
        <span>Proyeksi CKPN: <b>${fmtRp(baseProv)}</b></span>
        <span>Coverage: <b>${totalOS > 0 ? (baseProv / totalOS * 100).toFixed(2) : '0.00'}%</b></span>
        <span id="dakCkpnDelta">Selisih: Rp 0</span>
      </div>`;
    firstChild.insertBefore(box, firstChild.children[1] || firstChild.firstChild);
  }

  // =========================================================================
  // B. CREDIT OPERATIONS CENTER ENHANCERS
  // =========================================================================

  // 6. MUTASI KREDIT (view-mutasi): Clickable KPI cards + Search + CSV
  function enhanceMutasi() {
    const view = document.getElementById('view-mutasi');
    if (!view || view.querySelector('#dakMutasiBar')) return;
    const cair = document.getElementById('m_val_cair');
    const lunas = document.getElementById('m_val_lunas');
    const drop = document.getElementById('m_val_drop');
    [
      [cair, 'NEW'],
      [lunas, 'LUNAS'],
      [drop, 'DROP']
    ].forEach(([el, tab]) => {
      const card = el && el.closest('.glass-card');
      if (card && !card.dataset.dakJump) {
        card.dataset.dakJump = tab;
        card.style.cursor = 'pointer';
        card.addEventListener('click', () => {
          const btn = view.querySelector(`[onclick*="'${tab}'"], [data-mut-tab="${tab}"]`);
          if (btn) btn.click();
          const list = view.querySelector('#mutasi-list-container, #mutasi_list, .bk-table, table');
          if (list) list.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    });

    const firstChild = view.firstElementChild;
    if (firstChild) {
      const bar = document.createElement('div');
      bar.id = 'dakMutasiBar';
      bar.className = 'dak-ops-bar is-card';
      bar.innerHTML = `
        <div class="dak-ops-search"><i class="fas fa-magnifying-glass"></i><input type="search" id="dakMutQ" placeholder="Cari debitur di daftar mutasi…" oninput="window.dakOpsExecSuite.filterMutasi(this.value)" autocomplete="off"/></div>
        <button type="button" class="dak-kr-exportbtn" onclick="window.dakOpsExecSuite.exportMutasi()"><i class="fas fa-file-csv"></i> Unduh CSV</button>`;
      firstChild.appendChild(bar);
    }
  }

  // 7. PENAGIHAN (view-collection): Priority Sort + Daily "Sudah Ditagih" Tracker
  function enhanceCollection() {
    const view = document.getElementById('view-collection');
    const searchWrap = view && view.querySelector('.bk-coll-search-wrap');
    if (!view || !searchWrap || view.querySelector('#dakCollTools')) return;

    const tools = document.createElement('div');
    tools.id = 'dakCollTools';
    tools.className = 'dak-coll-tools';
    tools.innerHTML = `
      <select id="dakCollSort" class="dak-ops-sel" onchange="window.dakOpsExecSuite.sortCollection(this.value)" aria-label="Urutkan prioritas penagihan">
        <option value="default">Urutan Default</option>
        <option value="tgk">Tunggakan Terbesar</option>
        <option value="os">Baki Debet Terbesar</option>
        <option value="kol">KOL Tertinggi</option>
      </select>
      <span class="dak-coll-prog" id="dakCollProg">0 / 0 Dihubungi Hari Ini</span>`;
    searchWrap.appendChild(tools);

    // Decorate existing rows with daily done state & auto-mark on WA click
    const done = getCollDone();
    const rows = view.querySelectorAll('#collection_list_wrapper .bk-crow');
    rows.forEach((row, idx) => {
      const key = (row.querySelector('.bk-crow-name, h4, b, strong')?.textContent || ('row_' + idx)).trim();
      row.dataset.collKey = key;
      if (done.has(key)) row.classList.add('is-called-today');
      const waBtn = row.querySelector('button[onclick*="WA"], button[onclick*="wa"], .bk-crow-act');
      if (waBtn && !waBtn.dataset.dakTrack) {
        waBtn.dataset.dakTrack = '1';
        waBtn.addEventListener('click', () => {
          const d = getCollDone();
          d.add(key);
          saveCollDone(d);
          row.classList.add('is-called-today');
          window.dakOpsExecSuite.syncCollProgress();
        });
      }
    });
    window.dakOpsExecSuite.syncCollProgress();
  }

  // 8. EARLY WARNING (view-watchlist): Risk Level Pills + Quick Search
  function enhanceWatchlist() {
    const view = document.getElementById('view-watchlist');
    const grid = document.getElementById('watchlist-grid');
    if (!view || !grid || view.querySelector('#dakWlBar')) return;

    const bar = document.createElement('div');
    bar.id = 'dakWlBar';
    bar.className = 'dak-ops-bar is-card';
    bar.innerHTML = `
      <div class="dak-ops-search"><i class="fas fa-magnifying-glass"></i><input type="search" id="dakWlQ" placeholder="Cari debitur early warning…" oninput="window.dakOpsExecSuite.filterWatchlist()" autocomplete="off"/></div>
      <div class="dak-dc-pills is-compact">
        <button type="button" class="dak-dc-pill is-on" data-wl-lv="ALL" onclick="window.dakOpsExecSuite.setWlLevel('ALL')">Semua</button>
        <button type="button" class="dak-dc-pill" data-wl-lv="CRITICAL" onclick="window.dakOpsExecSuite.setWlLevel('CRITICAL')">Critical</button>
        <button type="button" class="dak-dc-pill" data-wl-lv="WARNING" onclick="window.dakOpsExecSuite.setWlLevel('WARNING')">Warning</button>
        <button type="button" class="dak-dc-pill" data-wl-lv="STABLE" onclick="window.dakOpsExecSuite.setWlLevel('STABLE')">Stable</button>
      </div>`;
    grid.parentNode.insertBefore(bar, grid);
  }

  // 9. FRESH DROP (view-freshdrop): Pattern Filter Pills + Search + CSV
  function enhanceFreshDrop() {
    const cont = document.getElementById('fresh_list_container');
    if (!cont || !cont.querySelector('tbody tr') || cont.querySelector('#dakFreshBar')) return;

    const bar = document.createElement('div');
    bar.id = 'dakFreshBar';
    bar.className = 'dak-ops-bar';
    bar.innerHTML = `
      <div class="dak-ops-search"><i class="fas fa-magnifying-glass"></i><input type="search" id="dakFreshQ" placeholder="Cari debitur fresh drop…" oninput="window.dakOpsExecSuite.filterFresh()" autocomplete="off"/></div>
      <div class="dak-dc-pills is-compact">
        <button type="button" class="dak-dc-pill is-on" data-fr-p="ALL" onclick="window.dakOpsExecSuite.setFreshPat('ALL')">Semua</button>
        <button type="button" class="dak-dc-pill" data-fr-p="DPK" onclick="window.dakOpsExecSuite.setFreshPat('DPK')">KOL 1→2</button>
        <button type="button" class="dak-dc-pill" data-fr-p="NPL" onclick="window.dakOpsExecSuite.setFreshPat('NPL')">Jatuh NPL (≥3)</button>
      </div>
      <button type="button" class="dak-kr-exportbtn" onclick="window.dakOpsExecSuite.exportFresh()"><i class="fas fa-file-csv"></i> CSV</button>`;
    cont.insertBefore(bar, cont.firstChild);
  }

  // 10. JATUH TEMPO (view-maturity): Status Filter Pills + Quick Search
  function enhanceMaturity() {
    const cont = document.getElementById('maturity_list_container');
    if (!cont || !cont.querySelector('tbody tr') || cont.querySelector('#dakMatBar')) return;

    const bar = document.createElement('div');
    bar.id = 'dakMatBar';
    bar.className = 'dak-ops-bar';
    bar.innerHTML = `
      <div class="dak-ops-search"><i class="fas fa-magnifying-glass"></i><input type="search" id="dakMatQ" placeholder="Cari nama / No. PK jatuh tempo…" oninput="window.dakOpsExecSuite.filterMaturity()" autocomplete="off"/></div>
      <div class="dak-dc-pills is-compact">
        <button type="button" class="dak-dc-pill is-on" data-mat-s="ALL" onclick="window.dakOpsExecSuite.setMatStatus('ALL')">Semua</button>
        <button type="button" class="dak-dc-pill" data-mat-s="OVER" onclick="window.dakOpsExecSuite.setMatStatus('OVER')">Lewat JT</button>
        <button type="button" class="dak-dc-pill" data-mat-s="SOON" onclick="window.dakOpsExecSuite.setMatStatus('SOON')">≤ 30 Hari</button>
        <button type="button" class="dak-dc-pill" data-mat-s="LATER" onclick="window.dakOpsExecSuite.setMatStatus('LATER')">&gt; 30 Hari</button>
      </div>`;
    cont.insertBefore(bar, cont.firstChild);
  }

  // 11. HAPUS BUKU (view-writeoff): Search + Year Filter + CSV
  function enhanceWriteOff() {
    const tbody = document.getElementById('tblWriteOff');
    const card = tbody && tbody.closest('.glass-card');
    if (!card || !tbody.querySelector('tr') || card.querySelector('#dakWoBar')) return;

    const years = new Set();
    tbody.querySelectorAll('tr').forEach(tr => {
      const m = (tr.textContent || '').match(/\b(19|20)\d{2}\b/);
      if (m) years.add(m[0]);
    });
    const yrList = Array.from(years).sort((a, b) => Number(b) - Number(a)).slice(0, 6);

    const bar = document.createElement('div');
    bar.id = 'dakWoBar';
    bar.className = 'dak-ops-bar';
    bar.innerHTML = `
      <div class="dak-ops-search"><i class="fas fa-magnifying-glass"></i><input type="search" id="dakWoQ" placeholder="Cari debitur hapus buku…" oninput="window.dakOpsExecSuite.filterWO()" autocomplete="off"/></div>
      <div class="dak-dc-pills is-compact">
        <button type="button" class="dak-dc-pill is-on" data-wo-yr="ALL" onclick="window.dakOpsExecSuite.setWoYear('ALL')">Semua</button>
        ${yrList.map(y => `<button type="button" class="dak-dc-pill" data-wo-yr="${y}" onclick="window.dakOpsExecSuite.setWoYear('${y}')">${y}</button>`).join('')}
      </div>
      <button type="button" class="dak-kr-exportbtn" onclick="window.dakOpsExecSuite.exportWO()"><i class="fas fa-file-csv"></i> CSV</button>`;
    const scrollWrap = tbody.closest('.overflow-auto, .overflow-x-auto, .overflow-y-auto');
    if (scrollWrap) scrollWrap.parentNode.insertBefore(bar, scrollWrap);
  }

  // =========================================================================
  // PUBLIC API
  // =========================================================================
  window.dakOpsExecSuite = {
    // Top Obligor
    setTopKol(k) {
      window.__dakTopKol = k;
      document.querySelectorAll('#dakTopBar [data-top-kol]').forEach(b => b.classList.toggle('is-on', b.dataset.topKol === k));
      this.filterTop();
    },
    filterTop() {
      const q = (document.getElementById('dakTopQ')?.value || '').toLowerCase().trim();
      const kol = window.__dakTopKol || 'ALL';
      const lim = Number(document.getElementById('dakTopLim')?.value || 999);
      let shown = 0;
      document.querySelectorAll('#view-top tbody tr.bk-row').forEach(tr => {
        const txt = (tr.textContent || '').toLowerCase();
        const kMatch = (tr.querySelector('.bk-c-kol')?.textContent || '').match(/\d/);
        const kVal = kMatch ? Number(kMatch[0]) : 1;
        const okK = kol === 'ALL' ? true : (kol === 'NPL' ? kVal >= 3 : kVal === Number(kol));
        const okQ = !q || txt.indexOf(q) >= 0;
        const ok = okK && okQ && shown < lim;
        tr.hidden = !ok;
        if (ok) shown++;
      });
    },
    exportTop() {
      const list = window.__dakLastTop || [];
      downloadCSV('Top_Obligor', ['Peringkat', 'Loan', 'Nama', 'Unit', 'KOL', 'Baki Debet'], list.map((r, i) => [i + 1, r.loan || '', r.nama || '', r.br || '', r.kol || '', Number(r.os || 0)]));
    },

    // Risk Matrix
    setRiskThresh(os, tn) {
      if (os != null) {
        window.__dakRiskOS = os;
        document.querySelectorAll('#dakRiskBar [data-rk-os]').forEach(b => b.classList.toggle('is-on', Number(b.dataset.rkOs) === os));
      }
      if (tn != null) {
        window.__dakRiskTn = tn;
        document.querySelectorAll('#dakRiskBar [data-rk-tn]').forEach(b => b.classList.toggle('is-on', Number(b.dataset.rkTn) === tn));
      }
      this.updateRiskSummary();
    },
    updateRiskSummary() {
      const res = window.__dakLastRisk;
      const pts = Array.isArray(res) ? res : ((res && res.points) || []);
      const osT = window.__dakRiskOS || 100000000;
      const tnT = window.__dakRiskTn || 36;
      const hi = pts.filter(p => Number(p.x) > tnT && Number(p.y) > osT);
      const sum = hi.reduce((a, b) => a + (Number(b.y) || 0), 0);
      const el = document.getElementById('dakRiskSummary');
      if (el) el.innerHTML = `<i class="fas fa-triangle-exclamation text-rose-500"></i> Risiko Tinggi: <b>${hi.length} Debitur</b> · ${fmtShort(sum)}`;
    },

    // Vintage
    showVintageCohort(yr) {
      const data = window.__dakLastVintage;
      const item = data && Array.isArray(data.list) ? data.list.find(x => String(x.year) === String(yr)) : null;
      const info = document.getElementById('dakVintageInfo');
      if (!item || !info) return;
      info.innerHTML = `Cohort <b>${esc(item.year)}</b>: Total OS <b>${fmtShort(item.os || item.total_os || 0)}</b> · NPL <b>${(Number(item.npl_pct) || 0).toFixed(2)}%</b> (${item.noa || item.count || 0} rek)`;
      info.hidden = false;
    },

    // Stress Test
    runStressPreset(mode, btn) {
      document.querySelectorAll('#dakStressPresets .dak-dc-pill').forEach(b => b.classList.remove('is-on'));
      if (btn) btn.classList.add('is-on');
      if (typeof window.setScenario === 'function') {
        const map = { normal: 'reset', moderate: 'moderate', severe: 'severe', crisis: 'crisis' };
        try { window.setScenario(map[mode] || mode); } catch (e) {}
      }
      if (window.showToast) window.showToast('Skenario Stress Test: ' + mode.toUpperCase() + ' diterapkan.', 'info');
    },

    // CKPN Simulator
    recalcCKPN() {
      const resEl = document.getElementById('dakCkpnRes');
      if (!resEl) return;
      const baseProv = Number(resEl.dataset.baseProv) || 0;
      const totalOS = Number(resEl.dataset.totalOs) || 0;
      let proj = 0;
      document.querySelectorAll('#dakCkpnSim input[data-ckpn-os]').forEach(inp => {
        const os = Number(inp.dataset.ckpnOs) || 0;
        const rate = Math.max(0, Math.min(100, Number(inp.value) || 0));
        proj += os * (rate / 100);
      });
      const delta = proj - baseProv;
      const cov = totalOS > 0 ? (proj / totalOS * 100) : 0;
      const sign = delta > 0 ? '+' : '';
      const cls = delta > 0 ? 'text-rose-600 dark:text-rose-400' : (delta < 0 ? 'text-emerald-600 dark:text-emerald-400' : '');
      resEl.innerHTML = `
        <span>Proyeksi CKPN: <b>${fmtRp(proj)}</b></span>
        <span>Coverage: <b>${cov.toFixed(2)}%</b></span>
        <span class="${cls}">Selisih: <b>${sign}${fmtShort(delta)}</b></span>`;
    },
    resetCKPN() {
      document.querySelectorAll('#dakCkpnSim input[data-ckpn-base]').forEach(inp => { inp.value = inp.dataset.ckpnBase; });
      this.recalcCKPN();
    },

    // Mutasi Kredit
    filterMutasi(q) {
      const term = String(q || '').toLowerCase().trim();
      document.querySelectorAll('#view-mutasi .flex.flex-col.gap-3 > div').forEach(card => {
        card.hidden = !!term && (card.textContent || '').toLowerCase().indexOf(term) < 0;
      });
    },
    exportMutasi() {
      const m = window.__dakLastMutasi;
      const det = m && m.details;
      const all = []
        .concat((det && det.new_booking || []).map(x => ['NEW BOOKING', x.loan, x.nama, x.br, x.os]))
        .concat((det && det.repayment || []).map(x => ['REPAYMENT', x.loan, x.nama, x.br, x.os]))
        .concat((det && det.downgrade || []).map(x => ['QUALITY DROP', x.loan, x.nama, x.br, x.os]));
      downloadCSV('Mutasi_Kredit', ['Kategori', 'Loan', 'Nama', 'Unit', 'Nominal'], all);
    },

    // Penagihan
    sortCollection(by) {
      const wrap = document.getElementById('collection_list_wrapper');
      if (!wrap) return;
      const rows = Array.from(wrap.querySelectorAll('.bk-crow'));
      if (by === 'default') return;
      rows.sort((a, b) => {
        if (by === 'kol') {
          const ka = Number((a.textContent.match(/Kol\s*(\d)/i) || [0, 0])[1]);
          const kb = Number((b.textContent.match(/Kol\s*(\d)/i) || [0, 0])[1]);
          return kb - ka;
        }
        const numsA = (a.textContent.match(/Rp\s*[\d.]+/g) || []).map(parseNum);
        const numsB = (b.textContent.match(/Rp\s*[\d.]+/g) || []).map(parseNum);
        const idx = by === 'os' ? 1 : 0;
        return (numsB[idx] || 0) - (numsA[idx] || 0);
      });
      rows.forEach(r => wrap.appendChild(r));
    },
    syncCollProgress() {
      const rows = document.querySelectorAll('#collection_list_wrapper .bk-crow');
      const called = document.querySelectorAll('#collection_list_wrapper .bk-crow.is-called-today');
      const el = document.getElementById('dakCollProg');
      if (el) el.innerHTML = `<i class="fas fa-check-circle text-emerald-500"></i> <b>${called.length} / ${rows.length}</b> Dihubungi Hari Ini`;
    },

    // Watchlist
    setWlLevel(lv) {
      window.__dakWlLv = lv;
      document.querySelectorAll('#dakWlBar [data-wl-lv]').forEach(b => b.classList.toggle('is-on', b.dataset.wlLv === lv));
      this.filterWatchlist();
    },
    filterWatchlist() {
      const q = (document.getElementById('dakWlQ')?.value || '').toLowerCase().trim();
      const lv = window.__dakWlLv || 'ALL';
      document.querySelectorAll('#watchlist-grid > .watchlist-card').forEach(card => {
        const txt = (card.textContent || '').toUpperCase();
        const okLv = lv === 'ALL' || txt.indexOf(lv) >= 0;
        const okQ = !q || txt.toLowerCase().indexOf(q) >= 0;
        card.hidden = !(okLv && okQ);
      });
    },

    // Fresh Drop
    setFreshPat(p) {
      window.__dakFreshPat = p;
      document.querySelectorAll('#dakFreshBar [data-fr-p]').forEach(b => b.classList.toggle('is-on', b.dataset.frP === p));
      this.filterFresh();
    },
    filterFresh() {
      const q = (document.getElementById('dakFreshQ')?.value || '').toLowerCase().trim();
      const p = window.__dakFreshPat || 'ALL';
      document.querySelectorAll('#fresh_list_container tbody tr').forEach(tr => {
        const txt = (tr.textContent || '').toLowerCase();
        const kolCell = tr.querySelector('td[data-label="Perubahan Kol"]')?.textContent || '';
        const nums = kolCell.match(/\d/g) || [];
        const kNew = nums.length ? Number(nums[nums.length - 1]) : 2;
        const okP = p === 'ALL' ? true : (p === 'DPK' ? kNew === 2 : kNew >= 3);
        const okQ = !q || txt.indexOf(q) >= 0;
        tr.hidden = !(okP && okQ);
      });
    },
    exportFresh() {
      const list = (window.__dakLastFresh && window.__dakLastFresh.list) || [];
      downloadCSV('Fresh_Drop', ['Loan', 'Nama', 'Unit', 'Kol Lama', 'Kol Baru', 'Tunggakan', 'Baki Debet'], list.map(r => [r.loan, r.nama, r.br, r.kol_old, r.kol_new, Number(r.tgk || 0), Number(r.os || 0)]));
    },

    // Maturity
    setMatStatus(st) {
      window.__dakMatSt = st;
      document.querySelectorAll('#dakMatBar [data-mat-s]').forEach(b => b.classList.toggle('is-on', b.dataset.matS === st));
      this.filterMaturity();
    },
    filterMaturity() {
      const q = (document.getElementById('dakMatQ')?.value || '').toLowerCase().trim();
      const st = window.__dakMatSt || 'ALL';
      document.querySelectorAll('#maturity_list_container tbody tr').forEach(tr => {
        const txt = (tr.textContent || '').toLowerCase();
        const isOver = txt.indexOf('lewat') >= 0;
        const dMatch = txt.match(/(\d+)\s*hari/);
        const days = dMatch ? Number(dMatch[1]) : 999;
        const okS = st === 'ALL' ? true : (st === 'OVER' ? isOver : (st === 'SOON' ? (!isOver && days <= 30) : (!isOver && days > 30)));
        const okQ = !q || txt.indexOf(q) >= 0;
        tr.hidden = !(okS && okQ);
      });
    },

    // Write-Off
    setWoYear(yr) {
      window.__dakWoYr = yr;
      document.querySelectorAll('#dakWoBar [data-wo-yr]').forEach(b => b.classList.toggle('is-on', b.dataset.woYr === yr));
      this.filterWO();
    },
    filterWO() {
      const q = (document.getElementById('dakWoQ')?.value || '').toLowerCase().trim();
      const yr = window.__dakWoYr || 'ALL';
      document.querySelectorAll('#tblWriteOff tr').forEach(tr => {
        const txt = (tr.textContent || '').toLowerCase();
        const okY = yr === 'ALL' || txt.indexOf(yr) >= 0;
        const okQ = !q || txt.indexOf(q) >= 0;
        tr.hidden = !(okY && okQ);
      });
    },
    exportWO() {
      const list = (window.__dakLastWO && window.__dakLastWO.list) || [];
      downloadCSV('Hapus_Buku_WO', ['Loan', 'Nama', 'Unit', 'Tgl WO', 'Saldo'], list.map(r => [r.loan, r.nama, r.br, r.tgl_wo || r.tgl || '', Number(r.os || 0)]));
    }
  };

  function runAllEnhancers() {
    enhanceTopObligor();
    enhanceRiskMatrix();
    enhanceVintage();
    enhanceStress();
    enhanceCKPN();
    enhanceMutasi();
    enhanceCollection();
    enhanceWatchlist();
    enhanceFreshDrop();
    enhanceMaturity();
    enhanceWriteOff();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const sc = document.getElementById('bk-scroll') || document.body;
    let timer = null;
    new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(runAllEnhancers, 140);
    }).observe(sc, { childList: true, subtree: true });
    setTimeout(runAllEnhancers, 400);
  });
})();


// =========================================================================
// DAKOPEN v1606 — EXECUTIVE DASHBOARD INTERACTIVE SUITE
// =========================================================================
(function () {
  if (window.dakDashSuite) return;

  let dashData = null;
  let vizChart = null;
  let vizMode = 'unit';   // 'unit' | 'comp' | 'sektor'
  let vizMetric = 'os';   // 'os' | 'npl' (for unit) or 'os' | 'noa' (for comp/sektor)
  let kolMetric = 'os';   // 'os' | 'noa'
  let topKolFilter = 'ALL';

  const PALETTE = ['#2563eb', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4'];
  const isDark = () => document.documentElement.classList.contains('dark');
  const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));
  const fmtRp = v => 'Rp ' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(Number(v) || 0));
  const fmtShort = v => {
    const n = Number(v) || 0, a = Math.abs(n);
    if (a >= 1e12) return 'Rp ' + (n / 1e12).toFixed(2).replace('.', ',') + ' T';
    if (a >= 1e9) return 'Rp ' + (n / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (a >= 1e6) return 'Rp ' + (n / 1e6).toFixed(1).replace('.', ',') + ' Jt';
    if (a >= 1e3) return 'Rp ' + (n / 1e3).toFixed(0) + ' Rb';
    return 'Rp ' + Math.round(n);
  };
  const shortUnit = name => String(name || 'Lainnya')
    .replace(/KANTOR CABANG PENAJAM/i, 'KC PPU')
    .replace(/CAPEM\s+/i, 'KCP ')
    .replace(/\s+PENAJAM/i, '')
    .trim();

  const thresholdPlugin = {
    id: 'dakDashThreshold',
    afterDatasetsDraw(chart) {
      const opts = chart.config.options && chart.config.options.plugins && chart.config.options.plugins.dakDashThresh;
      if (!opts || !opts.enabled) return;
      const { ctx, chartArea, scales } = chart;
      const yScale = scales && scales.y;
      if (!chartArea || !yScale) return;
      const draw = (val, col, txt) => {
        if (val < yScale.min || val > yScale.max) return;
        const y = yScale.getPixelForValue(val);
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = col;
        ctx.moveTo(chartArea.left, y);
        ctx.lineTo(chartArea.right, y);
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.font = '700 10px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(txt, chartArea.right - 4, y - 4);
        ctx.restore();
      };
      draw(3, '#10b981', 'Sehat 3%');
      draw(5, '#ef4444', 'Maks 5%');
    }
  };

  function syncVizControls() {
    document.querySelectorAll('#dakDashViz [data-dv-mode]').forEach(b => {
      const on = b.dataset.dvMode === vizMode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const metWrap = document.getElementById('dakDashMetToggle');
    if (metWrap) {
      const b2 = metWrap.querySelector('button:nth-child(2)');
      if (b2) {
        if (vizMode === 'unit') {
          b2.dataset.dvMet = 'npl';
          b2.textContent = 'NPL %';
          if (vizMetric === 'noa') vizMetric = 'npl';
        } else {
          b2.dataset.dvMet = 'noa';
          b2.textContent = 'NOA';
          if (vizMetric === 'npl') vizMetric = 'noa';
        }
      }
      metWrap.querySelectorAll('button').forEach(b => b.classList.toggle('is-on', b.dataset.dvMet === vizMetric));
    }
    const sub = document.getElementById('dakDashVizSub');
    if (sub) {
      if (vizMode === 'unit') sub.textContent = 'Perbandingan ' + (vizMetric === 'npl' ? 'Rasio NPL (%)' : 'Baki Debet (Rp)') + ' antar-unit kerja · ketuk untuk rincian';
      else if (vizMode === 'comp') sub.textContent = 'Komposisi Produktif vs Konsumtif berdasarkan ' + (vizMetric === 'noa' ? 'Jumlah Rekening (NOA)' : 'Nominal Baki Debet (Rp)');
      else sub.textContent = 'Top 6 Sektor Ekonomi terbesar berdasarkan ' + (vizMetric === 'noa' ? 'Jumlah Rekening (NOA)' : 'Nominal Baki Debet (Rp)');
    }
  }

  function renderViz() {
    syncVizControls();
    const canvas = document.getElementById('dakDashCanvas');
    const side = document.getElementById('dakDashSide');
    if (!canvas || !dashData || typeof Chart === 'undefined') return;

    if (vizChart) {
      try { vizChart.destroy(); } catch (e) {}
      vizChart = null;
    }

    const dark = isDark();
    const textCol = dark ? '#cbd5e1' : '#334155';
    const gridCol = dark ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.22)';

    // MODE 1: PERFORMA UNIT / CABANG
    if (vizMode === 'unit') {
      const bp = dashData.branch_perf || {};
      const list = Object.keys(bp).map(k => {
        const o = bp[k] || {};
        const os = Number(o.os) || 0;
        const npl = Number(o.npl) || 0;
        const noa = Number(o.noa) || 0;
        const ratio = os > 0 ? (npl / os) * 100 : 0;
        return { raw: k, name: shortUnit(k), os, npl, noa, ratio };
      }).sort((a, b) => (vizMetric === 'npl' ? b.ratio - a.ratio : b.os - a.os)).slice(0, 8);

      if (side) {
        side.innerHTML = list.length ? list.map((u, idx) => `
          <button type="button" class="dak-npl-legitem" onclick="if(window.app&&window.app.openBranchModal)window.app.openBranchModal();">
            <span class="dak-npl-legdot" style="background:${vizMetric === 'npl' ? (u.ratio > 5 ? '#ef4444' : u.ratio > 3 ? '#f59e0b' : '#10b981') : PALETTE[idx % PALETTE.length]}"></span>
            <span class="dak-npl-legname"><b>${esc(u.name)}</b><small>${u.noa ? u.noa + ' rek · ' : ''}NPL ${u.ratio.toFixed(2)}%</small></span>
            <span class="dak-npl-legval">${vizMetric === 'npl' ? u.ratio.toFixed(2) + '%' : fmtShort(u.os)}</span>
          </button>`).join('') : '<div class="dak-npl-empty">Data performa unit belum tersedia.</div>';
      }

      const isNpl = vizMetric === 'npl';
      vizChart = new Chart(canvas, {
        type: 'bar',
        data: {
          labels: list.map(u => u.name),
          datasets: [{
            label: isNpl ? 'Rasio NPL (%)' : 'Baki Debet',
            data: list.map(u => isNpl ? Number(u.ratio.toFixed(2)) : u.os),
            backgroundColor: list.map((u, i) => isNpl ? (u.ratio > 5 ? '#ef4444' : u.ratio > 3 ? '#f59e0b' : '#10b981') : PALETTE[i % PALETTE.length]),
            borderRadius: 8,
            maxBarThickness: 38
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          onClick: () => { if (window.app && window.app.openBranchModal) window.app.openBranchModal(); },
          scales: {
            y: {
              beginAtZero: true,
              suggestedMax: isNpl ? 6 : undefined,
              grid: { color: gridCol },
              ticks: { color: textCol, font: { size: 10, weight: '600' }, callback: v => isNpl ? v + '%' : fmtShort(v).replace('Rp ', '') }
            },
            x: { grid: { display: false }, ticks: { color: textCol, font: { size: 10, weight: '700' } } }
          },
          plugins: {
            legend: { display: false },
            dakDashThresh: { enabled: isNpl },
            tooltip: {
              backgroundColor: 'rgba(15,23,42,0.94)',
              padding: 10,
              cornerRadius: 10,
              callbacks: {
                label: ctx => {
                  const u = list[ctx.dataIndex];
                  return [' Baki Debet: ' + fmtRp(u.os), ' NPL: ' + fmtRp(u.npl) + ' (' + u.ratio.toFixed(2) + '%)'];
                }
              }
            }
          }
        },
        plugins: [thresholdPlugin]
      });
      return;
    }

    // MODE 2: KOMPOSISI PORTOFOLIO (PRODUKTIF vs KONSUMTIF)
    if (vizMode === 'comp') {
      const k = dashData.kpi || {};
      const items = [
        { label: 'Kredit Produktif', os: Number(k.prod_os) || 0, noa: Number(k.prod_noa) || 0, col: '#2563eb', view: 'view-nplprod' },
        { label: 'Kredit Konsumtif', os: Number(k.cons_os) || 0, noa: Number(k.cons_noa) || 0, col: '#10b981', view: 'view-nplkonsumtif' }
      ];
      const vals = items.map(x => vizMetric === 'noa' ? x.noa : x.os);
      const tot = vals.reduce((a, b) => a + b, 0);

      if (side) {
        side.innerHTML = items.map(x => {
          const pct = tot > 0 ? ((vizMetric === 'noa' ? x.noa : x.os) / tot * 100).toFixed(1) : '0.0';
          return `<button type="button" class="dak-npl-legitem" onclick="if(window.app)window.app.switchTab('${x.view}');">
            <span class="dak-npl-legdot" style="background:${x.col}"></span>
            <span class="dak-npl-legname"><b>${x.label}</b><small>${x.noa.toLocaleString('id-ID')} rek · ${pct}%</small></span>
            <span class="dak-npl-legval">${vizMetric === 'noa' ? x.noa.toLocaleString('id-ID') + ' NOA' : fmtShort(x.os)}</span>
          </button>`;
        }).join('');
      }

      vizChart = new Chart(canvas, {
        type: 'doughnut',
        data: {
          labels: items.map(x => x.label),
          datasets: [{
            data: tot > 0 ? vals : [1],
            backgroundColor: tot > 0 ? items.map(x => x.col) : ['#e2e8f0'],
            borderColor: dark ? '#1e293b' : '#ffffff',
            borderWidth: 2,
            hoverOffset: 8
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '64%',
          onClick: (evt, els) => {
            if (els && els.length && items[els[0].index] && window.app) { const vw = items[els[0].index].view; setTimeout(() => window.app.switchTab(vw), 0); }
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: 'rgba(15,23,42,0.94)',
              padding: 10,
              cornerRadius: 10,
              callbacks: {
                label: ctx => {
                  const x = items[ctx.dataIndex];
                  const pct = tot > 0 ? ((vizMetric === 'noa' ? x.noa : x.os) / tot * 100).toFixed(1) : '0.0';
                  return [' Baki Debet: ' + fmtRp(x.os), ' Rekening: ' + x.noa.toLocaleString('id-ID') + ' (' + pct + '%)'];
                }
              }
            }
          }
        }
      });
      return;
    }

    // MODE 3: TOP 6 SEKTOR EKONOMI
    const rows = dashData.all_list || [];
    const smap = {};
    rows.forEach(r => {
      const key = String(r.sektor || 'Lainnya').trim() || 'Lainnya';
      if (!smap[key]) smap[key] = { key, os: 0, noa: 0 };
      smap[key].os += Number(r.os) || 0;
      smap[key].noa += 1;
    });
    const slist = Object.values(smap).sort((a, b) => (vizMetric === 'noa' ? b.noa - a.noa : b.os - a.os)).slice(0, 6);
    const stot = slist.reduce((a, x) => a + (vizMetric === 'noa' ? x.noa : x.os), 0);

    if (side) {
      side.innerHTML = slist.length ? slist.map((x, i) => {
        const pct = stot > 0 ? ((vizMetric === 'noa' ? x.noa : x.os) / stot * 100).toFixed(1) : '0.0';
        const safeK = x.key.replace(/'/g, "\\'");
        return `<button type="button" class="dak-npl-legitem" onclick="if(window.app&&window.app.openSectorModal)window.app.openSectorModal('${safeK}');">
          <span class="dak-npl-legdot" style="background:${PALETTE[i % PALETTE.length]}"></span>
          <span class="dak-npl-legname"><b>${esc(x.key)}</b><small>${x.noa.toLocaleString('id-ID')} rek · ${pct}%</small></span>
          <span class="dak-npl-legval">${vizMetric === 'noa' ? x.noa.toLocaleString('id-ID') + ' NOA' : fmtShort(x.os)}</span>
        </button>`;
      }).join('') : '<div class="dak-npl-empty">Data sektor belum tersedia.</div>';
    }

    vizChart = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: slist.map(x => x.key.length > 18 ? x.key.slice(0, 17) + '…' : x.key),
        datasets: [{
          label: vizMetric === 'noa' ? 'NOA' : 'Baki Debet',
          data: slist.map(x => vizMetric === 'noa' ? x.noa : x.os),
          backgroundColor: slist.map((_, i) => PALETTE[i % PALETTE.length]),
          borderRadius: 8,
          maxBarThickness: 24
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        onClick: (evt, els) => {
          if (els && els.length && slist[els[0].index] && window.app && window.app.openSectorModal) {
            window.app.openSectorModal(slist[els[0].index].key);
          }
        },
        scales: {
          x: {
            grid: { color: gridCol },
            ticks: { color: textCol, font: { size: 10, weight: '600' }, callback: v => vizMetric === 'noa' ? v : fmtShort(v).replace('Rp ', '') }
          },
          y: { grid: { display: false }, ticks: { color: textCol, font: { size: 10, weight: '700' } } }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(15,23,42,0.94)',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              title: items => slist[items[0].dataIndex] ? slist[items[0].dataIndex].key : '',
              label: ctx => {
                const x = slist[ctx.dataIndex];
                return [' Baki Debet: ' + fmtRp(x.os), ' Rekening: ' + x.noa.toLocaleString('id-ID')];
              }
            }
          }
        }
      }
    });
  }

  function renderKolStripMetric() {
    if (!dashData || !dashData.all_list) return;
    if (kolMetric === 'os') {
      if (window.dakKolStrip) window.dakKolStrip(dashData);
      return;
    }
    const rows = dashData.all_list || [];
    const cnt = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    const sum = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let totCnt = 0;
    rows.forEach(r => {
      const k = Math.round(Number(r.kol));
      if (k >= 1 && k <= 5) { cnt[k]++; sum[k] += Number(r.os) || 0; totCnt++; }
    });
    if (totCnt <= 0) return;
    const bar = document.getElementById('bk-kolbar');
    const leg = document.getElementById('bk-kollegend');
    if (!bar || !leg) return;
    [1, 2, 3, 4, 5].forEach((k, idx) => {
      const p = cnt[k] / totCnt * 100;
      const seg = bar.children[idx];
      if (seg) seg.style.flexGrow = String(Math.max(p, 0.6));
      const li = leg.children[idx];
      if (li) {
        const vEl = li.querySelector('.v');
        const sEl = li.querySelector('.s');
        if (vEl) vEl.textContent = p.toFixed(p < 10 ? 2 : 1).replace('.', ',') + '%';
        if (sEl) sEl.textContent = cnt[k].toLocaleString('id-ID') + ' debitur · ' + fmtShort(sum[k]);
      }
    });
  }

  new MutationObserver(() => {
    if (vizChart && dashData) renderViz();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  window.dakDashSuite = {
    onData(res) {
      dashData = res;
      renderViz();
      if (kolMetric === 'noa') setTimeout(renderKolStripMetric, 60);
    },
    setVizMode(m) {
      vizMode = m;
      renderViz();
    },
    setVizMetric(m) {
      vizMetric = m;
      renderViz();
    },
    setKolMetric(m) {
      kolMetric = m;
      document.querySelectorAll('#dakKolMetToggle button').forEach(b => b.classList.toggle('is-on', b.dataset.kolMet === m));
      renderKolStripMetric();
    },
    filterSektor(q) {
      const term = String(q || '').toLowerCase().trim();
      const box = document.getElementById('list-sektor-container');
      if (!box) return;
      Array.from(box.children).forEach(el => {
        el.hidden = !!term && (el.textContent || '').toLowerCase().indexOf(term) < 0;
      });
    },
    setTopKol(k) {
      topKolFilter = k;
      document.querySelectorAll('#dakDashTopBar [data-dt-kol]').forEach(b => b.classList.toggle('is-on', b.dataset.dtKol === k));
      this.filterTopNpl();
    },
    filterTopNpl() {
      const q = (document.getElementById('dakDashTopQ')?.value || '').toLowerCase().trim();
      const tbody = document.getElementById('tblTop');
      if (!tbody) return;
      tbody.querySelectorAll('tr').forEach(tr => {
        const txt = (tr.textContent || '').toLowerCase();
        const okK = topKolFilter === 'ALL' || txt.indexOf('kol ' + topKolFilter) >= 0;
        const okQ = !q || txt.indexOf(q) >= 0;
        tr.hidden = !(okK && okQ);
      });
    },
    exportTopNpl() {
      const list = (dashData && dashData.top_npl) || [];
      if (!list.length) {
        if (window.showToast) window.showToast('Daftar Top NPL belum tersedia.', 'warning');
        return;
      }
      const escCsv = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const lines = ['No Loan,Nama Debitur,Unit,KOL,Plafond,Baki Debet'].concat(
        list.map(r => [escCsv(r.loan), escCsv(r.nama), escCsv(r.br), escCsv(r.kol), Number(r.plafond || 0), Number(r.os || 0)].join(','))
      );
      const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Top_NPL_Global_' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (window.showToast) window.showToast('Berhasil mengunduh ' + list.length + ' data Top NPL Global.', 'success');
    },
    copyBriefing() {
      const k = dashData && dashData.kpi;
      if (!k) {
        if (window.showToast) window.showToast('Data dashboard belum selesai dimuat.', 'warning');
        return;
      }
      const hdrDate = document.getElementById('headerDate')?.textContent?.trim() || new Date().toLocaleDateString('id-ID');
      const nplPct = k.total_os > 0 ? (k.npl_os / k.total_os * 100).toFixed(2) : '0.00';
      const topUnit = document.getElementById('v_branch_top')?.textContent?.trim() || '-';
      const msg = [
        `*BRIEFING PORTOFOLIO KREDIT — DaKOPen*`,
        `Posisi Data: ${hdrDate}`,
        ``,
        `• Total Baki Debet: *${fmtRp(k.total_os)}* (${Number(k.noa || 0).toLocaleString('id-ID')} NOA)`,
        `• Rasio NPL: *${nplPct}%* (${fmtShort(k.npl_os)})`,
        `• Watchlist / KKR: *${fmtShort(k.kkr_os)}*`,
        `• Total Tunggakan: *${fmtShort(k.tunggakan)}*`,
        `• Produktif / Konsumtif: ${fmtShort(k.prod_os)} / ${fmtShort(k.cons_os)}`,
        `• ${topUnit}`
      ].join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(msg).then(() => {
          if (window.showToast) window.showToast('Ringkasan Briefing WA disalin ke clipboard!', 'success');
        });
      } else {
        if (window.showToast) window.showToast('Clipboard tidak didukung browser ini.', 'warning');
      }
    },
    togglePresentation() {
      const on = document.body.classList.toggle('dak-present-mode');
      const btn = document.getElementById('dakPresentBtn');
      if (btn) btn.innerHTML = on ? '<i class="fas fa-compress"></i><span>Keluar Rapat</span>' : '<i class="fas fa-expand"></i><span>Mode Rapat</span>';
      let pill = document.getElementById('dakPresentExit');
      if (on && !pill) {
        pill = document.createElement('button');
        pill.id = 'dakPresentExit';
        pill.type = 'button';
        pill.className = 'dak-present-exit';
        pill.innerHTML = '<i class="fas fa-compress"></i> Keluar Mode Rapat';
        pill.onclick = () => this.togglePresentation();
        document.body.appendChild(pill);
      } else if (!on && pill) {
        pill.remove();
      }
      setTimeout(() => { if (vizChart) vizChart.resize(); }, 220);
    }
  };
})();


// =========================================================================
// DAKOPEN v1607 — INTERACTIVE UPLOAD & DB MANAGER SUITE
// =========================================================================
(function () {
  if (window.dakUploadSuite) return;

  const fmtSize = b => {
    const n = Number(b) || 0;
    if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
    return n + ' B';
  };
  const isoDate = d => {
    const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  function wireDropzone() {
    const dz = document.getElementById('dakDropzone');
    const inp = document.getElementById('upFileRaw');
    if (!dz || !inp || dz.dataset.wired) return;
    dz.dataset.wired = '1';
    ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => {
      e.preventDefault();
      dz.classList.add('is-dragover');
    }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => {
      e.preventDefault();
      dz.classList.remove('is-dragover');
    }));
    dz.addEventListener('drop', e => {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) {
        try {
          const dt = new DataTransfer();
          dt.items.add(files[0]);
          inp.files = dt.files;
        } catch (err) {}
        if (window.app && typeof window.app.detectDateFromFile === 'function') window.app.detectDateFromFile(inp);
      }
    });
  }

  window.dakUploadSuite = {
    onOpen() {
      wireDropzone();
      const backBtn = document.getElementById('dakUpBackSettings');
      if (backBtn) {
        const isAdmin = !!(window.DAK_AUTH && window.DAK_AUTH.user && window.DAK_AUTH.user.role === 'admin');
        backBtn.classList.toggle('hidden', !isAdmin);
      }
      this.setTab('upload');
      this.checkOverwrite();
    },

    setTab(tab) {
      document.querySelectorAll('#modalUpload [data-up-tab]').forEach(b => b.classList.toggle('is-on', b.dataset.upTab === tab));
      const pUp = document.getElementById('dakUpTabUpload');
      const pDb = document.getElementById('dakUpTabDb');
      if (pUp) pUp.hidden = tab !== 'upload';
      if (pDb) pDb.hidden = tab !== 'db';
      if (tab === 'db' && window.app && typeof window.app.renderSheetManager === 'function') {
        window.app.renderSheetManager();
      }
    },

    clearFile() {
      const inp = document.getElementById('upFileRaw');
      if (inp) inp.value = '';
      const disp = document.getElementById('fileNameDisplay');
      if (disp) disp.textContent = 'Pilih file atau seret ke sini…';
      const meta = document.getElementById('dakFileMeta');
      if (meta) meta.textContent = 'Format: .xlsx, .xls, .csv · Maks. 10MB';
      const clr = document.getElementById('dakClearFileBtn');
      if (clr) clr.hidden = true;
      const pf = document.getElementById('dakUploadPreflight');
      if (pf) pf.hidden = true;
      const auto = document.getElementById('autoLabel');
      if (auto) auto.classList.add('hidden');
    },

    analyzeWorkbook(file, workbook, sheetName, worksheet) {
      const meta = document.getElementById('dakFileMeta');
      const clr = document.getElementById('dakClearFileBtn');
      const pf = document.getElementById('dakUploadPreflight');
      const over10 = file && file.size > 10 * 1024 * 1024;
      if (meta && file) {
        meta.innerHTML = `${fmtSize(file.size)} · Sheet: <b>${String(sheetName || 'Sheet1').replace(/</g, '&lt;')}</b>` + (over10 ? ' <span class="text-rose-500 font-bold">(Melebihi 10MB!)</span>' : '');
      }
      if (clr) clr.hidden = false;
      if (!pf || typeof XLSX === 'undefined') return;

      const raw = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '' });
      let hdrIdx = 0;
      for (let i = 0; i < Math.min(raw.length, 20); i++) {
        if (raw[i].join('|').toUpperCase().includes('BRNAME')) { hdrIdx = i; break; }
      }
      const cols = (raw[hdrIdx] || []).map(c => String(c || '').toUpperCase().trim());
      const rowCount = Math.max(0, raw.length - hdrIdx - 1);
      const checks = [
        { label: 'BRNAME', ok: cols.some(c => c.includes('BRNAME')) },
        { label: 'OS / Baki Debet', ok: cols.some(c => c.includes('BAKI') || c === 'OS' || c.includes('SALDO') || c.includes('CBAL')) },
        { label: 'KOL', ok: cols.some(c => c.includes('KOL') || c.includes('KOLEK')) },
        { label: 'PK / Loan', ok: cols.some(c => c.includes('PK') || c.includes('LOAN') || c.includes('ACCT') || c.includes('REK')) }
      ];
      const okAll = checks.every(x => x.ok);
      pf.innerHTML = `
        <div class="dak-pf-head">
          <span><i class="fas ${okAll ? 'fa-circle-check text-emerald-500' : 'fa-triangle-exclamation text-amber-500'}"></i> Pratinjau Pra-Upload</span>
          <b>${rowCount.toLocaleString('id-ID')} baris data</b>
        </div>
        <div class="dak-pf-chips">
          ${checks.map(c => `<span class="dak-pf-chip ${c.ok ? 'is-ok' : 'is-warn'}"><i class="fas ${c.ok ? 'fa-check' : 'fa-circle-exclamation'}"></i> ${c.label}</span>`).join('')}
        </div>`;
      pf.hidden = false;
      setTimeout(() => this.checkOverwrite(), 120);
    },

    setDatePreset(kind) {
      const inp = document.getElementById('upDate');
      if (!inp) return;
      const now = new Date();
      let target = new Date(now);
      if (kind === 'yesterday') target.setDate(now.getDate() - 1);
      else if (kind === 'eom') target = new Date(now.getFullYear(), now.getMonth(), 0);
      inp.value = isoDate(target);
      this.checkOverwrite();
    },

    checkOverwrite() {
      const box = document.getElementById('dakUploadOverwrite');
      const val = document.getElementById('upDate')?.value || '';
      if (!box) return;
      const snaps = (window.app && window.app.state && window.app.state.snaps) || [];
      const exists = val && snaps.some(x => x.date === val);
      if (exists) {
        box.innerHTML = `<i class="fas fa-triangle-exclamation"></i> <span>Snapshot tanggal <b>${val}</b> sudah ada di database. Melanjutkan upload akan <b>menimpa</b> data tanggal tersebut.</span>`;
        box.hidden = false;
      } else {
        box.hidden = true;
      }
    },

    syncStepper(pct, done) {
      const wrap = document.getElementById('dakUpStepper');
      if (!wrap) return;
      const step = done || pct >= 100 ? 4 : (pct >= 20 ? 3 : (pct >= 5 ? 2 : 1));
      wrap.querySelectorAll('.dak-up-step').forEach(el => {
        const n = Number(el.dataset.step);
        el.classList.toggle('is-done', n < step || (done && n === 4));
        el.classList.toggle('is-active', n === step && !done);
      });
    },

    filterSheets(q) {
      const term = String(q || '').toLowerCase().trim();
      document.querySelectorAll('#sheetManagerList .dak-sheet-row').forEach(row => {
        row.hidden = !!term && (row.textContent || '').toLowerCase().indexOf(term) < 0;
      });
    },

    selectAllSheets(flag) {
      document.querySelectorAll('#sheetManagerList .dak-sheet-row:not([hidden]) .sheet-delete-cb').forEach(cb => {
        cb.checked = !!flag;
      });
      if (window.app && typeof window.app.updateDeleteCount === 'function') window.app.updateDeleteCount();
    },

    selectOldSheets(days) {
      const cutoff = Date.now() - (days * 86400000);
      let count = 0;
      document.querySelectorAll('#sheetManagerList .dak-sheet-row').forEach(row => {
        const dStr = row.dataset.snapDate;
        const cb = row.querySelector('.sheet-delete-cb');
        if (!cb || !dStr) return;
        const ts = Date.parse(dStr);
        const isOld = Number.isFinite(ts) && ts < cutoff;
        cb.checked = isOld;
        if (isOld) count++;
      });
      if (window.app && typeof window.app.updateDeleteCount === 'function') window.app.updateDeleteCount();
      if (window.showToast) window.showToast(count > 0 ? `${count} snapshot lebih dari ${days} hari dipilih.` : `Tidak ada snapshot lebih lama dari ${days} hari.`, 'info');
    }
  };
})();


// =========================================================================
// DAKOPEN v1608 — INTERACTIVE DRILLDOWN (#modalSector) & BRANCH (#modalBranch) SUITE
// =========================================================================
(function () {
  if (window.dakModalSuite) return;

  let brMode = 'full';     // 'full' | 'compact'
  let brRiskOnly = false;

  const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));
  const fmtIDR = v => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(v) || 0);
  const fmtShortRp = v => {
    const n = Number(v) || 0, a = Math.abs(n);
    if (a >= 1e12) return 'Rp ' + (n / 1e12).toFixed(2).replace('.', ',') + ' T';
    if (a >= 1e9) return 'Rp ' + (n / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (a >= 1e6) return 'Rp ' + (n / 1e6).toFixed(1).replace('.', ',') + ' Jt';
    if (a >= 1e3) return 'Rp ' + (n / 1e3).toFixed(0) + ' Rb';
    return 'Rp ' + Math.round(n);
  };
  const fmtDiff = (now, prev, isBadIfUp = false, isRupiah = true) => {
    const diff = (Number(now) || 0) - (Number(prev) || 0);
    const pct = prev ? ((diff / prev) * 100).toFixed(1) : (now > 0 ? '100' : '0');
    if (diff === 0) return '<span class="inline-block px-1.5 py-0.5 rounded bg-slate-100/70 dark:bg-slate-700/60 text-slate-400 text-[10px] font-black">Tetap</span>';
    const sign = diff > 0 ? '+' : '';
    const arrow = diff > 0 ? '▲' : '▼';
    const isBad = isBadIfUp ? diff > 0 : diff < 0;
    const color = isBad
      ? 'text-rose-600 bg-rose-100/70 border-rose-200 dark:bg-rose-900/30 dark:border-rose-800/50 dark:text-rose-300'
      : 'text-emerald-600 bg-emerald-100/70 border-emerald-200 dark:bg-emerald-900/30 dark:border-emerald-800/50 dark:text-emerald-300';
    const abs = Math.abs(diff);
    const shortVal = isRupiah
      ? (abs >= 1e9 ? 'Rp ' + (abs / 1e9).toFixed(2).replace(/\.00$/, '') + 'M' : abs >= 1e6 ? 'Rp ' + (abs / 1e6).toFixed(0) + 'Jt' : 'Rp ' + new Intl.NumberFormat('id-ID').format(abs))
      : new Intl.NumberFormat('id-ID').format(abs);
    return `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-black ${color}"><span>${arrow}</span><span>${sign}${shortVal} (${sign}${pct}%)</span></span>`;
  };

  window.dakModalSuite = {
    // --- A. #modalSector (Drilldown) ---
    toggleDrillFilters() {
      const adv = document.getElementById('dakDrillAdvFilters');
      const btn = document.getElementById('dakDrillFilterToggle');
      if (!adv) return;
      const open = adv.classList.toggle('is-open');
      if (btn) btn.classList.toggle('is-on', open);
    },

    clickDrillKpi(kolVal) {
      const sel = document.getElementById('drillKolFilter');
      if (sel) sel.value = kolVal || '';
      if (typeof window.applyPortfolioDrilldownFilters === 'function') window.applyPortfolioDrilldownFilters();
    },

    syncDrillKpiState(kolVal) {
      const activeKey = kolVal === 'KKR' ? 'KKR' : (kolVal === 'NPL' ? 'NPL' : (!kolVal ? 'ALL' : ''));
      document.querySelectorAll('#dakDrillKpis [data-dkpi]').forEach(btn => {
        btn.classList.toggle('is-active', btn.dataset.dkpi === activeKey);
      });
    },

    applyDrillSort(val) {
      this.sortCurrentDrillData(val);
      if (window.appState) window.appState.drillPage = 1;
      if (typeof window.renderPortfolioDrilldownPage_ === 'function') window.renderPortfolioDrilldownPage_();
    },

    sortCurrentDrillData(explicitVal) {
      const data = window.appState && window.appState.currentSectorData;
      if (!Array.isArray(data)) return;
      const v = explicitVal || (document.getElementById('drillSortSelect')?.value || 'os_desc');
      data.sort((a, b) => {
        if (v === 'kol_desc') return (Number(b.kol) || 1) - (Number(a.kol) || 1) || (Number(b.os) || 0) - (Number(a.os) || 0);
        if (v === 'tgk_desc') return (Number(b.tgk) || 0) - (Number(a.tgk) || 0);
        if (v === 'nama_asc') return String(a.nama || '').localeCompare(String(b.nama || ''), 'id');
        return (Number(b.os) || 0) - (Number(a.os) || 0);
      });
    },

    exportDrillCSV() {
      const rows = (window.appState && window.appState.currentSectorData) || [];
      if (!rows.length) {
        if (window.showToast) window.showToast('Tidak ada data debitur untuk diunduh.', 'warning');
        return;
      }
      const escCsv = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const title = (document.getElementById('modalSectorTitle')?.textContent || 'Rincian_Portofolio').replace(/[^\w]+/g, '_');
      const lines = ['No Loan,Nama Debitur,Unit,Sektor Ekonomi,KOL,Plafon,Baki Debet,Tunggakan'].concat(
        rows.map(r => [escCsv(r.loan), escCsv(r.nama), escCsv(r.br), escCsv(r.sektor), Number(r.kol || 1), Number(r.plafond || 0), Number(r.os || 0), Number(r.tgk || 0)].join(','))
      );
      const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = title + '_' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (window.showToast) window.showToast('Berhasil mengunduh ' + rows.length.toLocaleString('id-ID') + ' debitur (CSV).', 'success');
    },

    // --- B. #modalBranch (Kinerja Unit Kerja) ---
    setBranchMode(mode) {
      brMode = mode;
      document.querySelectorAll('#dakBrModeToggle button').forEach(b => b.classList.toggle('is-on', b.dataset.brMode === mode));
      this.renderBranchView();
    },

    toggleBranchRisk() {
      brRiskOnly = !brRiskOnly;
      const btn = document.getElementById('dakBrRiskBtn');
      if (btn) btn.classList.toggle('is-on', brRiskOnly);
      this.renderBranchView();
    },

    drillBranch(branchName, kolFilter) {
      if (window.app && typeof window.app.closeBranchModal === 'function') window.app.closeBranchModal();
      const targetBr = String(branchName || '').trim();
      setTimeout(() => {
        if (typeof window.openPortfolioDrilldown === 'function') {
          window.openPortfolioDrilldown({
            title: targetBr.toUpperCase(),
            label: kolFilter === 'NPL' ? 'Debitur NPL (KOL 3–5) Unit ' + targetBr : (kolFilter === 'KKR' ? 'Debitur KKR (KOL 2–5) Unit ' + targetBr : 'Seluruh Debitur Unit ' + targetBr),
            sector: '',
            test: r => String(r.br || '').trim().toUpperCase() === targetBr.toUpperCase()
          });
          if (kolFilter) {
            const sel = document.getElementById('drillKolFilter');
            if (sel) { sel.value = kolFilter; window.applyPortfolioDrilldownFilters(); }
          }
        }
      }, 180);
    },

    focusBranchGlobal(branchName) {
      if (window.app && typeof window.app.closeBranchModal === 'function') window.app.closeBranchModal();
      const sel = document.getElementById('selBranch');
      if (sel) {
        const opt = Array.from(sel.options).find(o => o.value.toUpperCase() === String(branchName || '').toUpperCase() || o.textContent.toUpperCase().includes(String(branchName || '').toUpperCase()));
        if (opt) {
          sel.value = opt.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          if (window.showToast) window.showToast('Filter global difokuskan ke: ' + branchName, 'success');
          return;
        }
      }
      if (window.showToast) window.showToast('Unit ' + branchName + ' dipilih.', 'info');
    },

    renderBranchView() {
      const container = document.getElementById('list-modal-branch');
      const stats = window.__dakBranchStatsCache || (window.app && window.app.state && window.app.state.branch_perf);
      if (!container || !stats) return;

      const q = (document.getElementById('dakBrSearch')?.value || '').toLowerCase().trim();
      const sortBy = document.getElementById('dakBrSort')?.value || 'os';
      let globalOs = 0;
      Object.values(stats).forEach(v => { globalOs += (Number(v.os) || 0); });

      let list = Object.keys(stats).map(br => {
        const d = stats[br] || {};
        const os = Number(d.os) || 0;
        const npl = Number(d.npl) || 0;
        const kkr = Number(d.kkr) || 0;
        const pNpl = os > 0 ? (npl / os * 100) : 0;
        const pKkr = os > 0 ? (kkr / os * 100) : 0;
        const pPort = globalOs > 0 ? (os / globalOs * 100) : 0;
        const growth = os - (Number(d.prev_os) || 0);
        return { br, d, os, npl, kkr, pNpl, pKkr, pPort, growth, cair: Number(d.cair_os) || 0 };
      });

      if (q) list = list.filter(x => x.br.toLowerCase().includes(q));
      if (brRiskOnly) list = list.filter(x => x.pNpl > 5);

      list.sort((a, b) => {
        if (sortBy === 'npl') return b.pNpl - a.pNpl;
        if (sortBy === 'growth') return b.growth - a.growth;
        if (sortBy === 'cair') return b.cair - a.cair;
        return b.os - a.os;
      });

      if (!list.length) {
        container.innerHTML = '<div class="p-10 text-center text-xs font-bold text-slate-400"><i class="fas fa-building-circle-xmark text-3xl mb-2 block opacity-40"></i>Tidak ada unit kerja yang cocok dengan filter.</div>';
        return;
      }

      const isMob = window.innerWidth < 640;
      const fmtSeg = v => isMob ? fmtShortRp(v) : fmtIDR(v);

      container.innerHTML = list.map((item, i) => {
        const { br, d, pNpl, pKkr, pPort } = item;
        const safeBr = br.replace(/'/g, "\\'");
        const badgeNPL = pNpl > 5
          ? 'bg-red-500 text-white border-transparent'
          : (pNpl > 3 ? 'bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-900/50 dark:text-orange-300' : 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-900/50 dark:text-emerald-300');

        if (brMode === 'compact') {
          return `
          <div class="dak-br-compact-card" onclick="window.dakModalSuite.drillBranch('${safeBr}','')">
            <div class="dak-br-c-top">
              <div class="min-w-0">
                <div class="font-black text-xs sm:text-sm text-slate-800 dark:text-white uppercase truncate">${esc(br)}</div>
                <div class="text-[10px] font-bold text-slate-500 mt-0.5">${d.noa || 0} NOA · Porsi ${pPort.toFixed(1)}%</div>
              </div>
              <div class="text-right shrink-0">
                <div class="font-mono font-black text-blue-600 dark:text-blue-400 text-xs sm:text-sm">${fmtShortRp(d.os)}</div>
                <span class="inline-block mt-0.5 px-1.5 py-0.5 rounded border text-[10px] font-black ${badgeNPL}">NPL ${pNpl.toFixed(2)}%</span>
              </div>
            </div>
            <div class="dak-br-pbar"><span style="width:${Math.min(100, pPort).toFixed(1)}%"></span></div>
            <div class="flex items-center justify-between gap-2 mt-1.5">
              <div>${fmtDiff(d.os, d.prev_os, false, true)}</div>
              <div class="flex items-center gap-1.5">
                <button type="button" class="dak-br-actmini" onclick="event.stopPropagation();window.dakModalSuite.drillBranch('${safeBr}','NPL')">NPL ›</button>
                <button type="button" class="dak-br-actmini is-focus" onclick="event.stopPropagation();window.dakModalSuite.focusBranchGlobal('${safeBr}')">Fokus</button>
              </div>
            </div>
          </div>`;
        }

        return `
        <div class="bg-white/95 dark:bg-slate-800/90 rounded-[1.35rem] p-3.5 sm:p-4 shadow-sm border border-slate-200 dark:border-slate-700 hover:border-purple-300 transition-all flex flex-col gap-3">
          <div class="flex justify-between items-start border-b border-dashed border-slate-200 dark:border-slate-700 pb-2.5 gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
              <div class="w-9 h-9 rounded-xl bg-purple-50 dark:bg-purple-900/30 text-purple-600 flex items-center justify-center font-black border border-purple-200 dark:border-purple-800/50 shrink-0"><i class="fas fa-building text-xs"></i></div>
              <div class="min-w-0">
                <div class="font-black text-xs sm:text-sm text-slate-800 dark:text-white uppercase tracking-tight truncate">${esc(br)}</div>
                <div class="text-[10px] font-bold text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap">
                  <span><i class="fas fa-users text-blue-400"></i> ${d.noa || 0} NOA</span>
                  ${fmtDiff(d.noa, d.prev_noa, false, false)}
                  <span>· Porsi ${pPort.toFixed(1)}%</span>
                </div>
              </div>
            </div>
            <div class="text-right shrink-0">
              <div class="font-mono font-black text-blue-600 dark:text-blue-400 text-xs sm:text-sm leading-tight" title="${fmtIDR(d.os)}">${isMob ? fmtShortRp(d.os) : fmtIDR(d.os)}</div>
              <div class="mt-1">${fmtDiff(d.os, d.prev_os, false, true)}</div>
            </div>
          </div>

          <div class="dak-br-pbar"><span style="width:${Math.min(100, pPort).toFixed(1)}%"></span></div>

          <div class="grid grid-cols-3 gap-2">
            <div class="bg-slate-50 dark:bg-slate-900/40 p-2 rounded-xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center text-center">
              <span class="text-[10px] font-black text-teal-600 uppercase tracking-wider mb-0.5">Produktif</span>
              <span class="font-mono font-black text-slate-700 dark:text-slate-200 text-[11px] mb-1" title="${fmtIDR(d.prod)}">${fmtSeg(d.prod)}</span>
              ${fmtDiff(d.prod, d.prev_prod, false, true)}
            </div>
            <div class="bg-slate-50 dark:bg-slate-900/40 p-2 rounded-xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center text-center">
              <span class="text-[10px] font-black text-indigo-600 uppercase tracking-wider mb-0.5">Konsumtif</span>
              <span class="font-mono font-black text-slate-700 dark:text-slate-200 text-[11px] mb-1" title="${fmtIDR(d.kons)}">${fmtSeg(d.kons)}</span>
              ${fmtDiff(d.kons, d.prev_kons, false, true)}
            </div>
            <div class="bg-slate-50 dark:bg-slate-900/40 p-2 rounded-xl border border-slate-100 dark:border-slate-700/50 flex flex-col items-center justify-center text-center">
              <span class="text-[10px] font-black text-emerald-600 uppercase tracking-wider mb-0.5">KUR</span>
              <span class="font-mono font-black text-slate-700 dark:text-slate-200 text-[11px] mb-1" title="${fmtIDR(d.kur)}">${fmtSeg(d.kur)}</span>
              ${fmtDiff(d.kur, d.prev_kur, false, true)}
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div class="flex flex-col gap-2">
              <div class="flex-1 bg-emerald-50 dark:bg-emerald-900/15 p-2 rounded-lg border border-emerald-100 dark:border-emerald-800/50 flex justify-between items-center gap-1">
                <span class="text-[10px] font-black text-emerald-700 dark:text-emerald-400 uppercase"><i class="fas fa-plus-circle"></i> Cair</span>
                <div class="text-right">
                  <div class="font-mono font-black text-emerald-700 dark:text-emerald-400 text-[10.5px]">+${fmtSeg(d.cair_os || 0)}</div>
                  <div class="text-[10px] font-bold text-emerald-600">${d.cair_noa || 0} Rek</div>
                </div>
              </div>
              <div class="flex-1 bg-rose-50 dark:bg-rose-900/15 p-2 rounded-lg border border-rose-100 dark:border-rose-800/50 flex justify-between items-center gap-1">
                <span class="text-[10px] font-black text-rose-700 dark:text-rose-400 uppercase"><i class="fas fa-check-double"></i> Lunas</span>
                <div class="text-right">
                  <div class="font-mono font-black text-rose-700 dark:text-rose-400 text-[10.5px]">-${fmtSeg(d.lunas_os || 0)}</div>
                  <div class="text-[10px] font-bold text-rose-600">${d.lunas_noa || 0} Rek</div>
                </div>
              </div>
            </div>
            <div class="flex flex-col gap-2">
              <button type="button" onclick="window.dakModalSuite.drillBranch('${safeBr}','KKR')" class="text-left bg-orange-50/70 dark:bg-orange-900/20 hover:bg-orange-100/70 p-2 rounded-lg border border-orange-200/70 dark:border-orange-800/50 flex flex-col justify-center cursor-pointer transition-colors" title="Klik untuk melihat debitur KKR unit ini">
                <div class="flex justify-between items-center mb-0.5 w-full">
                  <span class="text-[10px] font-black text-orange-600 uppercase">KKR (2–5) ›</span>
                  <span class="text-[10px] font-bold text-orange-700 bg-orange-100 dark:bg-orange-900/60 px-1.5 py-0.5 rounded">${pKkr.toFixed(2)}%</span>
                </div>
                <div class="font-mono font-black text-orange-600 dark:text-orange-300 text-[11px] mb-1">${fmtSeg(d.kkr)}</div>
                <div>${fmtDiff(d.kkr, d.prev_kkr, true, true)}</div>
              </button>
              <button type="button" onclick="window.dakModalSuite.drillBranch('${safeBr}','NPL')" class="text-left bg-red-50/70 dark:bg-red-900/20 hover:bg-red-100/70 p-2 rounded-lg border border-red-200/70 dark:border-red-800/50 flex flex-col justify-center cursor-pointer transition-colors" title="Klik untuk melihat debitur NPL unit ini">
                <div class="flex justify-between items-center mb-0.5 w-full">
                  <span class="text-[10px] font-black text-red-600 uppercase">NPL (3–5) ›</span>
                  <span class="text-[10px] font-bold border px-1.5 py-0.5 rounded ${badgeNPL}">${pNpl.toFixed(2)}%</span>
                </div>
                <div class="font-mono font-black text-red-600 dark:text-red-300 text-[11px] mb-1">${fmtSeg(d.npl)}</div>
                <div>${fmtDiff(d.npl, d.prev_npl, true, true)}</div>
              </button>
            </div>
          </div>

          <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/60">
            <button type="button" class="dak-br-actmini" onclick="window.dakModalSuite.drillBranch('${safeBr}','')"><i class="fas fa-users"></i> Lihat Debitur</button>
            <button type="button" class="dak-br-actmini is-focus" onclick="window.dakModalSuite.focusBranchGlobal('${safeBr}')"><i class="fas fa-crosshairs"></i> Fokus Unit Ini</button>
          </div>
        </div>`;
      }).join('');
    }
  };
})();


// =========================================================================
// DAKOPEN v1609 — INSTANT UX ENGINE (NON-BLOCKING LOADER, SKELETON & SWR CACHE)
// =========================================================================
(function () {
  if (window.dakInstantUX) return;

  const SWR_KEY = 'dakopen_swr_dash_v1609';
  let stepTimer = null;

  function setSplashStep(step) {
    const wrap = document.getElementById('dakLoaderSteps');
    if (!wrap) return;
    wrap.querySelectorAll('[data-lstep]').forEach(el => {
      const n = Number(el.dataset.lstep);
      el.classList.toggle('is-done', n < step);
      el.classList.toggle('is-active', n === step);
    });
  }

  function startSplashProgress() {
    clearInterval(stepTimer);
    let cur = 1;
    setSplashStep(1);
    const title = document.getElementById('loader-text');
    const msgs = {
      1: 'Memverifikasi sesi…',
      2: 'Memuat data portofolio…',
      3: 'Menyiapkan analitik kredit…'
    };
    if (title && (!title.textContent || title.textContent.includes('Menyiapkan'))) {
      title.textContent = msgs[1];
    }
    stepTimer = setInterval(() => {
      if (cur < 3) {
        cur++;
        setSplashStep(cur);
        if (title) title.textContent = msgs[cur];
      } else {
        clearInterval(stepTimer);
      }
    }, 900);
  }

  // Non-blocking conversion: once app shell has rendered data, never block the whole screen with #loader
  function enforceNonBlockingLoader() {
    const loader = document.getElementById('loader');
    if (!loader) return;
    const obs = new MutationObserver(() => {
      const shown = loader.style.display && loader.style.display !== 'none';
      if (!shown) {
        clearInterval(stepTimer);
        return;
      }
      if (document.body.classList.contains('dak-app-ready')) {
        // Redirect blocking loader to Top Progress Bar + Sync Pill!
        loader.style.display = 'none';
        const txt = document.getElementById('loader-text')?.textContent?.trim();
        const pill = document.getElementById('dak-sync-pill');
        const pTxt = document.getElementById('dak-sync-pill-txt');
        const bar = document.getElementById('dak-top-progress');
        if (bar) bar.classList.add('is-active');
        if (pill) {
          if (pTxt && txt) pTxt.textContent = txt;
          pill.hidden = false;
        }
      } else {
        startSplashProgress();
      }
    });
    obs.observe(loader, { attributes: true, attributeFilter: ['style'] });
  }

  // Stale-While-Revalidate: render last cached KPI & branch summary immediately on boot
  function hydrateFromCache() {
    try {
      const raw = localStorage.getItem(SWR_KEY);
      if (!raw) return false;
      const cached = JSON.parse(raw);
      if (!cached || !cached.kpi || !cached.ts) return false;
      // Ignore cache older than 7 days
      if (Date.now() - cached.ts > 7 * 86400000) return false;
      const fmtIDR = v => 'Rp ' + new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.round(Number(v) || 0));
      const k = cached.kpi;
      const setT = (id, v) => { const e = document.getElementById(id); if (e && v) e.textContent = v; };
      setT('v_os', fmtIDR(k.total_os));
      setT('v_tgk', fmtIDR(k.tunggakan));
      setT('v_noa', Number(k.noa || 0).toLocaleString('id-ID'));
      setT('v_prod', fmtIDR(k.prod_os));
      setT('v_cons', fmtIDR(k.cons_os));
      if (k.total_os > 0) setT('v_npl', ((Number(k.npl_os) || 0) / Number(k.total_os) * 100).toFixed(2) + '%');
      setT('v_kkr', fmtIDR(k.kkr_os));
      document.querySelectorAll('.bk-kpi.is-loading').forEach(c => c.classList.remove('is-loading'));
      document.body.classList.add('dak-app-ready');
      const loader = document.getElementById('loader');
      if (loader) loader.style.display = 'none';
      const pTxt = document.getElementById('dak-sync-pill-txt');
      if (pTxt) {
        pTxt.textContent = 'Menampilkan data terakhir · Memperbarui…';
        pTxt.dataset.locked = '1';
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  window.dakInstantUX = {
    onDashboardReady(res) {
      document.body.classList.add('dak-app-ready');
      clearInterval(stepTimer);
      const loader = document.getElementById('loader');
      if (loader) loader.style.display = 'none';
      const pTxt = document.getElementById('dak-sync-pill-txt');
      if (pTxt) delete pTxt.dataset.locked;
      // Save compact KPI + branch_perf snapshot for instant next boot
      try {
        if (res && res.kpi) {
          localStorage.setItem(SWR_KEY, JSON.stringify({
            ts: Date.now(),
            kpi: res.kpi
          }));
        }
      } catch (e) {}
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    enforceNonBlockingLoader();
    // Only hydrate cache if session token exists (user already logged in)
    if (localStorage.getItem('dakopen_token_v64')) {
      hydrateFromCache();
    }
  });
})();


// =========================================================================
// DAKOPEN v1612 — ULTRA-INTERACTIVE MASTER KREDIT ENGINE (0ms SEARCH, LIVE SYNCED CHARTS, CROSS-FILTER)
// =========================================================================
(function () {
  window.dakMasterKredit = null;

  let curKol = 'ALL';
  let curComp = '';
  let curSector = '';
  let chartMetric = 'os'; // 'os' | 'noa'
  let compLevel = 'leaf'; // 'leaf' | 'root'
  let exclLain = false;
  let limit = 50;
  let lastFiltered = [];
  let sortOverride = null;
  let compChart = null;
  let secChart = null;

  const PAL = ['#7c3aed', '#2563eb', '#10b981', '#f59e0b', '#e11d48', '#64748b'];
  const isDark = () => document.documentElement.classList.contains('dark');
  const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));
  const fmtIDR = v => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Math.round(Number(v) || 0));
  const fmtShort = v => {
    const n = Number(v) || 0, a = Math.abs(n);
    if (a >= 1e12) return 'Rp ' + (n / 1e12).toFixed(2).replace('.', ',') + ' T';
    if (a >= 1e9) return 'Rp ' + (n / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (a >= 1e6) return 'Rp ' + (n / 1e6).toFixed(1).replace('.', ',') + ' Jt';
    if (a >= 1e3) return 'Rp ' + (n / 1e3).toFixed(0) + ' Rb';
    return 'Rp ' + Math.round(n);
  };

  function getCompLabel(r) {
    if (window.dakSegEngine && typeof window.dakSegEngine.classify === 'function') {
      const m = window.dakSegEngine.classify(r);
      if (m && m.id !== 'lainnya') {
        if (compLevel === 'root') {
          return String(m.group || 'LAINNYA').split('>')[0].trim() || 'LAINNYA';
        }
        if (m.name) return m.name;
      }
    }
    if (r.seg && r.seg !== 'Lainnya') return String(r.seg).trim();
    if (r.gol || r.type || r.jenis) return String(r.gol || r.type || r.jenis).trim();
    const rawTags = Array.isArray(r.tags) ? r.tags.join(' ') : String(r.tags || '');
    const t = rawTags.toUpperCase();
    if (t.includes('KUR')) return 'Kredit KUR';
    if (t.includes('MIKRO')) return 'Produktif · Mikro';
    if (t.includes('KECIL')) return 'Produktif · Kecil';
    if (t.includes('MENENGAH')) return 'Produktif · Menengah';
    if (t.includes('PROD')) return 'Kredit Produktif';
    if (t.includes('KONS') || t.includes('CONS')) return 'Kredit Konsumtif';
    if (rawTags.trim()) return rawTags.trim();
    return 'Lainnya';
  }
  function getSecLabel(r) {
    return String(r.sektor || 'Lainnya').trim() || 'Lainnya';
  }

  function getLocalPool() {
    const d = window.app && window.app.state && window.app.state.data;
    if (d && Array.isArray(d.all_list) && d.all_list.length) return d.all_list;
    if (Array.isArray(window.allCreditData) && window.allCreditData.length) return window.allCreditData;
    return [];
  }

  function populateUnits(pool) {
    const sel = document.getElementById('dakKrUnitSel');
    if (!sel || sel.options.length > 1) return;
    const units = Array.from(new Set(pool.map(r => String(r.br || '').trim()).filter(Boolean))).sort();
    units.forEach(u => {
      const opt = document.createElement('option');
      opt.value = u;
      opt.textContent = u;
      sel.appendChild(opt);
    });
  }

  function renderActiveChips(q, unitVal) {
    const box = document.getElementById('dakKrActiveChips');
    if (!box) return;
    const chips = [];
    if (q) chips.push(`<button type="button" class="dak-kr-chip" onclick="var i=document.getElementById('searchCreditInput');if(i)i.value='';window.dakMasterKredit.apply();">Cari: <b>"${esc(q)}"</b> <span>×</span></button>`);
    if (curKol !== 'ALL') chips.push(`<button type="button" class="dak-kr-chip" onclick="window.dakMasterKredit.setKol('ALL')">KOL: <b>${curKol}</b> <span>×</span></button>`);
    if (unitVal && unitVal !== 'ALL') chips.push(`<button type="button" class="dak-kr-chip" onclick="var u=document.getElementById('dakKrUnitSel');if(u)u.value='ALL';window.dakMasterKredit.apply();">Unit: <b>${esc(unitVal)}</b> <span>×</span></button>`);
    if (curComp) chips.push(`<button type="button" class="dak-kr-chip is-purple" onclick="window.dakMasterKredit.toggleComp('')">Komposisi: <b>${esc(curComp)}</b> <span>×</span></button>`);
    if (curSector) chips.push(`<button type="button" class="dak-kr-chip is-orange" onclick="window.dakMasterKredit.toggleSector('')">Sektor: <b>${esc(curSector)}</b> <span>×</span></button>`);
    if (!chips.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.innerHTML = `<span class="dak-kr-chiplbl"><i class="fas fa-filter"></i> Filter aktif:</span>` + chips.join('') + `<button type="button" class="dak-kr-chipreset" onclick="window.dakMasterKredit.resetAll()">Reset Semua</button>`;
    box.hidden = false;
  }

  function renderLiveCharts(rows) {
    if (typeof Chart === 'undefined') return;
    const c1 = document.getElementById('chKr1');
    const c2 = document.getElementById('chKr2');
    const leg1 = document.getElementById('dakKrCompLeg');
    if (!c1 || !c2) return;

    const dark = isDark();
    const txtCol = dark ? '#cbd5e1' : '#334155';
    const gridCol = dark ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.22)';
    const isNoa = chartMetric === 'noa';

    // 1. Komposisi Kredit (Top 5 + Lainnya)
    const cmap = {};
    rows.forEach(r => {
      const k = getCompLabel(r);
      if (!cmap[k]) cmap[k] = { label: k, os: 0, noa: 0 };
      cmap[k].os += Number(r.os) || 0;
      cmap[k].noa += 1;
    });
    const cSorted = Object.values(cmap).sort((a, b) => (isNoa ? b.noa - a.noa : b.os - a.os));
    let cItems = cSorted.slice(0, 5);
    if (cSorted.length > 5) {
      const rest = cSorted.slice(5).reduce((acc, x) => { acc.os += x.os; acc.noa += x.noa; return acc; }, { label: 'Lainnya', os: 0, noa: 0, isRest: true });
      cItems.push(rest);
    }
    const cTot = cItems.reduce((a, x) => a + (isNoa ? x.noa : x.os), 0);

    if (leg1) {
      leg1.innerHTML = cItems.length ? cItems.map((x, i) => {
        const val = isNoa ? x.noa : x.os;
        const pct = cTot > 0 ? (val / cTot * 100).toFixed(1) : '0.0';
        const on = curComp && curComp === x.label;
        const safeL = x.label.replace(/'/g, "\\'");
        return `<button type="button" class="dak-kr-legbtn ${on ? 'is-active' : ''}" ${x.isRest ? 'disabled' : `onclick="window.dakMasterKredit.toggleComp('${safeL}')"`}>
          <span class="dak-kr-legdot" style="background:${PAL[i % PAL.length]}"></span>
          <span class="dak-kr-legtxt"><b>${esc(x.label)}</b><small>${pct}% · ${isNoa ? x.noa + ' rek' : fmtShort(x.os)}</small></span>
        </button>`;
      }).join('') : '<div class="text-[11px] text-slate-400 p-3 text-center">Tidak ada data</div>';
    }

    if (compChart) { try { compChart.destroy(); } catch (e) {} compChart = null; }
    if (typeof charts !== 'undefined' && charts.chKr1) { try { charts.chKr1.destroy(); } catch (e) {} delete charts.chKr1; }
    compChart = new Chart(c1.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: cItems.map(x => x.label),
        datasets: [{
          data: cTot > 0 ? cItems.map(x => isNoa ? x.noa : x.os) : [1],
          backgroundColor: cTot > 0 ? cItems.map((_, i) => PAL[i % PAL.length]) : ['#e2e8f0'],
          borderColor: dark ? '#1e293b' : '#ffffff',
          borderWidth: 2,
          hoverOffset: 7
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '64%',
        onClick: (evt, els) => {
          if (!els || !els.length) return;
          const it = cItems[els[0].index];
          if (it && !it.isRest) setTimeout(() => window.dakMasterKredit.toggleComp(it.label), 0);
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(15,23,42,0.94)',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: ctx => {
                const it = cItems[ctx.dataIndex];
                if (!it) return '';
                return [' ' + fmtIDR(it.os), ' ' + it.noa.toLocaleString('id-ID') + ' rekening'];
              }
            }
          }
        }
      }
    });

    // 2. Top 6 Sektor Ekonomi (with optional exclude "Sektor Lain")
    const smap = {};
    rows.forEach(r => {
      const k = getSecLabel(r);
      if (exclLain && /LAIN/i.test(k)) return;
      if (!smap[k]) smap[k] = { label: k, os: 0, noa: 0 };
      smap[k].os += Number(r.os) || 0;
      smap[k].noa += 1;
    });
    const sItems = Object.values(smap).sort((a, b) => (isNoa ? b.noa - a.noa : b.os - a.os)).slice(0, 6);

    if (secChart) { try { secChart.destroy(); } catch (e) {} secChart = null; }
    if (typeof charts !== 'undefined' && charts.chKr2) { try { charts.chKr2.destroy(); } catch (e) {} delete charts.chKr2; }
    secChart = new Chart(c2.getContext('2d'), {
      type: 'bar',
      data: {
        labels: sItems.map(x => x.label.length > 20 ? x.label.slice(0, 19) + '…' : x.label),
        datasets: [{
          label: isNoa ? 'NOA' : 'Baki Debet',
          data: sItems.map(x => isNoa ? x.noa : x.os),
          backgroundColor: sItems.map((x, i) => curSector && curSector === x.label ? '#ea580c' : PAL[i % PAL.length]),
          borderRadius: 7,
          maxBarThickness: 22
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        onClick: (evt, els) => {
          if (!els || !els.length) return;
          const it = sItems[els[0].index];
          if (it) setTimeout(() => window.dakMasterKredit.toggleSector(it.label), 0);
        },
        onHover: (evt, els) => { c2.style.cursor = els && els.length ? 'pointer' : 'default'; },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: gridCol },
            ticks: { color: txtCol, font: { size: 10, weight: '600' }, callback: v => isNoa ? v : fmtShort(v).replace('Rp ', '') }
          },
          y: {
            grid: { display: false },
            ticks: { color: txtCol, font: { size: 10, weight: '700' } }
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(15,23,42,0.94)',
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              title: items => sItems[items[0].dataIndex] ? sItems[items[0].dataIndex].label : '',
              label: ctx => {
                const it = sItems[ctx.dataIndex];
                if (!it) return '';
                return [' ' + fmtIDR(it.os), ' ' + it.noa.toLocaleString('id-ID') + ' rekening'];
              }
            }
          }
        }
      }
    });
  }

  function renderSlice() {
    const slice = lastFiltered.slice(0, limit);
    const tbPre = document.getElementById('creditTableBody');
    if (tbPre) tbPre.innerHTML = '';
    window.__dakKrFromFilter = true;
    try {
      if (typeof window.renderCreditRows === 'function') window.renderCreditRows(slice);
    } finally {
      window.__dakKrFromFilter = false;
    }
    window.__dakKrVisibleRows = lastFiltered;
    const tbody = document.getElementById('creditTableBody');
    if (tbody && lastFiltered.length > limit) {
      const rem = lastFiltered.length - limit;
      const tr = document.createElement('tr');
      tr.className = 'dak-loadmore-row';
      tr.innerHTML = `<td colspan="5" class="p-3 text-center"><button type="button" class="dak-loadmore-btn" onclick="window.dakMasterKredit.loadMore()">Tampilkan 50 Berikutnya (${rem.toLocaleString('id-ID')} tersisa)</button></td>`;
      tbody.appendChild(tr);
    }
  }

  window.dakMasterKredit = {
    hasLocal() {
      return getLocalPool().length > 0;
    },

    hi(text) {
      const safe = esc(text);
      const q = (document.getElementById('searchCreditInput')?.value || '').trim();
      if (!q || q.length < 2) return safe;
      try {
        const re = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
        return safe.replace(re, '<mark class="dak-hl">$1</mark>');
      } catch (e) { return safe; }
    },

    setMetric(m) {
      chartMetric = m === 'noa' ? 'noa' : 'os';
      document.querySelectorAll('#dakKrMetToggle button').forEach(b => b.classList.toggle('is-on', b.dataset.krMet === chartMetric));
      renderLiveCharts(lastFiltered);
    },

    setCompLevel(lvl) {
      compLevel = lvl === 'root' ? 'root' : 'leaf';
      curComp = '';
      document.querySelectorAll('#dakKrLvlToggle button').forEach(b => b.classList.toggle('is-on', b.dataset.krLvl === compLevel));
      this.apply();
    },

    toggleExclLain() {
      exclLain = !exclLain;
      const btn = document.getElementById('dakKrExclLain');
      if (btn) btn.classList.toggle('is-on', exclLain);
      renderLiveCharts(lastFiltered);
    },

    toggleComp(label) {
      curComp = (label && curComp !== label) ? label : '';
      this.apply();
    },

    toggleSector(label) {
      curSector = (label && curSector !== label) ? label : '';
      this.apply();
    },

    setKol(k) {
      curKol = k || 'ALL';
      document.querySelectorAll('#dakKrToolbar [data-kr-kol]').forEach(b => b.classList.toggle('is-on', b.dataset.krKol === curKol));
      this.apply();
    },

    toggleSort(key) {
      const sel = document.getElementById('dakKrSortSel');
      if (key === 'nama') sortOverride = sortOverride === 'nama_asc' ? 'nama_desc' : 'nama_asc';
      else sortOverride = sortOverride === 'os_desc' ? 'os_asc' : 'os_desc';
      if (sel && (sortOverride === 'os_desc' || sortOverride === 'nama_asc')) sel.value = sortOverride;
      this.apply();
    },

    resetAll() {
      curKol = 'ALL';
      curComp = '';
      curSector = '';
      const inp = document.getElementById('searchCreditInput');
      if (inp) inp.value = '';
      const uSel = document.getElementById('dakKrUnitSel');
      if (uSel) uSel.value = 'ALL';
      const sSel = document.getElementById('dakKrSortSel');
      if (sSel) sSel.value = 'os_desc';
      document.querySelectorAll('#dakKrToolbar [data-kr-kol]').forEach(b => b.classList.toggle('is-on', b.dataset.krKol === 'ALL'));
      this.apply('');
    },

    loadMore() {
      limit += 50;
      renderSlice();
    },

    renderCharts() {
      renderLiveCharts(lastFiltered.length ? lastFiltered : getLocalPool());
    },

    apply(explicitQuery) {
      const pool = getLocalPool();
      if (!pool.length) return;
      populateUnits(pool);

      const inp = document.getElementById('searchCreditInput');
      if (explicitQuery !== undefined && inp) inp.value = explicitQuery;
      const q = String(explicitQuery !== undefined ? explicitQuery : (inp ? inp.value : '')).trim().toLowerCase();
      const brGlobal = document.getElementById('selBranch')?.value || 'ALL';
      const unitVal = document.getElementById('dakKrUnitSel')?.value || 'ALL';
      const sortVal = sortOverride || document.getElementById('dakKrSortSel')?.value || 'os_desc';
      sortOverride = null;

      const base = pool.filter(r => {
        if (brGlobal !== 'ALL' && String(r.br || '').trim() !== brGlobal) return false;
        if (unitVal !== 'ALL' && String(r.br || '').trim() !== unitVal) return false;
        if (curComp && getCompLabel(r) !== curComp) return false;
        if (curSector && getSecLabel(r) !== curSector) return false;
        if (q) {
          const hay = (String(r.nama || '') + ' ' + String(r.loan || '') + ' ' + String(r.pk || '') + ' ' + String(r.br || '') + ' ' + String(r.sektor || '') + ' ' + String(r.gol || '') + ' ' + String(r.l0 || '') + ' ' + String(r.ly || '') + ' ' + String(r.fg || '') + ' ' + String(r.seg || '')).toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (window.dakDataSuite && window.dakDataSuite.syncCreditCounts) {
        window.dakDataSuite.syncCreditCounts(base);
      }

      const out = base.filter(r => {
        const k = parseInt(r.kol) || 1;
        if (curKol === '1') return k === 1;
        if (curKol === '2') return k === 2;
        if (curKol === 'NPL') return k >= 3;
        return true;
      });

      out.sort((a, b) => {
        if (sortVal === 'os_asc') return (Number(a.os) || 0) - (Number(b.os) || 0);
        if (sortVal === 'tgk_desc') return (Number(b.tgk) || 0) - (Number(a.tgk) || 0);
        if (sortVal === 'kol_desc') return (parseInt(b.kol) || 1) - (parseInt(a.kol) || 1) || (Number(b.os) || 0) - (Number(a.os) || 0);
        if (sortVal === 'nama_asc') return String(a.nama || '').localeCompare(String(b.nama || ''), 'id');
        if (sortVal === 'nama_desc') return String(b.nama || '').localeCompare(String(a.nama || ''), 'id');
        return (Number(b.os) || 0) - (Number(a.os) || 0);
      });

      lastFiltered = out;
      limit = 50;
      renderSlice();
      renderLiveCharts(out);
      renderActiveChips(q, unitVal);

      const totPoolOs = pool.reduce((a, r) => a + (Number(r.os) || 0), 0);
      const sumOs = out.reduce((a, r) => a + (Number(r.os) || 0), 0);
      const osEl = document.getElementById('kr_os');
      const noaEl = document.getElementById('kr_noa');
      const infoEl = document.getElementById('creditInfoStatus');
      const btnReset = document.getElementById('btnResetSearch');
      const isFiltered = !!(q || curKol !== 'ALL' || unitVal !== 'ALL' || curComp || curSector);
      if (osEl) osEl.textContent = fmtIDR(sumOs);
      if (noaEl) noaEl.textContent = out.length.toLocaleString('id-ID') + (isFiltered && totPoolOs > 0 ? ` (${(sumOs / totPoolOs * 100).toFixed(1)}%)` : '');
      if (infoEl) {
        infoEl.innerHTML = isFiltered
          ? `<span class="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 px-2 py-0.5 rounded">Instan</span> <b>${out.length.toLocaleString('id-ID')}</b> dari ${pool.length.toLocaleString('id-ID')} rekening`
          : `Portofolio penuh · ${out.length.toLocaleString('id-ID')} rekening`;
      }
      if (btnReset) btnReset.classList.toggle('hidden', !isFiltered);
    }
  };

  new MutationObserver(() => {
    if (lastFiltered.length && document.getElementById('chKr1')) renderLiveCharts(lastFiltered);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

  document.addEventListener('DOMContentLoaded', () => {
    const view = document.getElementById('view-kredit');
    if (!view) return;
    new MutationObserver(() => {
      const tb = document.getElementById('dakKrToolbar');
      if (tb && !tb.dataset.mkInit && window.dakMasterKredit.hasLocal()) {
        tb.dataset.mkInit = '1';
        const pending = window.__dakPendingCreditQuery || '';
        window.__dakPendingCreditQuery = '';
        setTimeout(() => window.dakMasterKredit.apply(pending), 40);
      }
    }).observe(view, { childList: true, subtree: true });
  });
})();


// =========================================================================
// DAKOPEN v1615 — INTERACTIVE KOL 1 DEBTOR SIMULATION SUITE (0ms SEARCH & SCENARIO BASKET)
// =========================================================================
(function () {
  if (window.dakKol1Sim) return;

  // State per NPL tab: { ALL: [ { loan, nama, br, os, mode: 'crash'|'payoff' } ], KUR: [], Kons: [], Prod: [] }
  const baskets = { ALL: [], KUR: [], Kons: [], Prod: [] };

  const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));
  const fmtRp = v => 'Rp ' + Math.round(Number(v) || 0).toLocaleString('id-ID');
  const fmtShort = v => {
    const n = Number(v) || 0, a = Math.abs(n);
    if (a >= 1e12) return 'Rp ' + (n / 1e12).toFixed(2).replace('.', ',') + ' T';
    if (a >= 1e9) return 'Rp ' + (n / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (a >= 1e6) return 'Rp ' + (n / 1e6).toFixed(1).replace('.', ',') + ' Jt';
    if (a >= 1e3) return 'Rp ' + (n / 1e3).toFixed(0) + ' Rb';
    return 'Rp ' + Math.round(n);
  };

  function getBaseMetrics(type) {
    const st = window.app && window.app.state;
    const key = type === 'KUR' ? 'kur' : (type === 'Kons' ? 'kons' : (type === 'Prod' ? 'prod' : 'allnpl'));
    const base = st && st[key];
    if (!base) return null;
    if (type === 'ALL') return { os: Number(base.total_os) || 0, npl: Number(base.npl_os) || 0 };
    if (type === 'KUR') return { os: Number(base.kur_os) || 0, npl: Number(base.kur_npl) || 0 };
    if (type === 'Kons') return { os: Number(base.cons_os) || 0, npl: Number(base.cons_npl) || 0 };
    if (type === 'Prod') return { os: Number(base.prod_os) || 0, npl: Number(base.prod_npl) || 0 };
    return null;
  }

  function matchSegment(r, type) {
    if (type === 'ALL') return true;
    const rawTags = Array.isArray(r.tags) ? r.tags.join(' ') : String(r.tags || '');
    const t = rawTags.toUpperCase();
    if (type === 'KUR') return t.includes('KUR');
    if (type === 'Kons') return t.includes('KONS') || t.includes('CONS');
    if (type === 'Prod') return t.includes('PROD') || t.includes('KUR') || t.includes('MIKRO') || t.includes('KECIL') || t.includes('MENENGAH');
    return true;
  }

  function getKol1Pool(type) {
    const d = window.app && window.app.state && window.app.state.data;
    const all = (d && Array.isArray(d.all_list) && d.all_list) || window.allCreditData || [];
    const brVal = document.getElementById('selBranch')?.value || 'ALL';
    return all.filter(r => {
      if (!r) return false;
      if ((parseInt(r.kol, 10) || 1) !== 1) return false;
      if (brVal !== 'ALL' && String(r.br || '').trim() !== brVal) return false;
      return matchSegment(r, type);
    });
  }

  function calcItemDeltaPct(type, os, mode) {
    const m = getBaseMetrics(type);
    if (!m || m.os <= 0) return 0;
    const baseR = (m.npl / m.os) * 100;
    const nextR = mode === 'payoff'
      ? (m.os > os ? (m.npl / (m.os - os)) * 100 : 100)
      : ((m.npl + os) / m.os) * 100;
    return nextR - baseR;
  }

  function renderBasket(type) {
    const list = baskets[type] || [];
    const box = document.getElementById('dakK1Basket_' + type);
    const badge = document.getElementById('dakK1Badge_' + type);
    const clr = document.getElementById('dakK1Clr_' + type);
    if (badge) {
      badge.textContent = String(list.length);
      badge.hidden = !list.length;
    }
    if (clr) clr.hidden = !list.length;
    if (!box) return;
    if (!list.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    box.innerHTML = list.map(item => {
      const isCrash = item.mode === 'crash';
      const delta = calcItemDeltaPct(type, item.os, item.mode);
      const safeLoan = String(item.loan).replace(/'/g, "\\'");
      return `
      <div class="dak-k1-chip ${isCrash ? 'is-crash' : 'is-payoff'}">
        <div class="dak-k1-chip-info">
          <b>${esc(item.nama)}</b>
          <small>${esc(item.br || '-')} · ${fmtShort(item.os)}</small>
        </div>
        <div class="dak-k1-chip-acts">
          <button type="button" class="dak-k1-modebtn" onclick="window.dakKol1Sim.toggleMode('${type}','${safeLoan}')" title="Klik untuk ganti skenario (Jatuh NPL ↔ Lunas)">
            <i class="fas ${isCrash ? 'fa-arrow-trend-down' : 'fa-door-open'}"></i>
            ${isCrash ? 'Jatuh NPL' : 'Lunas'}
          </button>
          <span class="dak-k1-delta">+${delta.toFixed(2)}%</span>
          <button type="button" class="dak-k1-rmbtn" onclick="window.dakKol1Sim.remove('${type}','${safeLoan}')" aria-label="Hapus dari simulasi">×</button>
        </div>
      </div>`;
    }).join('');
  }

  function renderSuggestions(type, query) {
    const sug = document.getElementById('dakK1Suggest_' + type);
    if (!sug) return;
    const pool = getKol1Pool(type);
    const q = String(query || '').trim().toLowerCase();
    const existing = new Set((baskets[type] || []).map(x => String(x.loan)));

    let hits = [];
    if (!q) {
      // Top 5 Obligor KOL 1 terbesar
      hits = pool.slice().sort((a, b) => (Number(b.os) || 0) - (Number(a.os) || 0)).slice(0, 5);
    } else {
      hits = pool.filter(r => {
        const hay = (String(r.nama || '') + ' ' + String(r.loan || '') + ' ' + String(r.pk || '') + ' ' + String(r.br || '') + ' ' + String(r.sektor || '')).toLowerCase();
        return hay.includes(q);
      }).sort((a, b) => (Number(b.os) || 0) - (Number(a.os) || 0)).slice(0, 8);
    }

    if (!hits.length) {
      sug.innerHTML = `<div class="dak-k1-empty">${pool.length ? 'Debitur KOL 1 tidak ditemukan untuk kata kunci tersebut.' : 'Data KOL 1 belum termuat (buka Dashboard terlebih dahulu).'}</div>`;
      sug.hidden = false;
      return;
    }

    const headLabel = !q
      ? `<div class="dak-k1-sughead"><i class="fas fa-ranking-star text-amber-500"></i> Top 5 Obligor KOL 1 Terbesar (1-Klik Uji Dampak)</div>`
      : `<div class="dak-k1-sughead"><i class="fas fa-bolt text-blue-500"></i> Ditemukan ${hits.length} debitur KOL 1 cocok</div>`;

    sug.innerHTML = headLabel + hits.map(r => {
      const lid = String(r.loan || r.pk || '');
      const safeLid = lid.replace(/'/g, "\\'");
      const added = existing.has(lid);
      return `
      <div class="dak-k1-sugrow ${added ? 'is-added' : ''}">
        <div class="dak-k1-sugmeta">
          <b>${esc(r.nama || '-')}</b>
          <small>${esc(lid)} · ${esc(r.br || '-')} · <span class="font-mono font-bold">${fmtRp(r.os)}</span></small>
        </div>
        <div class="dak-k1-sugbtns">
          ${added
            ? `<span class="dak-k1-addedtag"><i class="fas fa-check"></i> Masuk</span>`
            : `<button type="button" class="is-crash" onclick="window.dakKol1Sim.add('${type}','${safeLid}','crash')" title="Simulasikan jatuh ke NPL">+ Jatuh NPL</button>
               <button type="button" class="is-payoff" onclick="window.dakKol1Sim.add('${type}','${safeLid}','payoff')" title="Simulasikan lunas / take over">+ Lunas</button>`
          }
        </div>
      </div>`;
    }).join('');
    sug.hidden = false;
  }

  function syncAll(type) {
    renderBasket(type);
    if (typeof window.dakUpdateSimStats === 'function') window.dakUpdateSimStats(type);
    if (window.dakNplCharts && typeof window.dakNplCharts.setMode === 'function') {
      const list = baskets[type] || [];
      if (list.length) window.dakNplCharts.setMode(type, 'sim');
    }
    // Re-sync Target <3% box if currently open
    const tBox = document.getElementById('dakTargetBox_' + type);
    if (tBox && !tBox.hidden && window.dakNplSuite && typeof window.dakNplSuite.calcTarget3 === 'function') {
      const slKey = type === 'Kons' ? 'KONS' : (type === 'Prod' ? 'PROD' : type);
      window.dakNplSuite.calcTarget3(type, slKey);
    }
  }

  // Close suggestion dropdown when clicking outside
  document.addEventListener('click', e => {
    if (e.target.closest('.dak-k1-searchbox')) return;
    document.querySelectorAll('.dak-k1-suggest').forEach(el => { el.hidden = true; });
  });

  window.dakKol1Sim = {
    openSuggest(type) {
      const inp = document.getElementById('dakK1Search_' + type);
      renderSuggestions(type, inp ? inp.value : '');
    },

    onInput(type, val) {
      renderSuggestions(type, val);
    },

    add(type, loanId, mode) {
      if (!baskets[type]) baskets[type] = [];
      if (baskets[type].some(x => String(x.loan) === String(loanId))) return;
      const pool = getKol1Pool(type);
      const found = pool.find(r => String(r.loan || r.pk || '') === String(loanId));
      if (!found) return;
      baskets[type].push({
        loan: String(found.loan || found.pk || ''),
        nama: String(found.nama || '-'),
        br: String(found.br || '-'),
        os: Number(found.os) || 0,
        mode: mode === 'payoff' ? 'payoff' : 'crash'
      });
      const inp = document.getElementById('dakK1Search_' + type);
      if (inp) inp.value = '';
      const sug = document.getElementById('dakK1Suggest_' + type);
      if (sug) sug.hidden = true;
      syncAll(type);
      if (window.showToast) {
        window.showToast(`${found.nama} ditambahkan (${mode === 'payoff' ? 'Lunas / Keluar' : 'Jatuh NPL'}).`, 'info');
      }
    },

    toggleMode(type, loanId) {
      const item = (baskets[type] || []).find(x => String(x.loan) === String(loanId));
      if (!item) return;
      item.mode = item.mode === 'crash' ? 'payoff' : 'crash';
      syncAll(type);
    },

    remove(type, loanId) {
      baskets[type] = (baskets[type] || []).filter(x => String(x.loan) !== String(loanId));
      syncAll(type);
    },

    clear(type, silent) {
      baskets[type] = [];
      const inp = document.getElementById('dakK1Search_' + type);
      if (inp) inp.value = '';
      const sug = document.getElementById('dakK1Suggest_' + type);
      if (sug) sug.hidden = true;
      renderBasket(type);
      if (!silent) {
        if (typeof window.dakUpdateSimStats === 'function') window.dakUpdateSimStats(type);
        if (window.showToast) window.showToast('Simulasi debitur KOL 1 direset.', 'info');
      }
    },

    getTotals(type) {
      const list = baskets[type] || [];
      let crash = 0, payoff = 0;
      list.forEach(x => {
        if (x.mode === 'payoff') payoff += Number(x.os) || 0;
        else crash += Number(x.os) || 0;
      });
      return { crash, payoff, count: list.length };
    },

    copyWA(type) {
      const m = getBaseMetrics(type);
      const list = baskets[type] || [];
      const ratioNow = document.getElementById('k_npl_rat_' + type)?.innerText?.trim() || '-';
      const healTxt = document.getElementById('ks_heal_' + type)?.innerText?.trim() || 'Rp 0';
      const crashTxt = document.getElementById('ks_crash_' + type)?.innerText?.trim() || 'Rp 0';
      const baseR = m && m.os > 0 ? ((m.npl / m.os) * 100).toFixed(2) + '%' : '-';
      const lines = [
        `*SIMULASI PROYEKSI RASIO NPL (${type})*`,
        `• Rasio Aktual: *${baseR}* → Proyeksi: *${ratioNow}*`,
        `• NPL Sembuh/Lunas: ${healTxt}`,
        `• Total Downgrade (KKR + KOL 1): ${crashTxt}`
      ];
      if (list.length) {
        lines.push('', `*Skenario Debitur KOL 1 (${list.length} Debitur):*`);
        list.forEach((x, i) => {
          lines.push(`${i + 1}. ${x.nama} (${fmtShort(x.os)}) — ${x.mode === 'payoff' ? 'Lunas/Take Over' : 'Jatuh NPL'}`);
        });
      }
      const msg = lines.join('\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(msg).then(() => {
          if (window.showToast) window.showToast('Ringkasan skenario simulasi disalin ke clipboard!', 'success');
        });
      }
    }
  };
})();


// =========================================================================
// DAKOPEN v1620 — PROYEKSI PENCAIRAN & PELUNASAN BULANAN (HIERARCHICAL TREE ROLLUP)
// =========================================================================
(function () {
  if (window.dakProyeksiSuite) return;

  const MONTHS_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

  let SEGMENTS = [];
  let TREE = [];
  let FLAT_NODES = []; // ordered list of branch nodes for live subtotal DOM updates
  let ALL_KEYS = [];

  let state = {
    monthKey: '',
    branch: 'ALL',
    lastDay: 31,
    current: { os: 0, npl: 0, noa: 0 },
    segStats: {},
    autoGrid: null,
    grid: null,
    savedMeta: null,
    activeTab: window.innerWidth < 1024 ? 'w0' : 'all',
    dirty: false,
    chart: null
  };

  const isDark = () => document.documentElement.classList.contains('dark');
  const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));
  const fmtJt = v => {
    const n = Number(v) || 0;
    return new Intl.NumberFormat('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Math.round(n * 100) / 100);
  };
  const fmtShort = v => {
    const n = Number(v) || 0, a = Math.abs(n);
    if (a >= 1e12) return 'Rp ' + (n / 1e12).toFixed(2).replace('.', ',') + ' T';
    if (a >= 1e9) return 'Rp ' + (n / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (a >= 1e6) return 'Rp ' + (n / 1e6).toFixed(1).replace('.', ',') + ' Jt';
    return 'Rp ' + Math.round(n);
  };
  const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'grp';

  function buildHierarchyFromSegments(segs) {
    const list = (Array.isArray(segs) && segs.length ? segs : (window.dakSegEngine ? window.dakSegEngine.getSegments() : []))
      .filter(s => s && s.inProyeksi !== false);
    SEGMENTS = list;
    ALL_KEYS = list.map(s => s.id);

    const rootMap = {};
    const roots = [];
    const nodeSeq = [];

    function getOrMakeNode(parentArr, parentMap, label, depth, pathPrefix) {
      const path = pathPrefix ? (pathPrefix + ' > ' + label) : label;
      if (!parentMap[label]) {
        const node = {
          id: 'nd_' + slug(path) + '_' + nodeSeq.length,
          label,
          path,
          depth,
          children: [],
          childMap: {},
          leaves: [],
          leafKeys: []
        };
        parentMap[label] = node;
        parentArr.push(node);
        nodeSeq.push(node);
      }
      return parentMap[label];
    }

    list.forEach(sg => {
      const parts = String(sg.group || 'LAINNYA').split('>').map(p => p.trim().toUpperCase()).filter(Boolean);
      const pathParts = parts.length ? parts : ['LAINNYA'];
      let curArr = roots, curMap = rootMap, curNode = null, prefix = '';
      pathParts.forEach((part, idx) => {
        curNode = getOrMakeNode(curArr, curMap, part, idx, prefix);
        curNode.leafKeys.push(sg.id);
        prefix = curNode.path;
        curArr = curNode.children;
        curMap = curNode.childMap;
      });
      if (curNode) {
        curNode.leaves.push({
          key: sg.id,
          label: sg.name,
          color: sg.color || '#2563eb',
          depth: pathParts.length
        });
      }
    });

    TREE = roots;
    FLAT_NODES = nodeSeq;
  }

  function cloneGrid(g) {
    const out = {};
    ALL_KEYS.forEach(k => {
      out[k] = [0, 1, 2, 3, 4].map(w => {
        const c = (g && g[k] && g[k][w]) || {};
        return { b: Number(c.b) || 0, r: Number(c.r) || 0, l: Number(c.l) || 0, h: Number(c.h) || 0 };
      });
    });
    return out;
  }

  function monthLabel() {
    const mk = state.monthKey || '2026-12';
    const y = mk.slice(0, 4), m = Math.max(1, Math.min(12, Number(mk.slice(5, 7)) || 12));
    return MONTHS_ID[m - 1] + ' ' + y;
  }

  function weekLabels() {
    const ld = state.lastDay || 31;
    const mName = monthLabel();
    return [
      { short: '1–2', full: `Proyeksi 1-2 ${mName}` },
      { short: '3–9', full: `Proyeksi 3-9 ${mName}` },
      { short: '10–16', full: `Proyeksi 10-16 ${mName}` },
      { short: '17–23', full: `Proyeksi 17-23 ${mName}` },
      { short: `24–${ld}`, full: `Proyeksi 24-${ld} ${mName}` }
    ];
  }

  function cellNet(c) {
    return (Number(c.b) || 0) - (Number(c.r) || 0) - (Number(c.l) || 0) - (Number(c.h) || 0);
  }

  function emptyBucket() { return { b: 0, r: 0, l: 0, h: 0, n: 0 }; }

  function calcTotals() {
    const g = state.grid || cloneGrid(null);
    const rowTot = {};
    const nodeWeek = {};
    const nodeTot = {};
    const grandWeek = [0, 1, 2, 3, 4].map(emptyBucket);
    const grand = emptyBucket();

    ALL_KEYS.forEach(key => {
      const rt = emptyBucket();
      for (let w = 0; w < 5; w++) {
        const c = (g[key] && g[key][w]) || { b: 0, r: 0, l: 0, h: 0 };
        const n = cellNet(c);
        rt.b += c.b; rt.r += c.r; rt.l += c.l; rt.h += c.h; rt.n += n;
        grandWeek[w].b += c.b; grandWeek[w].r += c.r; grandWeek[w].l += c.l; grandWeek[w].h += c.h; grandWeek[w].n += n;
      }
      rowTot[key] = rt;
      grand.b += rt.b; grand.r += rt.r; grand.l += rt.l; grand.h += rt.h; grand.n += rt.n;
    });

    FLAT_NODES.forEach(node => {
      nodeWeek[node.id] = [0, 1, 2, 3, 4].map(emptyBucket);
      nodeTot[node.id] = emptyBucket();
      node.leafKeys.forEach(key => {
        for (let w = 0; w < 5; w++) {
          const c = (g[key] && g[key][w]) || { b: 0, r: 0, l: 0, h: 0 };
          const n = cellNet(c);
          nodeWeek[node.id][w].b += c.b; nodeWeek[node.id][w].r += c.r; nodeWeek[node.id][w].l += c.l; nodeWeek[node.id][w].h += c.h; nodeWeek[node.id][w].n += n;
        }
        const rt = rowTot[key] || emptyBucket();
        nodeTot[node.id].b += rt.b; nodeTot[node.id].r += rt.r; nodeTot[node.id].l += rt.l; nodeTot[node.id].h += rt.h; nodeTot[node.id].n += rt.n;
      });
    });

    return { rowTot, nodeWeek, nodeTot, grandWeek, grand };
  }

  function renderChart(totals) {
    const canvas = document.getElementById('dakProyCanvas');
    if (!canvas || typeof Chart === 'undefined') return;
    if (state.chart) { try { state.chart.destroy(); } catch (e) {} state.chart = null; }

    const dark = isDark();
    const txtCol = dark ? '#cbd5e1' : '#334155';
    const gridCol = dark ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.22)';
    const wLbls = weekLabels().map(w => 'Tgl ' + w.short);

    state.chart = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: wLbls,
        datasets: [
          { type: 'bar', label: 'Booking (Jt)', data: totals.grandWeek.map(x => Math.round(x.b * 100) / 100), backgroundColor: '#10b981', borderRadius: 6, maxBarThickness: 26 },
          { type: 'bar', label: 'Keluar: Run Off + Lunas + HB (Jt)', data: totals.grandWeek.map(x => Math.round((x.r + x.l + x.h) * 100) / 100), backgroundColor: '#f43f5e', borderRadius: 6, maxBarThickness: 26 },
          { type: 'line', label: 'Net Growth (Jt)', data: totals.grandWeek.map(x => Math.round(x.n * 100) / 100), borderColor: '#2563eb', backgroundColor: '#2563eb', borderWidth: 2.5, tension: 0.3, pointRadius: 4 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { grid: { color: gridCol }, ticks: { color: txtCol, font: { size: 10, weight: '600' }, callback: v => fmtJt(v) + ' Jt' } },
          x: { grid: { display: false }, ticks: { color: txtCol, font: { size: 10, weight: '700' } } }
        },
        plugins: {
          legend: { position: 'bottom', labels: { color: txtCol, font: { size: 10, weight: '700' }, boxWidth: 10, usePointStyle: true } },
          tooltip: { backgroundColor: 'rgba(15,23,42,0.94)', padding: 10, cornerRadius: 10 }
        }
      }
    });
  }

  function updateKPIsAndChart() {
    const t = calcTotals();
    const g = t.grand;
    const totalOut = g.r + g.l + g.h;
    const curOs = Number(state.current.os) || 0;
    const curNpl = Number(state.current.npl) || 0;
    const projOs = Math.max(0, curOs + (g.n * 1e6));
    const projNpl = Math.max(0, curNpl - (g.h * 1e6));
    const curRatio = curOs > 0 ? (curNpl / curOs) * 100 : 0;
    const projRatio = projOs > 0 ? (projNpl / projOs) * 100 : 0;

    const set = (id, html) => { const e = document.getElementById(id); if (e) e.innerHTML = html; };
    set('dakProyKpiBook', `Rp ${fmtJt(g.b)} <small>Jt</small>`);
    set('dakProyKpiOut', `Rp ${fmtJt(totalOut)} <small>Jt</small>`);
    set('dakProyKpiOutSub', `Run Off ${fmtJt(g.r)} · Lunas ${fmtJt(g.l)} · HB ${fmtJt(g.h)}`);
    set('dakProyKpiNet', `${g.n >= 0 ? '+' : ''}Rp ${fmtJt(g.n)} <small>Jt</small>`);
    const netEl = document.getElementById('dakProyKpiNet');
    if (netEl) netEl.className = 'dak-pkpi-val ' + (g.n >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400');
    set('dakProyKpiProjOs', fmtShort(projOs));
    set('dakProyKpiProjNpl', `Est. NPL ${curRatio.toFixed(2)}% → <b>${projRatio.toFixed(2)}%</b>`);

    ALL_KEYS.forEach(key => {
      for (let w = 0; w < 5; w++) {
        const netVal = cellNet((state.grid[key] && state.grid[key][w]) || {});
        const el = document.getElementById(`pr_net_${key}_${w}`);
        if (el) { el.textContent = fmtJt(netVal); el.className = 'dak-pr-net ' + (netVal < 0 ? 'is-neg' : (netVal > 0 ? 'is-pos' : '')); }
      }
      const rt = t.rowTot[key] || emptyBucket();
      set(`pr_tot_${key}_b`, fmtJt(rt.b)); set(`pr_tot_${key}_r`, fmtJt(rt.r)); set(`pr_tot_${key}_l`, fmtJt(rt.l)); set(`pr_tot_${key}_h`, fmtJt(rt.h));
      const tn = document.getElementById(`pr_tot_${key}_n`);
      if (tn) { tn.textContent = fmtJt(rt.n); tn.className = 'dak-pr-net ' + (rt.n < 0 ? 'is-neg' : (rt.n > 0 ? 'is-pos' : '')); }
    });

    FLAT_NODES.forEach(node => {
      for (let w = 0; w < 5; w++) {
        const nw = t.nodeWeek[node.id][w];
        set(`pr_sub_${node.id}_${w}_b`, fmtJt(nw.b)); set(`pr_sub_${node.id}_${w}_r`, fmtJt(nw.r)); set(`pr_sub_${node.id}_${w}_l`, fmtJt(nw.l)); set(`pr_sub_${node.id}_${w}_h`, fmtJt(nw.h)); set(`pr_sub_${node.id}_${w}_n`, fmtJt(nw.n));
      }
      const nt = t.nodeTot[node.id];
      set(`pr_sub_${node.id}_tot_b`, fmtJt(nt.b)); set(`pr_sub_${node.id}_tot_r`, fmtJt(nt.r)); set(`pr_sub_${node.id}_tot_l`, fmtJt(nt.l)); set(`pr_sub_${node.id}_tot_h`, fmtJt(nt.h)); set(`pr_sub_${node.id}_tot_n`, fmtJt(nt.n));
    });

    for (let w = 0; w < 5; w++) {
      const gw = t.grandWeek[w];
      set(`pr_gt_${w}_b`, fmtJt(gw.b)); set(`pr_gt_${w}_r`, fmtJt(gw.r)); set(`pr_gt_${w}_l`, fmtJt(gw.l)); set(`pr_gt_${w}_h`, fmtJt(gw.h)); set(`pr_gt_${w}_n`, fmtJt(gw.n));
    }
    set('pr_gt_tot_b', fmtJt(g.b)); set('pr_gt_tot_r', fmtJt(g.r)); set('pr_gt_tot_l', fmtJt(g.l)); set('pr_gt_tot_h', fmtJt(g.h)); set('pr_gt_tot_n', fmtJt(g.n));

    renderChart(t);
  }

  function renderTableHTML() {
    const wLbls = weekLabels();
    const tab = state.activeTab;
    const showAll = tab === 'all';
    const showTotOnly = tab === 'tot';
    const weeksToShow = showAll ? [0, 1, 2, 3, 4] : (showTotOnly ? [] : [Number(tab.slice(1))]);
    const showTotalCol = showAll || showTotOnly;
    const colCount = 1 + (weeksToShow.length * 5) + (showTotalCol ? 5 : 0);
    const totals = calcTotals();

    let th1 = `<th rowspan="2" class="dak-pr-stickycol">KREDIT <small>(dalam jutaan Rp)</small></th>`;
    weeksToShow.forEach(w => { th1 += `<th colspan="5" class="dak-pr-whead">Tgl ${wLbls[w].short} ${monthLabel()}</th>`; });
    if (showTotalCol) th1 += `<th colspan="5" class="dak-pr-whead is-tot">Total ${monthLabel()}</th>`;

    let th2 = '';
    const subCols = ['Booking', 'Run Off', 'Lunas', 'Hapus Buku', 'Net'];
    weeksToShow.forEach(() => { subCols.forEach(c => { th2 += `<th>${c}</th>`; }); });
    if (showTotalCol) subCols.forEach(c => { th2 += `<th class="is-tot">${c}</th>`; });

    let body = '';

    function emitNode(node) {
      const pad = node.depth * 14;
      const lvlCls = node.depth === 0 ? 'is-lvl0' : (node.depth === 1 ? 'is-lvl1' : 'is-lvl2');
      body += `<tr class="dak-pr-grprow ${lvlCls}"><td colspan="${colCount}" style="padding-left:${10 + pad}px">${esc(node.label)}</td></tr>`;

      // Direct leaf rows
      node.leaves.forEach(row => {
        const stSeg = (state.segStats && state.segStats[row.key]) || { os: 0, noa: 0 };
        const lPad = Math.min(42, row.depth * 12);
        let tr = `<tr><td class="dak-pr-stickycol" style="padding-left:${10 + lPad}px"><div class="dak-pr-segname"><span class="dak-segpill-dot" style="background:${esc(row.color)};display:inline-block;margin-right:5px"></span>${esc(row.label)}</div><div class="dak-pr-seghint">${stSeg.noa.toLocaleString('id-ID')} rek · ${fmtShort(stSeg.os)}</div></td>`;
        weeksToShow.forEach(w => {
          const c = (state.grid[row.key] && state.grid[row.key][w]) || { b: 0, r: 0, l: 0, h: 0 };
          const n = cellNet(c);
          ['b', 'r', 'l', 'h'].forEach(f => {
            const val = c[f] ? c[f] : '';
            tr += `<td class="dak-pr-inpcell"><input type="number" step="0.01" min="0" value="${val}" placeholder="0" oninput="window.dakProyeksiSuite.onEdit('${row.key}',${w},'${f}',this.value)" aria-label="${esc(row.label)} ${wLbls[w].short} ${f}"/></td>`;
          });
          tr += `<td id="pr_net_${row.key}_${w}" class="dak-pr-net ${n < 0 ? 'is-neg' : (n > 0 ? 'is-pos' : '')}">${fmtJt(n)}</td>`;
        });
        if (showTotalCol) {
          const rt = totals.rowTot[row.key] || emptyBucket();
          tr += `<td id="pr_tot_${row.key}_b" class="dak-pr-tot">${fmtJt(rt.b)}</td>
                 <td id="pr_tot_${row.key}_r" class="dak-pr-tot">${fmtJt(rt.r)}</td>
                 <td id="pr_tot_${row.key}_l" class="dak-pr-tot">${fmtJt(rt.l)}</td>
                 <td id="pr_tot_${row.key}_h" class="dak-pr-tot">${fmtJt(rt.h)}</td>
                 <td id="pr_tot_${row.key}_n" class="dak-pr-net ${rt.n < 0 ? 'is-neg' : (rt.n > 0 ? 'is-pos' : '')}">${fmtJt(rt.n)}</td>`;
        }
        tr += '</tr>';
        body += tr;
      });

      // Child branches
      node.children.forEach(emitNode);

      // Emit Sub-Total row if node has >1 leaves total OR is depth 0/1 (so KREDIT MODAL KERJA, KREDIT INVESTASI, KREDIT PRODUKTIF, KREDIT KONSUMTIF always roll up clearly)
      if (node.leafKeys.length > 1 || node.depth <= 1) {
        let subTr = `<tr class="dak-pr-subrow ${lvlCls}"><td class="dak-pr-stickycol" style="padding-left:${10 + pad}px">Sub Total ${esc(node.label)}</td>`;
        weeksToShow.forEach(w => {
          const nw = totals.nodeWeek[node.id][w];
          subTr += `<td id="pr_sub_${node.id}_${w}_b">${fmtJt(nw.b)}</td><td id="pr_sub_${node.id}_${w}_r">${fmtJt(nw.r)}</td><td id="pr_sub_${node.id}_${w}_l">${fmtJt(nw.l)}</td><td id="pr_sub_${node.id}_${w}_h">${fmtJt(nw.h)}</td><td id="pr_sub_${node.id}_${w}_n">${fmtJt(nw.n)}</td>`;
        });
        if (showTotalCol) {
          const nt = totals.nodeTot[node.id];
          subTr += `<td id="pr_sub_${node.id}_tot_b">${fmtJt(nt.b)}</td><td id="pr_sub_${node.id}_tot_r">${fmtJt(nt.r)}</td><td id="pr_sub_${node.id}_tot_l">${fmtJt(nt.l)}</td><td id="pr_sub_${node.id}_tot_h">${fmtJt(nt.h)}</td><td id="pr_sub_${node.id}_tot_n">${fmtJt(nt.n)}</td>`;
        }
        subTr += '</tr>';
        body += subTr;
      }
    }

    TREE.forEach(emitNode);

    let gtTr = `<tr class="dak-pr-gtrow"><td class="dak-pr-stickycol">GRAND TOTAL</td>`;
    weeksToShow.forEach(w => {
      const gw = totals.grandWeek[w];
      gtTr += `<td id="pr_gt_${w}_b">${fmtJt(gw.b)}</td><td id="pr_gt_${w}_r">${fmtJt(gw.r)}</td><td id="pr_gt_${w}_l">${fmtJt(gw.l)}</td><td id="pr_gt_${w}_h">${fmtJt(gw.h)}</td><td id="pr_gt_${w}_n">${fmtJt(gw.n)}</td>`;
    });
    if (showTotalCol) {
      const g = totals.grand;
      gtTr += `<td id="pr_gt_tot_b">${fmtJt(g.b)}</td><td id="pr_gt_tot_r">${fmtJt(g.r)}</td><td id="pr_gt_tot_l">${fmtJt(g.l)}</td><td id="pr_gt_tot_h">${fmtJt(g.h)}</td><td id="pr_gt_tot_n">${fmtJt(g.n)}</td>`;
    }
    gtTr += '</tr>';
    body += gtTr;

    return `<table class="dak-pr-table"><thead><tr>${th1}</tr><tr>${th2}</tr></thead><tbody>${body}</tbody></table>`;
  }

  function renderFullView() {
    const host = document.getElementById('view-proyeksi');
    if (!host) return;
    const wLbls = weekLabels();
    const metaTxt = state.savedMeta
      ? `Tersimpan: ${esc(state.savedMeta.updatedAt)} · ${esc(state.savedMeta.updatedBy)}`
      : 'Belum tersimpan (menampilkan estimasi otomatis dari snapshot)';

    host.innerHTML = `
      <div class="dak-pr-shell space-y-4">
        <div class="glass-card rounded-[1.35rem] p-4 border border-white/60 dark:border-slate-700/60 bg-white/90 dark:bg-slate-800/90 shadow-sm">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-md shrink-0"><i class="fas fa-calendar-check text-lg"></i></div>
              <div class="min-w-0">
                <h2 class="font-black text-base md:text-lg text-slate-800 dark:text-white tracking-tight truncate">Proyeksi Pencairan &amp; Pelunasan Bulanan</h2>
                <div class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                  <span><i class="fas fa-building text-blue-500"></i> ${esc(state.branch === 'ALL' ? 'Konsolidasi Semua Unit' : state.branch)}</span>
                  <span>·</span>
                  <span id="dakProyMeta">${metaTxt}</span>
                </div>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <input type="month" id="dakProyMonth" value="${esc(state.monthKey)}" onchange="window.dakProyeksiSuite.changeMonth(this.value)" class="dak-ops-sel font-bold" aria-label="Pilih bulan proyeksi"/>
              <button type="button" class="dak-pr-btn" onclick="window.dakProyeksiSuite.autoFillSnapshot()" title="Isi otomatis Run Off & Lunas Jatuh Tempo dari snapshot"><i class="fas fa-wand-magic-sparkles"></i> Auto-Isi Snapshot</button>
              <button type="button" class="dak-pr-btn is-save" id="dakProySaveBtn" onclick="window.dakProyeksiSuite.save()"><i class="fas fa-floppy-disk"></i> Simpan</button>
              <button type="button" class="dak-pr-btn is-excel" onclick="window.dakProyeksiSuite.exportExcel()"><i class="fas fa-file-excel"></i> Excel</button>
              <button type="button" class="dak-pr-btn is-wa" onclick="window.dakProyeksiSuite.copyWA()"><i class="fab fa-whatsapp"></i> WA</button>
            </div>
          </div>
          <div class="mt-2.5 text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
            <span><i class="fas fa-sitemap text-indigo-500"></i> Hierarki otomatis mengikuti <b>Pengaturan Segmentasi Kredit</b> (${ALL_KEYS.length} segmen aktif)</span>
            <span><i class="fas fa-info-circle text-blue-500"></i> Seluruh angka input dalam <b>jutaan Rupiah (Jt)</b></span>
          </div>
        </div>

        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="glass-card rounded-2xl p-3.5 bg-white/90 dark:bg-slate-800/90 border border-emerald-200/70 dark:border-emerald-900/50">
            <div class="text-[10px] font-black uppercase tracking-wider text-emerald-600">Total Booking</div>
            <div class="dak-pkpi-val text-emerald-600 dark:text-emerald-400" id="dakProyKpiBook">Rp 0</div>
            <div class="text-[10px] text-slate-400 font-semibold mt-0.5">Rencana pencairan baru</div>
          </div>
          <div class="glass-card rounded-2xl p-3.5 bg-white/90 dark:bg-slate-800/90 border border-rose-200/70 dark:border-rose-900/50">
            <div class="text-[10px] font-black uppercase tracking-wider text-rose-600">Total Keluar</div>
            <div class="dak-pkpi-val text-rose-600 dark:text-rose-400" id="dakProyKpiOut">Rp 0</div>
            <div class="text-[10px] text-slate-400 font-semibold mt-0.5 truncate" id="dakProyKpiOutSub">Run Off · Lunas · HB</div>
          </div>
          <div class="glass-card rounded-2xl p-3.5 bg-white/90 dark:bg-slate-800/90 border border-blue-200/70 dark:border-blue-900/50">
            <div class="text-[10px] font-black uppercase tracking-wider text-blue-600">Net Growth Proyeksi</div>
            <div class="dak-pkpi-val text-blue-600 dark:text-blue-400" id="dakProyKpiNet">Rp 0</div>
            <div class="text-[10px] text-slate-400 font-semibold mt-0.5">Booking − (Run Off + Lunas + HB)</div>
          </div>
          <div class="glass-card rounded-2xl p-3.5 bg-white/90 dark:bg-slate-800/90 border border-indigo-200/70 dark:border-indigo-900/50">
            <div class="text-[10px] font-black uppercase tracking-wider text-indigo-600">Proyeksi OS Akhir Bulan</div>
            <div class="dak-pkpi-val text-slate-800 dark:text-white" id="dakProyKpiProjOs">Rp 0</div>
            <div class="text-[10px] text-slate-500 dark:text-slate-400 font-semibold mt-0.5" id="dakProyKpiProjNpl">Est. NPL -</div>
          </div>
        </div>

        <div class="glass-card rounded-[1.25rem] p-3.5 md:p-4 bg-white/90 dark:bg-slate-800/90 border border-white/60 dark:border-slate-700/60 shadow-sm">
          <div class="text-xs font-black text-slate-700 dark:text-slate-200 uppercase tracking-wider mb-2 flex items-center gap-2">
            <i class="fas fa-chart-column text-indigo-500"></i> Grafik Proyeksi Mingguan — ${monthLabel()}
          </div>
          <div class="relative w-full h-[210px]"><canvas id="dakProyCanvas"></canvas></div>
        </div>

        <div class="glass-card rounded-[1.25rem] overflow-hidden bg-white/95 dark:bg-slate-800/95 border border-white/60 dark:border-slate-700/60 shadow-sm">
          <div class="dak-pr-tabs" role="tablist" aria-label="Pilih periode minggu proyeksi">
            <button type="button" class="dak-pr-tab ${state.activeTab === 'all' ? 'is-on' : ''}" onclick="window.dakProyeksiSuite.setTab('all')"><i class="fas fa-table"></i> Semua Minggu</button>
            ${wLbls.map((w, idx) => `<button type="button" class="dak-pr-tab ${state.activeTab === 'w' + idx ? 'is-on' : ''}" onclick="window.dakProyeksiSuite.setTab('w${idx}')">Tgl ${w.short}</button>`).join('')}
            <button type="button" class="dak-pr-tab ${state.activeTab === 'tot' ? 'is-on' : ''}" onclick="window.dakProyeksiSuite.setTab('tot')"><i class="fas fa-sigma"></i> Total Bulan</button>
          </div>
          <div class="dak-pr-tablewrap custom-scrollbar" id="dakProyTableHost">
            ${renderTableHTML()}
          </div>
        </div>
      </div>
    `;
    updateKPIsAndChart();
  }

  window.dakProyeksiSuite = {
    load(explicitMonth) {
      const host = document.getElementById('view-proyeksi');
      if (host && !state.grid) {
        host.innerHTML = `<div class="p-12 text-center text-slate-400 font-bold text-xs"><i class="fas fa-spinner fa-spin text-2xl text-blue-500 mb-3 block"></i>Menyiapkan data proyeksi bulanan…</div>`;
      }
      const br = document.getElementById('selBranch')?.value || 'ALL';
      const dt = document.getElementById('selDate')?.value || '';
      const mKey = explicitMonth || state.monthKey || (dt && dt.length >= 7 ? dt.slice(0, 7) : '2026-12');
      state.branch = br;
      state.monthKey = mKey;

      google.script.run
        .withSuccessHandler(res => {
          if (!res || res.error) {
            if (host) host.innerHTML = `<div class="p-8 text-center text-rose-500 font-bold text-xs">${esc((res && res.error) || 'Gagal memuat proyeksi.')}</div>`;
            return;
          }
          state.monthKey = res.monthKey;
          state.branch = res.branch;
          state.lastDay = res.lastDay || 31;
          state.current = res.current || { os: 0, npl: 0, noa: 0 };
          buildHierarchyFromSegments(res.segments);
          state.segStats = res.segStats || {};
          state.autoGrid = cloneGrid(res.autoGrid);
          state.grid = cloneGrid(res.savedGrid || res.autoGrid);
          state.savedMeta = res.savedMeta || null;
          state.dirty = false;
          renderFullView();
        })
        .withFailureHandler(err => {
          if (host) host.innerHTML = `<div class="p-8 text-center text-rose-500 font-bold text-xs">Gagal memuat proyeksi: ${esc(err && err.message ? err.message : err)}</div>`;
        })
        .getMonthlyProjectionData(br, dt, mKey);
    },

    changeMonth(mKey) {
      if (!mKey) return;
      state.monthKey = mKey;
      this.load(mKey);
    },

    setTab(tab) {
      state.activeTab = tab;
      document.querySelectorAll('#view-proyeksi .dak-pr-tab').forEach(b => b.classList.remove('is-on'));
      const host = document.getElementById('dakProyTableHost');
      if (host) host.innerHTML = renderTableHTML();
      const order = ['all', 'w0', 'w1', 'w2', 'w3', 'w4', 'tot'];
      const idx = order.indexOf(tab);
      const btns = document.querySelectorAll('#view-proyeksi .dak-pr-tab');
      if (idx >= 0 && btns[idx]) btns[idx].classList.add('is-on');
    },

    onEdit(segKey, weekIdx, field, rawVal) {
      if (!state.grid || !state.grid[segKey]) return;
      state.grid[segKey][weekIdx][field] = Math.max(0, parseFloat(rawVal) || 0);
      state.dirty = true;
      updateKPIsAndChart();
    },

    autoFillSnapshot() {
      if (!state.autoGrid) return;
      ALL_KEYS.forEach(k => {
        for (let w = 0; w < 5; w++) {
          state.grid[k][w].r = state.autoGrid[k][w].r;
          state.grid[k][w].l = state.autoGrid[k][w].l;
        }
      });
      state.dirty = true;
      const host = document.getElementById('dakProyTableHost');
      if (host) host.innerHTML = renderTableHTML();
      updateKPIsAndChart();
      if (window.showToast) window.showToast('Run Off & Lunas (Jatuh Tempo) diisi otomatis dari snapshot aktif.', 'success');
    },

    save() {
      const btn = document.getElementById('dakProySaveBtn');
      if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan…'; }
      const payload = cloneGrid(state.grid);
      payload._updatedBy = (window.DAK_AUTH && window.DAK_AUTH.user && (window.DAK_AUTH.user.name || window.DAK_AUTH.user.username)) || 'User';
      google.script.run
        .withSuccessHandler(res => {
          if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-floppy-disk"></i> Simpan'; }
          state.dirty = false;
          state.savedMeta = { updatedAt: res.updatedAt, updatedBy: payload._updatedBy };
          const metaEl = document.getElementById('dakProyMeta');
          if (metaEl) metaEl.textContent = `Tersimpan: ${res.updatedAt} · ${payload._updatedBy}`;
          if (window.showToast) window.showToast('Proyeksi ' + monthLabel() + ' berhasil disimpan ke Google Sheets.', 'success');
        })
        .withFailureHandler(err => {
          if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-floppy-disk"></i> Simpan'; }
          if (window.showToast) window.showToast('Gagal menyimpan: ' + (err && err.message ? err.message : err), 'error');
        })
        .saveMonthlyProjectionData(state.branch, state.monthKey, payload);
    },

    exportExcel() {
      if (typeof XLSX === 'undefined') {
        if (window.showToast) window.showToast('Library Excel belum termuat.', 'error');
        return;
      }
      const mName = monthLabel();
      const wLbls = weekLabels();
      const t = calcTotals();
      const aoa = [
        ['Proyeksi Pencairan dan Pelunasan'],
        ['PT BPD Kaltim Kaltara'],
        ['Unit Kerja: ' + (state.branch === 'ALL' ? 'Konsolidasi Semua Unit' : state.branch)],
        [mName],
        [],
        ['(dalam jutaan Rp)'],
        ['KREDIT', wLbls[0].full, '', '', '', '', wLbls[1].full, '', '', '', '', wLbls[2].full, '', '', '', '', wLbls[3].full, '', '', '', '', wLbls[4].full, '', '', '', '', 'Total ' + mName, '', '', '', ''],
        ['', 'Booking', 'Run Off', 'Lunas', 'Hapus Buku', 'Net', 'Booking', 'Run Off', 'Lunas', 'Hapus Buku', 'Net', 'Booking', 'Run Off', 'Lunas', 'Hapus Buku', 'Net', 'Booking', 'Run Off', 'Lunas', 'Hapus Buku', 'Net', 'Booking', 'Run Off', 'Lunas', 'Hapus Buku', 'Net', 'Booking', 'Run Off', 'Lunas', 'Hapus Buku', 'Net']
      ];

      function emitExcelNode(node) {
        const ind = '   '.repeat(node.depth);
        aoa.push([ind + node.label]);
        node.leaves.forEach(row => {
          const line = ['   '.repeat(row.depth) + row.label];
          for (let w = 0; w < 5; w++) {
            const c = (state.grid[row.key] && state.grid[row.key][w]) || { b: 0, r: 0, l: 0, h: 0 };
            line.push(c.b, c.r, c.l, c.h, Math.round(cellNet(c) * 100) / 100);
          }
          const rt = t.rowTot[row.key] || emptyBucket();
          line.push(Math.round(rt.b * 100) / 100, Math.round(rt.r * 100) / 100, Math.round(rt.l * 100) / 100, Math.round(rt.h * 100) / 100, Math.round(rt.n * 100) / 100);
          aoa.push(line);
        });
        node.children.forEach(emitExcelNode);
        if (node.leafKeys.length > 1 || node.depth <= 1) {
          const subLine = [ind + 'Sub Total ' + node.label];
          for (let w = 0; w < 5; w++) {
            const nw = t.nodeWeek[node.id][w];
            subLine.push(Math.round(nw.b * 100) / 100, Math.round(nw.r * 100) / 100, Math.round(nw.l * 100) / 100, Math.round(nw.h * 100) / 100, Math.round(nw.n * 100) / 100);
          }
          const nt = t.nodeTot[node.id];
          subLine.push(Math.round(nt.b * 100) / 100, Math.round(nt.r * 100) / 100, Math.round(nt.l * 100) / 100, Math.round(nt.h * 100) / 100, Math.round(nt.n * 100) / 100);
          aoa.push(subLine);
        }
      }
      TREE.forEach(emitExcelNode);

      const gtLine = ['GRAND TOTAL'];
      for (let w = 0; w < 5; w++) {
        const gw = t.grandWeek[w];
        gtLine.push(Math.round(gw.b * 100) / 100, Math.round(gw.r * 100) / 100, Math.round(gw.l * 100) / 100, Math.round(gw.h * 100) / 100, Math.round(gw.n * 100) / 100);
      }
      const g = t.grand;
      gtLine.push(Math.round(g.b * 100) / 100, Math.round(g.r * 100) / 100, Math.round(g.l * 100) / 100, Math.round(g.h * 100) / 100, Math.round(g.n * 100) / 100);
      aoa.push(gtLine);

      const ws = XLSX.utils.aoa_to_sheet(aoa);
      ws['!merges'] = [
        { s: { r: 6, c: 0 }, e: { r: 7, c: 0 } },
        { s: { r: 6, c: 1 }, e: { r: 6, c: 5 } },
        { s: { r: 6, c: 6 }, e: { r: 6, c: 10 } },
        { s: { r: 6, c: 11 }, e: { r: 6, c: 15 } },
        { s: { r: 6, c: 16 }, e: { r: 6, c: 20 } },
        { s: { r: 6, c: 21 }, e: { r: 6, c: 25 } },
        { s: { r: 6, c: 26 }, e: { r: 6, c: 30 } }
      ];
      ws['!cols'] = [{ wch: 36 }].concat(Array(30).fill({ wch: 11 }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, ('Proyeksi ' + mName).slice(0, 31));
      XLSX.writeFile(wb, `PROYEKSI_${mName.toUpperCase().replace(/\s+/g, '_')}.xlsx`);
      if (window.showToast) window.showToast('File Excel proyeksi hierarki berhasil diunduh.', 'success');
    },

    copyWA() {
      const t = calcTotals();
      const g = t.grand;
      const curOs = Number(state.current.os) || 0;
      const projOs = Math.max(0, curOs + g.n * 1e6);
      const lines = [
        `*PROYEKSI PENCAIRAN & PELUNASAN — ${monthLabel().toUpperCase()}*`,
        `Unit: ${state.branch === 'ALL' ? 'Konsolidasi Semua Unit' : state.branch}`,
        `(dalam jutaan Rp)`,
        ``,
        `• Booking: *Rp ${fmtJt(g.b)} Jt*`,
        `• Run Off: Rp ${fmtJt(g.r)} Jt`,
        `• Lunas: Rp ${fmtJt(g.l)} Jt`,
        `• Hapus Buku: Rp ${fmtJt(g.h)} Jt`,
        `• *Net Growth: ${g.n >= 0 ? '+' : ''}Rp ${fmtJt(g.n)} Jt*`,
        `• Proyeksi OS Akhir Bulan: *${fmtShort(projOs)}*`,
        ``,
        `*Rincian Net per Kelompok:*`
      ];
      TREE.forEach(root => {
        const nt = t.nodeTot[root.id] || emptyBucket();
        lines.push(`• *${root.label}*: ${nt.n >= 0 ? '+' : ''}Rp ${fmtJt(nt.n)} Jt`);
        root.children.forEach(ch => {
          const ct = t.nodeTot[ch.id] || emptyBucket();
          lines.push(`   - ${ch.label}: ${ct.n >= 0 ? '+' : ''}Rp ${fmtJt(ct.n)} Jt`);
        });
      });
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(lines.join('\n')).then(() => {
          if (window.showToast) window.showToast('Ringkasan proyeksi disalin untuk WhatsApp!', 'success');
        });
      }
    }
  };
})();

// DAKOPEN v1620 — HIERARCHICAL TREE SEGMENTATION ENGINE & SETTINGS MANAGER (L0LNTY, LYTITL, ECNAME, FSGOKR)
// =========================================================================
(function () {
  if (window.dakSegEngine) return;

  const LS_KEY = 'dakopen_credit_segments_v1620';
  const DEFAULT_SEGS = [
    { id: 'karyawan', name: 'Kredit Karyawan', group: 'KREDIT KONSUMTIF', color: '#0ea5e9', inProyeksi: true, match: 'ALL', rules: [{ field: 'LYTITL', op: 'eq', val: 'KONSUMTIF - EFEKTIF RATA2' }] },
    { id: 'cash_collateral', name: 'Kredit Cash Collateral', group: 'KREDIT KONSUMTIF', color: '#06b6d4', inProyeksi: true, match: 'ANY', rules: [{ field: 'LYTITL', op: 'contains', val: 'CASH' }, { field: 'LYTITL', op: 'contains', val: 'COLLATERAL' }] },
    { id: 'kpr', name: 'Kredit KPR', group: 'KREDIT KONSUMTIF', color: '#10b981', inProyeksi: true, match: 'ALL', rules: [{ field: 'ECNAME', op: 'eq', val: 'SEK.EKONOMI PERUMAHAN LAIN' }] },
    { id: 'pns', name: 'Kredit PNS', group: 'KREDIT KONSUMTIF', color: '#6366f1', inProyeksi: true, match: 'ANY', rules: [{ field: 'LYTITL', op: 'contains', val: 'PNS' }, { field: 'LYTITL', op: 'contains', val: 'PEGAWAI' }] },
    { id: 'multiguna', name: 'Kredit Multiguna', group: 'KREDIT KONSUMTIF', color: '#7c3aed', inProyeksi: true, match: 'ANY', rules: [{ field: 'LYTITL', op: 'contains', val: 'KONSUM' }, { field: 'L0LNTY', op: 'contains', val: 'KONSUM' }] },
    { id: 'kur_mikro_kmk', name: 'Kredit KUR Mikro Modal Kerja', group: 'KREDIT PRODUKTIF > KREDIT MODAL KERJA > KREDIT KUR MIKRO', color: '#f59e0b', inProyeksi: true, match: 'ALL', rules: [{ field: 'FSGOKR', op: 'eq', val: '10' }, { field: 'LYTITL', op: 'contains', val: 'KMK' }] },
    { id: 'kur_kecil_kmk', name: 'Kredit KUR Kecil Modal Kerja', group: 'KREDIT PRODUKTIF > KREDIT MODAL KERJA > KREDIT KUR KECIL', color: '#d97706', inProyeksi: true, match: 'ALL', rules: [{ field: 'FSGOKR', op: 'eq', val: '25' }, { field: 'LYTITL', op: 'contains', val: 'KMK' }] },
    { id: 'kredit_4s_kmk', name: 'Kredit 4S Modal Kerja', group: 'KREDIT PRODUKTIF > KREDIT MODAL KERJA > KREDIT 4S', color: '#2563eb', inProyeksi: true, match: 'ALL', rules: [{ field: 'LYTITL', op: 'contains', val: 'KMK' }, { field: 'FSGOKR', op: 'neq', val: '10' }, { field: 'FSGOKR', op: 'neq', val: '25' }] },
    { id: 'kur_mikro_ki', name: 'Kredit KUR Mikro Investasi', group: 'KREDIT PRODUKTIF > KREDIT INVESTASI > KREDIT KUR MIKRO', color: '#fb923c', inProyeksi: true, match: 'ALL', rules: [{ field: 'FSGOKR', op: 'eq', val: '10' }, { field: 'LYTITL', op: 'contains', val: 'KI' }] },
    { id: 'kur_kecil_ki', name: 'Kredit KUR Kecil Investasi', group: 'KREDIT PRODUKTIF > KREDIT INVESTASI > KREDIT KUR KECIL', color: '#ea580c', inProyeksi: true, match: 'ALL', rules: [{ field: 'FSGOKR', op: 'eq', val: '25' }, { field: 'LYTITL', op: 'contains', val: 'KI' }] },
    { id: 'kredit_4s_ki', name: 'Kredit 4S Investasi', group: 'KREDIT PRODUKTIF > KREDIT INVESTASI > KREDIT 4S', color: '#e11d48', inProyeksi: true, match: 'ALL', rules: [{ field: 'LYTITL', op: 'contains', val: 'KI' }, { field: 'FSGOKR', op: 'neq', val: '10' }, { field: 'FSGOKR', op: 'neq', val: '25' }] }
  ];

  let activeSegments = (function () {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_KEY) || localStorage.getItem('dakopen_credit_segments_v1617') || 'null');
      if (Array.isArray(saved) && saved.length) return saved;
    } catch (e) {}
    return JSON.parse(JSON.stringify(DEFAULT_SEGS));
  })();

  let distinctCache = { L0LNTY: [], LYTITL: [], ECNAME: [], FSGOKR: [] };
  let dashViewMode = 'tree'; // 'tree' | 'cards'
  const collapsedNodes = new Set();

  const esc = s => (window.escapeHTML ? window.escapeHTML(s) : String(s == null ? '' : s));
  const fmtShort = v => {
    const n = Number(v) || 0, a = Math.abs(n);
    if (a >= 1e12) return 'Rp ' + (n / 1e12).toFixed(2).replace('.', ',') + ' T';
    if (a >= 1e9) return 'Rp ' + (n / 1e9).toFixed(2).replace('.', ',') + ' M';
    if (a >= 1e6) return 'Rp ' + (n / 1e6).toFixed(1).replace('.', ',') + ' Jt';
    return 'Rp ' + Math.round(n).toLocaleString('id-ID');
  };

  function normCode(fld, s) {
    const str = String(s == null ? '' : s).toUpperCase().replace(/\s+/g, ' ').trim();
    if ((fld === 'L0LNTY' || fld === 'FSGOKR') && /^\d+$/.test(str)) {
      return String(parseInt(str, 10));
    }
    return str;
  }

  function evalRule(l0, ly, ec, fg, rl) {
    if (!rl || !rl.field) return false;
    const fld = String(rl.field).toUpperCase().trim();
    const src = fld === 'L0LNTY' ? l0 : (fld === 'ECNAME' ? ec : (fld === 'FSGOKR' ? fg : ly));
    const val = String(rl.val == null ? '' : rl.val).toUpperCase().replace(/\s+/g, ' ').trim();
    const op = String(rl.op || 'eq').toLowerCase();
    if (!val) return false;
    const srcN = normCode(fld, src);
    const valN = normCode(fld, val);
    if (op === 'eq') return src === val || srcN === valN;
    if (op === 'neq') return src !== val && srcN !== valN;
    if (op === 'contains') return src.indexOf(val) !== -1 || srcN.indexOf(valN) !== -1;
    if (op === 'not_contains') return src.indexOf(val) === -1 && srcN.indexOf(valN) === -1;
    if (op === 'starts') return src.indexOf(val) === 0 || srcN.indexOf(valN) === 0;
    if (op === 'in') {
      return val.split(',').map(x => x.trim()).filter(Boolean).some(p => p === src || normCode(fld, p) === srcN);
    }
    return src === val || srcN === valN;
  }

  function classifyRow(r, listOverride) {
    const segs = Array.isArray(listOverride) ? listOverride : activeSegments;
    const l0 = String((r && (r.l0 || r.tipe_kredit || r.L0LNTY)) || '').toUpperCase().replace(/\s+/g, ' ').trim();
    const ly = String((r && (r.ly || r.type || r.LYTITL)) || '').toUpperCase().replace(/\s+/g, ' ').trim();
    const ec = String((r && (r.sektor || r.ec || r.ECNAME)) || '').toUpperCase().replace(/\s+/g, ' ').trim();
    const fg = String((r && (r.fg || r.gol || r.FSGOKR)) || '').toUpperCase().replace(/\s+/g, ' ').trim();

    if (!l0 && !ly && !ec && !fg) {
      return { id: 'lainnya', name: (r && r.seg) || 'Lainnya', group: (r && r.segGrp) || 'LAINNYA', color: '#64748b' };
    }

    for (let i = 0; i < segs.length; i++) {
      const sg = segs[i];
      if (!sg || !Array.isArray(sg.rules) || !sg.rules.length) continue;
      const isAny = String(sg.match || 'ALL').toUpperCase() === 'ANY';
      let ok = isAny ? false : true;
      for (let j = 0; j < sg.rules.length; j++) {
        const hit = evalRule(l0, ly, ec, fg, sg.rules[j]);
        if (isAny && hit) { ok = true; break; }
        if (!isAny && !hit) { ok = false; break; }
      }
      if (ok) return sg;
    }
    return { id: 'lainnya', name: 'Lainnya', group: 'LAINNYA', color: '#64748b' };
  }

  function buildRollupTree(rows, segList) {
    const segs = Array.isArray(segList) ? segList : activeSegments;
    const leafStats = {};
    segs.forEach(sg => { leafStats[sg.id] = { seg: sg, os: 0, noa: 0, npl: 0 }; });
    leafStats.lainnya = { seg: { id: 'lainnya', name: 'Lainnya', group: 'LAINNYA', color: '#64748b' }, os: 0, noa: 0, npl: 0 };

    let totalOs = 0;
    (rows || []).forEach(r => {
      const m = classifyRow(r, segs);
      const b = leafStats[m.id] || leafStats.lainnya;
      const os = Number(r.os) || 0;
      totalOs += os;
      b.os += os;
      b.noa += 1;
      if ((parseInt(r.kol, 10) || 1) >= 3) b.npl += os;
    });

    const roots = [];
    const rootMap = {};
    const allSegsPlus = segs.concat(leafStats.lainnya.noa > 0 ? [leafStats.lainnya.seg] : []);

    function getOrMake(arr, map, label, depth, prefix) {
      const path = prefix ? (prefix + ' > ' + label) : label;
      if (!map[label]) {
        const node = { path, label, depth, os: 0, noa: 0, npl: 0, leafIds: [], children: [], childMap: {}, leaves: [] };
        map[label] = node;
        arr.push(node);
      }
      return map[label];
    }

    allSegsPlus.forEach(sg => {
      const st = leafStats[sg.id] || { seg: sg, os: 0, noa: 0, npl: 0 };
      const parts = String(sg.group || 'LAINNYA').split('>').map(p => p.trim().toUpperCase()).filter(Boolean);
      const pathParts = parts.length ? parts : ['LAINNYA'];
      let curArr = roots, curMap = rootMap, curNode = null, prefix = '';
      pathParts.forEach((part, idx) => {
        curNode = getOrMake(curArr, curMap, part, idx, prefix);
        curNode.os += st.os;
        curNode.noa += st.noa;
        curNode.npl += st.npl;
        curNode.leafIds.push(sg.id);
        prefix = curNode.path;
        curArr = curNode.children;
        curMap = curNode.childMap;
      });
      if (curNode) curNode.leaves.push(st);
    });

    return { roots, leafStats, totalOs };
  }

  function harvestDistinctFromLocal() {
    const d = window.app && window.app.state && window.app.state.data;
    const rows = (d && Array.isArray(d.all_list)) ? d.all_list : [];
    const s0 = new Set(distinctCache.L0LNTY), s1 = new Set(distinctCache.LYTITL), s2 = new Set(distinctCache.ECNAME), s3 = new Set(distinctCache.FSGOKR);
    rows.forEach(r => {
      if (r.l0) s0.add(String(r.l0).trim());
      if (r.ly) s1.add(String(r.ly).trim());
      if (r.sektor) s2.add(String(r.sektor).trim());
      if (r.fg || r.gol) s3.add(String(r.fg || r.gol).trim());
    });
    distinctCache = {
      L0LNTY: Array.from(s0).sort(),
      LYTITL: Array.from(s1).sort(),
      ECNAME: Array.from(s2).sort(),
      FSGOKR: Array.from(s3).sort()
    };
  }

  function renderTreeBranchHTML(node, totalOs) {
    const isCol = collapsedNodes.has(node.path);
    const nplPct = node.os > 0 ? (node.npl / node.os * 100) : 0;
    const sharePct = totalOs > 0 ? (node.os / totalOs * 100) : 0;
    const safePath = node.path.replace(/'/g, "\\'");
    const idsCsv = node.leafIds.join(',').replace(/'/g, "\\'");
    const safeLbl = node.label.replace(/'/g, "\\'");

    const childrenHtml = isCol ? '' : (
      node.leaves.map(st => {
        const lNpl = st.os > 0 ? (st.npl / st.os * 100) : 0;
        const lShare = totalOs > 0 ? (st.os / totalOs * 100) : 0;
        const sid = st.seg.id.replace(/'/g, "\\'");
        return `<button type="button" class="dak-tree-leaf" onclick="window.dakSegEngine.openDrilldown('${sid}')" style="--seg-col:${esc(st.seg.color || '#2563eb')}">
          <span class="dak-tree-leafname"><span class="dak-segpill-dot"></span><b>${esc(st.seg.name)}</b></span>
          <span class="dak-tree-metrics">
            <span class="dak-tree-noa">${st.noa.toLocaleString('id-ID')} rek</span>
            <span class="dak-tree-share">${lShare.toFixed(1)}%</span>
            <span class="dak-tree-os">${fmtShort(st.os)}</span>
            <span class="dak-tree-npl ${lNpl > 5 ? 'is-high' : ''}">NPL ${lNpl.toFixed(2)}%</span>
          </span>
        </button>`;
      }).join('') +
      node.children.map(ch => renderTreeBranchHTML(ch, totalOs)).join('')
    );

    return `<div class="dak-tree-node is-d${Math.min(node.depth, 3)}">
      <div class="dak-tree-row">
        <button type="button" class="dak-tree-tog" onclick="window.dakSegEngine.toggleNode('${safePath}')" aria-label="Buka/tutup ${esc(node.label)}">
          <i class="fas ${isCol ? 'fa-chevron-right' : 'fa-chevron-down'}"></i>
        </button>
        <button type="button" class="dak-tree-main" onclick="window.dakSegEngine.openBranchDrilldown('${safeLbl}','${idsCsv}')">
          <span class="dak-tree-title">${esc(node.label)}</span>
          <span class="dak-tree-metrics">
            <span class="dak-tree-noa">${node.noa.toLocaleString('id-ID')} rek</span>
            <span class="dak-tree-share">${sharePct.toFixed(1)}%</span>
            <span class="dak-tree-os">${fmtShort(node.os)}</span>
            <span class="dak-tree-npl ${nplPct > 5 ? 'is-high' : ''}">NPL ${nplPct.toFixed(2)}%</span>
          </span>
        </button>
      </div>
      ${childrenHtml ? `<div class="dak-tree-children">${childrenHtml}</div>` : ''}
    </div>`;
  }

  function renderDashboardStrip() {
    const view = document.getElementById('view-dash');
    const d = window.app && window.app.state && window.app.state.data;
    const rows = (d && Array.isArray(d.all_list)) ? d.all_list : [];
    if (!view || !rows.length) return;

    let strip = document.getElementById('dakDashSegStrip');
    if (!strip) {
      strip = document.createElement('section');
      strip.id = 'dakDashSegStrip';
      strip.className = 'dak-dash-segstrip glass-card rounded-[1.25rem] p-3.5 border border-white/60 dark:border-slate-700/60 bg-white/85 dark:bg-slate-800/85 shadow-sm';
      const anchor = document.getElementById('dakDashViz') || view.querySelector('.grid');
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(strip, anchor);
      else view.appendChild(strip);
    }

    const { roots, leafStats, totalOs } = buildRollupTree(rows, activeSegments);
    const items = Object.values(leafStats).filter(x => x.noa > 0);
    const isAdmin = !!(window.DAK_AUTH && window.DAK_AUTH.user && window.DAK_AUTH.user.role === 'admin');

    const bodyHtml = dashViewMode === 'tree'
      ? `<div class="dak-tree-wrap">${roots.map(r => renderTreeBranchHTML(r, totalOs)).join('')}</div>`
      : `<div class="dak-segstrip-grid">${items.map(x => {
          const nplPct = x.os > 0 ? (x.npl / x.os * 100) : 0;
          const sid = x.seg.id.replace(/'/g, "\\'");
          return `<button type="button" class="dak-segpill" onclick="window.dakSegEngine.openDrilldown('${sid}')" style="--seg-col:${esc(x.seg.color || '#2563eb')}">
            <div class="dak-segpill-top"><span class="dak-segpill-dot"></span><b>${esc(x.seg.name)}</b></div>
            <div class="dak-segpill-os">${fmtShort(x.os)}</div>
            <div class="dak-segpill-meta"><span>${x.noa.toLocaleString('id-ID')} rek</span><span class="${nplPct > 5 ? 'text-rose-500 font-black' : ''}">NPL ${nplPct.toFixed(2)}%</span></div>
          </button>`;
        }).join('')}</div>`;

    strip.innerHTML = `
      <div class="dak-segstrip-head">
        <div class="flex items-center gap-2 min-w-0">
          <i class="fas fa-sitemap text-indigo-500"></i>
          <b class="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">Hierarki Segmentasi Kredit</b>
          <span class="text-[10px] font-bold text-slate-400 hidden md:inline">· Ketuk induk atau segmen untuk lihat daftar debitur</span>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <div class="dak-npl-mettoggle">
            <button type="button" class="${dashViewMode === 'tree' ? 'is-on' : ''}" onclick="window.dakSegEngine.setDashMode('tree')"><i class="fas fa-sitemap"></i> Pohon</button>
            <button type="button" class="${dashViewMode === 'cards' ? 'is-on' : ''}" onclick="window.dakSegEngine.setDashMode('cards')"><i class="fas fa-grid-2"></i> Kartu</button>
          </div>
          ${isAdmin ? `<button type="button" class="dak-segstrip-cfg" onclick="window.dakOpenSegmentationManager()"><i class="fas fa-sliders"></i> Atur</button>` : ''}
        </div>
      </div>
      ${bodyHtml}`;
  }

  window.dakSegEngine = {
    getSegments() { return activeSegments; },
    getDefaults() { return JSON.parse(JSON.stringify(DEFAULT_SEGS)); },
    classify(r, listOverride) { return classifyRow(r, listOverride); },
    buildTree(rows, segList) { return buildRollupTree(rows, segList); },

    setDashMode(m) {
      dashViewMode = m === 'cards' ? 'cards' : 'tree';
      renderDashboardStrip();
    },

    toggleNode(path) {
      if (collapsedNodes.has(path)) collapsedNodes.delete(path);
      else collapsedNodes.add(path);
      renderDashboardStrip();
    },

    setSegments(list) {
      if (!Array.isArray(list) || !list.length) return;
      activeSegments = list;
      try { localStorage.setItem(LS_KEY, JSON.stringify(list)); } catch (e) {}
      const d = window.app && window.app.state && window.app.state.data;
      if (d && Array.isArray(d.all_list)) {
        d.all_list.forEach(r => {
          const m = classifyRow(r);
          r.segId = m.id;
          r.seg = m.name;
          r.segGrp = m.group;
        });
      }
      renderDashboardStrip();
      if (window.dakMasterKredit && window.dakMasterKredit.hasLocal() && document.getElementById('dakKrToolbar')) {
        window.dakMasterKredit.apply();
      }
    },

    syncFromDashboard(res) {
      if (res && Array.isArray(res.segments) && res.segments.length) {
        activeSegments = res.segments;
        try { localStorage.setItem(LS_KEY, JSON.stringify(res.segments)); } catch (e) {}
      }
      harvestDistinctFromLocal();
      setTimeout(renderDashboardStrip, 120);
    },

    openDrilldown(segId) {
      const seg = activeSegments.find(x => x.id === segId) || { id: 'lainnya', name: 'Lainnya' };
      if (typeof window.openPortfolioDrilldown === 'function') {
        window.openPortfolioDrilldown({
          title: 'SEGMEN: ' + seg.name.toUpperCase(),
          label: 'Debitur pada segmentasi ' + seg.name,
          sector: '',
          test: r => classifyRow(r).id === seg.id
        });
      }
    },

    openBranchDrilldown(branchLabel, leafIdsCsv) {
      const idSet = new Set(String(leafIdsCsv || '').split(',').filter(Boolean));
      if (typeof window.openPortfolioDrilldown === 'function') {
        window.openPortfolioDrilldown({
          title: 'KELOMPOK: ' + String(branchLabel || '').toUpperCase(),
          label: 'Seluruh debitur pada cabang hierarki ' + branchLabel,
          sector: '',
          test: r => idSet.has(classifyRow(r).id)
        });
      }
    }
  };

  // =========================================================================
  // INTERACTIVE HIERARCHICAL SEGMENTATION MANAGER MODAL (v1620)
  // =========================================================================
  window.dakOpenSegmentationManager = function () {
    if (!window.DAK_AUTH || !window.DAK_AUTH.user || window.DAK_AUTH.user.role !== 'admin') {
      if (window.showAppNotice) window.showAppNotice('Pengaturan Segmentasi hanya untuk Administrator.', 'error');
      return;
    }
    const old = document.getElementById('dak-seg-modal');
    if (old) old.remove();

    let draft = JSON.parse(JSON.stringify(activeSegments));
    let selectedIdx = 0;
    let leftTab = 'priority'; // 'priority' | 'tree'

    const wrap = document.createElement('div');
    wrap.id = 'dak-seg-modal';
    wrap.className = 'dak-admin-backdrop';
    wrap.innerHTML = `
      <section class="dak-seg-dialog" role="dialog" aria-modal="true" aria-labelledby="dak-seg-title">
        <header class="dak-seg-head">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <span class="dak-settings-eyebrow">HIERARCHICAL RULE ENGINE · L0LNTY · LYTITL · ECNAME · FSGOKR</span>
              <button type="button" class="dak-back-settings-btn" id="dakSegBack"><i class="fas fa-arrow-left"></i> Pengaturan</button>
            </div>
            <h2 id="dak-seg-title">Segmentasi Kredit Global DaKOPen (Hierarki Bertingkat)</h2>
            <p>Gunakan pemisah <code>&gt;</code> pada <b>Kelompok Induk</b> untuk membuat pohon bertingkat (contoh: <code>KREDIT PRODUKTIF &gt; KREDIT MODAL KERJA &gt; KREDIT KUR MIKRO</code>). Sub-Total dihitung otomatis di Dashboard &amp; Proyeksi Bulanan.</p>
          </div>
          <button type="button" id="dakSegClose" class="dak-up-closebtn" aria-label="Tutup">×</button>
        </header>

        <datalist id="dakDL_L0LNTY"></datalist>
        <datalist id="dakDL_LYTITL"></datalist>
        <datalist id="dakDL_ECNAME"></datalist>
        <datalist id="dakDL_FSGOKR"></datalist>

        <div class="dak-seg-body">
          <div class="dak-seg-listcol">
            <div class="dak-seg-colhead">
              <div class="dak-npl-mettoggle" id="dakSegLeftTabs">
                <button type="button" class="is-on" data-ltab="priority">Prioritas</button>
                <button type="button" data-ltab="tree"><i class="fas fa-sitemap"></i> Pohon</button>
              </div>
              <button type="button" class="dak-seg-addbtn" id="dakSegAdd"><i class="fas fa-plus"></i> Baru</button>
            </div>
            <div class="dak-seg-list custom-scrollbar" id="dakSegList"></div>
            <div class="dak-seg-unmapped" id="dakSegUnmapped"></div>
          </div>

          <div class="dak-seg-editcol custom-scrollbar" id="dakSegEditor"></div>
        </div>

        <footer class="dak-seg-foot">
          <button type="button" class="dak-pr-btn" id="dakSegReset" title="Muat template 11 segmen hierarki (Konsumtif + Produktif KMK & Investasi)"><i class="fas fa-sitemap"></i> Muat Template Hierarki (11 Segmen)</button>
          <div class="flex items-center gap-2 ml-auto">
            <button type="button" class="dak-pr-btn" id="dakSegCancel">Batal</button>
            <button type="button" class="dak-pr-btn is-save" id="dakSegSave"><i class="fas fa-floppy-disk"></i> Simpan &amp; Terapkan ke Seluruh DaKOPen</button>
          </div>
        </footer>
      </section>`;
    document.body.appendChild(wrap);

    function fillDatalists() {
      harvestDistinctFromLocal();
      ['L0LNTY', 'LYTITL', 'ECNAME', 'FSGOKR'].forEach(f => {
        const dl = document.getElementById('dakDL_' + f);
        if (!dl) return;
        dl.innerHTML = (distinctCache[f] || []).map(v => `<option value="${esc(v)}"></option>`).join('');
      });
    }

    function computeLiveStats() {
      const d = window.app && window.app.state && window.app.state.data;
      const rows = (d && Array.isArray(d.all_list)) ? d.all_list : [];
      const map = {};
      draft.forEach(s => { map[s.id] = { noa: 0, os: 0, samples: [] }; });
      const unmapped = { noa: 0, os: 0 };
      rows.forEach(r => {
        const m = classifyRow(r, draft);
        if (map[m.id]) {
          map[m.id].noa++;
          map[m.id].os += Number(r.os) || 0;
          if (map[m.id].samples.length < 4) map[m.id].samples.push(r.nama);
        } else {
          unmapped.noa++;
          unmapped.os += Number(r.os) || 0;
        }
      });
      return { map, unmapped, total: rows.length, rows };
    }

    function computeRawMatch(sg) {
      const d = window.app && window.app.state && window.app.state.data;
      const rows = (d && Array.isArray(d.all_list)) ? d.all_list : [];
      let noa = 0, os = 0;
      const samples = [];
      const takenBy = {};
      rows.forEach(r => {
        const solo = classifyRow(r, [sg]);
        if (solo && solo.id === sg.id) {
          noa++;
          os += Number(r.os) || 0;
          if (samples.length < 4) samples.push(r.nama);
          const eff = classifyRow(r, draft);
          if (eff && eff.id !== sg.id) {
            takenBy[eff.name] = (takenBy[eff.name] || 0) + 1;
          }
        }
      });
      return { noa, os, samples, takenBy };
    }

    function updatePreviewBox() {
      const prevEl = document.getElementById('dakSegPreview');
      const sg = draft[selectedIdx];
      if (!prevEl || !sg) return;
      const st = computeLiveStats();
      const info = st.map[sg.id] || { noa: 0, os: 0, samples: [] };
      const raw = computeRawMatch(sg);
      const takenEntries = Object.entries(raw.takenBy).sort((a, b) => b[1] - a[1]);
      const takenHtml = takenEntries.length
        ? `<div class="dak-seg-conflict">
             <i class="fas fa-triangle-exclamation"></i>
             <span>Aturan ini cocok dengan <b>${raw.noa.toLocaleString('id-ID')} rekening (${fmtShort(raw.os)})</b> secara murni, namun <b>${(raw.noa - info.noa).toLocaleString('id-ID')} rek</b> sudah diambil segmen prioritas lebih tinggi (${takenEntries.slice(0, 3).map(x => `<b>${esc(x[0])}</b>: ${x[1]}`).join(', ')}).</span>
             <button type="button" class="dak-seg-promotebtn" id="dakSegPromoteTop"><i class="fas fa-arrow-up"></i> Naikkan ke Prioritas #1</button>
           </div>`
        : '';

      const sampleList = info.samples.length ? info.samples : raw.samples;
      prevEl.innerHTML = `
        <div><i class="fas fa-bolt text-emerald-500"></i> Pratinjau Efektif (sesuai prioritas #${selectedIdx + 1}): <b>${info.noa.toLocaleString('id-ID')} rekening</b> · <b>${fmtShort(info.os)}</b></div>
        ${sampleList.length ? `<small>Contoh: ${sampleList.map(esc).join(', ')}</small>` : `<small>Belum ada rekening cocok dengan aturan di atas (cek format nilai di daftar saran atau muat ulang data).</small>`}
        ${takenHtml}`;

      const pBtn = prevEl.querySelector('#dakSegPromoteTop');
      if (pBtn) {
        pBtn.onclick = () => {
          const item = draft.splice(selectedIdx, 1)[0];
          draft.unshift(item);
          selectedIdx = 0;
          renderList();
          renderEditor();
        };
      }
    }

    function renderMiniTreePreview(rows) {
      const { roots } = buildRollupTree(rows, draft);
      function emitMini(node) {
        const pad = node.depth * 10;
        const leavesHtml = node.leaves.map(st => {
          const dIdx = draft.findIndex(x => x.id === st.seg.id);
          return `<button type="button" class="dak-mtree-leaf ${dIdx === selectedIdx ? 'is-on' : ''}" data-sidx="${dIdx}" style="padding-left:${12 + pad + 8}px">
            <span class="dak-seg-dot" style="background:${esc(st.seg.color || '#2563eb')}"></span>
            <span class="truncate flex-1 text-left">${esc(st.seg.name)}</span>
            <small>${st.noa} · ${fmtShort(st.os)}</small>
          </button>`;
        }).join('');
        return `<div class="dak-mtree-grp">
          <div class="dak-mtree-head is-d${Math.min(node.depth, 2)}" style="padding-left:${8 + pad}px">
            <b class="truncate">${esc(node.label)}</b>
            <span>${node.noa} rek · ${fmtShort(node.os)}</span>
          </div>
          ${leavesHtml}
          ${node.children.map(emitMini).join('')}
        </div>`;
      }
      return roots.map(emitMini).join('');
    }

    function renderList() {
      const host = document.getElementById('dakSegList');
      const unm = document.getElementById('dakSegUnmapped');
      if (!host) return;
      const st = computeLiveStats();

      if (leftTab === 'tree') {
        host.innerHTML = renderMiniTreePreview(st.rows);
        host.querySelectorAll('[data-sidx]').forEach(el => {
          el.onclick = () => {
            const i = Number(el.dataset.sidx);
            if (i >= 0) { selectedIdx = i; renderList(); renderEditor(); }
          };
        });
      } else {
        host.innerHTML = draft.map((sg, idx) => {
          const info = st.map[sg.id] || { noa: 0, os: 0 };
          return `
          <div class="dak-seg-item ${idx === selectedIdx ? 'is-on' : ''}" data-sidx="${idx}">
            <span class="dak-seg-dot" style="background:${esc(sg.color || '#2563eb')}"></span>
            <div class="dak-seg-imeta">
              <b>${idx + 1}. ${esc(sg.name)}</b>
              <small>${esc(sg.group)} · ${info.noa.toLocaleString('id-ID')} rek · ${fmtShort(info.os)}</small>
            </div>
            <div class="dak-seg-iacts">
              <button type="button" data-move="up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Naikkan prioritas">↑</button>
              <button type="button" data-move="down" data-idx="${idx}" ${idx === draft.length - 1 ? 'disabled' : ''} title="Turunkan prioritas">↓</button>
            </div>
          </div>`;
        }).join('');

        host.querySelectorAll('.dak-seg-item').forEach(el => {
          el.addEventListener('click', e => {
            const mv = e.target.closest('[data-move]');
            if (mv) {
              e.stopPropagation();
              const i = Number(mv.dataset.idx);
              const j = mv.dataset.move === 'up' ? i - 1 : i + 1;
              if (j >= 0 && j < draft.length) {
                const tmp = draft[i]; draft[i] = draft[j]; draft[j] = tmp;
                selectedIdx = j;
                renderList();
                renderEditor();
              }
              return;
            }
            selectedIdx = Number(el.dataset.sidx);
            renderList();
            renderEditor();
          });
        });
      }

      if (unm) {
        unm.innerHTML = st.total
          ? `<i class="fas fa-circle-info"></i> Belum terpetakan (Lainnya): <b>${st.unmapped.noa.toLocaleString('id-ID')} rek</b> (${fmtShort(st.unmapped.os)})`
          : `<i class="fas fa-circle-info"></i> Muat Dashboard terlebih dahulu untuk pratinjau NOA/OS langsung.`;
      }
    }

    function renderEditor() {
      const box = document.getElementById('dakSegEditor');
      if (!box) return;
      const sg = draft[selectedIdx];
      if (!sg) { box.innerHTML = '<div class="p-6 text-center text-xs text-slate-400">Pilih segmen di sebelah kiri.</div>'; return; }
      const existingGroups = Array.from(new Set([
        'KREDIT KONSUMTIF',
        'KREDIT PRODUKTIF > KREDIT MODAL KERJA > KREDIT KUR MIKRO',
        'KREDIT PRODUKTIF > KREDIT MODAL KERJA > KREDIT KUR KECIL',
        'KREDIT PRODUKTIF > KREDIT MODAL KERJA > KREDIT 4S',
        'KREDIT PRODUKTIF > KREDIT INVESTASI > KREDIT KUR MIKRO',
        'KREDIT PRODUKTIF > KREDIT INVESTASI > KREDIT KUR KECIL',
        'KREDIT PRODUKTIF > KREDIT INVESTASI > KREDIT 4S'
      ].concat(draft.map(x => x.group))));

      box.innerHTML = `
        <div class="dak-seg-edhead">
          <b>Edit Segmen #${selectedIdx + 1}</b>
          <div class="flex items-center gap-1.5">
            <button type="button" class="dak-pr-btn" id="dakSegDup"><i class="fas fa-copy"></i> Duplikat</button>
            <button type="button" class="dak-k1-clrbtn" id="dakSegDel" ${draft.length <= 1 ? 'disabled' : ''}><i class="fas fa-trash"></i> Hapus</button>
          </div>
        </div>

        <div class="dak-seg-formgrid">
          <label>Nama Segmentasi (Ujung / Leaf)
            <input type="text" id="dakSegName" value="${esc(sg.name)}" placeholder="Contoh: Kredit KUR Mikro Modal Kerja"/>
          </label>
          <label>Jalur Kelompok Induk (pisah dengan &gt; untuk bertingkat)
            <input type="text" id="dakSegGroup" list="dakSegGroupDL" value="${esc(sg.group)}" placeholder="KREDIT PRODUKTIF > KREDIT MODAL KERJA > KREDIT KUR MIKRO"/>
            <datalist id="dakSegGroupDL">${existingGroups.map(g => `<option value="${esc(g)}"></option>`).join('')}</datalist>
          </label>
          <label>Warna Identitas
            <div class="flex items-center gap-2">
              <input type="color" id="dakSegColor" value="${esc(sg.color || '#2563eb')}" class="dak-seg-colinp"/>
              <label class="dak-seg-chk"><input type="checkbox" id="dakSegProy" ${sg.inProyeksi !== false ? 'checked' : ''}/> Tampilkan di Proyeksi Bulanan</label>
            </div>
          </label>
          <label>Logika Pencocokan Aturan
            <select id="dakSegMatch">
              <option value="ALL" ${sg.match !== 'ANY' ? 'selected' : ''}>Semua aturan harus cocok (AND)</option>
              <option value="ANY" ${sg.match === 'ANY' ? 'selected' : ''}>Salah satu aturan cocok (OR)</option>
            </select>
          </label>
        </div>

        <div class="dak-seg-ruleshead">
          <b>Aturan Klasifikasi (L0LNTY · LYTITL · ECNAME · FSGOKR)</b>
          <button type="button" class="dak-seg-addbtn" id="dakSegAddRule"><i class="fas fa-plus"></i> Tambah Aturan</button>
        </div>
        <div class="dak-seg-rules" id="dakSegRules">
          ${(sg.rules || []).map((rl, rIdx) => `
            <div class="dak-seg-rulerow" data-ridx="${rIdx}">
              <select class="dak-sr-field">
                <option value="L0LNTY" ${rl.field === 'L0LNTY' ? 'selected' : ''}>L0LNTY</option>
                <option value="LYTITL" ${rl.field === 'LYTITL' ? 'selected' : ''}>LYTITL</option>
                <option value="ECNAME" ${rl.field === 'ECNAME' ? 'selected' : ''}>ECNAME</option>
                <option value="FSGOKR" ${rl.field === 'FSGOKR' ? 'selected' : ''}>FSGOKR</option>
              </select>
              <select class="dak-sr-op">
                <option value="eq" ${rl.op === 'eq' ? 'selected' : ''}>Sama dengan (=)</option>
                <option value="in" ${rl.op === 'in' ? 'selected' : ''}>Salah satu dari (koma)</option>
                <option value="contains" ${rl.op === 'contains' ? 'selected' : ''}>Mengandung</option>
                <option value="starts" ${rl.op === 'starts' ? 'selected' : ''}>Diawali</option>
                <option value="not_contains" ${rl.op === 'not_contains' ? 'selected' : ''}>Tidak mengandung</option>
                <option value="neq" ${rl.op === 'neq' ? 'selected' : ''}>Tidak sama (≠)</option>
              </select>
              <input type="text" class="dak-sr-val" list="dakDL_${esc(rl.field || 'LYTITL')}" value="${esc(rl.val || '')}" placeholder="Ketik atau pilih dari data snapshot…"/>
              <button type="button" class="dak-sr-rm" title="Hapus aturan">×</button>
            </div>
          `).join('')}
        </div>

        <div class="dak-seg-preview" id="dakSegPreview"></div>
      `;

      box.querySelector('#dakSegName').oninput = e => { sg.name = e.target.value; renderList(); };
      box.querySelector('#dakSegGroup').oninput = e => {
        sg.group = e.target.value.split('>').map(p => p.trim().toUpperCase()).filter(Boolean).join(' > ');
        renderList();
      };
      box.querySelector('#dakSegColor').oninput = e => { sg.color = e.target.value; renderList(); };
      box.querySelector('#dakSegProy').onchange = e => { sg.inProyeksi = e.target.checked; };
      box.querySelector('#dakSegMatch').onchange = e => { sg.match = e.target.value; renderList(); renderEditor(); };

      box.querySelector('#dakSegAddRule').onclick = () => {
        sg.rules = sg.rules || [];
        sg.rules.push({ field: 'L0LNTY', op: 'eq', val: '' });
        renderEditor();
      };
      box.querySelector('#dakSegDup').onclick = () => {
        const copy = JSON.parse(JSON.stringify(sg));
        copy.id = 'seg_' + Date.now();
        copy.name = sg.name + ' (Salinan)';
        draft.splice(selectedIdx + 1, 0, copy);
        selectedIdx++;
        renderList();
        renderEditor();
      };
      box.querySelector('#dakSegDel').onclick = () => {
        if (draft.length <= 1) return;
        draft.splice(selectedIdx, 1);
        selectedIdx = Math.max(0, selectedIdx - 1);
        renderList();
        renderEditor();
      };

      box.querySelectorAll('.dak-seg-rulerow').forEach(rowEl => {
        const rIdx = Number(rowEl.dataset.ridx);
        const fSel = rowEl.querySelector('.dak-sr-field');
        const oSel = rowEl.querySelector('.dak-sr-op');
        const vInp = rowEl.querySelector('.dak-sr-val');
        const rmBtn = rowEl.querySelector('.dak-sr-rm');
        fSel.onchange = () => {
          sg.rules[rIdx].field = fSel.value;
          vInp.setAttribute('list', 'dakDL_' + fSel.value);
          renderList();
          updatePreviewBox();
        };
        oSel.onchange = () => { sg.rules[rIdx].op = oSel.value; renderList(); updatePreviewBox(); };
        vInp.oninput = () => { sg.rules[rIdx].val = vInp.value; renderList(); updatePreviewBox(); };
        rmBtn.onclick = () => {
          sg.rules.splice(rIdx, 1);
          renderList();
          renderEditor();
        };
      });
      updatePreviewBox();
    }

    wrap.querySelectorAll('#dakSegLeftTabs [data-ltab]').forEach(b => {
      b.onclick = () => {
        leftTab = b.dataset.ltab;
        wrap.querySelectorAll('#dakSegLeftTabs [data-ltab]').forEach(x => x.classList.toggle('is-on', x === b));
        renderList();
      };
    });

    wrap.querySelector('#dakSegClose').onclick = () => wrap.remove();
    wrap.querySelector('#dakSegCancel').onclick = () => wrap.remove();
    wrap.querySelector('#dakSegBack').onclick = () => { wrap.remove(); if (window.dakOpenSettingsCenter) window.dakOpenSettingsCenter(); };
    wrap.addEventListener('click', e => { if (e.target === wrap) wrap.remove(); });

    wrap.querySelector('#dakSegAdd').onclick = () => {
      draft.push({
        id: 'seg_' + Date.now(),
        name: 'Segmen Baru',
        group: 'KREDIT PRODUKTIF > KREDIT MODAL KERJA',
        color: '#6366f1',
        inProyeksi: true,
        match: 'ALL',
        rules: [{ field: 'L0LNTY', op: 'eq', val: '' }]
      });
      selectedIdx = draft.length - 1;
      renderList();
      renderEditor();
    };

    wrap.querySelector('#dakSegReset').onclick = () => {
      draft = window.dakSegEngine.getDefaults();
      selectedIdx = 0;
      renderList();
      renderEditor();
      if (window.showToast) window.showToast('Template Hierarki 11 Segmen dimuat! Sesuaikan aturan lalu klik Simpan.', 'info');
    };

    wrap.querySelector('#dakSegSave').onclick = () => {
      const btn = wrap.querySelector('#dakSegSave');
      btn.disabled = true;
      btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan…';
      const actor = (window.DAK_AUTH && window.DAK_AUTH.user && (window.DAK_AUTH.user.name || window.DAK_AUTH.user.username)) || 'Administrator';
      google.script.run
        .withSuccessHandler(res => {
          const finalSegs = (res && Array.isArray(res.segments)) ? res.segments : draft;
          window.dakSegEngine.setSegments(finalSegs);
          if (window.showToast) window.showToast('Segmentasi hierarki disimpan & diterapkan ke seluruh DaKOPen!', 'success');
          wrap.remove();
        })
        .withFailureHandler(err => {
          btn.disabled = false;
          btn.innerHTML = '<i class="fas fa-floppy-disk"></i> Simpan &amp; Terapkan ke Seluruh DaKOPen';
          if (window.showToast) window.showToast('Gagal menyimpan segmentasi: ' + (err && err.message ? err.message : err), 'error');
        })
        .adminSaveCreditSegments(draft, actor);
    };

    fillDatalists();
    renderList();
    renderEditor();
    const dt = document.getElementById('selDate')?.value || '';
    if (window.google && google.script && google.script.run) {
      google.script.run.withSuccessHandler(res => {
        if (!res) return;
        if (res.distinct) {
          distinctCache = {
            L0LNTY: Array.from(new Set((distinctCache.L0LNTY || []).concat(res.distinct.L0LNTY || []))).sort(),
            LYTITL: Array.from(new Set((distinctCache.LYTITL || []).concat(res.distinct.LYTITL || []))).sort(),
            ECNAME: Array.from(new Set((distinctCache.ECNAME || []).concat(res.distinct.ECNAME || []))).sort(),
            FSGOKR: Array.from(new Set((distinctCache.FSGOKR || []).concat(res.distinct.FSGOKR || []))).sort()
          };
          fillDatalists();
        }
        if (Array.isArray(res.segments) && res.segments.length) {
          draft = JSON.parse(JSON.stringify(res.segments));
          activeSegments = res.segments;
          renderList();
          renderEditor();
        }
      }).getCreditSegments(dt);
    }
  };
})();
