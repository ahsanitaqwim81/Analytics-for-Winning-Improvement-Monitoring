/* ================================================
   AWIM HANDBALL STATS v2.1 — app.js
   ================================================
   v2.1 changes:
   - Subtype popup untuk GOAL, MISS, FOUL
   - GOAL/MISS subtypes: Shot 7m, Shot 9m,
     Backthrought, Fastbreak, Penalti
   - FOUL subtypes: Line, Kartu Kuning, 2 Menit,
     Kartu Merah, Kartu Biru
   - Hapus tombol YELLOW & RED dari panel utama
   - Kartu sekarang dicatat di dalam popup FOUL
   ================================================ */

// ============================================================
// SUBTYPE DEFINITIONS
// ============================================================
const SUBTYPES = {
    GOAL: ['Shot 9m', 'Backthrought', 'Penalti', 'Rebound'],
    MISS: ['Shot 9m', 'Backthrought', 'Penalti', 'Rebound'],
    SAVE: ['Block', 'Steal', 'Tackle', 'Offensive'],
    FOUL: ['Line', 'Travelling', 'Double Dribbling', 'Offensive Foul', 'Tackle Ringan',
           'Kartu Kuning', '2 Menit', 'Kartu Merah', 'Kartu Biru'],
};

// CSS class untuk tiap subtype FOUL
const FOUL_CSS = {
    'Line':         'foul-line',
    'Kartu Kuning': 'foul-yellow',
    '2 Menit':      'foul-2min',
    'Kartu Merah':  'foul-red',
    'Kartu Biru':   'foul-blue',
};

// Icon tiap subtype (FOUL & SAVE)
const FOUL_ICONS = {
    'Line':           '🚫',
    'Kartu Kuning':   '🟨',
    '2 Menit':        '⏱',
    'Kartu Merah':    '🟥',
    'Kartu Biru':     '🔵',
    'Tackle Ringan':  '✋',
    // Save Subtypes
    'Block':          '🛡️',
    'Steal':          '⚡',
    'Tackle':         '🛡️',
    'Offensive':      '💥',
    // Goal/Miss subtypes
    'Penalti':        '🎯',
    'Rebound':        '🔄',
};

// Efek kartu ke statistik pemain
const CARD_STAT_KEY = {
    'Kartu Kuning': 'yellowCards',
    '2 Menit':      'twoMins',
    'Kartu Merah':  'redCard',
    'Kartu Biru':   'blueCard',
};

const COURT_ZONE_NAMES = {
    'L1': 'Kiri - 6m Atas',
    'L2': 'Kiri - 6m Atas-Tengah',
    'L3': 'Kiri - 6m Tengah',
    'L4': 'Kiri - 6m Bawah-Tengah',
    'L5': 'Kiri - 6m Bawah',
    'L6': 'Kiri - 9m+ Atas',
    'L7': 'Kiri - 9m+ Atas-Tengah',
    'L8': 'Kiri - 9m+ Tengah',
    'L9': 'Kiri - 9m+ Bawah-Tengah',
    'L10': 'Kiri - 9m+ Bawah',
    'R1': 'Kanan - 6m Atas',
    'R2': 'Kanan - 6m Atas-Tengah',
    'R3': 'Kanan - 6m Tengah',
    'R4': 'Kanan - 6m Bawah-Tengah',
    'R5': 'Kanan - 6m Bawah',
    'R6': 'Kanan - 9m+ Atas',
    'R7': 'Kanan - 9m+ Atas-Tengah',
    'R8': 'Kanan - 9m+ Tengah',
    'R9': 'Kanan - 9m+ Bawah-Tengah',
    'R10': 'Kanan - 9m+ Bawah'
};

// ============================================================
// STATE UTAMA & REAL-TIME FIRESTORE SYNC STATE
// ============================================================
let matchData     = null;
let timerInterval = null;
let isRunning     = false;

let activeMatchCode  = null;
let firestoreUnsub   = null;
let isFirestoreLive  = false;
let chronoEvents     = []; // Chronological append-only events (ascending clientTs)
let lastWarnedSec    = null;

let selectedPlayerA = null;
let selectedPlayerB = null;

// State aksi yang sedang diproses
let pendingAction = null;
// { team, type, player, subtype }

let selectedCourtZone = null;

let subTeam  = null;
let timeoutsA = 3;
let timeoutsB = 3;
let activeFilter = 'all';

const INNER_GOAL_ZONES = [
    'Atas Kiri', 'Atas Tengah', 'Atas Kanan',
    'Tengah Kiri', 'Tengah', 'Tengah Kanan',
    'Bawah Kiri', 'Bawah Tengah', 'Bawah Kanan'
];

function sanitizeEventPayload(value) {
    if (value === undefined || value === null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'function' || typeof value === 'symbol') return null;
    if (Array.isArray(value)) return value.map(item => sanitizeEventPayload(item));
    if (typeof value === 'object') {
        const clean = {};
        for (const [k, v] of Object.entries(value)) {
            if (k.startsWith('_') || typeof v === 'function' || typeof v === 'symbol') continue;
            clean[k] = sanitizeEventPayload(v);
        }
        return clean;
    }
    return null;
}

// Always resolve the exact active Match Code displayed in the top green badge (never null/undefined)
function getActiveMatchId() {
    const cleanCode = (raw) => {
        if (!raw) return '';
        const stripped = String(raw).replace(/\(OFFLINE\)/gi, '').trim().toUpperCase();
        const m = stripped.match(/AWIM-[A-Z0-9]+/i);
        if (m) return m[0].toUpperCase();
        if (/^[A-Z0-9-]{4,}$/.test(stripped) && stripped !== 'LOCAL' && stripped !== 'SYNC...') return stripped;
        return '';
    };

    const badgeText = document.getElementById('nav-match-code-label')?.innerText || '';
    const urlCode = new URLSearchParams(window.location.search).get('match') || '';
    const candidate =
        cleanCode(activeMatchCode) ||
        cleanCode(matchData?.matchCode) ||
        cleanCode(badgeText) ||
        cleanCode(urlCode);

    if (candidate) {
        activeMatchCode = candidate;
        if (matchData) matchData.matchCode = candidate;
        return candidate;
    }

    // Last-resort fallback: generate a code and bind it immediately so writes never drop
    const generated = window.AWIMFirebase
        ? window.AWIMFirebase.generateMatchCode()
        : ('AWIM-' + Math.floor(1000 + Math.random() * 9000));
    activeMatchCode = generated;
    if (matchData) matchData.matchCode = generated;
    updateSyncStatusUI(isFirestoreLive, generated);
    return generated;
}

async function getFirebase() {
    if (window.AWIMFirebase) return window.AWIMFirebase;
    if (window.awimFirebaseReady) {
        try { return await window.awimFirebaseReady; } catch { return null; }
    }
    return null;
}

function updateSyncStatusUI(online, labelText) {
    isFirestoreLive = Boolean(online);
    const dot = document.getElementById('sync-status-dot');
    const lbl = document.getElementById('nav-match-code-label');
    const modalCode = document.getElementById('modal-active-match-code');
    const modalState = document.getElementById('modal-sync-state-text');

    if (dot) dot.classList.toggle('offline', !online);
    if (lbl) lbl.innerText = labelText || activeMatchCode || 'LOCAL';
    if (modalCode) modalCode.innerText = activeMatchCode || 'LOCAL';
    if (modalState) {
        modalState.style.color = online ? '#0f766e' : '#d97706';
        modalState.innerText = online
            ? '● Terhubung ke Firebase Firestore (Real-Time Multi-Device)'
            : '● Mode Offline / Cache Lokal (otomatis sinkron saat Wi-Fi aktif)';
    }
}

function getTotalDurationSec() {
    return (Number(matchData?.info?.duration) || 30) * 60;
}

function computeLiveTimeLeft(timerObj) {
    const totalSec = getTotalDurationSec();
    if (!timerObj) return matchData?.timeLeft ?? totalSec;
    let elapsed = Number(timerObj.elapsedSec) || 0;
    if (timerObj.running && Number.isFinite(Number(timerObj.startedAt))) {
        elapsed += Math.max(0, Math.floor((Date.now() - Number(timerObj.startedAt)) / 1000));
    }
    return Math.max(0, totalSec - elapsed);
}

function ensureInitialPlayerStates() {
    ['teamA', 'teamB'].forEach(tk => {
        const t = matchData[tk];
        if (!t) return;
        if (!t.playerState) {
            t.playerState = {};
            (t.players || []).forEach((p, i) => {
                t.playerState[p.nomor] = i < 7 ? 'court' : 'bench';
            });
        }
        if (!t.initialPlayerState || Object.keys(t.initialPlayerState).length === 0) {
            t.initialPlayerState = { ...t.playerState };
        }
        if (!t.stats) t.stats = {};
    });
}

// ============================================================
// ANTI-CONFLICT EVENT-SOURCED RECOMPUTATION
// Computes scores, player stats, on-court playerState, and timeouts
// deterministically from the append-only events subcollection!
// ============================================================
function recomputeStateFromEvents(eventsAsc) {
    if (!matchData) return;
    ensureInitialPlayerStates();

    const ordered = [...(eventsAsc || [])].sort((a, b) => (a.clientTs || 0) - (b.clientTs || 0));
    chronoEvents = ordered;

    const statsA = {};
    const statsB = {};
    const stateA = { ...matchData.teamA.initialPlayerState };
    const stateB = { ...matchData.teamB.initialPlayerState };

    const ensureSt = (map, num) => {
        const k = String(num);
        if (!map[k]) {
            map[k] = { goals: 0, misses: 0, saves: 0, fouls: 0, yellowCards: 0, twoMins: 0, redCard: false, blueCard: false };
        }
        return map[k];
    };

    let goalA = 0;
    let goalB = 0;
    let toUsedA = 0;
    let toUsedB = 0;
    const curPeriod = Number(matchData.currentPeriod) || 1;

    ordered.forEach(ev => {
        const teamChar = ev.team === 'A' ? 'A' : (ev.team === 'B' ? 'B' : null);
        const isA = teamChar === 'A';

        if (ev.type === 'GOAL') {
            if (isA) goalA++;
            else if (teamChar === 'B') goalB++;
        }

        if (ev.type === 'TIMEOUT' && (Number(ev.period || ev.half) || 1) === curPeriod) {
            if (isA) toUsedA++;
            else if (teamChar === 'B') toUsedB++;
        }

        if (ev.type === 'SUB' && ev.subOut && ev.subIn && teamChar) {
            const stMap = isA ? stateA : stateB;
            stMap[String(ev.subOut.nomor)] = 'bench';
            stMap[String(ev.subIn.nomor)]  = 'court';
        }

        const pNum = ev.player?.nomor ?? ev.playerNumber ?? ev.playerId;
        if (pNum && teamChar) {
            const st = ensureSt(isA ? statsA : statsB, pNum);
            if (ev.type === 'GOAL') st.goals++;
            if (ev.type === 'MISS') {
                st.misses++;
                if (ev.subtype === 'Penalti') st.missPenalti = (st.missPenalti || 0) + 1;
                if (ev.zone && INNER_GOAL_ZONES.includes(ev.zone)) {
                    const oppPlayers = isA ? (matchData.teamB.players || []) : (matchData.teamA.players || []);
                    const oppState   = isA ? stateB : stateA;
                    const gkNum = ev.opponentGKNumber || oppPlayers.find(p => p.posisi === 'GK' && oppState[p.nomor] === 'court')?.nomor;
                    if (gkNum) {
                        ensureSt(isA ? statsB : statsA, gkNum).saves++;
                    }
                }
            }
            if (ev.type === 'SAVE') st.saves++;
            if (ev.type === 'FOUL') {
                st.fouls++;
                if (ev.subtype === 'Kartu Kuning') st.yellowCards++;
                else if (ev.subtype === '2 Menit') st.twoMins++;
                else if (ev.subtype === 'Kartu Merah') st.redCard = true;
                else if (ev.subtype === 'Kartu Biru') st.blueCard = true;
            }
        }
    });

    matchData.teamA.stats = statsA;
    matchData.teamB.stats = statsB;
    matchData.teamA.playerState = stateA;
    matchData.teamB.playerState = stateB;
    matchData.scoreA = Math.max(0, goalA + (Number(matchData.scoreDeltaA) || 0));
    matchData.scoreB = Math.max(0, goalB + (Number(matchData.scoreDeltaB) || 0));
    timeoutsA = Math.max(0, 3 - toUsedA);
    timeoutsB = Math.max(0, 3 - toUsedB);
    matchData.timeoutsA = timeoutsA;
    matchData.timeoutsB = timeoutsB;

    // UI & report.html expect newest-first events array
    matchData.events = [...ordered].reverse();
}

function hydrateMatchDataFromFirestoreDoc(mDoc) {
    const durMin = Number(mDoc.info?.duration) || 30;
    const rosterA = mDoc.rosters?.teamA || {};
    const rosterB = mDoc.rosters?.teamB || {};
    const timer = mDoc.timer || { running: false, startedAt: null, elapsedSec: 0, half: 1 };

    const prevEvents = matchData?.events || [];
    matchData = {
        matchCode: mDoc.matchCode || mDoc.id || activeMatchCode,
        teamA: {
            name: mDoc.teamA?.name || 'HOME',
            coach: mDoc.teamA?.coach || 'COACH',
            color: mDoc.teamA?.color || '#e74c3c',
            players: rosterA.players || [],
            initialPlayerState: rosterA.initialPlayerState || rosterA.playerState || {},
            playerState: rosterA.playerState || rosterA.initialPlayerState || {},
            stats: {}
        },
        teamB: {
            name: mDoc.teamB?.name || 'AWAY',
            coach: mDoc.teamB?.coach || 'COACH',
            color: mDoc.teamB?.color || '#1abc9c',
            players: rosterB.players || [],
            initialPlayerState: rosterB.initialPlayerState || rosterB.playerState || {},
            playerState: rosterB.playerState || rosterB.initialPlayerState || {},
            stats: {}
        },
        info: {
            venue: mDoc.info?.venue || '-',
            date: mDoc.info?.date || '-',
            competition: mDoc.info?.competition || '-',
            referee: mDoc.info?.referee || '-',
            duration: durMin,
            periods: Number(mDoc.info?.periods) || 2
        },
        scoreA: Number(mDoc.summaryScoreA) || 0,
        scoreB: Number(mDoc.summaryScoreB) || 0,
        scoreDeltaA: Number(mDoc.scoreDeltaA) || 0,
        scoreDeltaB: Number(mDoc.scoreDeltaB) || 0,
        currentPeriod: Number(mDoc.currentPeriod || timer.half) || 1,
        timer: {
            running: Boolean(timer.running),
            startedAt: timer.startedAt ?? null,
            elapsedSec: Number(timer.elapsedSec) || 0,
            half: Number(mDoc.currentPeriod || timer.half) || 1
        },
        timeLeft: computeLiveTimeLeft(timer),
        timeoutsA: 3,
        timeoutsB: 3,
        sideSwapped: typeof mDoc.sideSwapped === 'boolean'
            ? mDoc.sideSwapped
            : ((Number(mDoc.currentPeriod || timer.half) || 1) % 2 === 0),
        status: mDoc.status || 'live',
        isFinished: mDoc.status === 'finished',
        finishedAt: mDoc.finishedAt || null,
        events: prevEvents
    };
}

function applySideSwap() {
    const swapped = Boolean(matchData?.sideSwapped);
    if (document.body?.classList) {
        document.body.classList.toggle('sides-swapped', swapped);
    }
    const sb = document.querySelector?.('.scoreboard-bar');
    if (sb?.classList) sb.classList.toggle('sides-swapped', swapped);
    const dash = document.querySelector?.('.main-dashboard');
    if (dash?.classList) dash.classList.toggle('sides-swapped', swapped);
}

function startLocalTimerTicker() {
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(() => {
        if (!matchData || !matchData.timer?.running) {
            clearInterval(timerInterval);
            timerInterval = null;
            isRunning = false;
            updateTimerButtonUI();
            updateTimerDisplay();
            return;
        }
        const left = computeLiveTimeLeft(matchData.timer);
        matchData.timeLeft = left;
        updateTimerDisplay();
        saveState();

        if (left === 120 && lastWarnedSec !== 120) { lastWarnedSec = 120; showToast('⏱ 2 menit tersisa!', 'warning'); }
        if (left === 30 && lastWarnedSec !== 30)   { lastWarnedSec = 30;  showToast('⏱ 30 detik tersisa!', 'warning'); }
        if (left <= 0) {
            clearInterval(timerInterval);
            timerInterval = null;
            isRunning = false;
            matchData.timer.running = false;
            matchData.timer.startedAt = null;
            matchData.timer.elapsedSec = getTotalDurationSec();
            updateTimerButtonUI();
            updateTimerDisplay();
            syncTimerToFirestore();
            showToast('⏱ Waktu habis! Babak ' + matchData.currentPeriod + ' selesai.', 'warning');
        }
    }, 500);
}

function updateTimerButtonUI() {
    const btn = document.getElementById('timer-btn');
    if (!btn) return;
    btn.innerText = isRunning ? 'STOP' : 'START';
    btn.className = 'btn-timer-toggle ' + (isRunning ? 'stop' : 'start');
}

function applySyncedTimer(timerObj) {
    if (!matchData || !timerObj) return;
    matchData.timer = {
        running: Boolean(timerObj.running),
        startedAt: timerObj.startedAt ?? null,
        elapsedSec: Number(timerObj.elapsedSec) || 0,
        half: Number(timerObj.half) || matchData.currentPeriod || 1
    };
    matchData.currentPeriod = matchData.timer.half;
    matchData.timeLeft = computeLiveTimeLeft(matchData.timer);
    isRunning = matchData.timer.running && matchData.timeLeft > 0;
    updateTimerButtonUI();
    updateTimerDisplay();
    if (isRunning) {
        startLocalTimerTicker();
    } else if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
}

async function syncTimerToFirestore() {
    if (!activeMatchCode || !matchData?.timer) return;
    try {
        const fb = await getFirebase();
        if (fb) {
            await fb.updateMatchFields(activeMatchCode, { timer: matchData.timer });
        }
    } catch (err) {
        console.warn('Firestore timer sync offline (tersimpan lokal):', err);
    }
}

async function attachRealtimeMatchSync(matchCode) {
    const fb = await getFirebase();
    if (!fb || !matchCode) {
        updateSyncStatusUI(false, activeMatchCode || 'LOCAL');
        return;
    }

    if (firestoreUnsub) {
        firestoreUnsub();
        firestoreUnsub = null;
    }

    activeMatchCode = fb.normalizeMatchCode(matchCode);
    updateSyncStatusUI(false, activeMatchCode);

    // Ensure match doc exists in Firestore if we created it locally first
    try {
        const existing = await fb.getMatchWithEvents(activeMatchCode);
        if (!existing && matchData) {
            await fb.createMatchDocument(activeMatchCode, matchData);
        }
    } catch (err) {
        console.error('[AWIM-SYNC] Initial match doc check/create FAILED:', err);
    }

    let gotMatchOnce = false;
    firestoreUnsub = fb.subscribeToMatch(activeMatchCode, {
        onMatchDoc: (mDoc, meta) => {
            gotMatchOnce = true;
            if (!mDoc) {
                if (!matchData) {
                    alert(`Match "${activeMatchCode}" tidak ditemukan di Firestore.`);
                    window.location.href = 'index.html';
                }
                return;
            }
            const isFromCacheOnly = Boolean(meta?.fromCache) && !navigator.onLine;
            updateSyncStatusUI(!isFromCacheOnly, activeMatchCode);

            hydrateMatchDataFromFirestoreDoc(mDoc);
            applySyncedTimer(mDoc.timer);
            recomputeStateFromEvents(chronoEvents);
            applySideSwap();
            saveState();
            renderAll();
            renderLog();
            updateStats();
            updateTimeoutDisplay();
        },
        onEvents: (eventsList, meta) => {
            if (!matchData) {
                chronoEvents = eventsList;
                return;
            }
            const isFromCacheOnly = Boolean(meta?.fromCache) && !navigator.onLine;
            if (gotMatchOnce) updateSyncStatusUI(!isFromCacheOnly, activeMatchCode);

            // Preserve any in-flight optimistic local events that haven't landed in snapshot yet
            const syncedIds = new Set(eventsList.map(e => e.eventId).filter(Boolean));
            const syncedClientTs = new Set(eventsList.map(e => e.clientTs).filter(Boolean));
            const pendingLocal = chronoEvents.filter(e =>
                e._pendingWrite &&
                (!e.eventId || !syncedIds.has(e.eventId)) &&
                !syncedClientTs.has(e.clientTs)
            );

            recomputeStateFromEvents([...eventsList, ...pendingLocal]);
            saveState();
            renderAll();
            renderLog();
            updateStats();
            updateTimeoutDisplay();
        },
        onError: (err) => {
            console.warn('Firestore realtime listener warning:', err);
            updateSyncStatusUI(false, activeMatchCode + ' (OFFLINE)');
        }
    });
}

// ============================================================
// INIT
// ============================================================
document.addEventListener('DOMContentLoaded', async () => {
    renderCourtSVG();

    const params = new URLSearchParams(window.location.search);
    const urlMatchParam = params.get('match');
    const rawLocal = localStorage.getItem('matchData');
    let localMd = null;
    if (rawLocal) {
        try { localMd = JSON.parse(rawLocal); } catch { localMd = null; }
    }

    if (urlMatchParam) {
        activeMatchCode = urlMatchParam.trim().toUpperCase();
        if (localMd && localMd.matchCode && localMd.matchCode.toUpperCase() === activeMatchCode) {
            matchData = localMd;
        }
    } else if (localMd) {
        matchData = localMd;
        activeMatchCode = localMd.matchCode || ('AWIM-' + Math.floor(1000 + Math.random() * 9000));
        matchData.matchCode = activeMatchCode;
        // Reflect Match Code into URL cleanly without reload
        try {
            window.history.replaceState({}, '', `?match=${encodeURIComponent(activeMatchCode)}`);
        } catch (e) {}
    }

    if (!matchData && !activeMatchCode) {
        alert('Tidak ada data pertandingan. Kembali ke Setup.');
        window.location.href = 'index.html';
        return;
    }

    if (matchData) {
        if (!matchData.events)        matchData.events = [];
        if (!matchData.scoreA)        matchData.scoreA = 0;
        if (!matchData.scoreB)        matchData.scoreB = 0;
        if (!matchData.currentPeriod) matchData.currentPeriod = 1;
        if (typeof matchData.sideSwapped !== 'boolean') {
            matchData.sideSwapped = (Number(matchData.currentPeriod) % 2 === 0);
        }
        if (matchData.timeLeft == null)
            matchData.timeLeft = (matchData.info?.duration || 30) * 60;
        if (!matchData.timer) {
            const tot = (matchData.info?.duration || 30) * 60;
            matchData.timer = { running: false, startedAt: null, elapsedSec: Math.max(0, tot - matchData.timeLeft), half: matchData.currentPeriod };
        }
        ensureInitialPlayerStates();
        chronoEvents = [...matchData.events].reverse();
        if (chronoEvents.length > 0) recomputeStateFromEvents(chronoEvents);
        timeoutsA = matchData.timeoutsA ?? 3;
        timeoutsB = matchData.timeoutsB ?? 3;

        renderAll();
        applySyncedTimer(matchData.timer);
        renderLog();
        updateStats();
        updateTimeoutDisplay();
    } else {
        // Joining a remote match via ?match=AWIM-XXXX on a fresh device (e.g. iPad)
        updateSyncStatusUI(false, activeMatchCode);
        showToast(`🔗 Menghubungkan ke Match ${activeMatchCode}...`, 'warning');
    }

    await attachRealtimeMatchSync(activeMatchCode);
});

// ============================================================
// RENDER SEMUA
// ============================================================
function renderAll() {
    const { teamA, teamB } = matchData;

    document.getElementById('team-name-home').innerText  = teamA.name.toUpperCase();
    document.getElementById('team-name-away').innerText  = teamB.name.toUpperCase();
    document.getElementById('team-coach-home').innerText = 'Coach: ' + teamA.coach;
    document.getElementById('team-coach-away').innerText = 'Coach: ' + teamB.coach;
    document.getElementById('jersey-home').style.background = teamA.color || '#e74c3c';
    document.getElementById('jersey-away').style.background = teamB.color || '#1abc9c';
    document.getElementById('score-home').innerText = matchData.scoreA;
    document.getElementById('score-away').innerText = matchData.scoreB;

    const pl = 'BABAK ' + matchData.currentPeriod;
    document.getElementById('period-label').innerText    = pl;
    document.getElementById('nav-period-label').innerText = pl;

    applySideSwap();

    if (!matchData.teamA.playerState) {
        matchData.teamA.playerState = {};
        (teamA.players || []).forEach((p, i) => {
            matchData.teamA.playerState[p.nomor] = i < 7 ? 'court' : 'bench';
        });
    }
    if (!matchData.teamB.playerState) {
        matchData.teamB.playerState = {};
        (teamB.players || []).forEach((p, i) => {
            matchData.teamB.playerState[p.nomor] = i < 7 ? 'court' : 'bench';
        });
    }
    if (!matchData.teamA.stats) matchData.teamA.stats = {};
    if (!matchData.teamB.stats) matchData.teamB.stats = {};

    renderRoster('A');
    renderRoster('B');
}

// ============================================================
// ROSTER
// ============================================================
function renderRoster(team) {
    const data    = team === 'A' ? matchData.teamA : matchData.teamB;
    const grid    = document.getElementById('player-grid-' + team);
    const bench   = document.getElementById('bench-grid-' + team);
    const players = data.players || [];
    const state   = data.playerState || {};
    const stats   = data.stats || {};

    grid.innerHTML  = '';
    bench.innerHTML = '';

    players.forEach(p => {
        const s   = state[p.nomor] || 'bench';
        const st  = stats[p.nomor] || {};
        const btn = document.createElement('button');

        // Determine suspension state
        const isSuspended = st.redCard || st.blueCard;
        let cssClass = 'btn-player ' + (isSuspended ? 'suspended' : s === 'court' ? 'on-court' : 'bench');

        // Card badges (stacked)
        let badgeHTML = '';
        if (st.redCard)          badgeHTML += '<span class="card-badge red">RED</span>';
        else if (st.blueCard)    badgeHTML += '<span class="card-badge blue">BLU</span>';
        else if ((st.twoMins||0) > 0)
                                 badgeHTML += `<span class="card-badge twomin">2'</span>`;
        else if ((st.yellowCards||0) > 0)
                                 badgeHTML += `<span class="card-badge">${st.yellowCards}K</span>`;

        btn.className = cssClass;
        btn.innerHTML = `${badgeHTML}${p.nomor}<span class="pos-label">${p.posisi}</span>`;
        btn.title     = `${p.nama} (#${p.nomor}) — ${p.posisi}`;
        btn.dataset.nomor = p.nomor;

        const sel = team === 'A' ? selectedPlayerA : selectedPlayerB;
        if (sel && sel.nomor === p.nomor) btn.classList.add('selected');

        btn.addEventListener('click', () => selectPlayer(team, p));

        // Make draggable
        btn.draggable = true;

        btn.addEventListener('dragstart', (e) => {
            e.dataTransfer.setData('text/plain', JSON.stringify({
                nomor: p.nomor,
                team: team,
                state: s
            }));
            e.dataTransfer.effectAllowed = 'move';
            btn.classList.add('dragging');
        });

        btn.addEventListener('dragend', () => {
            btn.classList.remove('dragging');
            document.querySelectorAll('.btn-player').forEach(el => el.classList.remove('drag-over'));
        });

        btn.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            btn.classList.add('drag-over');
        });

        btn.addEventListener('dragleave', () => {
            btn.classList.remove('drag-over');
        });

        btn.addEventListener('drop', (e) => {
            e.preventDefault();
            btn.classList.remove('drag-over');
            try {
                const dragData = JSON.parse(e.dataTransfer.getData('text/plain'));
                if (dragData.team !== team) {
                    showToast('Tidak bisa transfer pemain antar tim!', 'error');
                    return;
                }
                const dragNomor = dragData.nomor;
                const targetNomor = p.nomor;
                if (dragNomor === targetNomor) return;

                const teamData = team === 'A' ? matchData.teamA : matchData.teamB;
                const stats = teamData.stats || {};
                if ((stats[dragNomor] && (stats[dragNomor].redCard || stats[dragNomor].blueCard)) || 
                    (stats[targetNomor] && (stats[targetNomor].redCard || stats[targetNomor].blueCard))) {
                    showToast('Pemain yang telah dikeluarkan (Kartu Merah/Biru) tidak bisa disubstitusi!', 'error');
                    return;
                }

                const dataState = team === 'A' ? matchData.teamA.playerState : matchData.teamB.playerState;
                const dragPlayerState = dataState[dragNomor];
                const targetPlayerState = dataState[targetNomor];

                if (dragPlayerState !== targetPlayerState) {
                    // Swap players
                    dataState[dragNomor] = targetPlayerState;
                    dataState[targetNomor] = dragPlayerState;

                    const dragP = teamData.players.find(pl => pl.nomor === dragNomor);
                    const targetP = teamData.players.find(pl => pl.nomor === targetNomor);

                    let outP, inP;
                    if (dragPlayerState === 'court') {
                        outP = dragP;
                        inP = targetP;
                    } else {
                        outP = targetP;
                        inP = dragP;
                    }

                    const subEvent = {
                        type: 'SUB',
                        team: team,
                        teamName: teamData.name,
                        playerId: inP ? String(inP.nomor) : null,
                        playerName: inP ? inP.nama : null,
                        playerNumber: inP ? String(inP.nomor) : null,
                        subOut: outP,
                        subIn: inP,
                        matchTime: getFormattedTime(),
                        time: getFormattedTime(),
                        half: matchData.currentPeriod,
                        period: matchData.currentPeriod
                    };
                    addEvent(subEvent);
                    showToast(`⇄ SUB: #${outP.nomor} → #${inP.nomor} (${teamData.name})`, 'success');
                }
            } catch (err) {
                console.error(err);
            }
        });

        if (s === 'court') grid.appendChild(btn);
        else bench.appendChild(btn);
    });

    // Coach
    const coachBtn = document.createElement('button');
    coachBtn.className = 'btn-player coach';
    coachBtn.innerText = (data.coach || 'COACH').substring(0, 10).toUpperCase();
    coachBtn.title = data.coach || 'Coach';
    grid.appendChild(coachBtn);
}

// ============================================================
// SELECT PLAYER (roster)
// ============================================================
function selectPlayer(team, player) {
    const data = team === 'A' ? matchData.teamA : matchData.teamB;
    const stats = data.stats || {};
    const st = stats[player.nomor] || {};
    
    if (st.redCard || st.blueCard) {
        showToast(`Pemain #${player.nomor} ${player.nama} telah dikeluarkan dari pertandingan (Kartu Merah/Biru)!`, 'error');
        return;
    }

    if (team === 'A') {
        selectedPlayerA = (selectedPlayerA && selectedPlayerA.nomor === player.nomor) ? null : player;
    } else {
        selectedPlayerB = (selectedPlayerB && selectedPlayerB.nomor === player.nomor) ? null : player;
    }
    const infoEl  = document.getElementById('selected-info-' + team);
    const sel     = team === 'A' ? selectedPlayerA : selectedPlayerB;
    infoEl.innerText = sel ? `#${sel.nomor} ${sel.nama}` : 'Pilih pemain';
    renderRoster(team);
}

// ============================================================
// TIMER
// ============================================================
function updateTimerDisplay() {
    const el = document.getElementById('match-timer');
    const t  = matchData.timeLeft;
    const m  = Math.floor(t / 60).toString().padStart(2, '0');
    const s  = (t % 60).toString().padStart(2, '0');
    el.innerText  = `${m}:${s}`;
    el.className  = 'timer-display ' + (isRunning ? 'running' : 'stopped');
}
function toggleTimer() {
    if (!matchData) return;
    const totalSec = getTotalDurationSec();
    if (!matchData.timer) {
        matchData.timer = { running: false, startedAt: null, elapsedSec: Math.max(0, totalSec - matchData.timeLeft), half: matchData.currentPeriod };
    }
    if (isRunning) {
        // Freeze elapsed seconds accurately & push single update to Firestore
        const curLeft = computeLiveTimeLeft(matchData.timer);
        matchData.timer.elapsedSec = Math.max(0, totalSec - curLeft);
        matchData.timer.running = false;
        matchData.timer.startedAt = null;
        matchData.timeLeft = curLeft;
        isRunning = false;
        if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    } else {
        if (matchData.timeLeft <= 0) return;
        matchData.timer.elapsedSec = Math.max(0, totalSec - matchData.timeLeft);
        matchData.timer.running = true;
        matchData.timer.startedAt = Date.now();
        matchData.timer.half = matchData.currentPeriod;
        isRunning = true;
        startLocalTimerTicker();
    }
    updateTimerButtonUI();
    updateTimerDisplay();
    saveState();
    syncTimerToFirestore();
}
function adjustTimer(delta) {
    if (!matchData) return;
    const totalSec = getTotalDurationSec();
    const curLeft = computeLiveTimeLeft(matchData.timer);
    const nextLeft = Math.max(0, Math.min(totalSec, curLeft + delta));
    matchData.timeLeft = nextLeft;
    if (!matchData.timer) matchData.timer = { running: false, startedAt: null, elapsedSec: 0, half: matchData.currentPeriod };
    matchData.timer.elapsedSec = Math.max(0, totalSec - nextLeft);
    if (matchData.timer.running) matchData.timer.startedAt = Date.now();
    updateTimerDisplay();
    saveState();
    syncTimerToFirestore();
}

// ============================================================
// PERIOD
// ============================================================
function confirmNextPeriod() {
    if (!confirm(`Akhiri Babak ${matchData.currentPeriod}?`)) return;
    endPeriod();
}
function endPeriod() {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    isRunning = false;
    if (matchData.timer) {
        matchData.timer.elapsedSec = Math.max(0, getTotalDurationSec() - matchData.timeLeft);
        matchData.timer.running = false;
        matchData.timer.startedAt = null;
        syncTimerToFirestore();
    }
    updateTimerButtonUI();
    addEvent({ type: 'PERIOD_END', half: matchData.currentPeriod, period: matchData.currentPeriod, matchTime: getFormattedTime(), time: getFormattedTime() });

    document.getElementById('period-overlay-title').innerText  = 'BABAK ' + matchData.currentPeriod;
    document.getElementById('period-overlay-sub').innerText    = 'AKHIR BABAK';
    document.getElementById('period-overlay-score').innerText  = `${matchData.scoreA}  –  ${matchData.scoreB}`;
    document.getElementById('period-overlay').classList.add('show');
}
function startNextPeriod() {
    const maxPeriods = matchData.info.periods || 2;
    if (matchData.currentPeriod >= maxPeriods) { endMatch(); return; }
    matchData.currentPeriod++;
    matchData.timeLeft = getTotalDurationSec();
    matchData.timer = { running: false, startedAt: null, elapsedSec: 0, half: matchData.currentPeriod };
    timeoutsA = timeoutsB = 3;
    matchData.timeoutsA = matchData.timeoutsB = 3;
    // Odd periods (1, 3) => false, Even periods (2, 4) => true
    matchData.sideSwapped = (matchData.currentPeriod % 2 === 0);
    lastWarnedSec = null;

    document.getElementById('period-overlay').classList.remove('show');
    applySideSwap();
    renderAll();
    updateTimerDisplay();
    updateTimeoutDisplay();

    addEvent({ type: 'PERIOD_START', half: matchData.currentPeriod, period: matchData.currentPeriod, matchTime: getFormattedTime(), time: getFormattedTime() });
    saveState();

    const activeMatchId = getActiveMatchId();
    (async () => {
        try {
            const fb = await getFirebase();
            if (fb && activeMatchId) {
                const payload = {
                    currentPeriod: matchData.currentPeriod,
                    timer: matchData.timer,
                    sideSwapped: matchData.sideSwapped,
                    updatedAt: fb.serverTimestamp()
                };
                if (fb.db && fb.updateDoc && fb.doc) {
                    try {
                        await fb.updateDoc(fb.doc(fb.db, 'matches', activeMatchId), payload);
                    } catch (updErr) {
                        // Fallback to setDoc merge if document wasn't created yet
                        await fb.setDoc(fb.doc(fb.db, 'matches', activeMatchId), payload, { merge: true });
                    }
                } else {
                    await fb.updateMatchFields(activeMatchId, {
                        currentPeriod: matchData.currentPeriod,
                        timer: matchData.timer,
                        sideSwapped: matchData.sideSwapped
                    });
                }
                console.log('[AWIM-SYNC] Period & sideSwapped updated:', matchData.currentPeriod, matchData.sideSwapped, activeMatchId);
            }
        } catch (err) {
            console.error('[AWIM-SYNC] Period & sideSwapped update FAILED:', err);
        }
    })();

    renderLog();
    showToast(`Babak ${matchData.currentPeriod} dimulai! Sisi lapangan ditukar.`, 'success');
}
function endMatch() {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    isRunning = false;
    updateTimerButtonUI();
    document.getElementById('period-overlay').classList.remove('show');

    // --- Tandai pertandingan selesai ---
    matchData.isFinished = true;
    matchData.status = 'finished';
    matchData.finishedAt = new Date().toISOString();
    if (matchData.timer) {
        matchData.timer.running = false;
        matchData.timer.startedAt = null;
        matchData.timer.elapsedSec = Math.max(0, getTotalDurationSec() - matchData.timeLeft);
    }
    addEvent({ type: 'MATCH_END', matchTime: getFormattedTime(), time: getFormattedTime(), half: matchData.currentPeriod, period: matchData.currentPeriod, scoreA: matchData.scoreA, scoreB: matchData.scoreB });
    saveState();

    // --- Simpan ke matchHistory lokal (max 10) ---
    try {
        const history = JSON.parse(localStorage.getItem('matchHistory') || '[]');
        const filtered = history.filter(h => !matchData.matchCode || h.matchCode !== matchData.matchCode);
        filtered.unshift(JSON.parse(JSON.stringify(matchData)));
        if (filtered.length > 10) filtered.length = 10;
        localStorage.setItem('matchHistory', JSON.stringify(filtered));
    } catch (e) {
        console.warn('Gagal menyimpan riwayat pertandingan:', e);
    }

    // --- Update status selesai di Firestore `matches/{matchId}` ---
    (async () => {
        try {
            const fb = await getFirebase();
            if (fb && activeMatchCode) {
                await fb.updateMatchFields(activeMatchCode, {
                    status: 'finished',
                    finishedAt: matchData.finishedAt,
                    summaryScoreA: matchData.scoreA,
                    summaryScoreB: matchData.scoreB,
                    timer: matchData.timer
                });
            }
        } catch (fbErr) {
            console.warn('Firestore endMatch update gagal (offline mode):', fbErr);
        }
    })();

    // --- Tampilkan modal akhir pertandingan ---
    showEndMatchModal();
}

function showEndMatchModal() {
    const scoreA = matchData.scoreA;
    const scoreB = matchData.scoreB;
    const nameA  = (matchData.teamA?.name  || 'HOME').toUpperCase();
    const nameB  = (matchData.teamB?.name  || 'AWAY').toUpperCase();
    const colorA = matchData.teamA?.color  || '#e74c3c';
    const colorB = matchData.teamB?.color  || '#1abc9c';
    const competition = matchData.info?.competition || '';
    const venue       = matchData.info?.venue       || '';
    const date        = matchData.info?.date        || '';

    let winnerText = '';
    let winnerClass = '';
    if (scoreA > scoreB) {
        winnerText  = `🏆 ${nameA} MENANG!`;
        winnerClass = 'em-winner-a';
    } else if (scoreB > scoreA) {
        winnerText  = `🏆 ${nameB} MENANG!`;
        winnerClass = 'em-winner-b';
    } else {
        winnerText  = '🤝 HASIL SERI';
        winnerClass = 'em-draw';
    }

    // Hitung total gol & top scorer
    const allStats = {};
    ['teamA', 'teamB'].forEach(tk => {
        const team = matchData[tk];
        if (!team) return;
        (team.players || []).forEach(p => {
            const st = (team.stats || {})[p.nomor] || {};
            const goals = st.goals || 0;
            if (goals > 0) {
                allStats[p.nama] = { goals, team: team.name };
            }
        });
    });
    const topScorers = Object.entries(allStats).sort((a, b) => b[1].goals - a[1].goals).slice(0, 3);
    let scorerHTML = topScorers.length > 0
        ? topScorers.map(([n, d]) => `<span class="em-scorer"><strong>${d.goals}</strong> ${n} <em>(${d.team})</em></span>`).join('')
        : '<span style="color:#aaa;font-style:italic">—</span>';

    const modal = document.getElementById('modal-end-match');
    if (!modal) return;

    document.getElementById('em-winner-text').textContent    = winnerText;
    document.getElementById('em-winner-text').className      = 'em-winner-label ' + winnerClass;
    document.getElementById('em-team-a-name').textContent    = nameA;
    document.getElementById('em-team-b-name').textContent    = nameB;
    document.getElementById('em-score-a').textContent        = scoreA;
    document.getElementById('em-score-b').textContent        = scoreB;
    document.getElementById('em-dot-a').style.background     = colorA;
    document.getElementById('em-dot-b').style.background     = colorB;
    document.getElementById('em-competition').textContent    = competition || '-';
    document.getElementById('em-venue').textContent          = venue       || '-';
    document.getElementById('em-date').textContent           = date        || '-';
    document.getElementById('em-scorers').innerHTML          = scorerHTML;

    modal.classList.add('show');
}

function endMatchGoHome() {
    document.getElementById('modal-end-match').classList.remove('show');
    window.location.href = 'index.html';
}

function openLiveReport() {
    saveState();
    const suffix = activeMatchCode ? `?match=${encodeURIComponent(activeMatchCode)}` : '';
    window.open('report.html' + suffix, 'awim_report');
}

function endMatchOpenReport() {
    document.getElementById('modal-end-match').classList.remove('show');
    openLiveReport();
}

// ============================================================
// RECORD — entry point dari tombol aksi
// ============================================================
function record(team, type) {
    // Zona tembakan wajib dipilih sebelum menekan tombol GOAL, MISS, atau FOUL.
    if ((type === 'GOAL' || type === 'MISS' || type === 'FOUL') && !selectedCourtZone) {
        showToast('Pilih zona tembakan di lapangan dulu!', 'warning');
        const court = document.getElementById('handball-court');
        if (court) {
            court.classList.remove('highlight-required');
            // Trigger reflow to restart animation
            void court.offsetWidth;
            court.classList.add('highlight-required');
            setTimeout(() => court.classList.remove('highlight-required'), 1200);
        }
        return;
    }

    const data         = team === 'A' ? matchData.teamA : matchData.teamB;
    const players      = data.players || [];
    const state        = data.playerState || {};
    // Poin 2: hanya on-court
    const courtPlayers = players.filter(p => (state[p.nomor] || 'bench') === 'court');

    pendingAction = { team, type, player: null, subtype: null };

    // Poin 3: Popup step 1 — pilih pemain
    openStep1(team, type, courtPlayers);
}

// ============================================================
// STEP 1: POPUP PILIH PEMAIN
// ============================================================
function openStep1(team, type, courtPlayers) {
    const teamName = team === 'A' ? matchData.teamA.name : matchData.teamB.name;
    const icons    = { GOAL:'⚽', MISS:'✕', SAVE:'🧤', FOUL:'⚠' };

    document.getElementById('s1-icon').innerText  = icons[type] || '●';
    document.getElementById('s1-type').innerText  = type;
    document.getElementById('s1-team').innerText  = teamName.toUpperCase();
    document.getElementById('s1-count').innerText = courtPlayers.length + ' pemain on-court';

    // Dynamic Step Badge
    const badgeText = (type === 'GOAL' || type === 'MISS') ? '1/4' : '1/2';
    document.getElementById('s1-badge').innerText = badgeText;

    const grid = document.getElementById('s1-player-grid');
    grid.innerHTML = '';

    // Opsi "TIM" (tanpa pemain spesifik)
    const teamBtn   = document.createElement('button');
    teamBtn.className = 's1-player-btn';
    teamBtn.innerHTML = '<span class="s1-num">👕</span><span class="s1-pos">TIM</span>';
    teamBtn.title   = 'Tanpa pemain spesifik';
    teamBtn.onclick = () => { pendingAction.player = null; goToStep2(); };
    grid.appendChild(teamBtn);

    // Pemain on-court
    courtPlayers.forEach(p => {
        const btn = document.createElement('button');
        btn.className = 's1-player-btn';
        btn.innerHTML = `<span class="s1-num">${p.nomor}</span><span class="s1-pos">${p.posisi}</span><span class="s1-name">${p.nama}</span>`;
        btn.title = `#${p.nomor} ${p.nama} — ${p.posisi}`;
        btn.onclick = () => { pendingAction.player = p; goToStep2(); };
        grid.appendChild(btn);
    });

    document.getElementById('modal-step1').classList.add('show');
}

function closeStep1() {
    document.getElementById('modal-step1').classList.remove('show');
    pendingAction = null;
}

// ============================================================
// STEP 2: POPUP JENIS AKSI
// ============================================================
function goToStep2() {
    // Tutup step 1
    document.getElementById('modal-step1').classList.remove('show');

    const { team, type, player } = pendingAction;
    const subtypes = SUBTYPES[type] || [];

    // Jika tidak ada subtype, langsung catat
    if (subtypes.length === 0) {
        processAction(team, type, player, null, null, null);
        return;
    }

    // Header step 2
    const icons  = { GOAL:'⚽', MISS:'✕', SAVE:'🧤', FOUL:'⚠' };
    const labels = { GOAL:'Jenis Tembakan', MISS:'Jenis Tembakan', SAVE:'Jenis Aksi', FOUL:'Jenis Pelanggaran' };
    const teamName = team === 'A' ? matchData.teamA.name : matchData.teamB.name;

    document.getElementById('s2-icon').innerText    = icons[type] || '●';
    document.getElementById('s2-type').innerText    = type;
    document.getElementById('s2-player').innerText  = player ? `#${player.nomor} ${player.nama}` : 'TIM ' + teamName;
    document.getElementById('s2-section-label').innerText = labels[type] || 'Pilih Jenis';

    // Dynamic Step Badge
    const badgeText = (type === 'GOAL' || type === 'MISS') ? '2/4' : '2/2';
    document.getElementById('s2-badge').innerText = badgeText;

    const grid = document.getElementById('s2-subtype-grid');
    grid.innerHTML = '';

    subtypes.forEach(sub => {
        const foulCss = FOUL_CSS[sub] || '';
        const icon    = FOUL_ICONS[sub] ? FOUL_ICONS[sub] + ' ' : '';
        const btn     = document.createElement('button');
        btn.className    = `s2-subtype-btn ${foulCss || 'type-shot'}`;
        btn.dataset.sub  = sub;
        btn.innerHTML    = `${icon}${sub}`;
        btn.onclick = () => {
            pendingAction.subtype = sub;
            document.getElementById('modal-step2').classList.remove('show');
            // GOAL & MISS: Penalti & Rebound bypass step 2.5 (langsung ke zona gawang)
            if (type === 'GOAL' || type === 'MISS') {
                if (sub === 'Penalti' || sub === 'Rebound') {
                    pendingAction.attackType = null;
                    openStep3();
                } else {
                    openStep25();
                }
            } else {
                processAction(team, type, player, sub, null, null);
            }
        };
        grid.appendChild(btn);
    });

    document.getElementById('modal-step2').classList.add('show');
}

function backToStep1() {
    const { team, type } = pendingAction;
    const data         = team === 'A' ? matchData.teamA : matchData.teamB;
    const players      = data.players || [];
    const state        = data.playerState || {};
    const courtPlayers = players.filter(p => (state[p.nomor] || 'bench') === 'court');
    document.getElementById('modal-step2').classList.remove('show');
    openStep1(team, type, courtPlayers);
}

function closeStep2() {
    document.getElementById('modal-step2').classList.remove('show');
    pendingAction = null;
}

// ============================================================
// STEP 2.5: POPUP TIPE SERANGAN (GOAL & MISS saja)
// ============================================================
function openStep25() {
    const { team, type, player, subtype } = pendingAction;
    const icons = { GOAL:'⚽', MISS:'✕' };
    const teamName = team === 'A' ? matchData.teamA.name : matchData.teamB.name;

    document.getElementById('s25-icon').innerText  = icons[type] || '●';
    document.getElementById('s25-type').innerText  = type;
    document.getElementById('s25-info').innerText  = 
        (player ? `#${player.nomor} ${player.nama}` : 'TIM ' + teamName) + ' · ' + (subtype || '');
    document.getElementById('s25-badge').innerText = '3/4';

    document.getElementById('modal-step25').classList.add('show');
}

function selectAttackType(attackType) {
    pendingAction.attackType = attackType;
    document.getElementById('modal-step25').classList.remove('show');
    openStep3();
}

function closeStep25() {
    document.getElementById('modal-step25').classList.remove('show');
    pendingAction = null;
}

function backToStep2() {
    document.getElementById('modal-step25').classList.remove('show');
    goToStep2();
}

function backToStep25() {
    document.getElementById('modal-step3').classList.remove('show');
    // Jika subtype Penalti atau Rebound, bypass step25 kembali ke step2
    const sub = pendingAction?.subtype;
    if (sub === 'Penalti' || sub === 'Rebound') {
        goToStep2();
    } else {
        openStep25();
    }
}

// ============================================================
// STEP 3: ZONA GAWANG (GOAL & MISS saja)
// ============================================================
const GOAL_ZONES = [
    'Atas Kiri',    'Atas Tengah',    'Atas Kanan',
    'Tengah Kiri',  'Tengah',         'Tengah Kanan',
    'Bawah Kiri',   'Bawah Tengah',   'Bawah Kanan',
    'Luar Kiri',    'Luar Kanan',     'Luar Atas',    'Tiang/Mistar'
];

function openStep3() {
    const { team, type, player, subtype, attackType } = pendingAction;
    const icons = { GOAL:'⚽', MISS:'✕' };
    const teamName = team === 'A' ? matchData.teamA.name : matchData.teamB.name;

    document.getElementById('s3-icon').innerText   = icons[type] || '●';
    document.getElementById('s3-type').innerText   = type;
    document.getElementById('s3-info').innerText   =
        (player ? `#${player.nomor} ${player.nama}` : 'TIM ' + teamName) + 
        ' · ' + (subtype || '') + ' (' + (attackType || '') + ')';
    
    document.getElementById('s3-badge').innerText = '4/4';

    // Reset zone highlight
    document.querySelectorAll('.goal-zone-btn').forEach(b => b.classList.remove('selected'));

    document.getElementById('modal-step3').classList.add('show');
}

function selectGoalZone(btn) {
    const zone = btn.dataset.zone;
    const { team, type, player, subtype, attackType } = pendingAction;

    // Validasi: GOAL tidak boleh di luar gawang / kena tiang
    const isOuter = zone === 'Tiang/Mistar' || zone.startsWith('Luar');
    if (type === 'GOAL' && isOuter) {
        showToast('Gol tidak bisa dicatat di luar gawang atau kena tiang!', 'error');
        return;
    }

    document.querySelectorAll('.goal-zone-btn').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');

    // Rekam setelah 150ms untuk terlihat feedback klik-nya
    setTimeout(() => {
        document.getElementById('modal-step3').classList.remove('show');
        processAction(team, type, player, subtype, attackType, zone);
    }, 150);
}

function skipZone() {
    const { team, type, player, subtype, attackType } = pendingAction;
    document.getElementById('modal-step3').classList.remove('show');
    processAction(team, type, player, subtype, attackType, null);
}

function closeStep3() {
    document.getElementById('modal-step3').classList.remove('show');
    pendingAction = null;
}

// Legacy stubs
function openActionModal() {}
function closeActionModal() { closeStep1(); closeStep2(); closeStep3(); }
function confirmAction() {}

// ============================================================
// PROSES AKSI (APPEND-ONLY EVENT SOURCING FOR MULTI-DEVICE SYNC)
// ============================================================
function processAction(team, type, player, subtype, attackType, zone) {
    const data     = team === 'A' ? matchData.teamA : matchData.teamB;
    const teamName = data.name;
    const timeNow  = getFormattedTime();
    let opponentGKNumber = null;

    // Toast feedback & pre-check escalations/auto-GK save before appending event
    if (type === 'GOAL') {
        const atStr = attackType ? ` · ⚡${attackType}` : '';
        const zoneStr = zone ? ` · 📍${zone}` : '';
        showToast(`⚽ GOAL! ${teamName.toUpperCase()} — ${subtype||''}${atStr}${zoneStr}`, 'success');
    }
    if (type === 'MISS') {
        const atStr = attackType ? ` · ⚡${attackType}` : '';
        const zoneStr = zone ? ` · 📍${zone}` : '';
        showToast(`✕ MISS! ${teamName.toUpperCase()} — ${subtype||''}${atStr}${zoneStr}`, 'warning');
        if (zone && INNER_GOAL_ZONES.includes(zone)) {
            const oppTeamChar = team === 'A' ? 'B' : 'A';
            const oppData = oppTeamChar === 'A' ? matchData.teamA : matchData.teamB;
            const activeGK = (oppData.players || []).find(p => p.posisi === 'GK' && (oppData.playerState || {})[p.nomor] === 'court');
            if (activeGK) {
                opponentGKNumber = String(activeGK.nomor);
                setTimeout(() => {
                    showToast(`🧤 Save Otomatis GK #${activeGK.nomor} ${activeGK.nama} (Tim ${oppData.name.toUpperCase()})!`, 'success');
                }, 500);
            }
        }
    }
    if (type === 'SAVE') {
        showToast(`🧤 SAVE! ${teamName.toUpperCase()} — ${subtype||''}`, 'success');
    }

    if (player && type === 'FOUL') {
        const st = (data.stats || {})[player.nomor] || {};
        let finalSubtype = subtype;

        // 1. Eskalasi Kartu Kuning jika total kartu kuning tim sudah mencapai 2
        if (finalSubtype === 'Kartu Kuning') {
            let totalYellowCards = 0;
            for (const pNomor in (data.stats || {})) {
                totalYellowCards += (data.stats[pNomor].yellowCards || 0);
            }
            if (totalYellowCards >= 2) {
                finalSubtype = '2 Menit';
                showToast(`⚠️ Kartu Kuning tim sudah mencapai limit (2). Otomatis eskalasi ke 2 Menit!`, 'warning');
            }
        }
        // 2. Eskalasi 2 Menit jika individu sudah 2x suspend
        if (finalSubtype === '2 Menit' && (st.twoMins || 0) >= 2) {
            finalSubtype = 'Kartu Merah';
            showToast(`⚠️ #${player.nomor} ${player.nama} sudah 2x suspend. Otomatis eskalasi ke Kartu Merah!`, 'error');
        }

        if (finalSubtype === 'Kartu Kuning') showToast(`🟨 Kartu Kuning: #${player.nomor} ${player.nama}`, 'warning');
        else if (finalSubtype === '2 Menit') showToast(`⏱ 2 Menit: #${player.nomor} ${player.nama}`, 'warning');
        else if (finalSubtype === 'Kartu Merah') showToast(`🟥 Kartu Merah: #${player.nomor} ${player.nama} — DIKELUARKAN`, 'error');
        else if (finalSubtype === 'Kartu Biru') showToast(`🔵 Kartu Biru: #${player.nomor} ${player.nama} — DISKUALIFIKASI`, 'error');

        subtype = finalSubtype;
    }

    // Append-only event (automatically recomputes score/stats locally & syncs to Firestore!)
    addEvent({
        type,
        team,
        teamName,
        playerId:     player ? String(player.nomor) : null,
        playerName:   player ? player.nama : null,
        playerNumber: player ? String(player.nomor) : null,
        player:       player ? { nomor: String(player.nomor), nama: player.nama } : null,
        subtype:      subtype || null,
        attackType:   attackType || null,
        zone:         zone || null,
        courtZone:    selectedCourtZone || null,
        opponentGKNumber,
        matchTime:    timeNow,
        time:         timeNow,
        half:         matchData.currentPeriod,
        period:       matchData.currentPeriod
    });

    // Reset pemain terpilih di roster
    if (team === 'A') selectedPlayerA = null;
    else selectedPlayerB = null;
    document.getElementById('selected-info-' + team).innerText = 'Pilih pemain';
    resetCourtZone();
}

// ============================================================
// QUICK GOAL (klik skor)
// ============================================================
function quickGoal(team) {
    const name = team === 'A' ? matchData.teamA.name : matchData.teamB.name;
    if (!confirm(`Catat GOAL untuk ${name}? (Quick — tanpa detail pemain/jenis)`)) return;
    const timeNow = getFormattedTime();
    addEvent({
        type: 'GOAL',
        team,
        teamName: name,
        playerId: null,
        playerName: null,
        playerNumber: null,
        player: null,
        subtype: 'Quick Goal',
        attackType: null,
        matchTime: timeNow,
        time: timeNow,
        half: matchData.currentPeriod,
        period: matchData.currentPeriod
    });
    showToast(`⚽ GOAL! ${name.toUpperCase()} (Quick)`, 'success');
}

// ============================================================
// TIMEOUT
// ============================================================
function callTimeout(team) {
    const remaining = team === 'A' ? timeoutsA : timeoutsB;
    const teamName  = team === 'A' ? matchData.teamA.name : matchData.teamB.name;
    if (remaining <= 0) { showToast('Timeout habis!', 'error'); return; }
    if (!confirm(`TIME OUT untuk ${teamName}? (Sisa: ${remaining})`)) return;

    const timeNow = getFormattedTime();
    addEvent({
        type: 'TIMEOUT',
        team,
        teamName,
        matchTime: timeNow,
        time: timeNow,
        half: matchData.currentPeriod,
        period: matchData.currentPeriod
    });
    showToast(`⏸ TIME OUT — ${teamName} (sisa: ${team==='A'?timeoutsA:timeoutsB})`, 'warning');
}
function updateTimeoutDisplay() {
    const dot = '●'; const empty = '○';
    document.getElementById('timeout-home').innerText = 'TO: ' + dot.repeat(timeoutsA) + empty.repeat(Math.max(0,3-timeoutsA));
    document.getElementById('timeout-away').innerText = 'TO: ' + dot.repeat(timeoutsB) + empty.repeat(Math.max(0,3-timeoutsB));
}

// ============================================================
// SUBSTITUSI
// ============================================================
function openSubModal(team) {
    subTeam = team;
    const data    = team === 'A' ? matchData.teamA : matchData.teamB;
    const state   = data.playerState || {};
    const players = data.players || [];

    const stats   = data.stats || {};
    const court = players.filter(p => (state[p.nomor]||'court') === 'court' && !(stats[p.nomor]?.redCard || stats[p.nomor]?.blueCard));
    const bench = players.filter(p => (state[p.nomor]||'court') === 'bench' && !(stats[p.nomor]?.redCard || stats[p.nomor]?.blueCard));
    if (!court.length) { showToast('Tidak ada pemain aktif di lapangan', 'error'); return; }
    if (!bench.length) { showToast('Tidak ada pemain aktif di bangku cadangan', 'error'); return; }

    const outSel = document.getElementById('sub-out-select');
    const inSel  = document.getElementById('sub-in-select');
    outSel.innerHTML = court.map(p => `<option value="${p.nomor}">#${p.nomor} ${p.nama} (${p.posisi})</option>`).join('');
    inSel.innerHTML  = bench.map(p => `<option value="${p.nomor}">#${p.nomor} ${p.nama} (${p.posisi})</option>`).join('');

    document.getElementById('modal-sub-title').innerText = 'Substitusi — ' + data.name;
    document.getElementById('modal-sub').classList.add('show');
}
function closeSubModal() {
    document.getElementById('modal-sub').classList.remove('show');
    subTeam = null;
}
function confirmSubstitution() {
    if (!subTeam) return;
    const outNo = document.getElementById('sub-out-select').value;
    const inNo  = document.getElementById('sub-in-select').value;
    const data  = subTeam === 'A' ? matchData.teamA : matchData.teamB;
    const teamKey = subTeam;

    const outP = data.players.find(p => p.nomor === outNo);
    const inP  = data.players.find(p => p.nomor === inNo);
    const timeNow = getFormattedTime();

    closeSubModal();
    addEvent({
        type: 'SUB',
        team: teamKey,
        teamName: data.name,
        playerId: inP ? String(inP.nomor) : null,
        playerName: inP ? inP.nama : null,
        playerNumber: inP ? String(inP.nomor) : null,
        subOut: outP,
        subIn: inP,
        matchTime: timeNow,
        time: timeNow,
        half: matchData.currentPeriod,
        period: matchData.currentPeriod
    });
    showToast(`⇄ SUB: #${outNo} → #${inNo} (${data.name})`, 'success');
}

// ============================================================
// EVENT LOG (DIRECT FIRESTORE addDoc TO matches/{matchId}/events)
// ============================================================
function addEvent(event) {
    const activeMatchId = getActiveMatchId();
    const deviceId = window.AWIMFirebase ? window.AWIMFirebase.getDeviceId() : 'LOCAL';
    const timeNow = event.matchTime || event.time || getFormattedTime();
    const halfNum = Number(event.half || event.period || matchData?.currentPeriod) || 1;
    const clientTs = Number(event.clientTs) || Date.now();

    // Recursively sanitize payload so NO field is ever `undefined` (Firestore rejects undefined!)
    const cleanBase = sanitizeEventPayload({
        type:             event.type || 'ACTION',
        team:             event.team ?? null,
        teamName:         event.teamName ?? null,
        playerId:         event.playerId ?? (event.player ? String(event.player.nomor) : null),
        playerName:       event.playerName ?? (event.player ? event.player.nama : null),
        playerNumber:     event.playerNumber ?? (event.player ? String(event.player.nomor) : null),
        player:           event.player ? { nomor: String(event.player.nomor), nama: String(event.player.nama || '') } : null,
        subtype:          event.subtype ?? null,
        attackType:       event.attackType ?? null,
        zone:             event.zone ?? null,
        courtZone:        event.courtZone ?? null,
        subOut:           event.subOut ? { nomor: String(event.subOut.nomor), nama: String(event.subOut.nama || ''), posisi: event.subOut.posisi || null } : null,
        subIn:            event.subIn  ? { nomor: String(event.subIn.nomor),  nama: String(event.subIn.nama || ''),  posisi: event.subIn.posisi || null } : null,
        opponentGKNumber: event.opponentGKNumber ?? null,
        scoreA:           event.scoreA ?? null,
        scoreB:           event.scoreB ?? null,
        prevDeltaA:       event.prevDeltaA ?? null,
        prevDeltaB:       event.prevDeltaB ?? null,
        matchTime:        timeNow,
        time:             timeNow,
        half:             halfNum,
        period:           halfNum,
        clientTs,
        deviceId
    });

    const localRecord = { ...cleanBase, _pendingWrite: true };

    // 1. Optimistic local append & deterministic recomputation for instant UI response
    chronoEvents.push(localRecord);
    recomputeStateFromEvents(chronoEvents);
    saveState();
    renderAll();
    renderLog();
    updateStats();
    updateTimeoutDisplay();

    // 2. Immediately write to Firestore subcollection `matches/{activeMatchId}/events` via addDoc
    const writePromise = (async () => {
        try {
            const fb = await getFirebase();
            if (!fb || !fb.db || !fb.addDoc || !fb.collection) {
                throw new Error('Firebase Firestore belum siap (pastikan membuka via HTTP/HTTPS server, bukan file://)');
            }
            if (!activeMatchId) {
                throw new Error('activeMatchId kosong/tidak ditemukan');
            }

            const cleanPayload = {
                ...cleanBase,
                deviceId: fb.getDeviceId(),
                createdAt: fb.serverTimestamp()
            };

            const docRef = await fb.addDoc(
                fb.collection(fb.db, 'matches', activeMatchId, 'events'),
                cleanPayload
            );
            localRecord.eventId = docRef.id;
            localRecord._pendingWrite = false;
            console.log('[AWIM-SYNC] Event saved:', docRef.id, activeMatchId);

            // Touch parent match doc updatedAt (non-blocking)
            fb.setDoc(
                fb.doc(fb.db, 'matches', activeMatchId),
                {
                    matchCode: activeMatchId,
                    summaryScoreA: matchData.scoreA,
                    summaryScoreB: matchData.scoreB,
                    updatedAt: fb.serverTimestamp()
                },
                { merge: true }
            ).catch(() => {});

            return docRef.id;
        } catch (err) {
            localRecord._pendingWrite = false;
            console.error('[AWIM-SYNC] Event write FAILED:', err);
            showToast('⚠️ Gagal simpan ke Firestore: ' + (err?.code || err?.message || 'Cek Console'), 'error');
            return null;
        }
    })();

    localRecord._writePromise = writePromise;
    return writePromise;
}

const EVENT_ICONS = {
    GOAL:'⚽', MISS:'✕', SAVE:'🧤', FOUL:'⚠',
    TIMEOUT:'⏸', SUB:'⇄', EDIT_SCORE:'✎',
    PERIOD_START:'▶', PERIOD_END:'⏹', MATCH_END:'🏁'
};

// Log CSS class berdasarkan type + subtype
function getLogClass(ev) {
    if (ev.type === 'GOAL')   return 'log-goal';
    if (ev.type === 'MISS')   return 'log-miss';
    if (ev.type === 'SAVE')   return '';
    if (ev.type === 'FOUL') {
        if (ev.subtype === 'Kartu Kuning') return 'log-card';
        if (ev.subtype === 'Kartu Merah')  return 'log-red-card';
        if (ev.subtype === 'Kartu Biru')   return 'log-blue-card';
        if (ev.subtype === '2 Menit')      return 'log-twomin';
        return 'log-foul';
    }
    if (ev.type === 'TIMEOUT') return 'log-timeout';
    if (ev.type === 'PERIOD_START' || ev.type === 'PERIOD_END' || ev.type === 'MATCH_END') return 'log-period';
    return '';
}

function renderLog() {
    const ul     = document.getElementById('event-log');
    const events = matchData.events;
    ul.innerHTML = '';

    events.forEach((ev, idx) => {
        // Filter
        if (activeFilter !== 'all') {
            if (activeFilter === 'GOAL' && ev.type !== 'GOAL') return;
            if (activeFilter === 'FOUL' && ev.type !== 'FOUL') return;
            if (activeFilter === 'CARD' &&
                !(ev.type === 'FOUL' && ['Kartu Kuning','2 Menit','Kartu Merah','Kartu Biru'].includes(ev.subtype))) return;
        }

        const li   = document.createElement('li');
        li.className = getLogClass(ev);
        const icon = EVENT_ICONS[ev.type] || '•';

        if (ev.type === 'PERIOD_START' || ev.type === 'PERIOD_END' || ev.type === 'MATCH_END') {
            const label = ev.type === 'MATCH_END' ? 'PERTANDINGAN SELESAI' :
                          ev.type === 'PERIOD_END' ? 'AKHIR BABAK' : 'MULAI BABAK';
            li.innerHTML = `<span class="log-action">${icon} ${label} ${ev.period||''}</span>`;
        } else if (ev.type === 'EDIT_SCORE') {
            li.innerHTML = `<span class="log-action">${icon} EDIT SKOR</span> <span class="log-team">${ev.scoreA ?? 0} – ${ev.scoreB ?? 0}</span>
                <br><span class="log-time">Babak ${ev.period} · ${ev.time}</span>`;
        } else if (ev.type === 'SUB') {
            li.innerHTML = `<span class="log-action">${icon} SUB</span> <span class="log-team">${ev.teamName}</span>
                <br><span class="log-time">B${ev.period} · ${ev.time} · #${ev.subOut?.nomor} → #${ev.subIn?.nomor}</span>`;
        } else {
            const playerStr  = ev.player  ? ` <strong>#${ev.player.nomor}</strong> ${ev.player.nama}` : '';
            const subtypeStr = ev.subtype ? ` · <em>${ev.subtype}</em>` : '';
            const attackTypeStr = ev.attackType ? ` · <span class="log-attack-type">⚡ ${ev.attackType}</span>` : '';
            const zoneStr    = ev.zone    ? ` · <span class="log-zone">📍${ev.zone}</span>` : '';
            const courtZoneStr = ev.courtZone ? ` · <span class="log-court-zone">🏃‍♂️ ${COURT_ZONE_NAMES[ev.courtZone] || ev.courtZone}</span>` : '';
            li.innerHTML = `
                <span class="log-action">${icon} ${ev.type}</span>
                <span class="log-team"> ${ev.teamName||''}</span>${playerStr}${subtypeStr}${attackTypeStr}${courtZoneStr}${zoneStr}
                <br><span class="log-time">Babak ${ev.period} · ${ev.time}</span>`;
        }
        ul.appendChild(li);
    });
}

function filterLog(type, btnEl) {
    activeFilter = type;
    document.querySelectorAll('.log-filter-btn').forEach(b => b.classList.remove('active'));
    btnEl.classList.add('active');
    renderLog();
}

// ============================================================
// STATISTIK RINGKASAN
// ============================================================
function updateStats() {
    const events = matchData.events;
    document.getElementById('stat-goals-A').innerText  = events.filter(e => e.type==='GOAL' && e.team==='A').length;
    document.getElementById('stat-goals-B').innerText  = events.filter(e => e.type==='GOAL' && e.team==='B').length;
    document.getElementById('stat-fouls-A').innerText  = events.filter(e => e.type==='FOUL' && e.team==='A').length;
    document.getElementById('stat-fouls-B').innerText  = events.filter(e => e.type==='FOUL' && e.team==='B').length;
}

// ============================================================
// UNDO
// ============================================================
function openUndoModal() {
    const list   = document.getElementById('modal-undo-list');
    const events = matchData.events.slice(0, 15);
    list.innerHTML = '';

    if (!events.length) {
        list.innerHTML = '<p style="color:#999;text-align:center;padding:20px">Belum ada aksi dicatat.</p>';
    } else {
        events.forEach((ev, idx) => {
            if (ev.type === 'PERIOD_START' || ev.type === 'MATCH_END') return;
            const icon       = EVENT_ICONS[ev.type] || '•';
            const playerStr  = ev.player  ? ` #${ev.player.nomor}` : '';
            const subtypeStr = ev.subtype ? ` · ${ev.subtype}` : '';
            const div = document.createElement('div');
            div.className = 'undo-item';
            div.innerHTML = `
                <span>${icon} <strong>${ev.type}</strong> ${ev.teamName||''}${playerStr}${subtypeStr} · ${ev.time}</span>
                <button class="undo-btn" onclick="undoEvent(${idx})">Hapus</button>`;
            list.appendChild(div);
        });
    }
    document.getElementById('modal-undo').classList.add('show');
}
function closeUndoModal() {
    document.getElementById('modal-undo').classList.remove('show');
}
async function undoEvent(idx = 0) {
    const ev = matchData.events[idx];
    if (!ev) return;

    const activeMatchId = getActiveMatchId();

    // If user clicked UNDO immediately before in-flight addDoc resolved, wait briefly for its doc ID
    if (!ev.eventId && ev._writePromise) {
        try { await ev._writePromise; } catch (e) {}
    }

    // If undoing an EDIT_SCORE event, restore previous score deltas as well
    if (ev.type === 'EDIT_SCORE' && ev.prevDeltaA != null && ev.prevDeltaB != null) {
        matchData.scoreDeltaA = Number(ev.prevDeltaA) || 0;
        matchData.scoreDeltaB = Number(ev.prevDeltaB) || 0;
    }

    // Remove locally immediately & recompute cleanly from remaining append-only events
    const targetId = ev.eventId || null;
    const targetTs = ev.clientTs;
    const nextAsc = chronoEvents.filter(item => {
        if (targetId && item.eventId) return item.eventId !== targetId;
        return item !== ev && !(targetTs && item.clientTs === targetTs && item.type === ev.type);
    });
    recomputeStateFromEvents(nextAsc);
    saveState();
    renderAll();
    renderLog();
    updateStats();
    updateTimeoutDisplay();
    closeUndoModal();

    // Delete specific event document in Firestore `matches/{activeMatchId}/events/{targetId}` via deleteDoc!
    if (targetId && activeMatchId) {
        try {
            const fb = await getFirebase();
            if (fb && fb.db && fb.deleteDoc && fb.doc) {
                await fb.deleteDoc(fb.doc(fb.db, 'matches', activeMatchId, 'events', targetId));
                console.log('[AWIM-SYNC] Event deleted (UNDO):', targetId, activeMatchId);
                fb.setDoc(
                    fb.doc(fb.db, 'matches', activeMatchId),
                    {
                        scoreDeltaA: Number(matchData.scoreDeltaA) || 0,
                        scoreDeltaB: Number(matchData.scoreDeltaB) || 0,
                        summaryScoreA: matchData.scoreA,
                        summaryScoreB: matchData.scoreB,
                        updatedAt: fb.serverTimestamp()
                    },
                    { merge: true }
                ).catch(() => {});
            }
        } catch (err) {
            console.error('[AWIM-SYNC] Event delete FAILED:', err);
            showToast('⚠️ Gagal hapus event di Firestore: ' + (err?.code || err?.message || 'Cek Console'), 'error');
        }
    }
    showToast('Aksi berhasil dibatalkan.', 'success');
}

// ============================================================
// EDIT SKOR MANUAL (DELTA-BASED + APPENDED EDIT_SCORE EVENT)
// ============================================================
function openScoreEdit() {
    document.getElementById('edit-score-label-A').innerText = matchData.teamA.name;
    document.getElementById('edit-score-label-B').innerText = matchData.teamB.name;
    document.getElementById('edit-score-A').value = matchData.scoreA;
    document.getElementById('edit-score-B').value = matchData.scoreB;
    document.getElementById('modal-score-edit').classList.add('show');
}
function closeScoreEdit() {
    document.getElementById('modal-score-edit').classList.remove('show');
}
function applyScoreEdit() {
    const desiredA = parseInt(document.getElementById('edit-score-A').value) || 0;
    const desiredB = parseInt(document.getElementById('edit-score-B').value) || 0;
    const eventGoalsA = chronoEvents.filter(e => e.type === 'GOAL' && e.team === 'A').length;
    const eventGoalsB = chronoEvents.filter(e => e.type === 'GOAL' && e.team === 'B').length;

    const prevDeltaA = Number(matchData.scoreDeltaA) || 0;
    const prevDeltaB = Number(matchData.scoreDeltaB) || 0;
    matchData.scoreDeltaA = desiredA - eventGoalsA;
    matchData.scoreDeltaB = desiredB - eventGoalsB;
    closeScoreEdit();

    const activeMatchId = getActiveMatchId();
    // Append EDIT_SCORE event to ACTION LOG & Firestore subcollection `matches/{matchId}/events`
    addEvent({
        type: 'EDIT_SCORE',
        team: null,
        teamName: `${matchData.teamA.name} vs ${matchData.teamB.name}`,
        subtype: `Skor ${desiredA} - ${desiredB}`,
        scoreA: desiredA,
        scoreB: desiredB,
        prevDeltaA,
        prevDeltaB,
        matchTime: getFormattedTime(),
        time: getFormattedTime(),
        half: matchData.currentPeriod,
        period: matchData.currentPeriod
    });

    (async () => {
        try {
            const fb = await getFirebase();
            if (fb && activeMatchId) {
                await fb.updateMatchFields(activeMatchId, {
                    scoreDeltaA: matchData.scoreDeltaA,
                    scoreDeltaB: matchData.scoreDeltaB,
                    summaryScoreA: desiredA,
                    summaryScoreB: desiredB
                });
            }
        } catch (err) {
            console.error('[AWIM-SYNC] Score delta update FAILED:', err);
        }
    })();
    showToast('Skor diperbarui.', 'success');
}

// ============================================================
// MULTI-DEVICE MATCH CODE MODAL (SHARE / COPY / JOIN)
// ============================================================
function openMatchSyncModal() {
    const modal = document.getElementById('modal-match-sync');
    const inp = document.getElementById('stats-join-code-input');
    if (inp) inp.value = '';
    updateSyncStatusUI(isFirestoreLive, activeMatchCode || 'LOCAL');
    if (modal) modal.classList.add('show');
}
function closeMatchSyncModal() {
    document.getElementById('modal-match-sync')?.classList.remove('show');
}
function copyCurrentMatchCode() {
    if (!activeMatchCode) return;
    navigator.clipboard?.writeText(activeMatchCode).then(
        () => showToast(`📋 Kode ${activeMatchCode} disalin!`, 'success'),
        () => prompt('Salin Kode Match:', activeMatchCode)
    );
}
function copyCurrentMatchLink() {
    if (!activeMatchCode) return;
    const url = `${window.location.origin}${window.location.pathname}?match=${encodeURIComponent(activeMatchCode)}`;
    navigator.clipboard?.writeText(url).then(
        () => showToast(`🔗 Link Gabung Match disalin!`, 'success'),
        () => prompt('Salin Link Match:', url)
    );
}
function joinAnotherMatchFromStats() {
    const inp = document.getElementById('stats-join-code-input');
    let raw = (inp?.value || '').trim();
    if (!raw) { showToast('Masukkan kode match dulu!', 'warning'); return; }
    if (raw.includes('match=')) {
        const m = raw.match(/match=([A-Za-z0-9-]+)/i);
        if (m) raw = m[1];
    }
    const code = window.AWIMFirebase
        ? window.AWIMFirebase.normalizeMatchCode(raw)
        : (/^\d{4,6}$/.test(raw) ? 'AWIM-' + raw : raw.toUpperCase().replace(/[^A-Z0-9-]/g, ''));
    if (!code) { showToast('Kode match tidak valid!', 'error'); return; }
    window.location.href = `statistik.html?match=${encodeURIComponent(code)}`;
}

// ============================================================
// PLAYER PLAYING TIME CALCULATION
// ============================================================
function getPlayingMinutes(teamChar) {
    const md = matchData;
    const team = teamChar === 'A' ? md.teamA : md.teamB;
    const teamName = team?.name;
    const players = team?.players || [];
    const stats = team?.stats || {};
    const playerState = team?.playerState || {};
    const duration = md.info?.duration || 30; // duration per period in minutes
    const events = md.events || [];

    // Initialize playing time in seconds
    const playingSeconds = {};
    players.forEach(p => {
        playingSeconds[p.nomor] = 0;
    });

    // Determine state at the end of the match
    const states = {};
    players.forEach(p => {
        const st = stats[p.nomor] || {};
        const isSuspended = st.redCard || st.blueCard;
        states[p.nomor] = isSuspended ? 'bench' : (playerState[p.nomor] || 'bench');
    });

    // Convert time string to seconds remaining
    function timeToSec(timeStr) {
        if (!timeStr) return 0;
        const parts = timeStr.split(':');
        if (parts.length !== 2) return 0;
        return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
    }

    // Build checkpoints in reverse chronological order
    const checkpoints = [];

    // 1. Current state of the timer if the match is still running
    const hasMatchEnd = events.some(e => e.type === 'MATCH_END');
    if (!hasMatchEnd) {
        checkpoints.push({
            period: md.currentPeriod || 1,
            seconds: md.timeLeft != null ? md.timeLeft : duration * 60,
            type: 'CURRENT_TIME'
        });
    }

    // 2. Add checkpoints from events
    events.forEach(ev => {
        if (ev.type === 'PERIOD_START' || ev.type === 'PERIOD_END' || ev.type === 'MATCH_END') {
            checkpoints.push({
                period: ev.period || 1,
                seconds: timeToSec(ev.time),
                type: ev.type
            });
        } else if (ev.type === 'SUB' && ev.teamName === teamName) {
            checkpoints.push({
                period: ev.period || 1,
                seconds: timeToSec(ev.time),
                type: 'SUB',
                event: ev
            });
        } else if (ev.type === 'FOUL' && ev.teamName === teamName && (ev.subtype === 'Kartu Merah' || ev.subtype === 'Kartu Biru')) {
            checkpoints.push({
                period: ev.period || 1,
                seconds: timeToSec(ev.time),
                type: 'CARD',
                event: ev
            });
        } else if (ev.type === 'FOUL' && ev.teamName === teamName && ev.subtype === '2 Menit') {
            const T_susp = timeToSec(ev.time);
            checkpoints.push({
                period: ev.period || 1,
                seconds: T_susp,
                type: 'SUSPEND_START',
                event: ev
            });
            checkpoints.push({
                period: ev.period || 1,
                seconds: Math.max(0, T_susp - 120),
                type: 'SUSPEND_END',
                event: ev
            });
        }
    });

    // Sort checkpoints: newest to oldest
    // Higher period first; within same period, smaller remaining seconds first
    checkpoints.sort((a, b) => {
        if (a.period !== b.period) {
            return b.period - a.period;
        }
        return a.seconds - b.seconds;
    });

    // Backwards pass
    let currentPeriod = null;
    let currentSeconds = null;

    checkpoints.forEach(cp => {
        if (currentPeriod === null) {
            currentPeriod = cp.period;
            currentSeconds = cp.seconds;
            return;
        }

        if (cp.period !== currentPeriod) {
            // Close the current period (add remaining time to start of period)
            const interval = (duration * 60) - currentSeconds;
            if (interval > 0) {
                players.forEach(p => {
                    if (states[p.nomor] === 'court') {
                        playingSeconds[p.nomor] += interval;
                    }
                });
            }
            // Transition to new period
            currentPeriod = cp.period;
            currentSeconds = cp.seconds;
        } else {
            // Same period, different time checkpoint
            const interval = cp.seconds - currentSeconds;
            if (interval > 0) {
                players.forEach(p => {
                    if (states[p.nomor] === 'court') {
                        playingSeconds[p.nomor] += interval;
                    }
                });
            }
            currentSeconds = cp.seconds;
        }

        // Process state updates for this checkpoint (going backwards in time)
        if (cp.type === 'SUB' && cp.event) {
            if (cp.event.subOut) {
                states[cp.event.subOut.nomor] = 'court';
            }
            if (cp.event.subIn) {
                states[cp.event.subIn.nomor] = 'bench';
            }
        } else if (cp.type === 'CARD' && cp.event && cp.event.player) {
            states[cp.event.player.nomor] = 'court';
        } else if (cp.type === 'SUSPEND_START' && cp.event && cp.event.player) {
            states[cp.event.player.nomor] = 'court';
        } else if (cp.type === 'SUSPEND_END' && cp.event && cp.event.player) {
            states[cp.event.player.nomor] = 'bench';
        }
    });

    // Close the final period (oldest period, down to start of that period)
    if (currentPeriod !== null && currentSeconds !== null) {
        const interval = (duration * 60) - currentSeconds;
        if (interval > 0) {
            players.forEach(p => {
                if (states[p.nomor] === 'court') {
                    playingSeconds[p.nomor] += interval;
                }
            });
        }
    }

    // Convert seconds to formatted minutes and seconds (e.g. 23' 15" or 0')
    const playingMinutes = {};
    players.forEach(p => {
        const totalSecs = playingSeconds[p.nomor] || 0;
        const mins = Math.floor(totalSecs / 60);
        const secs = totalSecs % 60;
        playingMinutes[p.nomor] = totalSecs > 0 ? `${mins}' ${secs.toString().padStart(2, '0')}"` : "0'";
    });

    return playingMinutes;
}

// ============================================================
// EXPORT REPORT
// ============================================================
function exportReport() {
    if (!matchData) return;
    const { teamA, teamB, info, scoreA, scoreB, events } = matchData;
    let txt = '======================================\n';
    txt += '       MATCH REPORT — AWIM v2.1\n';
    txt += '======================================\n';
    txt += `Kompetisi  : ${info.competition||'-'}\n`;
    txt += `Tanggal    : ${info.date||'-'}\n`;
    txt += `Venue      : ${info.venue||'-'}\n`;
    txt += `Wasit      : ${info.referee||'-'}\n`;
    txt += `Format     : ${info.duration} menit × ${info.periods} babak\n`;
    txt += '--------------------------------------\n';
    txt += `  ${teamA.name.padEnd(12)} ${String(scoreA).padStart(3)}  –  ${String(scoreB).padEnd(3)} ${teamB.name}\n`;
    txt += '--------------------------------------\n\n';

    txt += '=== EVENT LOG ===\n';
    [...events].reverse().forEach(ev => {
        const icon = EVENT_ICONS[ev.type] || '-';
        if (ev.type === 'PERIOD_START') txt += `\n--- MULAI BABAK ${ev.period} ---\n`;
        else if (ev.type === 'PERIOD_END') txt += `--- AKHIR BABAK ${ev.period} ---\n\n`;
        else if (ev.type === 'MATCH_END') txt += `=== SELESAI ===\n`;
        else {
            const p   = ev.player  ? ` #${ev.player.nomor} ${ev.player.nama}` : '';
            const sub = ev.subtype ? ` [${ev.subtype}]` : '';
            const at  = ev.attackType ? ` [Attack: ${ev.attackType}]` : '';
            const cz  = ev.courtZone ? ` [Court: ${COURT_ZONE_NAMES[ev.courtZone] || ev.courtZone}]` : '';
            const gz  = ev.zone ? ` [Goal: ${ev.zone}]` : '';
            txt += `[${ev.time}] B${ev.period} ${icon} ${ev.type.padEnd(4)} ${(ev.teamName||'').padEnd(12)}${p}${sub}${at}${cz}${gz}\n`;
        }
    });

    txt += '\n=== STATISTIK PEMAIN ===\n';
    [teamA, teamB].forEach(tm => {
        const teamChar = tm === teamA ? 'A' : 'B';
        const playingMinutes = getPlayingMinutes(teamChar);

        txt += `\n${tm.name} (Coach: ${tm.coach})\n`;
        txt += 'No  | Nama             | Pos | Main     | Gol | Miss|M.PEN| Save|Foul|K.K|2Min|K.M|K.B\n';
        txt += '---------------------------------------------------------------------------------------\n';
        (tm.players||[]).forEach(p => {
            const st = (tm.stats||{})[p.nomor] || {};
            const playTime = playingMinutes[p.nomor] || "0'";
            const mPen = st.missPenalti || 0;
            txt += `${p.nomor.padEnd(3)} | ${p.nama.padEnd(16)} | ${p.posisi.padEnd(3)} | ${playTime.padEnd(8)} | ${String(st.goals||0).padEnd(3)} | ${String(st.misses||0).padEnd(3)} | ${String(mPen).padEnd(3)} | ${String(st.saves||0).padEnd(3)} | ${String(st.fouls||0).padEnd(2)} | ${String(st.yellowCards||0).padEnd(1)} | ${String(st.twoMins||0).padEnd(2)} | ${st.redCard?'Y':'N'} | ${st.blueCard?'Y':'N'}\n`;
        });
    });

    const blob = new Blob([txt], { type:'text/plain' });
    const a    = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `match_${teamA.name}_vs_${teamB.name}.txt` });
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('📄 Laporan diunduh!', 'success');
}

// ============================================================
// LOG MINIMIZE (Poin 5)
// ============================================================
let logMinimized = false;
function toggleLog() {
    logMinimized = !logMinimized;
    const dashboard = document.querySelector('.main-dashboard');
    const logSection = document.querySelector('.log-section');
    const btn = document.getElementById('log-toggle-btn');

    dashboard.classList.toggle('log-minimized', logMinimized);
    logSection.classList.toggle('minimized', logMinimized);
    btn.innerText = logMinimized ? '＋' : '─';
    btn.title     = logMinimized ? 'Expand Log' : 'Minimize Log';
}

// ============================================================
// NAVIGASI
// ============================================================
function goBack() {
    if (confirm('Kembali ke Setup? Data tersimpan.')) {
        clearInterval(timerInterval);
        saveState();
        window.location.href = 'index.html';
    }
}

// ============================================================
// UTILITY
// ============================================================
function getFormattedTime() {
    const t = matchData.timeLeft;
    return Math.floor(t/60).toString().padStart(2,'0') + ':' + (t%60).toString().padStart(2,'0');
}
function saveState() {
    localStorage.setItem('matchData', JSON.stringify(matchData));
}
function showToast(message, type='') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerText = message;
    container.appendChild(toast);
    setTimeout(() => { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 3200);
}

// Keyboard
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('show'));
    }
    if (e.key === ' ' && e.target.tagName !== 'INPUT') {
        e.preventDefault();
        toggleTimer();
    }
});

// ============================================================
// COURT SVG RENDERING & INTERACTION
// ============================================================
function renderCourtSVG() {
    const container = document.getElementById('handball-court');
    if (!container) return;

    const svgHTML = `
    <svg id="court-svg" viewBox="0 0 880 440" xmlns="http://www.w3.org/2000/svg">
        <!-- Latar Belakang Lapangan -->
        <rect width="880" height="440" fill="#1a5276" />
        <rect x="40" y="20" width="800" height="400" fill="#1f618d" stroke="white" stroke-width="3" />

        <!-- Garis Tengah -->
        <line x1="440" y1="20" x2="440" y2="420" stroke="white" stroke-width="3" />
        <circle cx="440" cy="220" r="60" fill="none" stroke="white" stroke-width="3" />

        <!-- Area Gawang (6m) Fill Warna Kuning/Oranye Transparan -->
        <path d="M 40,70 A 120,120 0 0,1 160,190 L 160,250 A 120,120 0 0,1 40,370 Z" fill="rgba(241, 196, 15, 0.2)" />
        <path d="M 840,70 A 120,120 0 0,0 720,190 L 720,250 A 120,120 0 0,0 840,370 Z" fill="rgba(241, 196, 15, 0.2)" />

        <!-- Garis Area Kiper (6m Solid) -->
        <path d="M 40,70 A 120,120 0 0,1 160,190 L 160,250 A 120,120 0 0,1 40,370" fill="none" stroke="white" stroke-width="3" />
        <path d="M 840,70 A 120,120 0 0,0 720,190 L 720,250 A 120,120 0 0,0 840,370" fill="none" stroke="white" stroke-width="3" />

        <!-- Garis Free Throw (9m Titik-titik) -->
        <path d="M 40,10 A 180,180 0 0,1 220,190 L 220,250 A 180,180 0 0,1 40,430" fill="none" stroke="white" stroke-width="2.5" stroke-dasharray="8,6" />
        <path d="M 840,10 A 180,180 0 0,0 660,190 L 660,250 A 180,180 0 0,0 840,430" fill="none" stroke="white" stroke-width="2.5" stroke-dasharray="8,6" />

        <!-- Gawang Kiri -->
        <rect x="25" y="190" width="15" height="60" fill="none" stroke="white" stroke-width="3" />
        <path d="M 40,190 L 25,190 L 25,250 L 40,250" fill="none" stroke="#e74c3c" stroke-width="4" stroke-dasharray="10,5" />

        <!-- Gawang Kanan -->
        <rect x="840" y="190" width="15" height="60" fill="none" stroke="white" stroke-width="3" />
        <path d="M 840,190 L 855,190 L 855,250 L 840,250" fill="none" stroke="#e74c3c" stroke-width="4" stroke-dasharray="10,5" />

        <!-- ZONA KLIK INTERAKTIF (20 ZONA) -->
        <!-- LEFT SIDE ZONES (L1 - L10) -->
        <path class="court-zone-btn inner" id="zone-L1" data-id="L1" d="M 40,20 L 99.2,20 A 180,180 0 0,1 155.9,100 L 40,100 Z" onclick="selectCourtZone('L1')" />
        <path class="court-zone-btn inner" id="zone-L2" data-id="L2" d="M 40,100 L 155.9,100 A 180,180 0 0,1 219.7,180 L 40,180 Z" onclick="selectCourtZone('L2')" />
        <path class="court-zone-btn inner" id="zone-L3" data-id="L3" d="M 40,180 L 219.7,180 A 180,180 0 0,1 220,190 L 220,250 A 180,180 0 0,1 219.7,260 L 40,260 Z" onclick="selectCourtZone('L3')" />
        <path class="court-zone-btn inner" id="zone-L4" data-id="L4" d="M 40,260 L 219.7,260 A 180,180 0 0,1 155.9,340 L 40,340 Z" onclick="selectCourtZone('L4')" />
        <path class="court-zone-btn inner" id="zone-L5" data-id="L5" d="M 40,340 L 155.9,340 A 180,180 0 0,1 99.2,420 L 40,420 Z" onclick="selectCourtZone('L5')" />

        <path class="court-zone-btn outer" id="zone-L6" data-id="L6" d="M 99.2,20 L 440,20 L 440,100 L 155.9,100 A 180,180 0 0,0 99.2,20 Z" onclick="selectCourtZone('L6')" />
        <path class="court-zone-btn outer" id="zone-L7" data-id="L7" d="M 155.9,100 L 440,100 L 440,180 L 219.7,180 A 180,180 0 0,0 155.9,100 Z" onclick="selectCourtZone('L7')" />
        <path class="court-zone-btn outer" id="zone-L8" data-id="L8" d="M 219.7,180 A 180,180 0 0,1 220,190 L 220,250 A 180,180 0 0,1 219.7,260 L 440,260 L 440,180 Z" onclick="selectCourtZone('L8')" />
        <path class="court-zone-btn outer" id="zone-L9" data-id="L9" d="M 219.7,260 L 440,260 L 440,340 L 155.9,340 A 180,180 0 0,0 219.7,260 Z" onclick="selectCourtZone('L9')" />
        <path class="court-zone-btn outer" id="zone-L10" data-id="L10" d="M 155.9,340 L 440,340 L 440,420 L 99.2,420 A 180,180 0 0,0 155.9,340 Z" onclick="selectCourtZone('L10')" />

        <!-- RIGHT SIDE ZONES (R1 - R10) -->
        <path class="court-zone-btn inner" id="zone-R1" data-id="R1" d="M 840,20 L 780.8,20 A 180,180 0 0,0 724.1,100 L 840,100 Z" onclick="selectCourtZone('R1')" />
        <path class="court-zone-btn inner" id="zone-R2" data-id="R2" d="M 840,100 L 724.1,100 A 180,180 0 0,0 660.3,180 L 840,180 Z" onclick="selectCourtZone('R2')" />
        <path class="court-zone-btn inner" id="zone-R3" data-id="R3" d="M 840,180 L 660.3,180 A 180,180 0 0,0 660,190 L 660,250 A 180,180 0 0,0 660.3,260 L 840,260 Z" onclick="selectCourtZone('R3')" />
        <path class="court-zone-btn inner" id="zone-R4" data-id="R4" d="M 840,260 L 660.3,260 A 180,180 0 0,0 724.1,340 L 840,340 Z" onclick="selectCourtZone('R4')" />
        <path class="court-zone-btn inner" id="zone-R5" data-id="R5" d="M 840,340 L 724.1,340 A 180,180 0 0,0 780.8,420 L 840,420 Z" onclick="selectCourtZone('R5')" />

        <path class="court-zone-btn outer" id="zone-R6" data-id="R6" d="M 780.8,20 L 440,20 L 440,100 L 724.1,100 A 180,180 0 0,1 780.8,20 Z" onclick="selectCourtZone('R6')" />
        <path class="court-zone-btn outer" id="zone-R7" data-id="R7" d="M 724.1,100 L 440,100 L 440,180 L 660.3,180 A 180,180 0 0,1 724.1,100 Z" onclick="selectCourtZone('R7')" />
        <path class="court-zone-btn outer" id="zone-R8" data-id="R8" d="M 660.3,180 A 180,180 0 0,0 660,190 L 660,250 A 180,180 0 0,0 660.3,260 L 440,260 L 440,180 Z" onclick="selectCourtZone('R8')" />
        <path class="court-zone-btn outer" id="zone-R9" data-id="R9" d="M 660.3,260 L 440,260 L 440,340 L 724.1,340 A 180,180 0 0,1 660.3,260 Z" onclick="selectCourtZone('R9')" />
        <path class="court-zone-btn outer" id="zone-R10" data-id="R10" d="M 724.1,340 L 440,340 L 440,420 L 780.8,420 A 180,180 0 0,1 724.1,340 Z" onclick="selectCourtZone('R10')" />

        <!-- SAMAR TEXT LABELS (HOVER HIGHLIGHTED) -->
        <!-- Left Inner Labels -->
        <text class="court-zone-label" id="label-L1" x="90" y="65" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">L1</text>
        <text class="court-zone-label" id="label-L2" x="120" y="145" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">L2</text>
        <text class="court-zone-label" id="label-L3" x="130" y="225" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">L3</text>
        <text class="court-zone-label" id="label-L4" x="120" y="305" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">L4</text>
        <text class="court-zone-label" id="label-L5" x="90" y="385" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">L5</text>

        <!-- Left Outer Labels -->
        <text class="court-zone-label" id="label-L6" x="280" y="65" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">L6</text>
        <text class="court-zone-label" id="label-L7" x="300" y="145" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">L7</text>
        <text class="court-zone-label" id="label-L8" x="310" y="225" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">L8</text>
        <text class="court-zone-label" id="label-L9" x="300" y="305" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">L9</text>
        <text class="court-zone-label" id="label-L10" x="280" y="385" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">L10</text>

        <!-- Right Inner Labels -->
        <text class="court-zone-label" id="label-R1" x="790" y="65" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">R1</text>
        <text class="court-zone-label" id="label-R2" x="760" y="145" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">R2</text>
        <text class="court-zone-label" id="label-R3" x="750" y="225" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">R3</text>
        <text class="court-zone-label" id="label-R4" x="760" y="305" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">R4</text>
        <text class="court-zone-label" id="label-R5" x="790" y="385" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">R5</text>

        <!-- Right Outer Labels -->
        <text class="court-zone-label" id="label-R6" x="600" y="65" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">R6</text>
        <text class="court-zone-label" id="label-R7" x="580" y="145" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">R7</text>
        <text class="court-zone-label" id="label-R8" x="570" y="225" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">R8</text>
        <text class="court-zone-label" id="label-R9" x="580" y="305" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">R9</text>
        <text class="court-zone-label" id="label-R10" x="600" y="385" font-size="12" fill="rgba(255,255,255,0.4)" font-family="sans-serif" text-anchor="middle" pointer-events="none">R10</text>
    </svg>
    `;

    container.innerHTML = svgHTML;

    // Hover effect bindings for labels
    const paths = container.querySelectorAll('.court-zone-btn');
    paths.forEach(p => {
        const zoneId = p.getAttribute('data-id');
        const label = document.getElementById(`label-${zoneId}`);
        if (label) {
            p.addEventListener('mouseenter', () => label.classList.add('active'));
            p.addEventListener('mouseleave', () => {
                if (selectedCourtZone !== zoneId) {
                    label.classList.remove('active');
                }
            });
        }
    });
}

function selectCourtZone(zoneId) {
    selectedCourtZone = zoneId;

    // Clear previous selection highlight
    document.querySelectorAll('.court-zone-btn').forEach(btn => btn.classList.remove('selected'));
    document.querySelectorAll('.court-zone-label').forEach(lbl => lbl.classList.remove('active'));

    // Highlight selected zone
    const selectedBtn = document.getElementById(`zone-${zoneId}`);
    if (selectedBtn) selectedBtn.classList.add('selected');

    const selectedLabel = document.getElementById(`label-${zoneId}`);
    if (selectedLabel) selectedLabel.classList.add('active');

    // Update zone bar text & show reset button
    const barText = document.getElementById('zone-bar-text');
    if (barText) {
        barText.innerText = `Zona Terpilih: ${COURT_ZONE_NAMES[zoneId] || zoneId}`;
        barText.classList.add('active');
    }

    const resetBtn = document.getElementById('zone-reset-btn');
    if (resetBtn) resetBtn.style.display = 'inline-block';
}

function resetCourtZone() {
    selectedCourtZone = null;

    // Clear highlights
    document.querySelectorAll('.court-zone-btn').forEach(btn => btn.classList.remove('selected'));
    document.querySelectorAll('.court-zone-label').forEach(lbl => lbl.classList.remove('active'));

    // Reset zone bar text & hide reset button
    const barText = document.getElementById('zone-bar-text');
    if (barText) {
        barText.innerText = 'Pilih zona tembakan di lapangan';
        barText.classList.remove('active');
    }

    const resetBtn = document.getElementById('zone-reset-btn');
    if (resetBtn) resetBtn.style.display = 'none';
}
