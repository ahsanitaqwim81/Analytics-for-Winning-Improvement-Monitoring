/* ============================================================
   AWIM HANDBALL STATS — Tactical Live & Video Tracker
   tactical-tracker.js
   ============================================================ */

const STORAGE_TRACKER_KEY = 'awim_tactical_tracker';
const DEFAULT_POSITIONS_CYCLE = ['GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV', 'GK', 'LW', 'LB', 'CB', 'RB', 'RW', 'PV'];

const SUBTYPE_OPTIONS = {
    GOAL: [
        { label: '🎯 Shot 9m', value: 'Shot 9m' },
        { label: '⚡ Fastbreak', value: 'Fastbreak' },
        { label: '🥅 Shot 7m / Penalti', value: 'Penalti' },
        { label: '↗️ Backthrought', value: 'Backthrought' },
        { label: '🔄 Rebound', value: 'Rebound' },
        { label: '🪽 Wing Shot', value: 'Wing Shot' }
    ],
    MISS: [
        { label: '🎯 Shot 9m (Miss)', value: 'Shot 9m' },
        { label: '⚡ Fastbreak (Miss)', value: 'Fastbreak' },
        { label: '🥅 Penalti 7m (Miss)', value: 'Penalti' },
        { label: '↗️ Backthrought (Miss)', value: 'Backthrought' },
        { label: '🔄 Rebound (Miss)', value: 'Rebound' },
        { label: '🧤 Saved by GK', value: 'Saved GK' }
    ],
    FOUL: [
        { label: '🚫 Line Violation', value: 'Line' },
        { label: '🏃 Travelling', value: 'Travelling' },
        { label: '🏀 Double Dribbling', value: 'Double Dribbling' },
        { label: '💥 Offensive Foul', value: 'Offensive Foul' },
        { label: '✋ Tackle Ringan', value: 'Tackle Ringan' },
        { label: '🟨 Kartu Kuning', value: 'Kartu Kuning' },
        { label: '⏱️ 2 Menit Suspensi', value: '2 Menit' },
        { label: '🟥 Kartu Merah', value: 'Kartu Merah' },
        { label: '🔵 Kartu Biru', value: 'Kartu Biru' }
    ]
};

// Default Vertical Court Formations (300 x 560)
// Team A attacks TOP (defends BOTTOM), Team B attacks BOTTOM (defends TOP)
const FORMATION_A_SLOTS = [
    { x: 150, y: 515 }, // GK
    { x: 38,  y: 205 }, // LW
    { x: 85,  y: 165 }, // LB
    { x: 150, y: 150 }, // CB
    { x: 215, y: 165 }, // RB
    { x: 262, y: 205 }, // RW
    { x: 150, y: 112 }  // PV
];

const FORMATION_B_SLOTS = [
    { x: 150, y: 45 },  // GK
    { x: 250, y: 120 }, // R-Wing def
    { x: 202, y: 112 }, // R-Back def
    { x: 168, y: 105 }, // Center def 1
    { x: 132, y: 105 }, // Center def 2
    { x: 98,  y: 112 }, // L-Back def
    { x: 50,  y: 120 }  // L-Wing def
];

// ============================================================
// APPLICATION STATE
// ============================================================
let trackerState = {
    mode: 'live', // 'live' | 'video'
    matchTitle: 'Pertandingan',
    durationMinutes: 30,
    currentPeriod: 1,
    elapsedSeconds: 0,
    scoreA: 0,
    scoreB: 0,
    teamA: createNeutralTeam('A', 'Tim A', '#14B8A6'),
    teamB: createNeutralTeam('B', 'Tim B', '#F59E0B'),
    selectedPlayer: null, // { team: 'A'|'B', nomor: '...' }
    tokenPositions: {},   // key: 'A_<nomor>' -> { x, y, offFrame }
    keyframes: [],        // [{ time, label, positions }]
    customArrows: [],     // [{ x1, y1, x2, y2, team }]
    videoMarkers: [],     // [{ xPct, yPct, label }]
    events: [],           // [{ id, type, subtype, team, nomor, playerName, timeSec, matchClock, period, videoTime, note }]
    lastSubText: 'Belum ada pergantian pemain',
    showPaths: true,
    showVideoMarkers: false,
    timelineFilter: 'ALL'
};

let liveTimerInterval = null;
let isLiveRunning = false;
let currentQuickTagType = 'GOAL';
let passDrawMode = false;
let passDrawStart = null;
let dragContext = null;

// ============================================================
// NEUTRAL PLACEHOLDER GENERATOR
// ============================================================
function createNeutralTeam(side, defaultName, defaultColor) {
    const players = [];
    const playerState = {};
    for (let i = 1; i <= 14; i++) {
        const nomor = String(i);
        const pos = DEFAULT_POSITIONS_CYCLE[i - 1];
        players.push({
            nomor,
            nama: `#${i}`,
            posisi: pos
        });
        playerState[nomor] = i <= 7 ? 'court' : 'bench';
    }
    return {
        name: defaultName,
        color: defaultColor,
        players,
        playerState
    };
}

// ============================================================
// INITIALIZATION & DYNAMIC DATA BINDING
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    initTrackerData();
    bindVideoEvents();
    bindCourtPointerEvents();
    initAICalibrationAndOverlay();
    renderAll();
});

function initTrackerData() {
    const params = new URLSearchParams(window.location.search);
    const historyIdx = params.get('historyIdx');
    const resumeSaved = params.get('resume') === '1';

    // 1. Check if a historical match is explicitly requested via URL
    if (historyIdx !== null) {
        const hist = JSON.parse(localStorage.getItem('matchHistory') || '[]');
        if (hist[Number(historyIdx)]) {
            applyAwimMatchData(hist[Number(historyIdx)], true);
            initDefaultTokenPositions();
            return;
        }
    }

    // 2. Check active matchData from AWIM (bind match/rosters, keep timeline clean for new tracking)
    const activeRaw = localStorage.getItem('matchData');
    const savedTrackerRaw = localStorage.getItem(STORAGE_TRACKER_KEY);

    if (activeRaw) {
        try {
            const mData = JSON.parse(activeRaw);
            applyAwimMatchData(mData, false);
            if (resumeSaved && savedTrackerRaw) {
                const savedT = JSON.parse(savedTrackerRaw);
                if (savedT.teamA?.name === trackerState.teamA.name && savedT.teamB?.name === trackerState.teamB.name) {
                    trackerState.tokenPositions = savedT.tokenPositions || {};
                    trackerState.keyframes = savedT.keyframes || [];
                    trackerState.customArrows = savedT.customArrows || [];
                    trackerState.events = Array.isArray(savedT.events) ? savedT.events : [];
                }
            }
            initDefaultTokenPositions();
            return;
        } catch (err) {
            console.warn('Gagal parse matchData:', err);
        }
    }

    // 3. Resume saved standalone tracker only if explicitly requested; otherwise start clean
    if (resumeSaved && savedTrackerRaw) {
        try {
            const savedT = JSON.parse(savedTrackerRaw);
            trackerState = { ...trackerState, ...savedT };
            initDefaultTokenPositions();
            return;
        } catch (err) {
            console.warn('Gagal parse saved tracker:', err);
        }
    }

    // 4. Neutral placeholders with clean empty timeline (0 kejadian)
    trackerState.events = [];
    trackerState.scoreA = 0;
    trackerState.scoreB = 0;
    initDefaultTokenPositions();
}

function applyAwimMatchData(mData, includeEvents = false) {
    if (!mData) return;
    const comp = mData.info?.competition && mData.info.competition !== '-' ? mData.info.competition : 'Pertandingan';
    trackerState.matchTitle = comp;
    trackerState.durationMinutes = Number(mData.info?.duration) || 30;
    trackerState.currentPeriod = includeEvents ? (Number(mData.currentPeriod) || 1) : 1;
    trackerState.scoreA = includeEvents ? (Number(mData.scoreA) || 0) : 0;
    trackerState.scoreB = includeEvents ? (Number(mData.scoreB) || 0) : 0;
    trackerState.elapsedSeconds = 0;

    if (includeEvents && mData.timeLeft != null) {
        const totalSec = trackerState.durationMinutes * 60;
        trackerState.elapsedSeconds = Math.max(0, totalSec - Number(mData.timeLeft));
    }

    trackerState.teamA = normalizeTeamData(mData.teamA, 'Tim A', '#14B8A6');
    trackerState.teamB = normalizeTeamData(mData.teamB, 'Tim B', '#F59E0B');

    if (includeEvents && Array.isArray(mData.events)) {
        trackerState.events = mData.events.map((ev, idx) => ({
            id: ev.id || `awim_${idx}_${Date.now()}`,
            type: ev.type || 'GOAL',
            subtype: ev.subtype || '',
            team: ev.team || 'A',
            nomor: String(ev.nomor || ''),
            playerName: ev.nama || ev.playerName || `#${ev.nomor || '?'}`,
            matchClock: ev.time || formatSeconds(0),
            timeSec: parseClockToSec(ev.time),
            period: ev.period || trackerState.currentPeriod,
            videoTime: ev.videoTime ?? null,
            note: ev.note || ''
        }));
    } else {
        trackerState.events = [];
    }
}

function normalizeTeamData(teamObj, fallbackName, fallbackColor) {
    if (!teamObj) return createNeutralTeam('A', fallbackName, fallbackColor);
    const players = Array.isArray(teamObj.players) && teamObj.players.length > 0
        ? teamObj.players.slice(0, 14).map((p, idx) => ({
            nomor: String(p.nomor ?? (idx + 1)),
            nama: p.nama || `#${p.nomor ?? (idx + 1)}`,
            posisi: p.posisi || DEFAULT_POSITIONS_CYCLE[idx % 14]
        }))
        : createNeutralTeam('A', fallbackName, fallbackColor).players;

    const playerState = { ...(teamObj.playerState || {}) };
    let courtCount = 0;
    players.forEach(p => {
        if (playerState[p.nomor] === 'court') courtCount++;
    });
    if (courtCount === 0) {
        players.forEach((p, idx) => {
            playerState[p.nomor] = idx < 7 ? 'court' : 'bench';
        });
    } else {
        players.forEach(p => {
            if (!playerState[p.nomor]) playerState[p.nomor] = 'bench';
        });
    }

    return {
        name: teamObj.name || fallbackName,
        color: teamObj.color || fallbackColor,
        players,
        playerState
    };
}

function initDefaultTokenPositions(forceReset = false) {
    const flipped = typeof isPrimaryGoalAtBottom === 'function' && isPrimaryGoalAtBottom();
    ['A', 'B'].forEach(side => {
        const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
        const slots = side === 'A' ? FORMATION_A_SLOTS : FORMATION_B_SLOTS;
        const courtPlayers = team.players.filter(p => team.playerState[p.nomor] === 'court').slice(0, 7);

        courtPlayers.forEach((p, idx) => {
            const key = `${side}_${p.nomor}`;
            if (forceReset || !trackerState.tokenPositions[key]) {
                const slot = slots[idx] || { x: 150, y: side === 'A' ? 340 : 220 };
                trackerState.tokenPositions[key] = {
                    x: flipped ? (300 - slot.x) : slot.x,
                    y: flipped ? (560 - slot.y) : slot.y,
                    offFrame: false
                };
            }
        });
    });
}

// ============================================================
// RENDERING PIPELINE
// ============================================================
function renderAll() {
    renderNavbar();
    renderModeUI();
    renderRosters();
    renderCourtTokens();
    renderCourtPaths();
    renderOffFrameTray();
    renderTimeline();
    renderKeyframeTicks();
    updateSelectedBanner();
}

function renderNavbar() {
    document.getElementById('nav-match-title').textContent = trackerState.matchTitle || 'Pertandingan';
    document.getElementById('nav-team-a-name').textContent = trackerState.teamA.name;
    document.getElementById('nav-team-b-name').textContent = trackerState.teamB.name;
    document.getElementById('nav-score-a').textContent = trackerState.scoreA;
    document.getElementById('nav-score-b').textContent = trackerState.scoreB;
    document.getElementById('nav-period').textContent = `BABAK ${trackerState.currentPeriod}`;

    const clockStr = trackerState.mode === 'video'
        ? formatSeconds(document.getElementById('tactical-video')?.currentTime || 0)
        : formatSeconds(trackerState.elapsedSeconds);
    document.getElementById('nav-timer').textContent = clockStr;
    document.getElementById('live-big-clock').textContent = formatSeconds(trackerState.elapsedSeconds);

    const goalAtBottom = typeof isPrimaryGoalAtBottom === 'function' && isPrimaryGoalAtBottom();
    const topTeamName = goalAtBottom ? trackerState.teamA.name : trackerState.teamB.name;
    const bottomTeamName = goalAtBottom ? trackerState.teamB.name : trackerState.teamA.name;
    document.getElementById('court-label-top').textContent = `GAWANG ${topTeamName.toUpperCase()}${!goalAtBottom ? ' (◀ VIDEO)' : ''}`;
    document.getElementById('court-label-bottom').textContent = `GAWANG ${bottomTeamName.toUpperCase()}${goalAtBottom ? ' (◀ VIDEO)' : ''}`;
    if (typeof updateGoalOrientationUI === 'function') updateGoalOrientationUI();
}

function renderModeUI() {
    const isVideo = trackerState.mode === 'video';
    document.getElementById('btn-mode-live').classList.toggle('active', !isVideo);
    document.getElementById('btn-mode-video').classList.toggle('active', isVideo);

    const ind = document.getElementById('feed-mode-indicator');
    ind.className = `tt-mode-indicator ${isVideo ? 'video' : 'live'}`;
    ind.textContent = isVideo ? '▶ VIDEO PLAYBACK' : '● LIVE MODE';

    document.getElementById('live-stage').style.display = isVideo ? 'none' : 'flex';
    document.getElementById('video-player-wrap').style.display = isVideo ? 'flex' : 'none';
    document.getElementById('video-controls-bar').classList.toggle('disabled', !isVideo);
}

// ============================================================
// ROSTER RENDERING (14 vs 14) & INSTANT SUB
// ============================================================
function renderRosters() {
    renderTeamRoster('A');
    renderTeamRoster('B');
    document.getElementById('last-sub-status').textContent = `🔄 Substitusi Terakhir: ${trackerState.lastSubText}`;
}

function renderTeamRoster(side) {
    const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
    document.getElementById(`roster-title-${side}`).textContent = team.name;
    document.getElementById(`dot-team-${side.toLowerCase()}`).style.background = team.color;

    const courtEl = document.getElementById(`roster-court-${side}`);
    const benchEl = document.getElementById(`roster-bench-${side}`);
    courtEl.innerHTML = '';
    benchEl.innerHTML = '';

    let courtCount = 0;
    let benchCount = 0;

    team.players.forEach(p => {
        const isCourt = team.playerState[p.nomor] === 'court';
        if (isCourt) courtCount++; else benchCount++;

        const key = `${side}_${p.nomor}`;
        const posData = trackerState.tokenPositions[key];
        const isOffFrame = Boolean(posData?.offFrame);
        const isSelected = trackerState.selectedPlayer?.team === side && trackerState.selectedPlayer?.nomor === p.nomor;

        const chip = document.createElement('div');
        chip.className = `tt-player-chip ${side === 'B' ? 'tt-team-b-chip' : ''} ${isCourt ? '' : 'bench'} ${isOffFrame ? 'off-frame' : ''} ${isSelected ? 'selected' : ''}`;
        chip.onclick = () => selectPlayer(side, p.nomor);

        chip.innerHTML = `
            <div class="tt-p-main">
                <span class="tt-p-num" style="color:${team.color}">#${escapeHtml(p.nomor)}</span>
                <span class="tt-p-name" title="${escapeHtml(p.nama)}">${escapeHtml(p.nama)}</span>
            </div>
            <div class="tt-p-meta">
                ${isOffFrame ? '<span title="Off-Camera">📷</span>' : ''}
                <span class="tt-p-pos">${escapeHtml(p.posisi)}</span>
                <button type="button" class="tt-p-sub-btn" title="Tukar Pemain (Sub)" onclick="event.stopPropagation(); openSubModalForPlayer('${side}','${escapeHtml(p.nomor)}')">🔄</button>
            </div>
        `;

        if (isCourt) courtEl.appendChild(chip);
        else benchEl.appendChild(chip);
    });

    document.getElementById(`court-count-${side}`).textContent = `${courtCount} Court / ${benchCount} Bench`;
}

function selectPlayer(side, nomor) {
    trackerState.selectedPlayer = { team: side, nomor };
    renderRosters();
    renderCourtTokens();
    updateSelectedBanner();
}

function updateSelectedBanner() {
    const lbl = document.getElementById('active-player-label');
    if (!trackerState.selectedPlayer) {
        lbl.textContent = 'Belum dipilih (klik roster / token lapangan)';
        return;
    }
    const { team, nomor } = trackerState.selectedPlayer;
    const tObj = team === 'A' ? trackerState.teamA : trackerState.teamB;
    const pObj = tObj.players.find(p => p.nomor === nomor);
    const off = trackerState.tokenPositions[`${team}_${nomor}`]?.offFrame ? ' [Off-Camera]' : '';
    lbl.textContent = `${tObj.name} — #${nomor} ${pObj ? pObj.nama : ''} (${pObj?.posisi || ''})${off}`;
}

// ============================================================
// VERTICAL FULL COURT TOKENS, DRAG & DROP, OFF-FRAME TRAY
// ============================================================
function renderCourtTokens() {
    const layer = document.getElementById('court-tokens-layer');
    layer.innerHTML = '';

    ['A', 'B'].forEach(side => {
        const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
        const courtPlayers = team.players.filter(p => team.playerState[p.nomor] === 'court');

        courtPlayers.forEach((p, idx) => {
            const key = `${side}_${p.nomor}`;
            if (!trackerState.tokenPositions[key]) {
                const slots = side === 'A' ? FORMATION_A_SLOTS : FORMATION_B_SLOTS;
                const slot = slots[idx] || { x: 150, y: side === 'A' ? 340 : 220 };
                trackerState.tokenPositions[key] = { x: slot.x, y: slot.y, offFrame: false };
            }
            const pos = trackerState.tokenPositions[key];
            if (pos.offFrame) return; // Hidden from court SVG when off-camera

            const isSelected = trackerState.selectedPlayer?.team === side && trackerState.selectedPlayer?.nomor === p.nomor;
            const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            g.setAttribute('class', `tt-token-group ${isSelected ? 'selected' : ''}`);
            g.setAttribute('transform', `translate(${pos.x}, ${pos.y})`);
            g.dataset.key = key;
            g.dataset.team = side;
            g.dataset.nomor = p.nomor;

            const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
            circle.setAttribute('r', '13');
            circle.setAttribute('fill', team.color);
            circle.setAttribute('stroke', isSelected ? '#FFFFFF' : '#0B1B2B');
            circle.setAttribute('stroke-width', isSelected ? '2.8' : '2');
            circle.setAttribute('class', 'tt-token-ring');

            const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            text.setAttribute('text-anchor', 'middle');
            text.setAttribute('dominant-baseline', 'central');
            text.setAttribute('fill', '#06101A');
            text.setAttribute('font-family', 'Barlow Condensed, sans-serif');
            text.setAttribute('font-weight', '800');
            text.setAttribute('font-size', '12');
            text.textContent = p.nomor;

            const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
            title.textContent = `${team.name} #${p.nomor} ${p.nama} (${p.posisi})`;

            g.appendChild(title);
            g.appendChild(circle);
            g.appendChild(text);

            g.addEventListener('pointerdown', (e) => onTokenPointerDown(e, side, p.nomor));
            layer.appendChild(g);
        });
    });
}

function bindCourtPointerEvents() {
    const svg = document.getElementById('handball-court-svg');

    svg.addEventListener('pointermove', (e) => {
        if (!dragContext) return;
        const pt = clientToSvgCoords(svg, e.clientX, e.clientY);
        const clampedX = Math.max(18, Math.min(282, pt.x));
        const clampedY = Math.max(18, Math.min(542, pt.y));

        const key = `${dragContext.side}_${dragContext.nomor}`;
        trackerState.tokenPositions[key].x = Math.round(clampedX);
        trackerState.tokenPositions[key].y = Math.round(clampedY);

        const g = svg.querySelector(`.tt-token-group[data-key="${key}"]`);
        if (g) g.setAttribute('transform', `translate(${clampedX}, ${clampedY})`);
    });

    window.addEventListener('pointerup', (e) => {
        if (!dragContext) return;
        const dragKey = `${dragContext.side}_${dragContext.nomor}`;
        // Keep manual position for a few seconds before AI may re-assign/follow this player
        manualLockUntil[dragKey] = performance.now() + MANUAL_DRAG_LOCK_MS;
        delete tokenTargets[dragKey];
        const tray = document.getElementById('offframe-tray').getBoundingClientRect();
        if (e.clientY >= tray.top && e.clientX >= tray.left && e.clientX <= tray.right) {
            const key = `${dragContext.side}_${dragContext.nomor}`;
            trackerState.tokenPositions[key].offFrame = true;
            showToast(`#${dragContext.nomor} ditandai Off-Camera / Out of Frame`);
        }
        dragContext = null;
        renderCourtTokens();
        renderCourtPaths();
        renderOffFrameTray();
        renderRosters();
        updateSelectedBanner();
    });

    svg.addEventListener('click', (e) => {
        if (!passDrawMode) return;
        const pt = clientToSvgCoords(svg, e.clientX, e.clientY);
        if (!passDrawStart) {
            passDrawStart = pt;
            showToast('Klik titik tujuan operan / pergerakan');
        } else {
            const team = trackerState.selectedPlayer?.team || 'A';
            trackerState.customArrows.push({
                x1: Math.round(passDrawStart.x),
                y1: Math.round(passDrawStart.y),
                x2: Math.round(pt.x),
                y2: Math.round(pt.y),
                team
            });
            passDrawStart = null;
            passDrawMode = false;
            document.getElementById('btn-draw-pass').classList.remove('active');
            renderCourtPaths();
        }
    });
}

function onTokenPointerDown(e, side, nomor) {
    if (passDrawMode) return;
    e.stopPropagation();
    selectPlayer(side, nomor);
    dragContext = { side, nomor };
    // Manual drag overrides AI: drop auto-assignment and lock this player while dragging
    const key = `${side}_${nomor}`;
    releaseBindingsForPlayer(side, nomor, true);
    delete tokenTargets[key];
    manualLockUntil[key] = Number.POSITIVE_INFINITY;
}

function clientToSvgCoords(svg, clientX, clientY) {
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 300;
    const y = ((clientY - rect.top) / rect.height) * 560;
    return { x, y };
}

function renderOffFrameTray() {
    const list = document.getElementById('offframe-list');
    const items = [];
    ['A', 'B'].forEach(side => {
        const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
        team.players.forEach(p => {
            if (team.playerState[p.nomor] !== 'court') return;
            const pos = trackerState.tokenPositions[`${side}_${p.nomor}`];
            if (pos?.offFrame) {
                items.push({ side, teamName: team.name, p });
            }
        });
    });

    if (items.length === 0) {
        list.innerHTML = '<span class="tt-offframe-empty">Semua pemain terlihat di frame. Klik "± Tandai" atau seret ke sini jika pemain di luar kamera.</span>';
        return;
    }

    list.innerHTML = '';
    items.forEach(({ side, teamName, p }) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `tt-offframe-chip ${side === 'A' ? 'team-a' : 'team-b'}`;
        chip.title = `Klik untuk mengembalikan ${teamName} #${p.nomor} ke lapangan`;
        chip.textContent = `${teamName} #${p.nomor} ↩`;
        chip.onclick = () => {
            trackerState.tokenPositions[`${side}_${p.nomor}`].offFrame = false;
            renderCourtTokens();
            renderOffFrameTray();
            renderRosters();
            updateSelectedBanner();
        };
        list.appendChild(chip);
    });
}

function toggleSelectedOffFrame() {
    if (!trackerState.selectedPlayer) {
        showToast('Pilih pemain terlebih dahulu di roster atau peta taktis');
        return;
    }
    const { team, nomor } = trackerState.selectedPlayer;
    const key = `${team}_${nomor}`;
    if (!trackerState.tokenPositions[key]) {
        trackerState.tokenPositions[key] = { x: 150, y: 280, offFrame: false };
    }
    trackerState.tokenPositions[key].offFrame = !trackerState.tokenPositions[key].offFrame;
    renderCourtTokens();
    renderOffFrameTray();
    renderRosters();
    updateSelectedBanner();
}

function resetCourtFormation() {
    // Drop auto-assignments so tokens return to formation and get re-assigned cleanly
    releaseAllAutoBindings();
    tokenTargets = {};
    manualLockUntil = {};
    initDefaultTokenPositions(true);
    trackerState.customArrows = [];
    renderCourtTokens();
    renderCourtPaths();
    renderOffFrameTray();
    renderRosters();
    showToast('Formasi lapangan dikembalikan ke posisi awal');
}

// ============================================================
// MOVEMENT PATHS & KEYFRAME INTERPOLATION
// ============================================================
function toggleMovementPaths() {
    trackerState.showPaths = !trackerState.showPaths;
    document.getElementById('btn-toggle-paths').classList.toggle('active', trackerState.showPaths);
    renderCourtPaths();
}

function togglePassDrawMode() {
    passDrawMode = !passDrawMode;
    passDrawStart = null;
    document.getElementById('btn-draw-pass').classList.toggle('active', passDrawMode);
    if (passDrawMode) showToast('Mode Gambar Arah: Klik titik awal lalu titik tujuan di lapangan');
}

function renderCourtPaths() {
    const layer = document.getElementById('court-paths-layer');
    layer.innerHTML = '';
    if (!trackerState.showPaths) return;

    // Draw custom pass/run arrows
    trackerState.customArrows.forEach(arr => {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', arr.x1);
        line.setAttribute('y1', arr.y1);
        line.setAttribute('x2', arr.x2);
        line.setAttribute('y2', arr.y2);
        line.setAttribute('stroke', arr.team === 'A' ? '#14B8A6' : '#F59E0B');
        line.setAttribute('stroke-width', '2.2');
        line.setAttribute('stroke-dasharray', '4,3');
        line.setAttribute('marker-end', arr.team === 'A' ? 'url(#arrow-teal)' : 'url(#arrow-amber)');
        layer.appendChild(line);
    });
}

function captureKeyframe() {
    const time = trackerState.mode === 'video'
        ? (document.getElementById('tactical-video').currentTime || 0)
        : trackerState.elapsedSeconds;

    const snapshot = JSON.parse(JSON.stringify(trackerState.tokenPositions));
    const existingIdx = trackerState.keyframes.findIndex(k => Math.abs(k.time - time) < 0.4);
    const kf = { time: Number(time.toFixed(2)), positions: snapshot };

    if (existingIdx >= 0) trackerState.keyframes[existingIdx] = kf;
    else trackerState.keyframes.push(kf);

    trackerState.keyframes.sort((a, b) => a.time - b.time);
    renderKeyframeTicks();
    showToast(`Keyframe disimpan pada ${formatSeconds(time)}`);
}

function renderKeyframeTicks() {
    document.getElementById('keyframe-count').textContent = trackerState.keyframes.length;
    const ticksEl = document.getElementById('keyframe-ticks');
    ticksEl.innerHTML = '';
    const video = document.getElementById('tactical-video');
    const dur = video?.duration || 0;
    if (!dur) return;

    trackerState.keyframes.forEach(kf => {
        const pct = Math.min(100, Math.max(0, (kf.time / dur) * 100));
        const tick = document.createElement('div');
        tick.className = 'tt-kf-tick';
        tick.style.left = `${pct}%`;
        tick.title = `Keyframe ${formatSeconds(kf.time)}`;
        ticksEl.appendChild(tick);
    });
}

function interpolateTokensAtTime(t) {
    const kfs = trackerState.keyframes;
    if (!kfs.length) return;

    if (t <= kfs[0].time) {
        applyKeyframePositions(kfs[0].positions);
        return;
    }
    if (t >= kfs[kfs.length - 1].time) {
        applyKeyframePositions(kfs[kfs.length - 1].positions);
        return;
    }

    for (let i = 0; i < kfs.length - 1; i++) {
        const k1 = kfs[i];
        const k2 = kfs[i + 1];
        if (t >= k1.time && t <= k2.time) {
            const ratio = (k2.time - k1.time) > 0 ? (t - k1.time) / (k2.time - k1.time) : 0;
            Object.keys(k1.positions).forEach(key => {
                const p1 = k1.positions[key];
                const p2 = k2.positions[key] || p1;
                trackerState.tokenPositions[key] = {
                    x: p1.x + (p2.x - p1.x) * ratio,
                    y: p1.y + (p2.y - p1.y) * ratio,
                    offFrame: ratio < 0.5 ? p1.offFrame : p2.offFrame
                };
            });
            renderCourtTokens();
            renderOffFrameTray();
            break;
        }
    }
}

function applyKeyframePositions(posMap) {
    Object.keys(posMap).forEach(key => {
        trackerState.tokenPositions[key] = { ...posMap[key] };
    });
    renderCourtTokens();
    renderOffFrameTray();
}

// ============================================================
// LIVE CLOCK & VIDEO IMPORT / PLAYBACK
// ============================================================
function setTrackerMode(mode) {
    trackerState.mode = mode;
    if (mode === 'video' && isLiveRunning) toggleLiveClock();
    renderModeUI();
    renderNavbar();
}

function toggleLiveClock() {
    const btn = document.getElementById('btn-live-toggle');
    const dot = document.getElementById('live-rec-dot');
    const txt = document.getElementById('live-status-text');

    if (isLiveRunning) {
        clearInterval(liveTimerInterval);
        liveTimerInterval = null;
        isLiveRunning = false;
        btn.textContent = '▶ Lanjutkan';
        dot.classList.remove('running');
        txt.textContent = 'LIVE PAUSED';
    } else {
        isLiveRunning = true;
        btn.textContent = '⏸ Pause Timer';
        dot.classList.add('running');
        txt.textContent = 'LIVE TRACKING AKTIF';
        liveTimerInterval = setInterval(() => {
            trackerState.elapsedSeconds++;
            renderNavbar();
        }, 1000);
    }
}

function adjustLiveClock(deltaSec) {
    trackerState.elapsedSeconds = Math.max(0, trackerState.elapsedSeconds + deltaSec);
    renderNavbar();
}

function resetLiveClock() {
    if (isLiveRunning) toggleLiveClock();
    trackerState.elapsedSeconds = 0;
    renderNavbar();
}

function nextPeriod() {
    trackerState.currentPeriod++;
    renderNavbar();
    showToast(`Masuk Babak ${trackerState.currentPeriod}`);
}

function triggerVideoImport() {
    document.getElementById('video-file-input').click();
}

function handleVideoFileSelect(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const video = document.getElementById('tactical-video');
    currentVideoName = file.name;
    // Reset transient AI tracks, stray video pins & FPS state for the newly loaded video
    activeTracks = [];
    trackBindings = {};
    tokenTargets = {};
    trackerState.videoMarkers = [];
    trackerState.showVideoMarkers = false;
    const markerStatusEl = document.getElementById('video-marker-status');
    if (markerStatusEl) markerStatusEl.textContent = 'OFF';
    document.getElementById('video-marker-overlay')?.classList.add('hidden-markers');
    renderVideoMarkers();
    liveCourtPoints = [];
    liveCourtLocked = false;
    liveCourtManualPinned = false;
    draggingCourtCornerIdx = null;
    hoveredCourtCornerIdx = null;
    courtAnchorBgSig = null;
    lastLiveCourtDetectMs = 0;
    lastCameraMotionCheckMs = 0;
    lastAutoKeyframeTime = -10;
    lastDetectionTimestamp = 0;
    measuredFps = 0;
    video.src = url;
    setTrackerMode('video');
    loadSavedCalibration();
    showToast(`Video dimuat: ${file.name}`);
}

function bindVideoEvents() {
    const video = document.getElementById('tactical-video');
    const scrubber = document.getElementById('video-scrubber');

    video.addEventListener('loadedmetadata', () => {
        scrubber.max = video.duration || 100;
        document.getElementById('video-duration-time').textContent = formatSeconds(video.duration || 0);
        renderKeyframeTicks();
        renderCalibrationCanvas();
    });

    video.addEventListener('loadeddata', () => {
        if (trackerState.mode === 'video') {
            if (liveCourtEnabled) runLiveCourtDetectionFromVideo();
            if (autoTrackEnabled) runDetectionFrame(true);
        }
    });

    video.addEventListener('seeked', () => {
        if (trackerState.mode === 'video') {
            // Clear old transient tracks on timeline seek so stale badges never linger from an earlier timestamp
            releaseAllAutoBindings();
            activeTracks = activeTracks.filter(tr => Boolean(trackBindings[tr.trackId]?.manual));
            if (liveCourtEnabled) runLiveCourtDetectionFromVideo(false);
            if (autoTrackEnabled) runDetectionFrame(true);
            else renderAIOverlayCanvas();
        }
    });

    video.addEventListener('timeupdate', () => {
        scrubber.value = video.currentTime;
        document.getElementById('video-current-time').textContent = formatSeconds(video.currentTime);
        if (trackerState.mode === 'video') {
            document.getElementById('nav-timer').textContent = formatSeconds(video.currentTime);
            if (!autoTrackEnabled) {
                interpolateTokensAtTime(video.currentTime);
            }
        }
    });

    video.addEventListener('play', () => {
        document.getElementById('btn-video-play').textContent = '⏸ Pause';
        lastDetectionTimestamp = 0;
        if ((autoTrackEnabled || liveCourtEnabled) && trackerState.mode === 'video') {
            startTrackingLoop();
        }
    });
    video.addEventListener('pause', () => {
        document.getElementById('btn-video-play').textContent = '▶ Play';
    });
}

function toggleVideoPlay() {
    const video = document.getElementById('tactical-video');
    if (!video.src) {
        triggerVideoImport();
        return;
    }
    if (video.paused) video.play();
    else video.pause();
}

function seekRelative(sec) {
    const video = document.getElementById('tactical-video');
    if (!video.src) return;
    video.currentTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + sec));
}

function seekVideoFromScrubber(val) {
    const video = document.getElementById('tactical-video');
    if (!video.src) return;
    video.currentTime = Number(val);
}

function setPlaybackSpeed(rate) {
    const video = document.getElementById('tactical-video');
    video.playbackRate = rate;
    document.querySelectorAll('.tt-speed-btn').forEach(b => {
        b.classList.toggle('active', Number(b.dataset.speed) === rate);
    });
}

function setVideoVolume(val) {
    const video = document.getElementById('tactical-video');
    video.volume = Number(val);
    video.muted = Number(val) === 0;
}

function toggleMute() {
    const video = document.getElementById('tactical-video');
    video.muted = !video.muted;
    document.getElementById('btn-mute').textContent = video.muted ? '🔇' : '🔊';
}

function toggleVideoFullscreen() {
    const wrap = document.getElementById('video-player-wrap');
    if (!document.fullscreenElement) wrap.requestFullscreen?.();
    else document.exitFullscreen?.();
}

function handleVideoOverlayClick(e) {
    // Never drop numbered pins automatically when Marker Visual is OFF, during calibration, or while Auto-Track is ON
    if (!trackerState.showVideoMarkers || calibrationMode || autoTrackEnabled) return;
    const overlay = document.getElementById('video-marker-overlay');
    const rect = overlay.getBoundingClientRect();
    const xPct = ((e.clientX - rect.left) / rect.width) * 100;
    const yPct = ((e.clientY - rect.top) / rect.height) * 100;
    const label = trackerState.selectedPlayer ? `#${trackerState.selectedPlayer.nomor}` : `${trackerState.videoMarkers.length + 1}`;
    trackerState.videoMarkers.push({ xPct, yPct, label });
    renderVideoMarkers();
}

function renderVideoMarkers() {
    const overlay = document.getElementById('video-marker-overlay');
    overlay.innerHTML = '';
    trackerState.videoMarkers.forEach(m => {
        const pin = document.createElement('div');
        pin.className = 'tt-video-pin';
        pin.style.left = `${m.xPct}%`;
        pin.style.top = `${m.yPct}%`;
        pin.textContent = m.label;
        overlay.appendChild(pin);
    });
}

function toggleVideoMarkers() {
    trackerState.showVideoMarkers = !trackerState.showVideoMarkers;
    document.getElementById('video-marker-status').textContent = trackerState.showVideoMarkers ? 'ON' : 'OFF';
    document.getElementById('video-marker-overlay').classList.toggle('hidden-markers', !trackerState.showVideoMarkers);
}

function clearVideoMarkers() {
    trackerState.videoMarkers = [];
    renderVideoMarkers();
}

// ============================================================
// QUICK TAGS (GOL, MISS, FOUL, LINE, SUB, SET-PLAY)
// ============================================================
function openQuickTagModal(type) {
    currentQuickTagType = type;
    const titleMap = {
        GOAL: '⚽ Catat GOL',
        MISS: '❌ Catat MISS / Tembakan Gagal',
        FOUL: '⚠️ Catat FOUL / Pelanggaran'
    };
    document.getElementById('quicktag-modal-title').textContent = titleMap[type] || 'Catat Kejadian';

    const teamSel = document.getElementById('qt-team');
    teamSel.options[0].text = trackerState.teamA.name;
    teamSel.options[1].text = trackerState.teamB.name;
    if (trackerState.selectedPlayer) teamSel.value = trackerState.selectedPlayer.team;

    populateQuickTagPlayers();

    const grid = document.getElementById('qt-subtype-grid');
    grid.innerHTML = '';
    (SUBTYPE_OPTIONS[type] || []).forEach(opt => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tt-subtype-btn';
        btn.textContent = opt.label;
        btn.onclick = () => submitQuickTag(opt.value);
        grid.appendChild(btn);
    });

    document.getElementById('qt-note').value = '';
    document.getElementById('modal-quicktag').style.display = 'flex';
}

function populateQuickTagPlayers() {
    const side = document.getElementById('qt-team').value;
    const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
    const sel = document.getElementById('qt-player');
    sel.innerHTML = '';
    team.players.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.nomor;
        opt.textContent = `#${p.nomor} ${p.nama} (${p.posisi})`;
        sel.appendChild(opt);
    });
    if (trackerState.selectedPlayer?.team === side) {
        sel.value = trackerState.selectedPlayer.nomor;
    }
}

function submitQuickTag(subtype) {
    const side = document.getElementById('qt-team').value;
    const nomor = document.getElementById('qt-player').value;
    const note = document.getElementById('qt-note').value.trim();
    const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
    const player = team.players.find(p => p.nomor === nomor);

    if (currentQuickTagType === 'GOAL') {
        if (side === 'A') trackerState.scoreA++;
        else trackerState.scoreB++;
    }

    const evType = (currentQuickTagType === 'FOUL' && subtype === 'Line') ? 'LINE' : currentQuickTagType;
    addTimelineEvent({
        type: evType,
        subtype,
        team: side,
        nomor,
        playerName: player ? player.nama : `#${nomor}`,
        note
    });

    closeModal('modal-quicktag');
    renderNavbar();
}

function logQuickLineViolation() {
    const sel = trackerState.selectedPlayer || {
        team: 'A',
        nomor: trackerState.teamA.players[0]?.nomor || '1'
    };
    const team = sel.team === 'A' ? trackerState.teamA : trackerState.teamB;
    const player = team.players.find(p => p.nomor === sel.nomor);

    addTimelineEvent({
        type: 'LINE',
        subtype: 'Line Violation (6m)',
        team: sel.team,
        nomor: sel.nomor,
        playerName: player ? player.nama : `#${sel.nomor}`,
        note: ''
    });
    showToast(`🚫 Line Violation dicatat untuk ${team.name} #${sel.nomor}`);
}

function openSetPlayModal() {
    const sel = document.getElementById('sp-team');
    sel.options[0].text = trackerState.teamA.name;
    sel.options[1].text = trackerState.teamB.name;
    if (trackerState.selectedPlayer) {
        sel.value = trackerState.selectedPlayer.team;
    } else if (currentOffenseTeam === 'A' || currentOffenseTeam === 'B') {
        sel.value = currentOffenseTeam;
    }
    document.getElementById('sp-custom').value = '';
    document.getElementById('modal-setplay').style.display = 'flex';
}

function logSetPlay(playName) {
    const side = document.getElementById('sp-team').value;
    addTimelineEvent({
        type: 'SETPLAY',
        subtype: playName,
        team: side,
        nomor: '-',
        playerName: side === 'A' ? trackerState.teamA.name : trackerState.teamB.name,
        note: ''
    });
    closeModal('modal-setplay');
    showToast(`📋 Set-Play "${playName}" dicatat`);
}

// ============================================================
// SUBSTITUTION LOGIC (Works even when Off-Camera)
// ============================================================
function openSubModal() {
    const sel = document.getElementById('sub-team');
    sel.options[0].text = trackerState.teamA.name;
    sel.options[1].text = trackerState.teamB.name;
    if (trackerState.selectedPlayer) sel.value = trackerState.selectedPlayer.team;
    populateSubDropdowns();
    document.getElementById('modal-sub').style.display = 'flex';
}

function openSubModalForPlayer(side, nomor) {
    document.getElementById('sub-team').options[0].text = trackerState.teamA.name;
    document.getElementById('sub-team').options[1].text = trackerState.teamB.name;
    document.getElementById('sub-team').value = side;
    populateSubDropdowns();

    const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
    if (team.playerState[nomor] === 'court') {
        document.getElementById('sub-out').value = nomor;
    } else {
        document.getElementById('sub-in').value = nomor;
    }
    document.getElementById('modal-sub').style.display = 'flex';
}

function populateSubDropdowns() {
    const side = document.getElementById('sub-team').value;
    const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
    const outSel = document.getElementById('sub-out');
    const inSel = document.getElementById('sub-in');
    outSel.innerHTML = '';
    inSel.innerHTML = '';

    team.players.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.nomor;
        const off = trackerState.tokenPositions[`${side}_${p.nomor}`]?.offFrame ? ' [Off-Cam]' : '';
        opt.textContent = `#${p.nomor} ${p.nama} (${p.posisi})${off}`;
        if (team.playerState[p.nomor] === 'court') outSel.appendChild(opt);
        else inSel.appendChild(opt);
    });
}

function confirmSubstitution() {
    const side = document.getElementById('sub-team').value;
    const outNo = document.getElementById('sub-out').value;
    const inNo = document.getElementById('sub-in').value;
    if (!outNo || !inNo) {
        showToast('Pilih pemain keluar dan pemain masuk');
        return;
    }

    const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
    team.playerState[outNo] = 'bench';
    team.playerState[inNo] = 'court';

    // Release any AI track binding of the outgoing player (incoming player will be auto-assigned)
    releaseBindingsForPlayer(side, outNo, false);
    delete manualLockUntil[`${side}_${outNo}`];

    // Inherit court coordinates if outgoing player had a position
    const outKey = `${side}_${outNo}`;
    const inKey = `${side}_${inNo}`;
    const prevPos = trackerState.tokenPositions[outKey] || { x: 150, y: side === 'A' ? 340 : 220, offFrame: false };
    trackerState.tokenPositions[inKey] = { x: prevPos.x, y: prevPos.y, offFrame: false };

    const outP = team.players.find(p => p.nomor === outNo);
    const inP = team.players.find(p => p.nomor === inNo);
    const timeStr = getCurrentClockString();

    trackerState.lastSubText = `${team.name}: #${outNo} (${outP?.nama || ''}) ➔ #${inNo} (${inP?.nama || ''}) @ ${timeStr}`;

    addTimelineEvent({
        type: 'SUB',
        subtype: `#${outNo} ➔ #${inNo}`,
        team: side,
        nomor: inNo,
        playerName: `${outP?.nama || '#' + outNo} ➔ ${inP?.nama || '#' + inNo}`,
        note: ''
    });

    closeModal('modal-sub');
    renderRosters();
    renderCourtTokens();
    renderOffFrameTray();
    showToast(`🔄 Substitusi ${team.name}: #${outNo} keluar, #${inNo} masuk`);
}

// ============================================================
// EVENT TIMELINE BAR
// ============================================================
function addTimelineEvent({ type, subtype, team, nomor, playerName, note }) {
    const video = document.getElementById('tactical-video');
    const isVideo = trackerState.mode === 'video' && video?.src;
    const videoTime = isVideo ? Number((video.currentTime || 0).toFixed(2)) : null;

    trackerState.events.push({
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type,
        subtype,
        team,
        nomor,
        playerName,
        matchClock: getCurrentClockString(),
        timeSec: trackerState.elapsedSeconds,
        period: trackerState.currentPeriod,
        videoTime,
        note: note || ''
    });

    renderTimeline();
}

function setTimelineFilter(filter) {
    trackerState.timelineFilter = filter;
    document.querySelectorAll('.tt-filter-chip').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.filter === filter);
    });
    renderTimeline();
}

function renderTimeline() {
    const container = document.getElementById('timeline-scroll');
    const filtered = trackerState.timelineFilter === 'ALL'
        ? trackerState.events
        : trackerState.events.filter(ev => ev.type === trackerState.timelineFilter);

    document.getElementById('timeline-count').textContent = `${filtered.length} kejadian`;

    if (!filtered.length) {
        container.innerHTML = '<div class="tt-timeline-empty">Belum ada kejadian tercatat untuk filter ini.</div>';
        return;
    }

    const icons = { GOAL: '⚽', MISS: '❌', FOUL: '⚠️', LINE: '🚫', SUB: '🔄', SETPLAY: '📋' };
    container.innerHTML = '';

    // Show chronological order (newest scrolled to end)
    filtered.forEach(ev => {
        const teamName = ev.team === 'A' ? trackerState.teamA.name : trackerState.teamB.name;
        const pill = document.createElement('div');
        pill.className = `tt-event-pill type-${ev.type}`;
        pill.title = ev.videoTime != null
            ? `Klik untuk melompat ke video ${formatSeconds(ev.videoTime)}`
            : `${teamName} — ${ev.subtype || ev.type}`;

        pill.onclick = () => {
            if (trackerState.mode === 'video' && ev.videoTime != null) {
                const video = document.getElementById('tactical-video');
                if (video?.src) {
                    video.currentTime = ev.videoTime;
                    interpolateTokensAtTime(ev.videoTime);
                }
            }
        };

        const displayTime = ev.videoTime != null ? formatSeconds(ev.videoTime) : ev.matchClock;
        const playerStr = ev.nomor && ev.nomor !== '-' ? `#${ev.nomor}` : '';
        pill.innerHTML = `
            <span class="tt-ev-time">${displayTime}</span>
            <span>${icons[ev.type] || '•'}</span>
            <strong>${escapeHtml(teamName)}</strong>
            <span>${escapeHtml(playerStr)} ${escapeHtml(ev.subtype || ev.type)}</span>
            <button type="button" class="tt-ev-del" title="Hapus kejadian" onclick="event.stopPropagation(); deleteTimelineEvent('${ev.id}')">&times;</button>
        `;
        container.appendChild(pill);
    });

    container.scrollLeft = container.scrollWidth;
}

function deleteTimelineEvent(id) {
    const idx = trackerState.events.findIndex(e => e.id === id);
    if (idx === -1) return;
    const ev = trackerState.events[idx];
    if (ev.type === 'GOAL') {
        if (ev.team === 'A' && trackerState.scoreA > 0) trackerState.scoreA--;
        if (ev.team === 'B' && trackerState.scoreB > 0) trackerState.scoreB--;
    }
    trackerState.events.splice(idx, 1);
    renderNavbar();
    renderTimeline();
}

// ============================================================
// MATCH & ROSTER SETUP MODAL
// ============================================================
function openMatchSetupModal() {
    document.getElementById('setup-match-title').value = trackerState.matchTitle;
    document.getElementById('setup-duration').value = trackerState.durationMinutes;
    document.getElementById('setup-teamA-name').value = trackerState.teamA.name;
    document.getElementById('setup-teamA-color').value = trackerState.teamA.color;
    document.getElementById('setup-teamB-name').value = trackerState.teamB.name;
    document.getElementById('setup-teamB-color').value = trackerState.teamB.color;

    document.getElementById('setup-teamA-roster').value = rosterToText(trackerState.teamA.players);
    document.getElementById('setup-teamB-roster').value = rosterToText(trackerState.teamB.players);

    // Populate matchHistory dropdown
    const histSel = document.getElementById('saved-history-select');
    histSel.innerHTML = '<option value="">-- Pilih dari Riwayat Pertandingan --</option>';
    const hist = JSON.parse(localStorage.getItem('matchHistory') || '[]');
    hist.forEach((m, idx) => {
        const opt = document.createElement('option');
        opt.value = String(idx);
        opt.textContent = `${m.teamA?.name || 'Tim A'} vs ${m.teamB?.name || 'Tim B'} (${m.scoreA ?? 0}-${m.scoreB ?? 0})`;
        histSel.appendChild(opt);
    });

    document.getElementById('modal-setup').style.display = 'flex';
}

function rosterToText(players) {
    return players.map(p => `${p.nomor}, ${p.nama}, ${p.posisi}`).join('\n');
}

function parseRosterText(text, fallbackTeam) {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const players = [];
    const seen = new Set();
    lines.slice(0, 14).forEach((line, idx) => {
        const parts = line.split(',').map(s => s.trim());
        let nomor = parts[0] || String(idx + 1);
        if (seen.has(nomor)) nomor = String(idx + 1);
        seen.add(nomor);
        players.push({
            nomor,
            nama: parts[1] || `#${nomor}`,
            posisi: parts[2] || DEFAULT_POSITIONS_CYCLE[idx % 14]
        });
    });
    return players.length ? players : fallbackTeam.players;
}

function clearEventTimeline() {
    if (trackerState.events.length === 0) {
        showToast('Timeline sudah kosong');
        return;
    }
    trackerState.events = [];
    trackerState.scoreA = 0;
    trackerState.scoreB = 0;
    trackerState.lastSubText = 'Belum ada pergantian pemain';
    renderNavbar();
    renderRosters();
    renderTimeline();
    showToast('🗑️ Timeline kejadian dibersihkan');
}

function applyMatchSetup() {
    trackerState.matchTitle = document.getElementById('setup-match-title').value.trim() || 'Pertandingan';
    trackerState.durationMinutes = Number(document.getElementById('setup-duration').value) || 30;

    trackerState.teamA.name = document.getElementById('setup-teamA-name').value.trim() || 'Tim A';
    trackerState.teamA.color = document.getElementById('setup-teamA-color').value || '#14B8A6';
    trackerState.teamA.players = parseRosterText(document.getElementById('setup-teamA-roster').value, trackerState.teamA);
    trackerState.teamA = normalizeTeamData(trackerState.teamA, 'Tim A', '#14B8A6');

    trackerState.teamB.name = document.getElementById('setup-teamB-name').value.trim() || 'Tim B';
    trackerState.teamB.color = document.getElementById('setup-teamB-color').value || '#F59E0B';
    trackerState.teamB.players = parseRosterText(document.getElementById('setup-teamB-roster').value, trackerState.teamB);
    trackerState.teamB = normalizeTeamData(trackerState.teamB, 'Tim B', '#F59E0B');

    // Start clean for a newly configured match
    trackerState.events = [];
    trackerState.scoreA = 0;
    trackerState.scoreB = 0;
    trackerState.keyframes = [];
    trackerState.lastSubText = 'Belum ada pergantian pemain';

    initDefaultTokenPositions(true);
    closeModal('modal-setup');
    renderAll();
    showToast('Data pertandingan & roster diperbarui');
}

function loadFromActiveMatchData() {
    const raw = localStorage.getItem('matchData');
    if (!raw) {
        showToast('Tidak ada pertandingan aktif di AWIM');
        return;
    }
    applyAwimMatchData(JSON.parse(raw), false);
    initDefaultTokenPositions(true);
    closeModal('modal-setup');
    renderAll();
    showToast('Roster pertandingan aktif dimuat (timeline bersih)');
}

function loadFromHistoryIndex(idxStr) {
    if (idxStr === '') return;
    const hist = JSON.parse(localStorage.getItem('matchHistory') || '[]');
    const item = hist[Number(idxStr)];
    if (!item) return;
    applyAwimMatchData(item, true);
    initDefaultTokenPositions(true);
    closeModal('modal-setup');
    renderAll();
    showToast('Riwayat pertandingan dimuat');
}

function resetToNeutralPlaceholders() {
    trackerState.matchTitle = 'Pertandingan';
    trackerState.scoreA = 0;
    trackerState.scoreB = 0;
    trackerState.currentPeriod = 1;
    trackerState.elapsedSeconds = 0;
    trackerState.teamA = createNeutralTeam('A', 'Tim A', '#14B8A6');
    trackerState.teamB = createNeutralTeam('B', 'Tim B', '#F59E0B');
    trackerState.events = [];
    trackerState.keyframes = [];
    trackerState.customArrows = [];
    trackerState.lastSubText = 'Belum ada pergantian pemain';
    localStorage.removeItem(STORAGE_TRACKER_KEY);
    initDefaultTokenPositions(true);
    closeModal('modal-setup');
    renderAll();
    showToast('Direset ke placeholder netral (0 kejadian)');
}

// ============================================================
// SAVE TRACKER STATE
// ============================================================
function saveTrackerState() {
    localStorage.setItem(STORAGE_TRACKER_KEY, JSON.stringify(trackerState));

    // Sync back to active matchData if present
    const rawMatch = localStorage.getItem('matchData');
    if (rawMatch) {
        try {
            const mData = JSON.parse(rawMatch);
            mData.scoreA = trackerState.scoreA;
            mData.scoreB = trackerState.scoreB;
            mData.currentPeriod = trackerState.currentPeriod;
            mData.teamA.playerState = { ...trackerState.teamA.playerState };
            mData.teamB.playerState = { ...trackerState.teamB.playerState };
            localStorage.setItem('matchData', JSON.stringify(mData));
        } catch (err) {
            console.warn('Sync matchData gagal:', err);
        }
    }

    showToast('💾 Tactical Tracker berhasil disimpan!');
}

// ============================================================
// HELPERS
// ============================================================
function closeModal(id) {
    document.getElementById(id).style.display = 'none';
}

function getCurrentClockString() {
    if (trackerState.mode === 'video') {
        const v = document.getElementById('tactical-video');
        return formatSeconds(v?.currentTime || 0);
    }
    return formatSeconds(trackerState.elapsedSeconds);
}

function formatSeconds(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function parseClockToSec(str) {
    if (!str || typeof str !== 'string' || !str.includes(':')) return 0;
    const [m, s] = str.split(':').map(Number);
    return (m || 0) * 60 + (s || 0);
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function showToast(msg) {
    const el = document.getElementById('tt-toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('show'), 2600);
}


// ============================================================
// CLIENT-SIDE AI PLAYER TRACKING & 4-POINT HOMOGRAPHY ENGINE
// ============================================================
const CALIBRATION_STORAGE_KEY = 'awim_court_calibrations';
const CALIBRATION_STEP_LABELS = [
    '1/4: Klik Sudut Atas Garis Gawang (Far Goal Corner)',
    '2/4: Klik Sudut Bawah Garis Gawang (Near Goal Corner)',
    '3/4: Klik Sudut Bawah Garis Tengah / Lawan (Near Midline/Opposite)',
    '4/4: Klik Sudut Atas Garis Tengah / Lawan (Far Midline/Opposite)'
];
const CALIBRATION_POINT_TAGS = ['1 Gawang Atas', '2 Gawang Bawah', '3 Tengah Bawah', '4 Tengah Atas'];

let cocoModel = null;
let yoloSession = null;
let activeAIEngine = 'NONE'; // 'YOLO' | 'COCO-SSD' | 'NONE'
let customOnnxModelBuffer = null;
let customOnnxModelName = '';
let yoloLetterboxCanvas = null;
let yoloLetterboxCtx = null;

// Browser-only YOLOv8n / YOLO11n ONNX Runtime Web configuration (with graceful COCO-SSD fallback)
const YOLO_MODEL_CONFIG = {
    candidatePaths: ['./models/yolov8n.onnx', './models/yolo11n.onnx'],
    inputSize: 416,
    confThreshold: 0.30,
    iouThreshold: 0.45,
    maxDetections: 26
};
const COCO_CONF_THRESHOLD = 0.28; // Lowered person confidence threshold so far-court players are reliably detected

let isModelLoading = false;
let autoTrackEnabled = false;
let autoFollowEnabled = true;
let calibrationMode = false;
let currentVideoName = 'default';

// Horizontal video -> Vertical tactical court orientation & scope:
// 'half_top':    video visible court -> top half (courtY 0.0..0.5, Gawang Atas)
// 'half_bottom': video visible court -> bottom half (courtY 0.5..1.0, Gawang Bawah)
// 'full':        video visible court -> full vertical court (courtY 0.0..1.0)
let calibrationScope = 'half_top';
let flipGoalOrientation = false; // In 'full' mode, false = left goal -> Top, true = left goal -> Bottom

let calibrationPoints = []; // [{ u, v }] manual 4-point calibration (0:FarLeft, 1:NearLeft, 2:NearRight, 3:FarRight)
let liveCourtEnabled = false;       // [🟢 Live AI Lapangan: ON/OFF]
let liveCourtPoints = [];           // [{ u, v }] auto-detected & locked/smoothed 4-point perspective trapezoid
let liveCourtLocked = false;        // Detect-Once & Lock flag: locks homography while camera is static
let liveCourtManualPinned = false;  // True after user manually drags a locked corner to fine-tune floor alignment
let hoveredCourtCornerIdx = null;   // 0..3 when pointer hovers over a draggable trapezoid corner handle
let draggingCourtCornerIdx = null;  // 0..3 while user is actively dragging a trapezoid corner handle
let suppressOverlayClickUntil = 0;  // Timestamp guard so releasing a corner drag never triggers a stray click
let courtAnchorBgSig = null;        // Downscaled arena perimeter luminance signature for camera-motion check
let lastLiveCourtDetectMs = 0;
let lastCameraMotionCheckMs = 0;
const LIVE_COURT_INTERVAL_MS = 500;
const CAMERA_MOTION_CHECK_MS = 1000; // Lightweight ~1s background shift check
const CAMERA_PAN_THRESHOLD = 16.0;   // Mean perimeter luminance shift indicating genuine camera pan/shake
const CAMERA_LOCK_THRESHOLD = 10.0;  // Re-lock threshold once camera stabilizes

let normHomographyMatrix = null;    // Video (u, v) -> Normalized 2D Court (nx, ny) in [0..1] x [0..1]
let invNormHomographyMatrix = null; // Normalized 2D Court (nx, ny) in [0..1] x [0..1] -> Video (u, v)
let homographyMatrix = null;        // Video (u, v) -> Vertical Court SVG (X: 10..290, Y: 10..550)
let invHomographyMatrix = null;     // Vertical Court SVG (X, Y) -> Video (u, v)

let offscreenCanvas = null;
let offscreenCtx = null;
let detectionTimer = null;
let isDetecting = false;
let animFrameId = null;

let nextTrackSeq = 1;
let activeTracks = []; // [{ trackId, bbox, smoothBbox, kf, footU, footV, rgb, hsv, suggestedTeam, isReferee, gkCreaseFrames, missedFrames }]
let trackBindings = {}; // { [trackId]: { team: 'A'|'B', nomor: '...', manual: bool, auto: bool, gkLock?: bool } }
let activeBindTrackId = null;

// Auto-assign + Handball domain + continuous court render state
const MIN_CONFIRM_HITS = 2;             // Fast 2-frame track confirmation at 15–20 FPS
const AUTO_RELEASE_MISSED_FRAMES = 10;  // 10-frame occlusion coasting window (~0.55s at ~18 FPS)
const MANUAL_DRAG_LOCK_MS = 4000;       // After manual drag, block auto-follow/auto-assign for this player
const COURT_LERP_PER_60FPS = 0.25;      // Smooth 60 FPS token glide factor
const HSV_REFEREE_THRESHOLD = 0.40;     // HSV Hue+Sat distance beyond which torso color is UNASSIGNED / REFEREE
const MAX_COURT_PLAYERS_PER_TEAM = 7;   // Strict 7v7 court cap per team
let currentOffenseTeam = null;          // 'A' | 'B' | null live tactical phase
let phaseVoteSide = null;
let phaseVoteStreak = 0;
let tokenTargets = {};      // { 'A_7': { x, y } } target court coords; tokens lerp toward these
let manualLockUntil = {};   // { 'A_7': perfMs } manual drag override lock
let lastCourtRenderTs = 0;
let lastAutoKeyframeTime = -10;
let lastDetectionTimestamp = 0;
let lastDetectionStartMs = 0;
let measuredFps = 0;
let hoveredTrackId = null;

function initAICalibrationAndOverlay() {
    offscreenCanvas = document.createElement('canvas');
    offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });

    const canvas = document.getElementById('ai-overlay-canvas');
    if (canvas) {
        canvas.addEventListener('click', handleCalibrationClick);
    }

    const wrap = document.getElementById('video-player-wrap');
    if (wrap && wrap.addEventListener) {
        // Capture-phase mousedown/touchstart for direct dragging of any of the 4 court trapezoid corners
        const onPointerDownCorner = (clientX, clientY, e) => {
            if (trackerState.mode !== 'video') return false;
            if (e.target && e.target.closest && e.target.closest('.tt-video-overlay-toolbar, .tt-calibration-banner')) return false;
            const cornerIdx = findCourtCornerAtClientPoint(clientX, clientY);
            if (cornerIdx < 0) return false;
            const targetQuad = getEditableCourtQuadArray();
            if (!targetQuad || targetQuad.length !== 4) return false;

            // Ensure canonical [0:TL, 1:BL, 2:BR, 3:TR] order before drag begins
            const canon = canonicalizeCalibrationQuad(targetQuad);
            const clickedPt = targetQuad[cornerIdx];
            let canonIdx = 0, bestD = Infinity;
            canon.forEach((cp, idx) => {
                const d = Math.hypot(cp.u - clickedPt.u, cp.v - clickedPt.v);
                if (d < bestD) { bestD = d; canonIdx = idx; }
            });
            for (let i = 0; i < 4; i++) targetQuad[i] = { u: canon[i].u, v: canon[i].v };

            draggingCourtCornerIdx = canonIdx;
            hoveredCourtCornerIdx = canonIdx;
            wrap.classList.add('court-corner-dragging');
            wrap.classList.remove('court-corner-hover');
            e.preventDefault();
            e.stopPropagation();
            renderAIOverlayCanvas();
            return true;
        };

        wrap.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            onPointerDownCorner(e.clientX, e.clientY, e);
        }, true);

        wrap.addEventListener('touchstart', (e) => {
            const t = e.touches?.[0];
            if (!t) return;
            onPointerDownCorner(t.clientX, t.clientY, e);
        }, { capture: true, passive: false });

        wrap.addEventListener('mousemove', (e) => {
            if (draggingCourtCornerIdx !== null) return;
            if (trackerState.mode !== 'video') return;

            // 1. Check hover on any of the 4 draggable trapezoid corners first
            const cIdx = findCourtCornerAtClientPoint(e.clientX, e.clientY);
            if (cIdx !== hoveredCourtCornerIdx) {
                hoveredCourtCornerIdx = cIdx >= 0 ? cIdx : null;
                wrap.classList.toggle('court-corner-hover', hoveredCourtCornerIdx !== null);
                renderAIOverlayCanvas();
            }
            if (hoveredCourtCornerIdx !== null) {
                if (hoveredTrackId !== null) {
                    hoveredTrackId = null;
                    wrap.classList.remove('ai-track-hover');
                }
                return;
            }

            // 2. Otherwise check hover on player foot-ring markers
            if (calibrationMode || !autoTrackEnabled) {
                if (hoveredTrackId !== null) {
                    hoveredTrackId = null;
                    wrap.classList.remove('ai-track-hover');
                }
                return;
            }
            const hit = findTrackAtClientPoint(e.clientX, e.clientY);
            const nextId = hit ? hit.trackId : null;
            if (nextId !== hoveredTrackId) {
                hoveredTrackId = nextId;
                wrap.classList.toggle('ai-track-hover', Boolean(hoveredTrackId));
                renderAIOverlayCanvas();
            }
        });

        wrap.addEventListener('mouseleave', () => {
            let dirty = false;
            if (hoveredTrackId !== null) {
                hoveredTrackId = null;
                wrap.classList.remove('ai-track-hover');
                dirty = true;
            }
            if (hoveredCourtCornerIdx !== null && draggingCourtCornerIdx === null) {
                hoveredCourtCornerIdx = null;
                wrap.classList.remove('court-corner-hover');
                dirty = true;
            }
            if (dirty) renderAIOverlayCanvas();
        });

        // Capture-phase click so clicking a foot-ring / stick opens bind modal instead of dropping a pin
        wrap.addEventListener('click', (e) => {
            if (performance.now() < suppressOverlayClickUntil) {
                e.stopPropagation();
                e.preventDefault();
                return;
            }
            if (calibrationMode || !autoTrackEnabled || trackerState.mode !== 'video') return;
            if (e.target && e.target.closest && e.target.closest('.tt-video-overlay-toolbar, .tt-calibration-banner')) return;
            const hit = findTrackAtClientPoint(e.clientX, e.clientY);
            if (!hit) return;
            e.stopPropagation();
            e.preventDefault();
            if (e.shiftKey && trackerState.selectedPlayer) {
                assignTrackToPlayer(hit.trackId, trackerState.selectedPlayer.team, trackerState.selectedPlayer.nomor);
            } else {
                openTrackBindModal(hit.trackId);
            }
        }, true);
    }

    // Window-level drag move & release so corner fine-tuning stays smooth even near video borders
    const onWindowDragMove = (clientX, clientY) => {
        if (draggingCourtCornerIdx === null) return;
        const targetQuad = getEditableCourtQuadArray();
        const wrapEl = document.getElementById('video-player-wrap');
        if (!targetQuad || targetQuad.length !== 4 || !wrapEl) return;
        const wRect = wrapEl.getBoundingClientRect();
        const { rx, ry, rw, rh } = getRenderedVideoRect();
        const u = Math.max(0.01, Math.min(0.99, (clientX - wRect.left - rx) / Math.max(1, rw)));
        const v = Math.max(0.04, Math.min(0.99, (clientY - wRect.top - ry) / Math.max(1, rh)));

        targetQuad[draggingCourtCornerIdx] = { u, v };
        // Preserve exact corner index order mid-drag while updating inverse-homography perspective lines live!
        rebuildHomographyMatrices(true);
        reprojectVisibleBoundTracks();
        renderAIOverlayCanvas();
    };

    const onWindowDragEnd = () => {
        if (draggingCourtCornerIdx === null) return;
        draggingCourtCornerIdx = null;
        suppressOverlayClickUntil = performance.now() + 220;
        const wrapEl = document.getElementById('video-player-wrap');
        if (wrapEl) wrapEl.classList.remove('court-corner-dragging');
        finalizeDraggedCourtTrapezoid();
    };

    window.addEventListener('mousemove', (e) => onWindowDragMove(e.clientX, e.clientY));
    window.addEventListener('touchmove', (e) => {
        if (draggingCourtCornerIdx === null) return;
        const t = e.touches?.[0];
        if (t) {
            e.preventDefault();
            onWindowDragMove(t.clientX, t.clientY);
        }
    }, { passive: false });
    window.addEventListener('mouseup', onWindowDragEnd);
    window.addEventListener('touchend', onWindowDragEnd);

    window.addEventListener('resize', () => {
        renderAIOverlayCanvas();
    });
    loadSavedCalibration();
}

function getEditableCourtQuadArray() {
    if (calibrationMode) {
        return calibrationPoints.length === 4 ? calibrationPoints : null;
    }
    if (liveCourtEnabled && liveCourtPoints.length === 4) {
        return liveCourtPoints;
    }
    if (calibrationPoints.length === 4 && (autoTrackEnabled || liveCourtEnabled)) {
        return calibrationPoints;
    }
    return null;
}

function findCourtCornerAtClientPoint(clientX, clientY) {
    const quad = getEditableCourtQuadArray();
    const wrap = document.getElementById('video-player-wrap');
    if (!quad || quad.length !== 4 || !wrap) return -1;
    const wRect = wrap.getBoundingClientRect();
    const px = clientX - wRect.left;
    const py = clientY - wRect.top;
    const { rx, ry, rw, rh } = getRenderedVideoRect();

    let bestIdx = -1;
    let bestDist = 19; // 19px grab radius around each corner handle
    quad.forEach((pt, idx) => {
        const cx = rx + pt.u * rw;
        const cy = ry + pt.v * rh;
        const d = Math.hypot(px - cx, py - cy);
        if (d < bestDist) {
            bestDist = d;
            bestIdx = idx;
        }
    });
    return bestIdx;
}

function reprojectVisibleBoundTracks() {
    let anyUpdated = false;
    activeTracks.forEach(tr => {
        const bound = trackBindings[tr.trackId];
        if (!bound || tr.missedFrames > 2) return;
        const pt = getTrackFootCourtPoint(tr, true);
        if (!pt) return;
        const key = playerKey(bound.team, bound.nomor);
        if (isPlayerManuallyLocked(key)) return;
        tokenTargets[key] = { x: pt.x, y: pt.y };
        if (trackerState.tokenPositions[key]) {
            trackerState.tokenPositions[key].x = pt.x;
            trackerState.tokenPositions[key].y = pt.y;
            updateCourtTokenTransform(key, pt.x, pt.y);
            anyUpdated = true;
        }
    });
    if (anyUpdated) renderCourtPaths();
}

function finalizeDraggedCourtTrapezoid() {
    const targetQuad = getEditableCourtQuadArray();
    if (!targetQuad || targetQuad.length !== 4) return;
    const canon = canonicalizeCalibrationQuad(targetQuad);
    for (let i = 0; i < 4; i++) targetQuad[i] = { u: canon[i].u, v: canon[i].v };

    if (liveCourtEnabled && targetQuad === liveCourtPoints) {
        // Re-lock immediately after user fine-tunes any corner!
        liveCourtLocked = true;
        liveCourtManualPinned = true;
        // Refresh background camera-motion signature on current video frame
        try {
            const video = document.getElementById('tactical-video');
            if (video && video.readyState >= 2 && offscreenCanvas && offscreenCtx) {
                const tw = DETECTION_CANVAS_W;
                const th = Math.max(140, Math.round(tw * ((video.videoHeight || 270) / (video.videoWidth || 480))));
                if (offscreenCanvas.width !== tw) offscreenCanvas.width = tw;
                if (offscreenCanvas.height !== th) offscreenCanvas.height = th;
                offscreenCtx.drawImage(video, 0, 0, tw, th);
                const imgData = offscreenCtx.getImageData(0, 0, tw, th).data;
                courtAnchorBgSig = sampleArenaBackgroundSignature(imgData, tw, th);
            }
        } catch (e) { /* keep existing signature */ }
        // Persist fine-tuned trapezoid so it survives mode toggles & reloads
        calibrationPoints = liveCourtPoints.map(p => ({ u: p.u, v: p.v }));
        saveCalibrationToStorage();
        updateLiveCourtButtonUI();
    } else {
        saveCalibrationToStorage();
    }

    rebuildHomographyMatrices(false);
    reprojectVisibleBoundTracks();
    renderAIOverlayCanvas();
    showToast('📐 Trapesium lapangan disesuaikan & langsung dikunci 🔒');
}

function getCalibrationKey() {
    return `${trackerState.matchTitle}_${trackerState.teamA.name}_${trackerState.teamB.name}_${currentVideoName}`;
}

function isPrimaryGoalAtBottom() {
    return calibrationScope === 'half_bottom' || (calibrationScope === 'full' && flipGoalOrientation);
}

function polygonSignedArea2(pts) {
    if (!Array.isArray(pts) || pts.length < 3) return -1;
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        sum += (a.u * b.v - b.u * a.v);
    }
    return sum;
}

// Canonicalize any 4 clicked/detected court corners in horizontal video space into:
//   [0: Far-Left (TL), 1: Near-Left (BL), 2: Near-Right (BR), 3: Far-Right (TR)]
// Guarantees Left Edge (0->1) is ALWAYS the Left Goal side and Right Edge (3->2) is ALWAYS Midline/Opposite,
// preventing twisted/rotated homographies regardless of the order the 4 corners were clicked.
function canonicalizeCalibrationQuad(pts) {
    if (!Array.isArray(pts) || pts.length !== 4) return pts;
    for (let i = 0; i < 4; i++) {
        if (!pts[i] || !Number.isFinite(pts[i].u) || !Number.isFinite(pts[i].v)) return pts;
    }
    const byU = pts.map(p => ({ u: p.u, v: p.v })).sort((a, b) => (a.u - b.u) || (a.v - b.v));
    const leftPair = [byU[0], byU[1]].sort((a, b) => a.v - b.v);   // [Far-Left (smaller v), Near-Left (larger v)]
    const rightPair = [byU[2], byU[3]].sort((a, b) => a.v - b.v);  // [Far-Right (smaller v), Near-Right (larger v)]
    return [
        leftPair[0],  // 0: Sudut Atas Garis Gawang Kiri (Far-Left)
        leftPair[1],  // 1: Sudut Bawah Garis Gawang Kiri (Near-Left)
        rightPair[1], // 2: Sudut Bawah Garis Tengah / Lawan Kanan (Near-Right)
        rightPair[0]  // 3: Sudut Atas Garis Tengah / Lawan Kanan (Far-Right)
    ];
}

// Compute 90°-rotated destination corners on Vertical Full Court (X: 10..290, Y: 10..550)
// Input srcPts is canonicalized [0: Far-Left, 1: Near-Left, 2: Near-Right, 3: Far-Right]:
//   - Left Edge of video (0, 1) -> Active Goal Line (Top Goal Y=10 when Gawang: ATAS, Bottom Goal Y=550 when Gawang: BAWAH)
//   - Right Edge of video (3, 2) -> Center Line Y=280 (half-court) or Opposite Goal (full-court)
// Compute 90°-rotated destination corners in normalized 2D court space (nx, ny) in [0..1] x [0..1]
//   nx: 0.0 (Left Sideline X=10) .. 1.0 (Right Sideline X=290)
//   ny: 0.0 (Top Goal Y=10) .. 0.5 (Center Line Y=280) .. 1.0 (Bottom Goal Y=550)
function getCalibrationDstNormCorners() {
    const atBottom = isPrimaryGoalAtBottom();
    let nyLeftGoal, nyRightOpp;
    if (calibrationScope === 'half_top') {
        nyLeftGoal = 0.0;
        nyRightOpp = 0.5;
    } else if (calibrationScope === 'half_bottom') {
        nyLeftGoal = 1.0;
        nyRightOpp = 0.5;
    } else {
        nyLeftGoal = atBottom ? 1.0 : 0.0;
        nyRightOpp = atBottom ? 0.0 : 1.0;
    }
    const nxFar  = atBottom ? 0.0 : 1.0;
    const nxNear = atBottom ? 1.0 : 0.0;

    return [
        { x: nxFar,  y: nyLeftGoal }, // 0: Far-Left Goal Corner
        { x: nxNear, y: nyLeftGoal }, // 1: Near-Left Goal Corner
        { x: nxNear, y: nyRightOpp }, // 2: Near-Right Midline / Opposite Corner
        { x: nxFar,  y: nyRightOpp }  // 3: Far-Right Midline / Opposite Corner
    ];
}

function getCalibrationDstCorners(srcPts) {
    return getCalibrationDstNormCorners().map(p => ({
        x: 10 + p.x * 280,
        y: 10 + p.y * 540
    }));
}

// Active 4-point court polygon: Manual calibration overrides when calibrating or when Live AI Court is OFF;
// Live AI Court polygon drives perspective mapping dynamically when Live AI Lapangan is ON.
function getActiveCourtPolygon() {
    if (calibrationMode) return calibrationPoints;
    if (liveCourtEnabled && Array.isArray(liveCourtPoints) && liveCourtPoints.length === 4) {
        return liveCourtPoints;
    }
    if (Array.isArray(calibrationPoints) && calibrationPoints.length === 4) {
        return calibrationPoints;
    }
    return [];
}

function isValidQuad(pts) {
    if (!Array.isArray(pts) || pts.length !== 4) return false;
    for (let i = 0; i < 4; i++) {
        if (!pts[i] || !Number.isFinite(pts[i].u) || !Number.isFinite(pts[i].v)) return false;
    }
    return Math.abs(polygonSignedArea2(pts)) > 0.010;
}

// Exact analytic 3x3 cofactor/adjugate inverse of homography H (Normalized Court [0..1]^2 -> Video [0..1]^2)
function invertHomography3x3(H) {
    if (!Array.isArray(H) || H.length !== 9) return null;
    const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
    const i0 =  (h4 * h8 - h5 * h7);
    const i1 = -(h1 * h8 - h2 * h7);
    const i2 =  (h1 * h5 - h2 * h4);
    const i3 = -(h3 * h8 - h5 * h6);
    const i4 =  (h0 * h8 - h2 * h6);
    const i5 = -(h0 * h5 - h2 * h3);
    const i6 =  (h3 * h7 - h4 * h6);
    const i7 = -(h0 * h7 - h1 * h6);
    const i8 =  (h0 * h4 - h1 * h3);

    const det = h0 * i0 + h1 * i3 + h2 * i6;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-11) return null;

    const rawInv = [i0, i1, i2, i3, i4, i5, i6, i7, i8];
    // Normalize homogeneous scale so wInv(0.5, 0.5) === +1.0 across the court plane
    const wMid = rawInv[6] * 0.5 + rawInv[7] * 0.5 + rawInv[8];
    const scale = Math.abs(wMid) > 1e-9 ? (1 / wMid) : (1 / det);
    const inv = rawInv.map(v => v * scale);
    return inv.every(Number.isFinite) ? inv : null;
}

function rebuildHomographyMatrices(preserveOrder = false) {
    const rawPts = getActiveCourtPolygon();
    const activePts = (Array.isArray(rawPts) && rawPts.length === 4 && !preserveOrder)
        ? canonicalizeCalibrationQuad(rawPts)
        : rawPts;
    if (isValidQuad(activePts)) {
        const dstNorm = getCalibrationDstNormCorners();
        const rawNormH = computeHomography(activePts, dstNorm);
        if (rawNormH) {
            // Normalize H by w at the floor centroid so w > 0 across the entire court floor
            // even on low-angle gym cameras whose horizon vanishing point lies inside the video frame!
            const cu = (activePts[0].u + activePts[1].u + activePts[2].u + activePts[3].u) * 0.25;
            const cv = (activePts[0].v + activePts[1].v + activePts[2].v + activePts[3].v) * 0.25;
            const wCentroid = rawNormH[6] * cu + rawNormH[7] * cv + rawNormH[8];
            const hScale = Math.abs(wCentroid) > 1e-8 ? (1 / wCentroid) : 1;
            normHomographyMatrix = rawNormH.map(val => val * hScale);
            invNormHomographyMatrix = invertHomography3x3(normHomographyMatrix);

            // Keep SVG-scaled homography matrices synchronized for compatibility
            const [n0, n1, n2, n3, n4, n5, n6, n7, n8] = normHomographyMatrix;
            homographyMatrix = [
                280 * n0 + 10 * n6, 280 * n1 + 10 * n7, 280 * n2 + 10 * n8,
                540 * n3 + 10 * n6, 540 * n4 + 10 * n7, 540 * n5 + 10 * n8,
                n6, n7, n8
            ];
            invHomographyMatrix = invNormHomographyMatrix;
            return;
        }
    }
    normHomographyMatrix = null;
    invNormHomographyMatrix = null;
    homographyMatrix = null;
    invHomographyMatrix = null;
}

function updateGoalOrientationUI() {
    const scopeSel = document.getElementById('calibration-scope-select');
    if (scopeSel && scopeSel.value !== calibrationScope) {
        scopeSel.value = calibrationScope;
    }
    const flipBtn = document.getElementById('btn-flip-goal');
    if (flipBtn) {
        const atBottom = isPrimaryGoalAtBottom();
        flipBtn.classList.toggle('flipped', atBottom);
        flipBtn.textContent = atBottom ? '🔄 Gawang: BAWAH ⬇' : '🔄 Gawang: ATAS ⬆';
    }
}

function reflectActiveTokensVertically() {
    Object.keys(trackerState.tokenPositions).forEach(key => {
        const pos = trackerState.tokenPositions[key];
        if (!pos) return;
        pos.x = Math.max(18, Math.min(282, 300 - pos.x));
        pos.y = Math.max(18, Math.min(542, 560 - pos.y));
    });
    Object.keys(tokenTargets).forEach(key => {
        const t = tokenTargets[key];
        if (!t) return;
        t.x = Math.max(18, Math.min(282, 300 - t.x));
        t.y = Math.max(18, Math.min(542, 560 - t.y));
    });
    // Immediately re-project currently visible bound tracks to the new goal orientation
    activeTracks.forEach(tr => {
        const bound = trackBindings[tr.trackId];
        if (!bound || tr.missedFrames > 3) return;
        const pt = getTrackFootCourtPoint(tr, true);
        if (!pt) return;
        const key = playerKey(bound.team, bound.nomor);
        if (trackerState.tokenPositions[key]) {
            trackerState.tokenPositions[key].x = pt.x;
            trackerState.tokenPositions[key].y = pt.y;
        }
        tokenTargets[key] = { x: pt.x, y: pt.y };
    });
}

function setCalibrationScope(nextScope) {
    if (!['half_top', 'half_bottom', 'full'].includes(nextScope)) return;
    const prevBottom = isPrimaryGoalAtBottom();
    calibrationScope = nextScope;
    const nowBottom = isPrimaryGoalAtBottom();

    rebuildHomographyMatrices();
    saveCalibrationToStorage();
    updateGoalOrientationUI();
    if (prevBottom !== nowBottom) {
        reflectActiveTokensVertically();
    }
    renderNavbar();
    renderCourtTokens();
    renderAIOverlayCanvas();

    const labels = {
        half_top: 'Setengah Lapangan (Gawang Atas)',
        half_bottom: 'Setengah Lapangan (Gawang Bawah)',
        full: 'Full Court'
    };
    showToast(`📐 Mode Kalibrasi: ${labels[nextScope]}`);
}

function flipCourtGoalOrientation() {
    const prevBottom = isPrimaryGoalAtBottom();
    if (calibrationScope === 'half_top') {
        calibrationScope = 'half_bottom';
    } else if (calibrationScope === 'half_bottom') {
        calibrationScope = 'half_top';
    } else {
        flipGoalOrientation = !flipGoalOrientation;
    }
    const nowBottom = isPrimaryGoalAtBottom();

    rebuildHomographyMatrices();
    saveCalibrationToStorage();
    updateGoalOrientationUI();
    if (prevBottom !== nowBottom) {
        reflectActiveTokensVertically();
    }
    renderNavbar();
    renderCourtTokens();
    renderAIOverlayCanvas();

    showToast(nowBottom
        ? '🔄 Arah dibalik: Gawang kiri video ➔ GAWANG BAWAH'
        : '🔄 Arah dibalik: Gawang kiri video ➔ GAWANG ATAS');
}

function loadSavedCalibration() {
    try {
        const all = JSON.parse(localStorage.getItem(CALIBRATION_STORAGE_KEY) || '{}');
        const entry = all[getCalibrationKey()];
        if (entry && entry.v2 && Array.isArray(entry.points)) {
            calibrationScope = ['half_top', 'half_bottom', 'full'].includes(entry.scope) ? entry.scope : 'half_top';
            flipGoalOrientation = Boolean(entry.flipGoal);
            calibrationPoints = entry.points.length === 4 ? canonicalizeCalibrationQuad(entry.points) : [];
        } else {
            calibrationPoints = [];
        }
    } catch (e) {
        calibrationPoints = [];
    }
    rebuildHomographyMatrices();
    updateGoalOrientationUI();
    renderCalibrationCanvas();
}

function saveCalibrationToStorage() {
    try {
        const all = JSON.parse(localStorage.getItem(CALIBRATION_STORAGE_KEY) || '{}');
        all[getCalibrationKey()] = {
            v2: true,
            scope: calibrationScope,
            flipGoal: flipGoalOrientation,
            points: calibrationPoints
        };
        localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(all));
    } catch (e) {
        console.warn('Gagal simpan kalibrasi:', e);
    }
}

// Compute actual rendered video rectangle inside #video-player-wrap (object-fit: contain)
function getRenderedVideoRect() {
    const wrap = document.getElementById('video-player-wrap');
    const video = document.getElementById('tactical-video');
    const cw = wrap?.clientWidth || 1;
    const ch = wrap?.clientHeight || 1;
    const vw = video?.videoWidth || cw;
    const vh = video?.videoHeight || ch;

    const containerRatio = cw / ch;
    const videoRatio = vw / vh;
    let rw, rh, rx, ry;
    if (videoRatio > containerRatio) {
        rw = cw;
        rh = cw / videoRatio;
        rx = 0;
        ry = (ch - rh) / 2;
    } else {
        rh = ch;
        rw = ch * videoRatio;
        rx = (cw - rw) / 2;
        ry = 0;
    }
    return { rx, ry, rw, rh, cw, ch };
}

function toggleCalibrationMode() {
    if (trackerState.mode !== 'video') {
        showToast('Import video terlebih dahulu untuk kalibrasi 4 titik');
        return;
    }
    calibrationMode = !calibrationMode;
    // Manual calibration acts as an instant override over Live AI Court
    if (calibrationMode && liveCourtEnabled) {
        liveCourtEnabled = false;
        const lcBtn = document.getElementById('btn-live-court');
        if (lcBtn) {
            lcBtn.classList.remove('active');
            lcBtn.textContent = '🟢 Live AI Lapangan: OFF';
        }
    }

    const btn = document.getElementById('btn-calibrate');
    const canvas = document.getElementById('ai-overlay-canvas');
    const banner = document.getElementById('calibration-banner');

    btn.classList.toggle('active', calibrationMode);
    canvas.classList.toggle('calibrating', calibrationMode);
    banner.style.display = calibrationMode ? 'flex' : 'none';

    rebuildHomographyMatrices();
    updateGoalOrientationUI();
    if (calibrationMode && calibrationPoints.length === 4) {
        document.getElementById('calibration-step-text').textContent = '✅ 4 Titik Aktif — cek garis 6m/9m atau klik Reset untuk ulang';
    } else if (calibrationMode) {
        updateCalibrationBannerText();
    }
    renderCalibrationCanvas();
}

// ============================================================
// SMART COURT CALIBRATION (DETECT-ONCE & CAMERA-MOTION LOCK)
// ============================================================
function updateLiveCourtButtonUI() {
    const btn = document.getElementById('btn-live-court');
    if (!btn) return;
    btn.classList.toggle('active', liveCourtEnabled);
    if (!liveCourtEnabled) {
        btn.textContent = '🟢 Live AI Lapangan: OFF';
    } else if (liveCourtLocked && liveCourtPoints.length === 4) {
        btn.textContent = '🟢 AI Lapangan: LOCKED 🔒';
    } else {
        btn.textContent = '🟢 AI Lapangan: DETECTING...';
    }
}

function toggleLiveCourtTracking() {
    if (trackerState.mode !== 'video') {
        showToast('Import video (.MP4) terlebih dahulu untuk Live AI Lapangan');
        return;
    }
    liveCourtEnabled = !liveCourtEnabled;

    if (liveCourtEnabled) {
        if (calibrationMode) {
            calibrationMode = false;
            document.getElementById('btn-calibrate')?.classList.remove('active');
            document.getElementById('ai-overlay-canvas')?.classList.remove('calibrating');
            const banner = document.getElementById('calibration-banner');
            if (banner) banner.style.display = 'none';
        }
        liveCourtLocked = false;
        liveCourtManualPinned = false;
        courtAnchorBgSig = null;
        runLiveCourtDetectionFromVideo(true);
        updateLiveCourtButtonUI();
        startTrackingLoop();
        showToast(liveCourtLocked
            ? '🟢 Trapesium lantai terdeteksi & DIKUNCI (geser 4 sudut untuk fine-tune)'
            : '🟢 Live AI Lapangan aktif: Mendeteksi trapesium lantai...');
    } else {
        liveCourtLocked = false;
        liveCourtManualPinned = false;
        courtAnchorBgSig = null;
        updateLiveCourtButtonUI();
        if (!autoTrackEnabled) stopTrackingLoop();
        rebuildHomographyMatrices();
        renderAIOverlayCanvas();
        showToast('Live AI Lapangan dinonaktifkan');
    }
}

// Sample static arena perimeter/stands background (outside active player floor) for camera-motion check
function sampleArenaBackgroundSignature(imgData, w, h) {
    if (!imgData || w < 64 || h < 64) return null;
    const sig = [];
    // Top arena stands / banners band (y: 2%..18%) + far left/right perimeter strips where players rarely occlude all cells
    const cols = 16;
    const rowsTop = 4;
    for (let r = 0; r < rowsTop; r++) {
        const py = Math.min(h - 1, Math.max(0, Math.floor((0.03 + 0.04 * r) * h)));
        for (let c = 0; c < cols; c++) {
            const px = Math.min(w - 1, Math.max(0, Math.floor(((c + 0.5) / cols) * w)));
            const idx = (py * w + px) * 4;
            sig.push(0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2]);
        }
    }
    // Bottom & side perimeter anchor points
    for (let c = 0; c < cols; c++) {
        const px = Math.min(w - 1, Math.max(0, Math.floor(((c + 0.5) / cols) * w)));
        const py = Math.min(h - 1, Math.floor(h * 0.95));
        const idx = (py * w + px) * 4;
        sig.push(0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2]);
    }
    return sig;
}

// Robust trimmed-mean absolute luminance difference so 1-2 people walking near edge don't trigger false camera pan
function computeArenaCameraShift(sigA, sigB) {
    if (!Array.isArray(sigA) || !Array.isArray(sigB) || sigA.length !== sigB.length || !sigA.length) return 0;
    const diffs = [];
    for (let i = 0; i < sigA.length; i++) {
        const d = Math.abs(sigA[i] - sigB[i]);
        if (Number.isFinite(d)) diffs.push(d);
    }
    if (!diffs.length) return 0;
    diffs.sort((a, b) => a - b);
    // Trim top 15% outliers (local foreground motion) and average middle/lower 85% global background
    const keepN = Math.max(1, Math.floor(diffs.length * 0.85));
    let sum = 0;
    for (let i = 0; i < keepN; i++) sum += diffs[i];
    return sum / keepN;
}

function runLiveCourtDetectionFromVideo(forceRecalibrate = false) {
    try {
        const video = document.getElementById('tactical-video');
        if (!video || video.readyState < 2 || !offscreenCanvas || !offscreenCtx) return false;
        const targetW = DETECTION_CANVAS_W;
        const ratio = (video.videoHeight || 270) / (video.videoWidth || 480);
        const targetH = Math.max(140, Math.round(targetW * ratio));
        if (offscreenCanvas.width !== targetW) offscreenCanvas.width = targetW;
        if (offscreenCanvas.height !== targetH) offscreenCanvas.height = targetH;
        offscreenCtx.drawImage(video, 0, 0, targetW, targetH);
        const ok = updateLiveCourtFromOffscreen(offscreenCtx, targetW, targetH, forceRecalibrate);
        updateLiveCourtButtonUI();
        renderAIOverlayCanvas();
        return ok;
    } catch (err) {
        console.warn('[AWIM Live Court] Gagal membaca frame video:', err);
        return false;
    }
}

function medianOfSorted(arr) {
    if (!arr.length) return 0;
    const mid = arr.length >> 1;
    return (arr.length & 1) ? arr[mid] : (arr[mid - 1] + arr[mid]) * 0.5;
}

function updateLiveCourtFromOffscreen(ctx, w, h, forceRecalibrate = false) {
    if (!ctx || w < 64 || h < 64) return false;
    let imgData;
    try {
        imgData = ctx.getImageData(0, 0, w, h).data;
    } catch (e) {
        return false;
    }
    if (!imgData || imgData.length < w * h * 4) return false;

    const currentBgSig = sampleArenaBackgroundSignature(imgData, w, h);

    // Detect-Once & Lock guard: if homography is already locked and not forced, check ~1s camera motion!
    if (liveCourtLocked && !forceRecalibrate && liveCourtPoints.length === 4 && courtAnchorBgSig) {
        const camShift = computeArenaCameraShift(courtAnchorBgSig, currentBgSig);
        const panThresh = liveCourtManualPinned ? (CAMERA_PAN_THRESHOLD * 1.65) : CAMERA_PAN_THRESHOLD;
        if (camShift < panThresh) {
            // Static camera -> keep homography 100% locked (zero tactical map jitter & preserves user corner tweaks!)
            return true;
        }
        // Genuine camera pan / shake detected -> unlock for smooth recalibration!
        liveCourtLocked = false;
        liveCourtManualPinned = false;
        updateLiveCourtButtonUI();
    }

    // 1. Sample ONLY the LOWER playing floor seed region (v: 0.56..0.86) — strictly ignoring walls, ceiling & bleachers!
    const rs = [], gs = [], bs = [], hs = [], ss = [];
    const x0 = Math.floor(w * 0.25), x1 = Math.floor(w * 0.75);
    const y0 = Math.floor(h * 0.56), y1 = Math.floor(h * 0.86);
    for (let y = y0; y <= y1; y += 4) {
        for (let x = x0; x <= x1; x += 4) {
            const idx = (y * w + x) * 4;
            const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            if (lum < 22 || lum > 235) continue; // skip black letterbox borders & bright white paint lines
            rs.push(r); gs.push(g); bs.push(b);
            const hsv = rgbToHsv(r, g, b);
            hs.push(hsv.h); ss.push(hsv.s);
        }
    }
    if (rs.length < 20) return false;
    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    hs.sort((a, b) => a - b);
    ss.sort((a, b) => a - b);
    const floorR = medianOfSorted(rs);
    const floorG = medianOfSorted(gs);
    const floorB = medianOfSorted(bs);
    const floorH = medianOfSorted(hs);
    const floorS = medianOfSorted(ss);

    // Detect wooden / neutral indoor gym floor (warm wood hue 14°..56° or low-to-mid saturation < 0.45)
    // vs high-saturation synthetic blue/teal sports floor. On wooden gyms, walls & bleachers share warm tones,
    // so we restrict the far floor horizon strictly to the lower floor half (v >= 0.40)!
    const isWoodOrNeutralGym = (floorS < 0.45) || (floorH >= 14 && floorH <= 56);
    const minFarFloorV = isWoodOrNeutralGym ? 0.40 : 0.20;

    const dists = [];
    for (let y = y0; y <= y1; y += 5) {
        for (let x = x0; x <= x1; x += 5) {
            const idx = (y * w + x) * 4;
            dists.push(Math.hypot(imgData[idx] - floorR, imgData[idx + 1] - floorG, imgData[idx + 2] - floorB));
        }
    }
    dists.sort((a, b) => a - b);
    const mad = medianOfSorted(dists);
    const floorTol = isWoodOrNeutralGym
        ? Math.max(28, Math.min(54, mad * 2.0 + 18))
        : Math.max(36, Math.min(68, mad * 2.2 + 24));

    const lumAt = (px, py) => {
        const idx = (py * w + px) * 4;
        return 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
    };
    const isFloorAt = (px, py) => {
        const idx = (py * w + px) * 4;
        const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
        if (Math.hypot(r - floorR, g - floorG, b - floorB) > floorTol) return false;
        if (isWoodOrNeutralGym && floorS > 0.12) {
            const hsv = rgbToHsv(r, g, b);
            const dh = Math.min(Math.abs(hsv.h - floorH), 360 - Math.abs(hsv.h - floorH));
            if (dh > 26 || Math.abs(hsv.s - floorS) > 0.26) return false;
        }
        return true;
    };
    const isBrightLineAt = (px, py) => {
        const idx = (py * w + px) * 4;
        const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        return (0.299 * r + 0.587 * g + 0.114 * b) >= 178 && (mx - mn) <= 62;
    };

    // 2. BOTTOM-UP Floor Raycast from guaranteed lower floor (v = 0.70) UPWARD to minFarFloorV:
    //    Stops immediately at the wall/bleacher baseboard or far sideline instead of latching onto upper walls!
    const numStrips = 18;
    const topPts = [], botPts = [];
    const pySeed = Math.floor(h * 0.70);
    const scanYMin = Math.floor(h * minFarFloorV);
    const scanYMax = Math.floor(h * 0.96);

    for (let s = 0; s < numStrips; s++) {
        const u = 0.08 + (0.84 * (s + 0.5)) / numStrips;
        const px = Math.min(w - 3, Math.max(2, Math.round(u * w)));

        // March UPWARD from lower floor seed toward far sideline / wall base
        let farY = pySeed;
        let nonFloorStreak = 0;
        for (let py = pySeed; py >= scanYMin + 4; py -= 2) {
            const floorHere = isFloorAt(px, py) || isBrightLineAt(px, py);
            if (!floorHere) {
                nonFloorStreak++;
                if (nonFloorStreak >= 2) break;
            } else {
                nonFloorStreak = 0;
                // Check for horizontal wall-baseboard / bleacher-step discontinuity right above py
                const gradJump = Math.abs(lumAt(px, py - 3) - lumAt(px, Math.min(h - 2, py + 3)));
                if (gradJump > 26 && !isFloorAt(px, py - 4) && !isFloorAt(px, py - 7)) {
                    farY = py;
                    break;
                }
                farY = py;
            }
        }

        // March DOWNWARD from lower floor seed toward near sideline / bottom of frame
        let nearY = pySeed;
        nonFloorStreak = 0;
        for (let py = pySeed; py <= scanYMax - 3; py += 2) {
            const floorHere = isFloorAt(px, py) || isBrightLineAt(px, py);
            if (!floorHere) {
                nonFloorStreak++;
                if (nonFloorStreak >= 2) break;
            } else {
                nonFloorStreak = 0;
                nearY = py + 2;
            }
        }

        if (nearY > farY && (nearY - farY) >= h * 0.18) {
            // Snap within ±5px to painted white far/near sidelines if visible
            for (let dy = 5; dy >= -4; dy--) {
                const ty = Math.max(scanYMin, Math.min(h - 3, farY + dy));
                if (isBrightLineAt(px, ty) && !isFloorAt(px, Math.max(1, ty - 5))) { farY = ty; break; }
            }
            for (let dy = -5; dy <= 4; dy++) {
                const by = Math.max(2, Math.min(h - 2, nearY + dy));
                if (isBrightLineAt(px, by)) { nearY = by; break; }
            }
            topPts.push({ u, v: Math.max(minFarFloorV, farY / h) });
            botPts.push({ u, v: Math.min(0.96, nearY / h) });
        }
    }
    if (topPts.length < 5) return false;

    const fitLineUV = (pts, minV, maxV, maxSlope = 0.12) => {
        const mid = pts.length >> 1;
        const leftV = medianOfSorted(pts.slice(0, mid).map(p => p.v).sort((a, b) => a - b));
        const rightV = medianOfSorted(pts.slice(mid).map(p => p.v).sort((a, b) => a - b));
        const leftU = pts[mid >> 1].u;
        const rightU = pts[mid + ((pts.length - mid) >> 1)].u;
        const rawSlope = (rightU > leftU) ? (rightV - leftV) / (rightU - leftU) : 0;
        const slope = Math.max(-maxSlope, Math.min(maxSlope, rawSlope));
        const vCenter = Math.max(minV, Math.min(maxV, (leftV + rightV) * 0.5));
        const uCenter = (leftU + rightU) * 0.5;
        const v0 = vCenter - slope * uCenter;
        return u => Math.max(minV, Math.min(maxV, v0 + slope * u));
    };

    const vFarFn = fitLineUV(topPts, minFarFloorV, 0.68, 0.12);
    const vFarMid = vFarFn(0.5);
    const vNearFn = fitLineUV(botPts, Math.max(vFarMid + 0.22, 0.78), 0.96, 0.10);
    const vNearMid = vNearFn(0.5);

    // 3. Scan horizontal chords across floor depth & fit a TRUE 4-CORNER PERSPECTIVE TRAPEZOID
    //    (narrower top edge along far sideline, wider bottom edge near camera!)
    const leftUs = [], rightUs = [];
    const numChords = 10;
    for (let c = 0; c < numChords; c++) {
        const t = 0.08 + (0.84 * c) / (numChords - 1); // 0 = far sideline, 1 = near sideline
        const vMid = vFarMid * (1 - t) + vNearMid * t;
        const py = Math.max(2, Math.min(h - 3, Math.round(vMid * h)));

        // Left floor/line edge scan (prefer painted goal/endline inside u: 0.03..0.42 if present, else floor boundary)
        let uL = 0.03;
        let foundFloorL = false;
        for (let px = Math.floor(w * 0.02); px <= Math.floor(w * 0.44); px += 2) {
            if (!foundFloorL && isFloorAt(px, py) && isFloorAt(Math.min(w - 1, px + 3), py)) {
                uL = px / w;
                foundFloorL = true;
            }
            if (foundFloorL && px <= Math.floor(w * 0.34) && isBrightLineAt(px, py) && isFloorAt(Math.min(w - 1, px + 5), py)) {
                uL = px / w;
                break;
            }
            if (foundFloorL && px > Math.floor((uL + 0.04) * w)) break;
        }

        // Right floor/line edge scan
        let uR = 0.97;
        let foundFloorR = false;
        for (let px = Math.floor(w * 0.98); px >= Math.floor(w * 0.56); px -= 2) {
            if (!foundFloorR && isFloorAt(px, py) && isFloorAt(Math.max(0, px - 3), py)) {
                uR = px / w;
                foundFloorR = true;
            }
            if (foundFloorR && px >= Math.floor(w * 0.66) && isBrightLineAt(px, py) && isFloorAt(Math.max(0, px - 5), py)) {
                uR = px / w;
                break;
            }
            if (foundFloorR && px < Math.floor((uR - 0.04) * w)) break;
        }
        leftUs.push({ t, u: uL });
        rightUs.push({ t, u: uR });
    }

    const halfC = numChords >> 1;
    let uFarLeft   = medianOfSorted(leftUs.slice(0, halfC).map(p => p.u).sort((a, b) => a - b));
    let uNearLeft  = medianOfSorted(leftUs.slice(halfC).map(p => p.u).sort((a, b) => a - b));
    let uFarRight  = medianOfSorted(rightUs.slice(0, halfC).map(p => p.u).sort((a, b) => a - b));
    let uNearRight = medianOfSorted(rightUs.slice(halfC).map(p => p.u).sort((a, b) => a - b));

    // Enforce perspective trapezoid geometry:
    // Low-angle sideline cameras compress floorSpan = (vNearMid - vFarMid) and require strong keystone taper
    // (narrower top edge at far sideline, wider bottom edge near camera — NEVER a flat rectangle!)
    uNearLeft  = Math.max(0.02, Math.min(0.18, uNearLeft));
    uNearRight = Math.min(0.98, Math.max(0.82, uNearRight));

    const floorSpan = Math.max(0.18, vNearMid - vFarMid);
    const minSideTaper = isWoodOrNeutralGym
        ? Math.max(0.13, Math.min(0.22, 0.27 - floorSpan * 0.25))
        : Math.max(0.07, Math.min(0.18, 0.23 - floorSpan * 0.24));

    if (uFarLeft < uNearLeft + minSideTaper) {
        uFarLeft = Math.min(0.36, uNearLeft + minSideTaper);
    }
    if (uFarRight > uNearRight - minSideTaper) {
        uFarRight = Math.max(0.64, uNearRight - minSideTaper);
    }

    // Ensure healthy non-degenerate top/bottom trapezoid widths
    if (uFarRight - uFarLeft < 0.32) { uFarLeft = 0.22; uFarRight = 0.78; }
    if (uNearRight - uNearLeft < Math.max(0.50, (uFarRight - uFarLeft) + 0.14)) {
        uNearLeft = Math.max(0.02, uFarLeft - minSideTaper);
        uNearRight = Math.min(0.98, uFarRight + minSideTaper);
    }

    const rawQuad = canonicalizeCalibrationQuad([
        { u: uFarLeft,   v: vFarFn(uFarLeft)   }, // 0: Far-Left Goal Corner (narrower top edge)
        { u: uNearLeft,  v: vNearFn(uNearLeft) }, // 1: Near-Left Goal Corner (wider bottom edge)
        { u: uNearRight, v: vNearFn(uNearRight) }, // 2: Near-Right Midline/Opposite (wider bottom edge)
        { u: uFarRight,  v: vFarFn(uFarRight)  }  // 3: Far-Right Midline/Opposite (narrower top edge)
    ]);
    if (!isValidQuad(rawQuad)) return false;

    // 4. Detect-Once & Lock OR smooth EMA glide during active camera pan
    if (forceRecalibrate || liveCourtPoints.length !== 4) {
        liveCourtPoints = rawQuad;
        liveCourtLocked = true;
        courtAnchorBgSig = currentBgSig;
    } else {
        const sAlpha = 0.35;
        liveCourtPoints = liveCourtPoints.map((prev, i) => ({
            u: prev.u + (rawQuad[i].u - prev.u) * sAlpha,
            v: prev.v + (rawQuad[i].v - prev.v) * sAlpha
        }));
        // Re-lock once camera settles around the new view
        const settleShift = courtAnchorBgSig ? computeArenaCameraShift(courtAnchorBgSig, currentBgSig) : 999;
        courtAnchorBgSig = currentBgSig;
        if (settleShift <= CAMERA_LOCK_THRESHOLD) {
            liveCourtLocked = true;
        }
    }

    updateLiveCourtButtonUI();
    rebuildHomographyMatrices();
    return true;
}

function resetCalibration() {
    calibrationPoints = [];
    rebuildHomographyMatrices();
    saveCalibrationToStorage();
    updateCalibrationBannerText();
    renderCalibrationCanvas();
    showToast('Kalibrasi 4 titik direset');
}

function updateCalibrationBannerText() {
    const idx = Math.min(3, calibrationPoints.length);
    const el = document.getElementById('calibration-step-text');
    if (calibrationPoints.length >= 4) {
        el.textContent = '✅ 4 Titik Terkalibrasi! Klik Selesai';
    } else {
        el.textContent = CALIBRATION_STEP_LABELS[idx];
    }
}

function handleCalibrationClick(e) {
    if (!calibrationMode || performance.now() < suppressOverlayClickUntil) return;
    if (calibrationPoints.length >= 4) {
        showToast('4 titik sudah aktif — geser langsung titik sudut untuk fine-tune atau klik Reset.');
        return;
    }
    const canvas = document.getElementById('ai-overlay-canvas');
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;
    const { rx, ry, rw, rh } = getRenderedVideoRect();

    const u = Math.max(0, Math.min(1, (clickX - rx) / rw));
    const v = Math.max(0, Math.min(1, (clickY - ry) / rh));
    calibrationPoints.push({ u, v });

    if (calibrationPoints.length === 4) {
        calibrationPoints = canonicalizeCalibrationQuad(calibrationPoints);
        rebuildHomographyMatrices();
        saveCalibrationToStorage();
        showToast('📐 Kalibrasi 4 titik tersimpan! Grid gawang kiri & garis 6m/9m aktif.');
    }
    updateCalibrationBannerText();
    renderCalibrationCanvas();
}

function renderCalibrationCanvas() {
    renderAIOverlayCanvas();
}

// Single source of truth: bottom-center foot ground point (u, v) in normalized [0..1] video space
function getTrackFootUV(tr, useSmooth = true) {
    if (useSmooth && Number.isFinite(tr.smoothFootU) && Number.isFinite(tr.smoothFootV)) {
        return { u: tr.smoothFootU, v: tr.smoothFootV };
    }
    if (!useSmooth && Number.isFinite(tr.footU) && Number.isFinite(tr.footV)) {
        return { u: tr.footU, v: tr.footV };
    }
    const b = (useSmooth && tr.smoothBbox) ? tr.smoothBbox : tr.bbox;
    if (!b) return { u: NaN, v: NaN };
    return { u: b.x + b.w / 2, v: b.y + b.h };
}

function getTrackStickMetrics(tr, rect) {
    const { rx, ry, rw, rh } = rect;
    const { u, v } = getTrackFootUV(tr, true);
    const b = tr.smoothBbox || tr.bbox || { w: 0.04, h: 0.12 };
    const fx = rx + u * rw;
    const fy = ry + v * rh;
    const radX = Math.max(10, Math.min(22, b.w * rw * 0.44));
    const radY = Math.max(4.5, radX * 0.42);
    const stemLen = Math.max(15, Math.min(32, b.h * rh * 0.34));
    return { fx, fy, radX, radY, stemLen, badgeY: fy - stemLen - 8 };
}

function findTrackAtClientPoint(clientX, clientY) {
    const wrap = document.getElementById('video-player-wrap');
    if (!wrap || !autoTrackEnabled || trackerState.mode !== 'video') return null;
    const wRect = wrap.getBoundingClientRect();
    const px = clientX - wRect.left;
    const py = clientY - wRect.top;
    const vRect = getRenderedVideoRect();

    let best = null;
    let bestDist = 23; // hit radius in px around foot-ring & vertical pointer stick
    activeTracks.forEach(tr => {
        if (tr.missedFrames > 3 || (tr.hits || 0) < MIN_CONFIRM_HITS) return;
        const { fx, fy, radX, badgeY } = getTrackStickMetrics(tr, vRect);
        const clampedY = Math.max(badgeY - 6, Math.min(fy + 4, py));
        const dx = (px - fx) / Math.max(1, radX / 14);
        const dy = py - clampedY;
        const d = Math.hypot(dx, dy);
        if (d < bestDist) {
            bestDist = d;
            best = tr;
        }
    });
    return best;
}

// Project normalized 2D court coordinates (nx, ny) in [0..1] x [0..1] directly into video pixel space
// using the exact 3x3 inverse homography matrix (invNormHomographyMatrix).
function projectNormCourtToVideoPx(nx, ny, vRect) {
    if (!invNormHomographyMatrix || !Number.isFinite(nx) || !Number.isFinite(ny)) return null;
    const h = invNormHomographyMatrix;
    const w = h[6] * nx + h[7] * ny + h[8];
    if (!Number.isFinite(w) || Math.abs(w) < 1e-6) return null;
    const u = (h[0] * nx + h[1] * ny + h[2]) / w;
    const v = (h[3] * nx + h[4] * ny + h[5]) / w;
    if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
    return { x: vRect.rx + u * vRect.rw, y: vRect.ry + v * vRect.rh, u, v };
}

function projectCourtToVideoPx(courtX, courtY, vRect) {
    return projectNormCourtToVideoPx((courtX - 10) / 280, (courtY - 10) / 540, vRect);
}

// Build 6m / 9m handball goal arc in normalized 2D court space (nx, ny) in [0..1] x [0..1]
// (20m width -> nxPostL = 0.425, nxPostR = 0.575, rx = radiusMeters / 20, ry = (radiusMeters * 14) / 540)
function buildNormGoalArcPoints(isTopGoal, radiusMeters) {
    const nyBase = isTopGoal ? 0.0 : 1.0;
    const dir = isTopGoal ? 1 : -1;
    const rx = radiusMeters / 20;          // 0.30 for 6m, 0.45 for 9m
    const ry = (radiusMeters * 14) / 540;  // matches Vertical Full Court SVG geometry
    const nxPostL = 0.425;                 // (129 - 10) / 280
    const nxPostR = 0.575;                 // (171 - 10) / 280
    const pts = [];

    // Left arc wing around left goalpost (0.425, nyBase), clipped to left sideline nx >= 0.0
    const cosMinLeft = Math.max(-1, (0.0 - nxPostL) / rx);
    const thetaStart = Math.acos(cosMinLeft);
    const stepsArc = 20;
    for (let i = 0; i <= stepsArc; i++) {
        const th = thetaStart - (thetaStart - Math.PI / 2) * (i / stepsArc);
        pts.push({
            nx: Math.max(0, Math.min(1, nxPostL + rx * Math.cos(th))),
            ny: Math.max(0, Math.min(1, nyBase + dir * ry * Math.sin(th)))
        });
    }
    // Straight 3m segment parallel to goal mouth (0.425 .. 0.575)
    const stepsFlat = 8;
    for (let i = 1; i < stepsFlat; i++) {
        pts.push({
            nx: nxPostL + ((nxPostR - nxPostL) * i) / stepsFlat,
            ny: nyBase + dir * ry
        });
    }
    // Right arc wing around right goalpost (0.575, nyBase), clipped to right sideline nx <= 1.0
    const cosMaxRight = Math.min(1, (1.0 - nxPostR) / rx);
    const thetaEnd = Math.acos(cosMaxRight);
    for (let i = 0; i <= stepsArc; i++) {
        const th = Math.PI / 2 - (Math.PI / 2 - thetaEnd) * (i / stepsArc);
        pts.push({
            nx: Math.max(0, Math.min(1, nxPostR + rx * Math.cos(th))),
            ny: Math.max(0, Math.min(1, nyBase + dir * ry * Math.sin(th)))
        });
    }
    return pts;
}

// Subdivide & project a polyline from normalized 2D court space (nx, ny) in [0..1]^2 via inverse homography
function projectNormPolylineToPx(normPts, vRect, subdivideSteps = 1) {
    if (!Array.isArray(normPts) || normPts.length < 2) return [];
    const sampled = [];
    for (let i = 0; i < normPts.length; i++) {
        const a = normPts[i];
        sampled.push(a);
        if (subdivideSteps > 1 && i < normPts.length - 1) {
            const b = normPts[i + 1];
            for (let s = 1; s < subdivideSteps; s++) {
                const t = s / subdivideSteps;
                sampled.push({ nx: a.nx + (b.nx - a.nx) * t, ny: a.ny + (b.ny - a.ny) * t });
            }
        }
    }
    return sampled.map(p => projectNormCourtToVideoPx(p.nx, p.ny, vRect)).filter(Boolean);
}

function strokeProjectedNormPolyline(ctx, normPts, vRect, closePoly = false, subdivideSteps = 12) {
    const loopPts = (closePoly && normPts.length >= 3) ? [...normPts, normPts[0]] : normPts;
    const pxPts = projectNormPolylineToPx(loopPts, vRect, subdivideSteps);
    if (pxPts.length < 2) return null;
    ctx.beginPath();
    pxPts.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
    });
    if (closePoly) ctx.closePath();
    ctx.stroke();
    return pxPts;
}

function drawCalibratedGoalZone(ctx, isTopGoal, vRect, alphaMul) {
    const nyGoal = isTopGoal ? 0.0 : 1.0;
    const dir = isTopGoal ? 1 : -1;
    const accent = isTopGoal ? '#F59E0B' : '#14B8A6';

    // 1. 6m Goal Area Crease projected from normalized (0..1, 0..1) court space -> flat perspective floor ellipse
    const arc6m = buildNormGoalArcPoints(isTopGoal, 6);
    const poly6m = [{ nx: 0.125, ny: nyGoal }, ...arc6m, { nx: 0.875, ny: nyGoal }];
    const px6m = poly6m.map(p => projectNormCourtToVideoPx(p.nx, p.ny, vRect)).filter(Boolean);
    if (px6m.length >= 4) {
        ctx.save();
        ctx.beginPath();
        px6m.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.globalAlpha = 0.11 * alphaMul;
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = 0.62 * alphaMul;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.5;
    if (ctx.setLineDash) ctx.setLineDash([]);
    strokeProjectedNormPolyline(ctx, arc6m, vRect, false, 1);

    // 2. 7m Penalty Mark & 4m Goalkeeper Restraining Line in normalized [0..1]^2 space
    const ny7m = nyGoal + dir * (98 / 540);
    const ny4m = nyGoal + dir * (56 / 540);
    strokeProjectedNormPolyline(ctx, [{ nx: 0.47, ny: ny7m }, { nx: 0.53, ny: ny7m }], vRect, false, 4);
    strokeProjectedNormPolyline(ctx, [{ nx: 0.482, ny: ny4m }, { nx: 0.518, ny: ny4m }], vRect, false, 4);

    // 3. 9m Free-Throw Dashed Arc projected onto floor perspective
    ctx.globalAlpha = 0.48 * alphaMul;
    ctx.lineWidth = 1.3;
    if (ctx.setLineDash) ctx.setLineDash([6, 4]);
    const arc9m = buildNormGoalArcPoints(isTopGoal, 9);
    strokeProjectedNormPolyline(ctx, arc9m, vRect, false, 1);

    // 4. 3m Goal Mouth on Goal Line (nx: 0.425 .. 0.575)
    if (ctx.setLineDash) ctx.setLineDash([]);
    ctx.globalAlpha = 0.90 * alphaMul;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.6;
    strokeProjectedNormPolyline(ctx, [{ nx: 0.425, ny: nyGoal }, { nx: 0.575, ny: nyGoal }], vRect, false, 6);
    ctx.restore();
}

function drawCalibratedCourtGrid(ctx, vRect) {
    const { rx, ry, rw, rh } = vRect;
    const activePts = getActiveCourtPolygon();
    const isLivePoly = !calibrationMode && liveCourtEnabled && liveCourtPoints.length === 4;
    const ptsPx = activePts.map(p => ({ x: rx + p.u * rw, y: ry + p.v * rh }));
    const alphaMul = calibrationMode ? 1.25 : (isLivePoly ? 0.92 : 0.78);

    // If < 4 points clicked so far, draw in-progress polygon & numbered handles
    if (activePts.length < 4 || !invNormHomographyMatrix) {
        if (!ptsPx.length) return;
        ctx.save();
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 2.0;
        if (ctx.setLineDash) ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ptsPx.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.stroke();
        if (ctx.setLineDash) ctx.setLineDash([]);
        ptsPx.forEach((p, idx) => {
            ctx.fillStyle = '#F59E0B';
            ctx.beginPath();
            ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#0B1B2B';
            ctx.font = 'bold 10px Barlow, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(idx + 1), p.x, p.y);
        });
        ctx.restore();
        return;
    }

    // TRUE 3D PERSPECTIVE FLOOR TRAPEZOID OVERLAY:
    // Every court point is projected from normalized 2D court space (0..1, 0..1) via invNormHomographyMatrix!
    const nyMin = calibrationScope === 'half_bottom' ? 0.5 : 0.0;
    const nyMax = calibrationScope === 'half_top'    ? 0.5 : 1.0;

    const perimeterNorm = [
        { nx: 0.0, ny: nyMin },
        { nx: 1.0, ny: nyMin },
        { nx: 1.0, ny: nyMax },
        { nx: 0.0, ny: nyMax }
    ];

    // 1. Translucent perspective floor surface carpet (strictly inside floor trapezoid, never on walls/bleachers)
    const floorPolyPx = projectNormPolylineToPx([...perimeterNorm, perimeterNorm[0]], vRect, 12);
    if (floorPolyPx.length >= 4) {
        ctx.save();
        ctx.beginPath();
        floorPolyPx.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.globalAlpha = (isLivePoly ? 0.075 : 0.055) * alphaMul;
        ctx.fillStyle = isLivePoly ? '#22C55E' : '#38BDF8';
        ctx.fill();
        ctx.restore();
    }

    ctx.save();
    // 2. Perspective floor depth & lane grid lines (visibly foreshortened across the wooden gym floor!)
    ctx.globalAlpha = 0.17 * alphaMul;
    ctx.strokeStyle = isLivePoly ? '#86EFAC' : '#7DD3FC';
    ctx.lineWidth = 1.0;
    if (ctx.setLineDash) ctx.setLineDash([4, 5]);
    [0.25, 0.50, 0.75].forEach(nxLane => {
        strokeProjectedNormPolyline(ctx, [{ nx: nxLane, ny: nyMin }, { nx: nxLane, ny: nyMax }], vRect, false, 16);
    });
    const depthSteps = 4;
    for (let s = 1; s < depthSteps; s++) {
        const nyDepth = nyMin + ((nyMax - nyMin) * s) / depthSteps;
        if (Math.abs(nyDepth - 0.5) < 0.01) continue;
        strokeProjectedNormPolyline(ctx, [{ nx: 0.0, ny: nyDepth }, { nx: 1.0, ny: nyDepth }], vRect, false, 16);
    }

    // 3. Outer tilted trapezoid sidelines & endlines projected from normalized (0..1, 0..1) court space
    ctx.globalAlpha = (isLivePoly ? 0.65 : 0.48) * alphaMul;
    ctx.strokeStyle = isLivePoly ? '#22C55E' : '#38BDF8';
    ctx.lineWidth = isLivePoly ? 1.85 : 1.5;
    if (ctx.setLineDash) ctx.setLineDash(isLivePoly ? [8, 4] : []);
    strokeProjectedNormPolyline(ctx, perimeterNorm, vRect, true, 16);

    // 4. Center Line (ny = 0.5) & Perspective-Foreshortened Center Circle (2m radius -> rx=0.10, ry=0.05)
    if (ctx.setLineDash) ctx.setLineDash([]);
    ctx.globalAlpha = 0.46 * alphaMul;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.35;
    strokeProjectedNormPolyline(ctx, [{ nx: 0.0, ny: 0.5 }, { nx: 1.0, ny: 0.5 }], vRect, false, 16);

    const circleNormPts = [];
    for (let i = 0; i <= 32; i++) {
        const th = (Math.PI * 2 * i) / 32;
        const cny = 0.5 + (24 / 540) * Math.sin(th);
        if (cny >= nyMin - 0.002 && cny <= nyMax + 0.002) {
            circleNormPts.push({ nx: 0.5 + (24 / 280) * Math.cos(th), ny: cny });
        }
    }
    if (circleNormPts.length >= 2) {
        strokeProjectedNormPolyline(ctx, circleNormPts, vRect, calibrationScope === 'full', 1);
    }
    ctx.restore();

    // 5. Perspective 6m Goal Crease, 4m/7m Marks, 9m Dashed Arc & Goal Mouth for visible goal(s)
    if (calibrationScope === 'half_top' || calibrationScope === 'full') {
        drawCalibratedGoalZone(ctx, true, vRect, alphaMul);
    }
    if (calibrationScope === 'half_bottom' || calibrationScope === 'full') {
        drawCalibratedGoalZone(ctx, false, vRect, alphaMul);
    }

    // 6. Status badge + Interactive Draggable 4-Corner Handles (works in BOTH Live AI Court & Manual Calibration!)
    const canonActive = canonicalizeCalibrationQuad(activePts);
    const editableQuad = getEditableCourtQuadArray();
    const cornerPx = (editableQuad || canonActive).map(p => ({ x: rx + p.u * rw, y: ry + p.v * rh }));

    if (isLivePoly && cornerPx[0]) {
        ctx.save();
        if (ctx.setLineDash) ctx.setLineDash([]);
        ctx.globalAlpha = 0.90;
        ctx.fillStyle = 'rgba(11, 27, 43, 0.90)';
        const badgeTxt = draggingCourtCornerIdx !== null
            ? '🟡 MENYESUAIKAN TRAPESIUM...'
            : (liveCourtLocked
                ? (liveCourtManualPinned ? '🟢 AI COURT 🔒 PINNED (Geser Sudut)' : '🟢 AI COURT 🔒 LOCKED (Geser Sudut)')
                : '🟢 AI COURT (PANNING)');
        const bw = ctx.measureText ? Math.max(150, ctx.measureText(badgeTxt).width + 14) : 172;
        const bx = Math.max(6, Math.min(vRect.rx + rw - bw - 6, cornerPx[0].x));
        const by = Math.max(6, cornerPx[0].y - 20);
        ctx.fillRect(bx, by, bw, 15);
        ctx.fillStyle = draggingCourtCornerIdx !== null ? '#FDE047' : (liveCourtLocked ? '#86EFAC' : '#FDE047');
        ctx.font = '700 9.5px Barlow, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeTxt, bx + 6, by + 7.5);
        ctx.restore();
    }

    // Draw grabbable corner handles whenever the 4-corner trapezoid is editable/visible
    if (editableQuad && cornerPx.length === 4) {
        ctx.save();
        if (ctx.setLineDash) ctx.setLineDash([]);
        // Highlight Active Left Goal Line edge (Corner 0 -> Corner 1)
        ctx.globalAlpha = calibrationMode ? 0.95 : 0.72;
        ctx.strokeStyle = '#14B8A6';
        ctx.lineWidth = calibrationMode ? 2.5 : 2.0;
        ctx.beginPath();
        ctx.moveTo(cornerPx[0].x, cornerPx[0].y);
        ctx.lineTo(cornerPx[1].x, cornerPx[1].y);
        ctx.stroke();

        cornerPx.forEach((p, idx) => {
            const isDragging = draggingCourtCornerIdx === idx;
            const isHover = hoveredCourtCornerIdx === idx;
            const rad = isDragging ? 8.5 : (isHover ? 7.8 : (calibrationMode ? 7.0 : 5.8));

            ctx.globalAlpha = isDragging || isHover || calibrationMode ? 0.98 : 0.85;
            ctx.fillStyle = isDragging ? '#FFFFFF' : (idx < 2 ? '#14B8A6' : '#F59E0B');
            ctx.beginPath();
            ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
            ctx.fill();

            ctx.lineWidth = isDragging || isHover ? 2.0 : 1.2;
            ctx.strokeStyle = isDragging || isHover ? '#FDE047' : '#06121C';
            ctx.stroke();

            ctx.fillStyle = '#06121C';
            ctx.font = 'bold 9.5px Barlow, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(idx + 1), p.x, p.y + 0.5);

            if (calibrationMode || isDragging || isHover) {
                const tag = CALIBRATION_POINT_TAGS[idx] || '';
                if (tag) {
                    ctx.font = '600 9.5px Barlow, sans-serif';
                    const tw = ctx.measureText(tag).width + 8;
                    ctx.fillStyle = 'rgba(11, 27, 43, 0.90)';
                    ctx.fillRect(p.x - tw / 2, p.y + rad + 4, tw, 13);
                    ctx.fillStyle = '#F8FAFC';
                    ctx.fillText(tag, p.x, p.y + rad + 10.5);
                }
            }
        });
        ctx.restore();
    }
}

// Lightweight single-canvas renderer: 4-point court alignment grid + foot-ring & directional stick pointers
function renderAIOverlayCanvas() {
    const canvas = document.getElementById('ai-overlay-canvas');
    const wrap = document.getElementById('video-player-wrap');
    if (!canvas || !wrap) return;

    const cw = wrap.clientWidth || 640;
    const ch = wrap.clientHeight || 360;
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);

    const activeCourtPts = getActiveCourtPolygon();
    const showCalib = activeCourtPts.length > 0 && (calibrationMode || ((autoTrackEnabled || liveCourtEnabled) && trackerState.mode === 'video'));
    const showTracks = autoTrackEnabled && trackerState.mode === 'video';
    if (!showCalib && !showTracks) return;

    const vRect = getRenderedVideoRect();
    const { rw, rh } = vRect;

    // 1. Calibrated / Live-AI perspective court / 6m / 9m alignment grid overlay
    if (showCalib) {
        drawCalibratedCourtGrid(ctx, vRect);
    }

    if (!showTracks || !ctx.ellipse) return;

    // 2. Lightweight Foot-Ring + Directional/Center Stick Pointer Markers (clean, non-overlapping, active court tracks only)
    ctx.save();
    ctx.font = '700 10.5px "Barlow Condensed", Barlow, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const expandedROI = activeCourtPts.length === 4 ? expandPolygonFromCentroid(activeCourtPts, 0.05) : null;

    // Render bound/manual tracks first so they take label priority and never get obscured
    const renderList = activeTracks
        .filter(tr => {
            if ((tr.hits || 0) < MIN_CONFIRM_HITS) return false;
            const bound = trackBindings[tr.trackId];
            // Hide lost/unassigned tracks immediately when lost so stray numbers never linger on screen
            if (!bound && tr.missedFrames > 0) return false;
            if (bound && tr.missedFrames > 1) return false;
            if (!bound && tr.isReferee) return false;
            const { u, v } = getTrackFootUV(tr, true);
            if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0.005 || u > 0.995 || v < 0.02 || v > 0.995) return false;
            if (expandedROI && !isPointInPolygon(u, v, expandedROI)) return false;
            return true;
        })
        .sort((a, b) => {
            const ba = trackBindings[a.trackId];
            const bb = trackBindings[b.trackId];
            const pa = (ba ? (ba.manual ? 4 : 2) : 0) + (hoveredTrackId === a.trackId ? 3 : 0);
            const pb = (bb ? (bb.manual ? 4 : 2) : 0) + (hoveredTrackId === b.trackId ? 3 : 0);
            return pb - pa;
        });

    const drawnFootCenters = [];
    const drawnBadges = [];

    renderList.forEach(tr => {
        const bound = trackBindings[tr.trackId];
        const isHovered = hoveredTrackId === tr.trackId;
        const { fx, fy, radX, radY, stemLen, badgeY } = getTrackStickMetrics(tr, vRect);
        if (!Number.isFinite(fx) || !Number.isFinite(fy) || !Number.isFinite(radX) || !Number.isFinite(radY) || radX <= 0 || radY <= 0) return;

        // Suppress duplicate overlapping rings at nearly the exact same ground coordinate
        if (!isHovered && drawnFootCenters.some(p => Math.hypot(fx - p.x, fy - p.y) < 9)) {
            return;
        }
        drawnFootCenters.push({ x: fx, y: fy });

        const teamSide = bound ? bound.team : (tr.autoTeam || tr.suggestedTeam || null);
        const baseColor = teamSide === 'A'
            ? (trackerState.teamA.color || '#14B8A6')
            : teamSide === 'B'
                ? (trackerState.teamB.color || '#F59E0B')
                : '#38BDF8';
        const ringColor = isHovered ? '#FFFFFF' : baseColor;

        // (a) Ground Foot-Ring at bottom-center foot contact point
        ctx.beginPath();
        ctx.ellipse(fx, fy, radX, radY, 0, 0, Math.PI * 2);
        ctx.globalAlpha = bound ? 0.18 : 0.08;
        ctx.fillStyle = baseColor;
        ctx.fill();

        ctx.globalAlpha = bound || isHovered ? 0.95 : 0.62;
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = isHovered ? 2.2 : (bound ? 1.75 : 1.2);
        ctx.setLineDash(bound && bound.manual ? [] : [4, 2.5]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Center ground-point dot (exact anchor projected to vertical court)
        ctx.beginPath();
        ctx.arc(fx, fy, 2.1, 0, Math.PI * 2);
        ctx.fillStyle = ringColor;
        ctx.fill();

        // (b) Directional ground movement pointer line when player is in motion
        const vu = Number.isFinite(tr.vFootU) ? tr.vFootU : (tr.vx || 0);
        const vv = Number.isFinite(tr.vFootV) ? tr.vFootV : (tr.vy || 0);
        const speedNorm = Math.hypot(vu, vv);
        if (speedNorm > 0.025) {
            const vxPx = vu * rw;
            const vyPx = vv * rh;
            const magPx = Math.hypot(vxPx, vyPx) || 1;
            const ux = vxPx / magPx;
            const uy = vyPx / magPx;
            const startX = fx + ux * (radX * 0.85);
            const startY = fy + uy * (radY * 0.85);
            const arrowLen = Math.min(24, 7 + speedNorm * 42);
            const tipX = startX + ux * arrowLen;
            const tipY = startY + uy * arrowLen;

            ctx.beginPath();
            ctx.moveTo(startX, startY);
            ctx.lineTo(tipX, tipY);
            const ah = 4.5;
            ctx.moveTo(tipX - ux * ah - uy * (ah * 0.6), tipY - uy * ah + ux * (ah * 0.6));
            ctx.lineTo(tipX, tipY);
            ctx.lineTo(tipX - ux * ah + uy * (ah * 0.6), tipY - uy * ah - ux * (ah * 0.6));
            ctx.strokeStyle = ringColor;
            ctx.lineWidth = 1.5;
            ctx.stroke();
        }

        // (c) Subtle vertical stick stem from foot-ring center toward player torso
        const effectiveStem = bound || isHovered ? stemLen : Math.round(stemLen * 0.65);
        const stemTopY = fy - effectiveStem;
        ctx.globalAlpha = bound || isHovered ? 0.82 : 0.45;
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        ctx.lineTo(fx, stemTopY);
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // (d) Compact jersey badge ONLY for bound players (or hovered track) — zero stray unassigned IDs & zero overlap
        if (!bound && !isHovered) return;

        const label = bound
            ? (bound.manual ? `🔒#${bound.nomor}` : (bound.gkLock ? `🧤#${bound.nomor}` : `#${bound.nomor}`))
            : 'Klik Bind';
        const padX = 5;
        const textW = ctx.measureText(label).width;
        const pillW = Math.max(20, textW + padX * 2);
        const pillH = 14;

        // De-overlap badge position so multiple labels never stack at the same coordinate
        let adjBadgeY = badgeY;
        for (let attempt = 0; attempt < 3; attempt++) {
            const hit = drawnBadges.find(b =>
                Math.abs(fx - b.cx) < (pillW + b.w) * 0.54 &&
                Math.abs(adjBadgeY - b.cy) < (pillH + 3)
            );
            if (!hit) break;
            adjBadgeY = hit.cy - (pillH + 3);
        }
        if (adjBadgeY < 8) return; // skip if pushed off top edge
        drawnBadges.push({ cx: fx, cy: adjBadgeY, w: pillW, h: pillH });

        const pillX = fx - pillW / 2;
        const pillY = adjBadgeY - pillH / 2;

        ctx.globalAlpha = 0.93;
        ctx.fillStyle = bound ? baseColor : 'rgba(11, 27, 43, 0.92)';
        ctx.beginPath();
        if (ctx.roundRect) {
            ctx.roundRect(pillX, pillY, pillW, pillH, 7);
        } else {
            ctx.rect(pillX, pillY, pillW, pillH);
        }
        ctx.fill();

        ctx.lineWidth = 1;
        ctx.strokeStyle = isHovered || (bound && bound.manual) ? '#FFFFFF' : baseColor;
        ctx.stroke();

        ctx.globalAlpha = 1;
        ctx.fillStyle = bound ? '#06121C' : '#E2E8F0';
        ctx.fillText(label, fx, adjBadgeY + 0.5);
    });

    ctx.restore();
}

// Solve 8x8 homography system using Gaussian elimination with finite validation
function computeHomography(srcPts, dstPts) {
    if (!Array.isArray(srcPts) || !Array.isArray(dstPts) || srcPts.length !== 4 || dstPts.length !== 4) return null;
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
        const x = srcPts[i]?.u, y = srcPts[i]?.v;
        const X = dstPts[i]?.x, Y = dstPts[i]?.y;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(X) || !Number.isFinite(Y)) return null;
        A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]);
        b.push(X);
        A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]);
        b.push(Y);
    }

    const n = 8;
    for (let col = 0; col < n; col++) {
        let maxRow = col;
        for (let r = col + 1; r < n; r++) {
            if (Math.abs(A[r][col]) > Math.abs(A[maxRow][col])) maxRow = r;
        }
        [A[col], A[maxRow]] = [A[maxRow], A[col]];
        [b[col], b[maxRow]] = [b[maxRow], b[col]];

        const pivot = A[col][col];
        if (!Number.isFinite(pivot) || Math.abs(pivot) < 1e-9) return null;

        for (let r = col + 1; r < n; r++) {
            const factor = A[r][col] / pivot;
            b[r] -= factor * b[col];
            for (let c = col; c < n; c++) {
                A[r][c] -= factor * A[col][c];
            }
        }
    }

    const h = new Array(8).fill(0);
    for (let r = n - 1; r >= 0; r--) {
        let sum = b[r];
        for (let c = r + 1; c < n; c++) {
            sum -= A[r][c] * h[c];
        }
        const val = sum / A[r][r];
        if (!Number.isFinite(val)) return null;
        h[r] = val;
    }
    h.push(1);
    return h;
}

// Perspective-aware fallback mapping from horizontal handball video (u: left goal -> right, v: far -> near sideline)
// into normalized [0..1] Vertical Full Court coordinates respecting Gawang: ATAS / BAWAH and half/full scope.
function fallbackProjectToCourtNorm(u, v) {
    const vNorm = Math.max(0, Math.min(1, (v - 0.20) / 0.72));
    // Natural sideline camera trapezoid: left goal line slants from u~0.11 (far corner) to u~0.04 (near corner)
    const uLeft  = 0.11 * (1 - vNorm) + 0.04 * vNorm;
    const uRight = 0.89 * (1 - vNorm) + 0.96 * vNorm;
    const uNorm  = Math.max(0, Math.min(1, (u - uLeft) / Math.max(0.20, uRight - uLeft)));
    const atBottom = isPrimaryGoalAtBottom();

    let normY;
    if (calibrationScope === 'half_top') {
        normY = uNorm * 0.5;          // 0.0 (Top Goal) .. 0.5 (Center Line)
    } else if (calibrationScope === 'half_bottom') {
        normY = 1.0 - uNorm * 0.5;    // 1.0 (Bottom Goal) .. 0.5 (Center Line)
    } else {
        normY = atBottom ? (1.0 - uNorm) : uNorm; // Full Court 0.0 .. 1.0
    }
    const normX = atBottom ? vNorm : (1.0 - vNorm);
    return { normX, normY };
}

function projectToCourtCoords(u, v) {
    if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
    let normX, normY;

    if (normHomographyMatrix) {
        const h = normHomographyMatrix;
        const w = h[6] * u + h[7] * v + h[8];
        // normHomographyMatrix is normalized so w(floorCentroid) === +1.0 (> 0 across the entire court floor,
        // even on low-angle gym cameras whose horizon vanishing point is mid-wall inside the video frame!)
        if (Number.isFinite(w) && w > 0.04) {
            normX = (h[0] * u + h[1] * v + h[2]) / w;
            normY = (h[3] * u + h[4] * v + h[5]) / w;
        }
    }
    if (!Number.isFinite(normX) || !Number.isFinite(normY)) {
        const fb = fallbackProjectToCourtNorm(u, v);
        normX = fb.normX;
        normY = fb.normY;
    }

    // Strict valid court bounds [0..1] clamping:
    // - Never jump behind Top Goal Line (normY < 0) or Bottom Goal Line (normY > 1)
    // - In half-court modes, keep tracked players on the active half (never jump onto opposite half)
    const minNormY = calibrationScope === 'half_bottom' ? 0.505 : 0.018;
    const maxNormY = calibrationScope === 'half_top'    ? 0.495 : 0.982;
    const clampedX = Math.max(0.025, Math.min(0.975, normX));
    const clampedY = Math.max(minNormY, Math.min(maxNormY, normY));

    return {
        x: 10 + clampedX * 280,
        y: 10 + clampedY * 540
    };
}

function toggleAutoFollow() {
    autoFollowEnabled = !autoFollowEnabled;
    const btn = document.getElementById('btn-autofollow');
    if (btn) {
        btn.classList.toggle('active', autoFollowEnabled);
        btn.textContent = autoFollowEnabled ? '🎯 Auto-Follow: ON' : '🎯 Auto-Follow: OFF';
    }
    if (!autoFollowEnabled) {
        releaseAllAutoBindings();
        tokenTargets = {};
    } else if (autoTrackEnabled) {
        autoAssignTracksToRoster();
    }
    renderTrackBoxesDOM();
    showToast(autoFollowEnabled ? '🎯 Auto-Follow aktif: Token otomatis mengikuti pemain' : '🎯 Auto-Follow nonaktif: Mode posisi manual');
}

// ============================================================
// AUTO-ASSIGN: TRACK -> ROSTER TOKEN (NO EXTRA TOKENS SPAWNED)
// ============================================================
function playerKey(team, nomor) {
    return `${team}_${nomor}`;
}

function isPlayerManuallyLocked(key) {
    return (manualLockUntil[key] || 0) > performance.now();
}

function getTrackFootCourtPoint(tr, useSmooth = true) {
    const { u, v } = getTrackFootUV(tr, useSmooth); // bottom-center foot-ring single source of truth
    return projectToCourtCoords(u, v);
}

function releaseBindingsForPlayer(team, nomor, onlyAuto = false) {
    Object.keys(trackBindings).forEach(tid => {
        const b = trackBindings[tid];
        if (b.team === team && b.nomor === nomor && (!onlyAuto || !b.manual)) {
            delete trackBindings[tid];
        }
    });
    delete tokenTargets[playerKey(team, nomor)];
}

function releaseAllAutoBindings() {
    Object.keys(trackBindings).forEach(tid => {
        const b = trackBindings[tid];
        if (!b.manual) {
            delete tokenTargets[playerKey(b.team, b.nomor)];
            delete trackBindings[tid];
        }
    });
}

function colorDist(a, b) {
    return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
}

// ============================================================
// SHADOW-RESISTANT HSV JERSEY CLASSIFICATION
// ============================================================
function rgbToHsv(r, g, b) {
    const rn = Math.max(0, Math.min(255, r)) / 255;
    const gn = Math.max(0, Math.min(255, g)) / 255;
    const bn = Math.max(0, Math.min(255, b)) / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d > 1e-6) {
        if (max === rn) h = ((gn - bn) / d) % 6;
        else if (max === gn) h = (bn - rn) / d + 2;
        else h = (rn - gn) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
    }
    const s = max <= 1e-6 ? 0 : d / max;
    const v = max;
    return { h, s, v };
}

function hexToHsv(hex) {
    const rgb = hexToRgb(hex);
    return rgbToHsv(rgb.r, rgb.g, rgb.b);
}

// Shadow-invariant HSV distance: emphasizes circular Hue + Saturation while ignoring indoor arena Value (brightness/shadow) shifts
function hsvJerseyDistance(a, b) {
    if (!a || !b) return 1.0;
    const lowSatA = a.s < 0.16;
    const lowSatB = b.s < 0.16;
    const dSat = Math.abs(a.s - b.s);
    const dVal = Math.abs(a.v - b.v);

    // Achromatic jerseys (white/grey/black kits): compare Saturation + moderated Value
    if (lowSatA && lowSatB) {
        return dSat * 0.65 + dVal * 0.45;
    }
    if (lowSatA !== lowSatB) {
        return Math.min(1.2, 0.42 + dSat * 0.70 + dVal * 0.15);
    }

    // Chromatic jerseys: circular Hue normalized over 90° (so distinct hues like Crimson 345° vs Amber 38° = 53° -> 0.59!)
    // Value weight is tiny (0.05) so deep arena shadows (55%+ darker V) stay locked to the same team!
    const rawDiff = Math.abs(a.h - b.h);
    const circDeg = Math.min(rawDiff, 360 - rawDiff);
    const dHue = Math.min(1.0, circDeg / 90);
    return dHue * 0.75 + dSat * 0.20 + dVal * 0.05;
}

function classifyJerseyTeamHSV(hsv) {
    if (!hsv) return { team: null, isReferee: true, minDist: 1, distA: 1, distB: 1 };
    const hsvA = hexToHsv(trackerState.teamA.color);
    const hsvB = hexToHsv(trackerState.teamB.color);
    const distA = hsvJerseyDistance(hsv, hsvA);
    const distB = hsvJerseyDistance(hsv, hsvB);
    const minDist = Math.min(distA, distB);
    if (minDist > HSV_REFEREE_THRESHOLD) {
        return { team: null, isReferee: true, minDist, distA, distB };
    }
    return { team: distA <= distB ? 'A' : 'B', isReferee: false, minDist, distA, distB };
}

// Density-medoid 2-cluster HSV jersey classifier:
// Discovers the two actual dominant jersey colors directly from the video (e.g. White vs Blue, Red vs Yellow, OR Teal vs Amber)
// so real match videos never fail with "0 pemain" when team kits differ from the UI theme colors, while still excluding lone referees.
function classifyTracksByJerseyClusters(tracks) {
    tracks.forEach(tr => { tr.autoTeam = undefined; });
    // Include ALL non-GK tracks with HSV so empirical medoids discover actual video jersey colors!
    const samples = tracks.filter(tr => tr.hsv && !tr.isContrastingInCrease && !trackBindings[tr.trackId]?.gkLock);
    const anyMatchesConfigured = samples.some(tr => !tr.rawIsReferee);

    if (samples.length < 4) {
        tracks.forEach(tr => {
            if (tr.isContrastingInCrease || trackBindings[tr.trackId]?.gkLock) {
                tr.isReferee = false;
                return;
            }
            // If <4 players visible and NONE match default UI Teal/Amber, video uses custom kit colors -> do NOT drop them as referees!
            if (!anyMatchesConfigured && tr.hsv) {
                tr.isReferee = false;
                tr.autoTeam = tr.hsv.s < 0.28 ? 'B' : 'A';
                return;
            }
            tr.isReferee = Boolean(tr.rawIsReferee);
            tr.autoTeam = tr.isReferee ? null : (tr.suggestedTeam || null);
        });
        return false;
    }

    // Seed medoid 0 = densest HSV neighborhood; medoid 1 = densest point distinct from medoid 0
    let seed0 = 0, bestNeighbors0 = -1;
    for (let i = 0; i < samples.length; i++) {
        let nb = 0;
        for (let j = 0; j < samples.length; j++) {
            if (hsvJerseyDistance(samples[i].hsv, samples[j].hsv) <= 0.30) nb++;
        }
        if (nb > bestNeighbors0) { bestNeighbors0 = nb; seed0 = i; }
    }
    let seed1 = -1, bestScore1 = -1;
    for (let i = 0; i < samples.length; i++) {
        const sep = hsvJerseyDistance(samples[i].hsv, samples[seed0].hsv);
        if (sep < 0.20) continue;
        let nb = 0;
        for (let j = 0; j < samples.length; j++) {
            if (hsvJerseyDistance(samples[i].hsv, samples[j].hsv) <= 0.30) nb++;
        }
        const sc = nb * sep;
        if (sc > bestScore1) { bestScore1 = sc; seed1 = i; }
    }
    if (seed1 < 0) {
        // Single uniform cluster visible (e.g. one team on fastbreak): keep matching players active, reject clear outliers
        const c0 = samples[seed0].hsv;
        const hsvA = hexToHsv(trackerState.teamA.color);
        const hsvB = hexToHsv(trackerState.teamB.color);
        const singleSide = hsvJerseyDistance(c0, hsvA) <= hsvJerseyDistance(c0, hsvB) ? 'A' : 'B';
        tracks.forEach(tr => {
            if (tr.isContrastingInCrease || trackBindings[tr.trackId]?.gkLock) {
                tr.isReferee = false;
                return;
            }
            const d0 = tr.hsv ? hsvJerseyDistance(tr.hsv, c0) : 1;
            if (d0 <= HSV_REFEREE_THRESHOLD + 0.04) {
                tr.isReferee = false;
                tr.autoTeam = tr.suggestedTeam || singleSide;
            } else {
                tr.isReferee = Boolean(tr.rawIsReferee);
                tr.autoTeam = tr.isReferee ? null : (tr.suggestedTeam || singleSide);
            }
        });
        return false;
    }

    let centers = [{ ...samples[seed0].hsv }, { ...samples[seed1].hsv }];
    let labels = new Array(samples.length).fill(0);

    for (let iter = 0; iter < 5; iter++) {
        // Exclude distant outliers (e.g. lone referee) when updating cluster centroids
        labels = samples.map(tr => {
            const d0 = hsvJerseyDistance(tr.hsv, centers[0]);
            const d1 = hsvJerseyDistance(tr.hsv, centers[1]);
            if (Math.min(d0, d1) > HSV_REFEREE_THRESHOLD + 0.06) return -1;
            return d0 <= d1 ? 0 : 1;
        });
        [0, 1].forEach(k => {
            const members = samples.filter((_, idx) => labels[idx] === k);
            if (!members.length) return;
            let sinSum = 0, cosSum = 0, sSum = 0, vSum = 0;
            members.forEach(m => {
                const rad = (m.hsv.h * Math.PI) / 180;
                sinSum += Math.sin(rad);
                cosSum += Math.cos(rad);
                sSum += m.hsv.s;
                vSum += m.hsv.v;
            });
            let meanH = (Math.atan2(sinSum / members.length, cosSum / members.length) * 180) / Math.PI;
            if (meanH < 0) meanH += 360;
            centers[k] = {
                h: meanH,
                s: sSum / members.length,
                v: vSum / members.length
            };
        });
    }

    // Map cluster 0/1 -> Team A / Team B:
    //   1) Prefer votes from existing bindings
    //   2) Else configured HSV jersey colors if they clearly distinguish the two clusters
    //   3) Else spatial goal-depth tie-breaker (cluster closer to active 6m goal wall = defending team)
    let voteStraight = 0, voteSwapped = 0;
    samples.forEach((tr, i) => {
        if (labels[i] < 0) return;
        const b = trackBindings[tr.trackId];
        if (!b || b.gkLock) return;
        const w = b.manual ? 3 : 1;
        if ((labels[i] === 0 && b.team === 'A') || (labels[i] === 1 && b.team === 'B')) voteStraight += w;
        else voteSwapped += w;
    });

    let straight;
    if (voteStraight !== voteSwapped) {
        straight = voteStraight > voteSwapped;
    } else {
        const hsvA = hexToHsv(trackerState.teamA.color);
        const hsvB = hexToHsv(trackerState.teamB.color);
        const costStraight = hsvJerseyDistance(centers[0], hsvA) + hsvJerseyDistance(centers[1], hsvB);
        const costSwapped  = hsvJerseyDistance(centers[0], hsvB) + hsvJerseyDistance(centers[1], hsvA);

        if (Math.abs(costStraight - costSwapped) >= 0.14) {
            straight = costStraight <= costSwapped;
        } else {
            // Arbitrary video kits (e.g. White vs Blue with default Teal/Amber UI): align closer 6m cluster to defending team!
            const activeGoalTop = !isPrimaryGoalAtBottom();
            const defSide = getDefendingTeamForGoal(activeGoalTop);
            const avgGoalDist = k => {
                const mem = samples.filter((_, idx) => labels[idx] === k);
                if (!mem.length) return 200;
                const tot = mem.reduce((s, m) => s + distanceToGoalMouth(getTrackFootCourtPoint(m, false), activeGoalTop), 0);
                return tot / mem.length;
            };
            const c0IsDefending = avgGoalDist(0) <= avgGoalDist(1);
            straight = (defSide === 'A') ? c0IsDefending : !c0IsDefending;
        }
    }

    tracks.forEach(tr => {
        if (tr.isContrastingInCrease || trackBindings[tr.trackId]?.gkLock) {
            tr.isReferee = false;
            return;
        }
        if (!tr.hsv) {
            tr.autoTeam = null;
            return;
        }
        const d0 = hsvJerseyDistance(tr.hsv, centers[0]);
        const d1 = hsvJerseyDistance(tr.hsv, centers[1]);
        const minClusterD = Math.min(d0, d1);
        // Only classify as UNASSIGNED / REFEREE if torso HSV fails BOTH empirical team clusters AND configured team colors
        if (minClusterD > HSV_REFEREE_THRESHOLD + 0.04 && tr.rawIsReferee) {
            tr.autoTeam = null;
            tr.isReferee = true;
            return;
        }
        if (minClusterD > HSV_REFEREE_THRESHOLD + 0.10) {
            tr.autoTeam = null;
            tr.isReferee = true;
            return;
        }
        tr.isReferee = false;
        const k = d0 <= d1 ? 0 : 1;
        tr.autoTeam = straight ? (k === 0 ? 'A' : 'B') : (k === 0 ? 'B' : 'A');
    });
    return true;
}

// ============================================================
// HANDBALL DOMAIN LOGIC: 6m #1 GK LOCK, 7v7 CAP, PHASE BADGE
// ============================================================
function distanceToGoalMouth(courtPt, isTopGoal) {
    if (!courtPt || !Number.isFinite(courtPt.x) || !Number.isFinite(courtPt.y)) return Infinity;
    const yGoal = isTopGoal ? 10 : 550;
    const dx = courtPt.x < 129 ? (129 - courtPt.x) : (courtPt.x > 171 ? (courtPt.x - 171) : 0);
    const dy = Math.abs(courtPt.y - yGoal);
    return Math.hypot(dx, dy);
}

// Returns which team defends Top Goal vs Bottom Goal based on current court orientation
function getDefendingTeamForGoal(isTopGoal) {
    const primaryAtBottom = isPrimaryGoalAtBottom();
    if (isTopGoal) return primaryAtBottom ? 'A' : 'B';
    return primaryAtBottom ? 'B' : 'A';
}

function findOnCourtGoalkeeperToken(side) {
    const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
    const onCourt = team.players.filter(p => team.playerState[p.nomor] === 'court').slice(0, 7);
    return onCourt.find(p => p.nomor === '1') ||
           onCourt.find(p => String(p.posisi || '').toUpperCase() === 'GK') ||
           onCourt[0] || null;
}

function computeCourtInteriorScore(pt) {
    if (!pt) return 0;
    const dxEdge = Math.min(pt.x - 10, 290 - pt.x) / 140; // 0 at sideline -> 1 at center axis
    const dyEdge = Math.min(pt.y - 10, 550 - pt.y) / 270;
    return Math.max(0, Math.min(1, dxEdge * 0.7 + dyEdge * 0.3));
}

function updateHandballPhaseIndicator() {
    const barEl = document.getElementById('tactical-phase-bar');
    const txtEl = document.getElementById('tactical-phase-text');
    if (!barEl || !txtEl) return;

    if (!autoTrackEnabled) {
        currentOffenseTeam = null;
        barEl.className = 'tt-phase-bar';
        txtEl.textContent = 'Fase: Menunggu Deteksi...';
        return;
    }

    // Collect active on-court bound/tracked positions per team (excluding #1 GK)
    const ptsByTeam = { A: [], B: [] };
    activeTracks.forEach(tr => {
        if ((tr.hits || 0) < MIN_CONFIRM_HITS || tr.missedFrames > 4 || tr.isReferee) return;
        const bound = trackBindings[tr.trackId];
        if (bound?.gkLock) return;
        const side = bound ? bound.team : (tr.autoTeam || tr.suggestedTeam);
        if (side !== 'A' && side !== 'B') return;
        const pt = getTrackFootCourtPoint(tr, true);
        if (pt) ptsByTeam[side].push(pt);
    });

    let detectedOffense = null;
    // Check both goals to see if one team is defending its 6m-9m wall while the opponent spreads outside >9m
    [true, false].forEach(isTopGoal => {
        if (detectedOffense) return;
        const defSide = getDefendingTeamForGoal(isTopGoal);
        const atkSide = defSide === 'A' ? 'B' : 'A';
        const defPts = ptsByTeam[defSide];
        const atkPts = ptsByTeam[atkSide];
        if (defPts.length < 1 || atkPts.length < 2) return;

        // Filter players operating in this attacking half of the court
        const inHalf = p => isTopGoal ? (p.y <= 300) : (p.y >= 260);
        const defHalf = defPts.filter(inHalf);
        const atkHalf = atkPts.filter(inHalf);
        if (defHalf.length < 1 || atkHalf.length < 2) return;

        const defDists = defHalf.map(p => distanceToGoalMouth(p, isTopGoal));
        const atkDists = atkHalf.map(p => distanceToGoalMouth(p, isTopGoal));
        const avgDef = defDists.reduce((s, d) => s + d, 0) / defDists.length;
        const avgAtk = atkDists.reduce((s, d) => s + d, 0) / atkDists.length;
        const defOnWall = defDists.filter(d => d >= 42 && d <= 136).length; // 3m..9.7m defensive arc
        const atkOutside9m = atkDists.filter(d => d >= 118).length;         // ~8.5m..14m backcourt spread

        if (defOnWall >= 1 && atkOutside9m >= 2 && avgAtk > avgDef + 16) {
            detectedOffense = atkSide;
        }
    });

    // Short hysteresis (2 consecutive votes) so phase badge never flickers mid-pass
    if (detectedOffense) {
        if (phaseVoteSide === detectedOffense) {
            phaseVoteStreak = Math.min(6, phaseVoteStreak + 1);
        } else {
            phaseVoteSide = detectedOffense;
            phaseVoteStreak = 1;
        }
        if (phaseVoteStreak >= 2) {
            currentOffenseTeam = detectedOffense;
        }
    }

    if (currentOffenseTeam === 'A' || currentOffenseTeam === 'B') {
        const offName = currentOffenseTeam === 'A' ? trackerState.teamA.name : trackerState.teamB.name;
        const defName = currentOffenseTeam === 'A' ? trackerState.teamB.name : trackerState.teamA.name;
        barEl.className = `tt-phase-bar phase-${currentOffenseTeam}`;
        txtEl.textContent = `Fase: ${offName} Offense vs ${defName} Defense`;
    } else {
        barEl.className = 'tt-phase-bar';
        txtEl.textContent = 'Fase: Transisi / Seimbang';
    }
}

function autoAssignTracksToRoster() {
    if (!autoTrackEnabled || !autoFollowEnabled) return false;

    // 1. Purge bindings whose player is no longer on court (e.g. after SUB)
    Object.keys(trackBindings).forEach(tid => {
        const b = trackBindings[tid];
        const team = b.team === 'A' ? trackerState.teamA : trackerState.teamB;
        if (team.playerState[b.nomor] !== 'court') {
            delete tokenTargets[playerKey(b.team, b.nomor)];
            delete trackBindings[tid];
        }
    });

    const confirmed = activeTracks.filter(tr => (tr.hits || 0) >= MIN_CONFIRM_HITS && tr.missedFrames === 0);
    let assignedAny = false;
    let needRebuild = false;

    // 2. HANDBALL DOMAIN RULE 1: Automatic Goalkeeper (#1 GK) Lock in 6m Goal Crease (84 SVG units = 6.0m)
    confirmed.forEach(tr => { tr.isContrastingInCrease = false; });
    [true, false].forEach(isTopGoal => {
        if (calibrationScope === 'half_top' && !isTopGoal) return;
        if (calibrationScope === 'half_bottom' && isTopGoal) return;

        const defSide = getDefendingTeamForGoal(isTopGoal);
        const gkPlayer = findOnCourtGoalkeeperToken(defSide);
        if (!gkPlayer) return;
        const gkKey = playerKey(defSide, gkPlayer.nomor);
        if (isPlayerManuallyLocked(gkKey)) return;

        // Keep manual GK lock untouched if coach explicitly bound it
        const existingManualTid = Object.keys(trackBindings).find(tid => {
            const b = trackBindings[tid];
            return b.team === defSide && b.nomor === gkPlayer.nomor && b.manual;
        });
        if (existingManualTid) return;

        let bestGkTrack = null;
        let bestGkMetric = Infinity;

        confirmed.forEach(tr => {
            // Skip tracks manually locked to a different player
            const curB = trackBindings[tr.trackId];
            if (curB && curB.manual) return;
            const pt = getTrackFootCourtPoint(tr, false);
            if (!pt) return;
            const distGoal = distanceToGoalMouth(pt, isTopGoal);
            const isContrasting = Boolean(tr.rawIsReferee); // Contrasting GK kit differs from both outfield teams!

            // Candidate if: inside 6m (<= 84) with contrasting GK jersey, OR deep inside 4.5m goal mouth (<= 63) consistently
            if ((distGoal <= 84 && isContrasting) || (distGoal <= 63 && (tr.gkCreaseFrames || 0) >= 2)) {
                const metric = distGoal - (isContrasting ? 24 : 0);
                if (metric < bestGkMetric) {
                    bestGkMetric = metric;
                    bestGkTrack = { tr, pt };
                }
            }
        });

        if (bestGkTrack) {
            const { tr, pt } = bestGkTrack;
            tr.isReferee = false; // Contrasting jersey inside 6m crease is a Goalkeeper, NOT a referee!
            tr.isContrastingInCrease = true;
            tr.autoTeam = defSide;

            // Release any stale auto-binding on #1 GK or on this track
            releaseBindingsForPlayer(defSide, gkPlayer.nomor, true);
            if (trackBindings[tr.trackId] && !trackBindings[tr.trackId].manual) {
                const old = trackBindings[tr.trackId];
                delete tokenTargets[playerKey(old.team, old.nomor)];
                delete trackBindings[tr.trackId];
            }

            trackBindings[tr.trackId] = { team: defSide, nomor: gkPlayer.nomor, auto: true, manual: false, gkLock: true };
            tokenTargets[gkKey] = { x: pt.x, y: pt.y };
            if (trackerState.tokenPositions[gkKey]?.offFrame) {
                trackerState.tokenPositions[gkKey].offFrame = false;
                needRebuild = true;
            }
            assignedAny = true;
        }
    });

    // Release any old non-manual bindings on tracks now confirmed as UNASSIGNED / REFEREE
    confirmed.forEach(tr => {
        if (tr.isReferee && trackBindings[tr.trackId] && !trackBindings[tr.trackId].manual) {
            const b = trackBindings[tr.trackId];
            delete tokenTargets[playerKey(b.team, b.nomor)];
            delete trackBindings[tr.trackId];
        }
    });

    // 3. Shadow-Resistant HSV 2-Cluster Team Classification for outfield tracks
    const clustered = classifyTracksByJerseyClusters(confirmed);

    // 4. HANDBALL DOMAIN RULE 2: Strict 7v7 Court Cap (rank by confidence + interior distance, discard sideline >7)
    const countBoundForTeam = side => Object.values(trackBindings).filter(b => b.team === side).length;
    const rawUnbound = confirmed.filter(tr => !trackBindings[tr.trackId] && !tr.isReferee);

    const cappedCandidates = [];
    ['A', 'B'].forEach(side => {
        const slotsLeft = Math.max(0, MAX_COURT_PLAYERS_PER_TEAM - countBoundForTeam(side));
        if (slotsLeft <= 0) return;
        const sideTracks = rawUnbound.filter(tr => {
            const tSide = clustered ? tr.autoTeam : tr.suggestedTeam;
            return tSide === side;
        });
        sideTracks.sort((a, b) => {
            const ptA = getTrackFootCourtPoint(a, false);
            const ptB = getTrackFootCourtPoint(b, false);
            const rankA = (a.score || 0.7) * 0.58 + computeCourtInteriorScore(ptA) * 0.42;
            const rankB = (b.score || 0.7) * 0.58 + computeCourtInteriorScore(ptB) * 0.42;
            return rankB - rankA;
        });
        sideTracks.slice(0, slotsLeft).forEach(tr => cappedCandidates.push(tr));
    });

    // Include ambiguous tracks only when clustering did not run and teams still have room under 7v7 cap
    if (!clustered) {
        rawUnbound
            .filter(tr => !tr.suggestedTeam && !cappedCandidates.includes(tr))
            .sort((a, b) => (b.score || 0.5) - (a.score || 0.5))
            .forEach(tr => cappedCandidates.push(tr));
    }

    if (cappedCandidates.length > 0) {
        const boundKeys = new Set(Object.values(trackBindings).map(b => playerKey(b.team, b.nomor)));
        const freeTokens = [];
        const isHalfCourt = calibrationScope === 'half_top' || calibrationScope === 'half_bottom';
        const visibleGoalDefSide = getDefendingTeamForGoal(calibrationScope !== 'half_bottom');

        ['A', 'B'].forEach(side => {
            const boundNow = countBoundForTeam(side);
            if (boundNow >= MAX_COURT_PLAYERS_PER_TEAM) return;
            const sideCandCount = cappedCandidates.filter(tr => (clustered ? tr.autoTeam : tr.suggestedTeam) === side).length;
            // In half-court view, keep the attacking team's off-camera #1 GK anchored in their own goal unless 7 attackers (7v6 empty net) appear
            const protectOffCameraGk = isHalfCourt && side !== visibleGoalDefSide && (boundNow + sideCandCount) <= 6;
            const gkTok = protectOffCameraGk ? findOnCourtGoalkeeperToken(side) : null;

            const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
            team.players
                .filter(p => team.playerState[p.nomor] === 'court')
                .slice(0, MAX_COURT_PLAYERS_PER_TEAM)
                .forEach(p => {
                    if (gkTok && p.nomor === gkTok.nomor) return;
                    const key = playerKey(side, p.nomor);
                    if (boundKeys.has(key) || isPlayerManuallyLocked(key)) return;
                    const pos = trackerState.tokenPositions[key];
                    if (!pos) return;
                    freeTokens.push({ side, nomor: p.nomor, key, x: pos.x, y: pos.y });
                });
        });

        const pairs = [];
        cappedCandidates.forEach(tr => {
            const pt = getTrackFootCourtPoint(tr, false);
            if (!pt) return;
            const tSide = clustered ? tr.autoTeam : tr.suggestedTeam;
            const allowedTeams = (tSide === 'A' || tSide === 'B') ? [tSide] : ['A', 'B'];
            freeTokens.forEach(tok => {
                if (!allowedTeams.includes(tok.side)) return;
                pairs.push({ tr, tok, pt, d: Math.hypot(pt.x - tok.x, pt.y - tok.y) });
            });
        });
        pairs.sort((a, b) => a.d - b.d);

        const usedTracks = new Set();
        const usedTokens = new Set();
        const addedPerTeam = { A: countBoundForTeam('A'), B: countBoundForTeam('B') };

        pairs.forEach(({ tr, tok, pt }) => {
            if (usedTracks.has(tr.trackId) || usedTokens.has(tok.key)) return;
            if (addedPerTeam[tok.side] >= MAX_COURT_PLAYERS_PER_TEAM) return; // Strict 7v7 cap!
            usedTracks.add(tr.trackId);
            usedTokens.add(tok.key);
            addedPerTeam[tok.side]++;

            trackBindings[tr.trackId] = { team: tok.side, nomor: tok.nomor, auto: true, manual: false, gkLock: false };
            tokenTargets[tok.key] = { x: pt.x, y: pt.y };
            const pos = trackerState.tokenPositions[tok.key];
            if (pos.offFrame) {
                pos.offFrame = false;
                needRebuild = true;
            }
            assignedAny = true;
        });
    }

    // 5. HANDBALL DOMAIN RULE 3: Live Offense vs Defense Phase Indicator
    updateHandballPhaseIndicator();

    if (needRebuild) {
        renderCourtTokens();
        renderOffFrameTray();
        renderRosters();
    }
    return assignedAny;
}

// ============================================================
// CONTINUOUS COURT RENDER (rAF + frame-rate independent LERP)
// ============================================================
function renderCourtCanvas(nowMs = performance.now()) {
    const rawDt = lastCourtRenderTs ? (nowMs - lastCourtRenderTs) / 1000 : 1 / 60;
    const dt = Math.max(0, Math.min(0.1, rawDt));
    lastCourtRenderTs = Math.max(lastCourtRenderTs, nowMs);
    const alpha = Math.max(0, Math.min(1, 1 - Math.pow(1 - COURT_LERP_PER_60FPS, dt * 60)));
    let moved = false;
    let needRebuild = false;

    Object.keys(tokenTargets).forEach(key => {
        const target = tokenTargets[key];
        const pos = trackerState.tokenPositions[key];
        if (!target || !pos) return;
        // Respect manual drag in progress / manual lock
        if (dragContext && playerKey(dragContext.side, dragContext.nomor) === key) return;
        if (isPlayerManuallyLocked(key)) return;

        const dx = target.x - pos.x;
        const dy = target.y - pos.y;
        if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) return;
        pos.x += dx * alpha;
        pos.y += dy * alpha;
        if (!updateCourtTokenTransform(key, pos.x, pos.y)) needRebuild = true;
        moved = true;
    });

    if (needRebuild) renderCourtTokens();
    return moved;
}

function updateCourtTokenTransform(key, x, y) {
    const svg = document.getElementById('handball-court-svg');
    if (!svg) return false;
    const g = svg.querySelector(`.tt-token-group[data-key="${key}"]`);
    if (!g) return false;
    g.setAttribute('transform', `translate(${x.toFixed(1)}, ${y.toFixed(1)})`);
    return true;
}

// ============================================================
// AUTO-TRACK ENGINE (YOLOv8n/YOLO11n ONNX WEB + COCO-SSD FALLBACK)
// ============================================================
function updateAIStatus(text, stateClass = '') {
    const el = document.getElementById('ai-track-status');
    if (!el) return;
    el.textContent = text;
    el.className = `tt-ai-status ${stateClass}`;
}

function triggerOnnxModelPicker() {
    document.getElementById('onnx-model-input')?.click();
}

async function handleLocalOnnxSelect(e) {
    const file = e.target?.files?.[0];
    if (!file) return;
    try {
        customOnnxModelBuffer = await file.arrayBuffer();
        customOnnxModelName = file.name;
        yoloSession = null;
        const btn = document.getElementById('btn-load-onnx');
        if (btn) {
            btn.classList.add('loaded');
            btn.textContent = `🧠 ${file.name.replace(/\.onnx$/i, '').slice(0, 10)}`;
        }
        if (autoTrackEnabled) {
            updateAIStatus('AI: Memuat YOLO ONNX...', 'loading');
            const ok = await tryLoadYoloOnnxSession();
            if (ok) {
                activeAIEngine = 'YOLO';
                updateAIStatus('AI: YOLO Aktif', 'active');
                showToast(`🧠 Model ${file.name} aktif di ONNX Runtime Web!`);
            }
        } else {
            showToast(`🧠 File ${file.name} siap. Aktifkan Auto-Track untuk menjalankan YOLO.`);
        }
    } catch (err) {
        console.warn('[AWIM ONNX Picker Error]', err);
        showToast('Gagal membaca file .onnx lokal');
    }
}

async function tryCreateOnnxSession(source) {
    if (typeof ort === 'undefined' || !ort.InferenceSession) return null;
    if (ort.env?.wasm) {
        ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.19.2/dist/';
        ort.env.wasm.numThreads = 1;
    }
    const providerChains = [['webgpu'], ['webgl'], ['wasm']];
    for (const ep of providerChains) {
        try {
            const session = await ort.InferenceSession.create(source, {
                executionProviders: ep,
                graphOptimizationLevel: 'all'
            });
            if (session) return session;
        } catch (epErr) {
            // Try next execution provider gracefully
        }
    }
    return null;
}

async function tryLoadYoloOnnxSession() {
    if (yoloSession) return true;
    if (typeof ort === 'undefined' || !ort.InferenceSession) return false;

    // 1. Prefer user-picked local ArrayBuffer (.onnx works even on file:// without server!)
    if (customOnnxModelBuffer) {
        yoloSession = await tryCreateOnnxSession(customOnnxModelBuffer);
        if (yoloSession) return true;
    }

    // 2. Try configured relative model paths (./models/yolov8n.onnx, ./models/yolo11n.onnx)
    const isFileProto = typeof window !== 'undefined' && window.location?.protocol === 'file:';
    for (const modelPath of YOLO_MODEL_CONFIG.candidatePaths) {
        if (isFileProto && typeof sim === 'undefined') break; // avoid noisy CORS fetch error on bare file:// when no local buffer chosen
        const sess = await tryCreateOnnxSession(modelPath);
        if (sess) {
            yoloSession = sess;
            return true;
        }
    }
    return false;
}

async function initDetectionEngine() {
    // 1. Attempt YOLOv8n / YOLO11n via ONNX Runtime Web first
    updateAIStatus('AI: Cek YOLO ONNX...', 'loading');
    const yoloReady = await tryLoadYoloOnnxSession();
    if (yoloReady && yoloSession) {
        activeAIEngine = 'YOLO';
        const btn = document.getElementById('btn-load-onnx');
        if (btn) btn.classList.add('loaded');
        updateAIStatus('AI: YOLO Aktif', 'active');
        return 'YOLO';
    }

    // 2. Automatic graceful fallback to TensorFlow.js COCO-SSD (WebGL GPU backend)
    updateAIStatus('AI: Fallback COCO-SSD WebGL...', 'loading');
    if (typeof tf !== 'undefined') {
        try {
            if (tf.getBackend() !== 'webgl') {
                await tf.setBackend('webgl');
            }
            await tf.ready();
        } catch (webglErr) {
            console.warn('[AWIM AI] WebGL backend gagal, fallback ke backend default:', webglErr);
            await tf.ready();
        }
    }
    if (!cocoModel) {
        if (typeof cocoSsd === 'undefined') {
            throw new Error('ONNX & COCO-SSD belum termuat');
        }
        cocoModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
    }
    activeAIEngine = 'COCO-SSD';
    updateAIStatus('AI: COCO-SSD Aktif', 'active');
    return 'COCO-SSD';
}

function applyYoloNMS(candidates, iouThreshold, maxDet) {
    candidates.sort((a, b) => b.score - a.score);
    const selected = [];
    for (let i = 0; i < candidates.length && selected.length < maxDet; i++) {
        const cand = candidates[i];
        let suppressed = false;
        for (let j = 0; j < selected.length; j++) {
            const sel = selected[j];
            const x1 = Math.max(cand.x, sel.x);
            const y1 = Math.max(cand.y, sel.y);
            const x2 = Math.min(cand.x + cand.w, sel.x + sel.w);
            const y2 = Math.min(cand.y + cand.h, sel.y + sel.h);
            const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
            const union = cand.w * cand.h + sel.w * sel.h - inter;
            if (union > 0 && (inter / union) > iouThreshold) {
                suppressed = true;
                break;
            }
        }
        if (!suppressed) selected.push(cand);
    }
    return selected;
}

async function detectPersonsYoloOnnx(srcCanvas, srcW, srcH) {
    if (!yoloSession || typeof ort === 'undefined') return [];
    const inputName = yoloSession.inputNames?.[0] || 'images';

    // Determine square input size from ONNX metadata (e.g. 320x320 or 416x416)
    let S = YOLO_MODEL_CONFIG.inputSize;
    const rawMeta = yoloSession.inputMetadata?.[inputName] || yoloSession.inputMetadata?.[0];
    const metaDims = rawMeta?.dimensions || rawMeta?.shape;
    if (Array.isArray(metaDims) && Number.isFinite(metaDims[2]) && metaDims[2] >= 160 && metaDims[2] <= 640) {
        S = metaDims[2];
    }

    if (!yoloLetterboxCanvas) {
        yoloLetterboxCanvas = document.createElement('canvas');
        yoloLetterboxCtx = yoloLetterboxCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (yoloLetterboxCanvas.width !== S) yoloLetterboxCanvas.width = S;
    if (yoloLetterboxCanvas.height !== S) yoloLetterboxCanvas.height = S;

    const scale = Math.min(S / srcW, S / srcH);
    const newW = Math.round(srcW * scale);
    const newH = Math.round(srcH * scale);
    const padX = Math.floor((S - newW) / 2);
    const padY = Math.floor((S - newH) / 2);

    yoloLetterboxCtx.fillStyle = '#727272';
    yoloLetterboxCtx.fillRect(0, 0, S, S);
    yoloLetterboxCtx.drawImage(srcCanvas, 0, 0, srcW, srcH, padX, padY, newW, newH);

    const rgba = yoloLetterboxCtx.getImageData(0, 0, S, S).data;
    const plane = S * S;
    const floatData = new Float32Array(3 * plane);
    const inv255 = 1 / 255;
    for (let i = 0, p = 0; i < plane; i++, p += 4) {
        floatData[i] = rgba[p] * inv255;
        floatData[plane + i] = rgba[p + 1] * inv255;
        floatData[2 * plane + i] = rgba[p + 2] * inv255;
    }

    const inputTensor = new ort.Tensor('float32', floatData, [1, 3, S, S]);
    const outputs = await yoloSession.run({ [inputName]: inputTensor });
    const outName = yoloSession.outputNames?.[0];
    const outTensor = (outName && outputs[outName]) ? outputs[outName] : Object.values(outputs)[0];
    if (!outTensor || !outTensor.data || !Array.isArray(outTensor.dims)) return [];

    const data = outTensor.data;
    const dims = outTensor.dims;
    const rawBoxes = [];
    const confMin = YOLO_MODEL_CONFIG.confThreshold;

    if (dims.length === 3 && dims[2] === 6) {
        // End-to-end YOLOv10 / YOLO11 NMS format: [1, N, 6] -> [x1, y1, x2, y2, score, classId]
        const N = dims[1];
        for (let i = 0; i < N; i++) {
            const base = i * 6;
            const score = data[base + 4];
            const cls = Math.round(data[base + 5]);
            if (cls !== 0 || !Number.isFinite(score) || score < confMin) continue;
            let x1 = data[base], y1 = data[base + 1], x2 = data[base + 2], y2 = data[base + 3];
            if (x2 <= 1.5 && y2 <= 1.5) { x1 *= S; y1 *= S; x2 *= S; y2 *= S; }
            const bx = Math.max(0, (x1 - padX) / scale);
            const by = Math.max(0, (y1 - padY) / scale);
            const bw = Math.min(srcW - bx, (x2 - x1) / scale);
            const bh = Math.min(srcH - by, (y2 - y1) / scale);
            if (bw > 2 && bh > 4) rawBoxes.push({ x: bx, y: by, w: bw, h: bh, score });
        }
    } else if (dims.length === 3) {
        // Standard YOLOv8n / YOLO11n raw head: [1, 84, N] (channels-first) OR [1, N, 84] (anchors-first)
        const d1 = dims[1], d2 = dims[2];
        const channelsFirst = (d1 === 84 || d1 === 85 || d1 === 5 || (d1 <= 90 && d2 > 90));
        const N = channelsFirst ? d2 : d1;
        const C = channelsFirst ? d1 : d2;

        for (let i = 0; i < N; i++) {
            const score = channelsFirst
                ? (C === 85 ? data[4 * N + i] * data[5 * N + i] : data[4 * N + i]) // class 0 = person
                : (C === 85 ? data[i * C + 4] * data[i * C + 5] : data[i * C + 4]);
            if (!Number.isFinite(score) || score < confMin) continue;

            let cx = channelsFirst ? data[0 * N + i] : data[i * C + 0];
            let cy = channelsFirst ? data[1 * N + i] : data[i * C + 1];
            let w  = channelsFirst ? data[2 * N + i] : data[i * C + 2];
            let h  = channelsFirst ? data[3 * N + i] : data[i * C + 3];
            if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(w) || !Number.isFinite(h)) continue;

            // Auto-scale normalized [0..1] exports to [0..S]
            if (w <= 1.5 && h <= 1.5 && cx <= 1.5 && cy <= 1.5) {
                cx *= S; cy *= S; w *= S; h *= S;
            }

            const bx = Math.max(0, (cx - w * 0.5 - padX) / scale);
            const by = Math.max(0, (cy - h * 0.5 - padY) / scale);
            const bw = Math.min(srcW - bx, w / scale);
            const bh = Math.min(srcH - by, h / scale);
            if (bw > 2 && bh > 4) {
                rawBoxes.push({ x: bx, y: by, w: bw, h: bh, score });
            }
        }
    }

    const nmsBoxes = applyYoloNMS(rawBoxes, YOLO_MODEL_CONFIG.iouThreshold, YOLO_MODEL_CONFIG.maxDetections);
    return nmsBoxes.map(b => ({ class: 'person', bbox: [b.x, b.y, b.w, b.h], score: b.score }));
}

async function toggleAutoTrack() {
    const btn = document.getElementById('btn-autotrack');
    if (trackerState.mode !== 'video') {
        showToast('Import video (.MP4) terlebih dahulu untuk mengaktifkan Auto-Track');
        return;
    }
    if (isModelLoading) {
        showToast('Sedang memuat engine AI, mohon tunggu sebentar...');
        return;
    }

    autoTrackEnabled = !autoTrackEnabled;
    btn.classList.toggle('active', autoTrackEnabled);
    btn.textContent = autoTrackEnabled ? '🤖 Auto-Track: ON' : '🤖 Auto-Track: OFF';

    if (autoTrackEnabled) {
        if (!yoloSession && !cocoModel) {
            isModelLoading = true;
            try {
                const engine = await initDetectionEngine();
                showToast(`🤖 AI ${engine} aktif (15–20 FPS + Kalman + HSV)!`);
            } catch (err) {
                console.error('[AWIM AI Load Error]', err);
                autoTrackEnabled = false;
                btn.classList.remove('active');
                btn.textContent = '🤖 Auto-Track: OFF';
                updateAIStatus(`AI Error: ${(err?.message || 'Gagal muat').slice(0, 24)}`, 'error');
                showToast('Gagal memuat model AI (periksa koneksi internet untuk CDN pertama kali).');
                isModelLoading = false;
                return;
            }
            isModelLoading = false;
        } else {
            activeAIEngine = yoloSession ? 'YOLO' : 'COCO-SSD';
        }
        lastDetectionTimestamp = 0;
        startTrackingLoop();
        try {
            await runDetectionFrame(true);
            smoothAndRenderTracks();
        } catch (initErr) {
            console.error('[AWIM AI Initial Frame Error]', initErr);
        }
    } else {
        if (!liveCourtEnabled) stopTrackingLoop();
        releaseAllAutoBindings();
        activeTracks = [];
        tokenTargets = {};
        hoveredTrackId = null;
        updateAIStatus('AI: Nonaktif', '');
        updateHandballPhaseIndicator();
        const tracksLayer = document.getElementById('ai-tracks-layer');
        if (tracksLayer) tracksLayer.innerHTML = '';
    }
    renderAIOverlayCanvas();
}

// Target 15–20 FPS AI detection cadence (50ms–66ms interval) on crisp 448px (416–480px) WebGL canvas
const DETECTION_MIN_MS = 50;      // 20.0 FPS ceiling
const DETECTION_TARGET_MS = 56;   // ~17.9 FPS target center (15–20 FPS range)
const DETECTION_CANVAS_W = 448;   // Clear 448px (416–480px) offscreen width so far-court players are reliably detected

function startTrackingLoop() {
    if (!detectionTimer) {
        const scheduleNext = async () => {
            if (!autoTrackEnabled && !liveCourtEnabled) {
                detectionTimer = null;
                return;
            }
            const t0 = performance.now();
            try {
                const video = document.getElementById('tactical-video');
                const isPlayingVideo = trackerState.mode === 'video' && video && !video.paused && !video.ended && video.readyState >= 2;
                if (isPlayingVideo) {
                    const courtInterval = liveCourtLocked ? CAMERA_MOTION_CHECK_MS : LIVE_COURT_INTERVAL_MS;
                    if (autoTrackEnabled && (t0 - lastDetectionStartMs) >= DETECTION_MIN_MS) {
                        lastDetectionStartMs = t0;
                        await runDetectionFrame(false);
                    } else if (!autoTrackEnabled && liveCourtEnabled && (t0 - lastLiveCourtDetectMs) >= courtInterval) {
                        lastLiveCourtDetectMs = t0;
                        runLiveCourtDetectionFromVideo(false);
                    }
                }
            } catch (loopErr) {
                console.error('[AWIM AI Scheduler Error]', loopErr);
                updateAIStatus(`AI Error: ${(loopErr?.message || 'Loop').slice(0, 22)}`, 'error');
            } finally {
                if (autoTrackEnabled || liveCourtEnabled) {
                    const elapsed = performance.now() - t0;
                    const delay = Math.max(4, DETECTION_TARGET_MS - elapsed);
                    detectionTimer = setTimeout(scheduleNext, delay);
                } else {
                    detectionTimer = null;
                }
            }
        };
        detectionTimer = setTimeout(scheduleNext, 16);
    }
    if (!animFrameId) {
        const step = () => {
            if (!autoTrackEnabled && !liveCourtEnabled) {
                animFrameId = null;
                return;
            }
            try {
                smoothAndRenderTracks();
            } catch (renderErr) {
                console.error('[AWIM AI Render Error]', renderErr);
                updateAIStatus(`AI Render Err`, 'error');
            }
            if (autoTrackEnabled || liveCourtEnabled) {
                animFrameId = requestAnimationFrame(step);
            } else {
                animFrameId = null;
            }
        };
        animFrameId = requestAnimationFrame(step);
    }
}

function stopTrackingLoop() {
    if (detectionTimer) {
        clearTimeout(detectionTimer);
        detectionTimer = null;
    }
    if (animFrameId) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
    }
}

function expandPolygonFromCentroid(poly, margin = 0.045) {
    if (!Array.isArray(poly) || poly.length < 3) return poly;
    const cu = poly.reduce((s, p) => s + p.u, 0) / poly.length;
    const cv = poly.reduce((s, p) => s + p.v, 0) / poly.length;
    return poly.map(p => {
        const du = p.u - cu;
        const dv = p.v - cv;
        const len = Math.hypot(du, dv) || 1;
        return {
            u: Math.max(-0.02, Math.min(1.02, p.u + (du / len) * margin)),
            v: Math.max(-0.02, Math.min(1.02, p.v + (dv / len) * margin))
        };
    });
}

function isPointInPolygon(u, v, poly) {
    if (!Array.isArray(poly) || poly.length < 3) return true;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i].u, yi = poly[i].v;
        const xj = poly[j].u, yj = poly[j].v;
        const intersect = ((yi > v) !== (yj > v)) &&
            (u < ((xj - xi) * (v - yi)) / ((yj - yi) || 1e-9) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

async function runDetectionFrame(forceRun = false) {
    if ((!yoloSession && !cocoModel) || isDetecting) return;
    const video = document.getElementById('tactical-video');
    if (!video || video.readyState < 2 || (!forceRun && video.paused)) return;

    isDetecting = true;
    try {
        const targetW = DETECTION_CANVAS_W;
        const ratio = (video.videoHeight || 270) / (video.videoWidth || 480);
        const targetH = Math.max(140, Math.round(targetW * ratio));

        if (offscreenCanvas.width !== targetW) offscreenCanvas.width = targetW;
        if (offscreenCanvas.height !== targetH) offscreenCanvas.height = targetH;
        offscreenCtx.drawImage(video, 0, 0, targetW, targetH);

        // Smart Court Calibration: ~1000ms camera-motion check while locked, ~500ms smooth update while panning
        const nowPre = performance.now();
        const courtCheckInterval = liveCourtLocked ? CAMERA_MOTION_CHECK_MS : LIVE_COURT_INTERVAL_MS;
        if (liveCourtEnabled && (forceRun || (nowPre - lastLiveCourtDetectMs) >= courtCheckInterval)) {
            lastLiveCourtDetectMs = nowPre;
            updateLiveCourtFromOffscreen(offscreenCtx, targetW, targetH, false);
        }

        let persons = [];
        if (yoloSession) {
            try {
                persons = await detectPersonsYoloOnnx(offscreenCanvas, targetW, targetH);
                activeAIEngine = 'YOLO';
            } catch (yoloErr) {
                console.warn('[AWIM YOLO Runtime Error -> Fallback COCO-SSD]', yoloErr);
                yoloSession = null;
                if (!cocoModel && typeof cocoSsd !== 'undefined') {
                    cocoModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
                }
            }
        }
        if (!yoloSession && cocoModel) {
            const predictions = await cocoModel.detect(offscreenCanvas, 26, COCO_CONF_THRESHOLD);
            persons = Array.isArray(predictions)
                ? predictions.filter(p => p && p.class === 'person' && Array.isArray(p.bbox) && (p.score ?? 1) >= COCO_CONF_THRESHOLD)
                : [];
            activeAIEngine = 'COCO-SSD';
        }

        const activeCourtPoly = getActiveCourtPolygon();
        const hasCourtROI = activeCourtPoly.length === 4;
        const expandedCourtPoly = hasCourtROI ? expandPolygonFromCentroid(activeCourtPoly, 0.045) : null;
        const detections = [];
        const fallbackInteriorCandidates = [];

        persons.forEach(p => {
            const [bx, by, bw, bh] = p.bbox;
            if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bw) || !Number.isFinite(bh)) return;
            const bbox = {
                x: bx / targetW,
                y: by / targetH,
                w: bw / targetW,
                h: bh / targetH
            };

            // Filter out abnormally large near-camera foreground occluders while keeping smaller far-court players (h >= 0.022)
            const area = bbox.w * bbox.h;
            if (bbox.h > 0.72 || area > 0.28 || bbox.h < 0.022 || bbox.w < 0.008) {
                return;
            }

            const footU = bbox.x + bbox.w / 2;
            const footV = bbox.y + bbox.h;
            const { rgb, hsv } = sampleUpperTorsoColorAndHSV(offscreenCtx, bx, by, bw, bh, targetW, targetH);
            const cls = classifyJerseyTeamHSV(hsv);
            const detObj = {
                bbox,
                footU,
                footV,
                cx: footU,
                cy: bbox.y + bbox.h / 2,
                score: Number.isFinite(p.score) ? p.score : 0.75,
                rgb,
                hsv,
                suggestedTeam: cls.team,
                isReferee: cls.isReferee
            };

            if (!hasCourtROI || isPointInPolygon(footU, footV, expandedCourtPoly)) {
                detections.push(detObj);
            } else if (footU >= 0.02 && footU <= 0.98 && footV >= 0.14 && footV <= 0.96) {
                fallbackInteriorCandidates.push(detObj);
            }
        });

        // Safety fallback: if a stale saved calibration polygon excluded 100% of players in frame, accept interior court detections
        if (detections.length === 0 && fallbackInteriorCandidates.length >= 2) {
            fallbackInteriorCandidates.forEach(d => detections.push(d));
        }

        const now = performance.now();
        const rawIntervalSec = lastDetectionTimestamp > 0 ? (now - lastDetectionTimestamp) / 1000 : 0.056;
        const dtSec = Math.max(0.025, Math.min(0.4, rawIntervalSec));
        updateTracksWithKalmanAndHungarian(detections, dtSec, now, forceRun);

        if (lastDetectionTimestamp > 0 && rawIntervalSec > 0.01 && rawIntervalSec < 1.0) {
            const instFps = 1 / rawIntervalSec;
            measuredFps = measuredFps > 1 ? (0.72 * measuredFps + 0.28 * instFps) : instFps;
        } else if (measuredFps <= 0) {
            measuredFps = 1000 / DETECTION_TARGET_MS;
        }
        lastDetectionTimestamp = now;

        const confirmedCount = activeTracks.filter(tr => (tr.hits || 0) >= MIN_CONFIRM_HITS && tr.missedFrames <= 3 && !tr.isReferee).length;
        updateAIStatus(`AI: ${activeAIEngine} ${measuredFps.toFixed(1)} FPS (${confirmedCount} pemain)`, 'active');

        // Ensure first forced detection immediately updates court tokens, renders foot-rings, & captures initial keyframe
        if (forceRun) {
            Object.keys(tokenTargets).forEach(key => {
                if (isPlayerManuallyLocked(key)) return;
                const pos = trackerState.tokenPositions[key];
                const tgt = tokenTargets[key];
                if (pos && tgt) {
                    pos.x = tgt.x;
                    pos.y = tgt.y;
                }
            });
            renderCourtTokens();
            renderAIOverlayCanvas();
            if (confirmedCount > 0 && trackerState.keyframes.length === 0) {
                const t = video.currentTime || 0;
                lastAutoKeyframeTime = t;
                trackerState.keyframes.push({
                    time: Number(t.toFixed(2)),
                    positions: JSON.parse(JSON.stringify(trackerState.tokenPositions))
                });
                renderKeyframeTicks();
            }
        }
    } catch (err) {
        console.error('[AWIM AI Frame Error]', err);
        updateAIStatus(`AI Error: ${(err?.message || 'Deteksi').slice(0, 22)}`, 'error');
    } finally {
        isDetecting = false;
    }
}

// Sample upper-torso jersey region: middle 40% width (30%..70%) and 20%..55% height (avoids head, shorts, and court floor)
function sampleUpperTorsoColorAndHSV(ctx, bx, by, bw, bh, maxW, maxH) {
    const sx = Math.max(0, Math.floor(bx + bw * 0.30));
    const sy = Math.max(0, Math.floor(by + bh * 0.20));
    const sw = Math.max(2, Math.min(maxW - sx, Math.floor(bw * 0.40)));
    const sh = Math.max(2, Math.min(maxH - sy, Math.floor(bh * 0.35)));
    try {
        const data = ctx.getImageData(sx, sy, sw, sh).data;
        let rSum = 0, gSum = 0, bSum = 0, count = 0;
        let sinH = 0, cosH = 0, satSum = 0, valSum = 0, chromaW = 0;

        for (let i = 0; i < data.length; i += 12) {
            const r = data[i], g = data[i + 1], b = data[i + 2];
            rSum += r; gSum += g; bSum += b;
            count++;

            const pxHsv = rgbToHsv(r, g, b);
            const w = 0.15 + pxHsv.s; // weight colorful jersey fabric higher than washed specular glare
            const rad = (pxHsv.h * Math.PI) / 180;
            sinH += Math.sin(rad) * w;
            cosH += Math.cos(rad) * w;
            satSum += pxHsv.s;
            valSum += pxHsv.v;
            chromaW += w;
        }
        if (!count) {
            return { rgb: { r: 128, g: 128, b: 128 }, hsv: { h: 0, s: 0, v: 0.5 } };
        }
        const rgb = {
            r: Math.round(rSum / count),
            g: Math.round(gSum / count),
            b: Math.round(bSum / count)
        };
        let domH = (Math.atan2(sinH / (chromaW || 1), cosH / (chromaW || 1)) * 180) / Math.PI;
        if (domH < 0) domH += 360;
        const hsv = {
            h: Number.isFinite(domH) ? domH : 0,
            s: satSum / count,
            v: valSum / count
        };
        return { rgb, hsv };
    } catch {
        return { rgb: { r: 128, g: 128, b: 128 }, hsv: { h: 0, s: 0, v: 0.5 } };
    }
}

function sampleUpperTorsoColor(ctx, bx, by, bw, bh, maxW, maxH) {
    return sampleUpperTorsoColorAndHSV(ctx, bx, by, bw, bh, maxW, maxH).rgb;
}

function hexToRgb(hex) {
    const clean = (hex || '#14B8A6').replace('#', '');
    const num = parseInt(clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean, 16);
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function suggestTeamByColor(rgb) {
    if (!rgb) return null;
    return classifyJerseyTeamHSV(rgbToHsv(rgb.r, rgb.g, rgb.b)).team;
}

function computeIoU(a, b) {
    const x1 = Math.max(a.x, b.x);
    const y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w);
    const y2 = Math.min(a.y + a.h, b.y + b.h);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    const union = a.w * a.h + b.w * b.h - inter;
    return union > 0 ? inter / union : 0;
}

// ============================================================
// 2D CONSTANT-VELOCITY KALMAN FILTER + HUNGARIAN MATCHING
// ============================================================
// State x = [u, v, vu, vv] at the bottom-center foot point; decoupled 2x2 covariance per axis
function createKalmanFoot(u, v) {
    return {
        u, v, vu: 0, vv: 0,
        // High initial velocity variance (1.2 norm^2/s^2) so fast handball drives converge by frame 2!
        pu: [0.0015, 0, 0, 1.2],
        pv: [0.0015, 0, 0, 1.2]
    };
}

function kalmanPredict1D(pos, vel, P, dt, qPos, qVel) {
    const nPos = pos + vel * dt;
    const nVel = vel;
    const p00 = P[0] + dt * (P[1] + P[2]) + dt * dt * P[3] + qPos;
    const p01 = P[1] + dt * P[3];
    const p10 = P[2] + dt * P[3];
    const p11 = P[3] + qVel;
    return { pos: nPos, vel: nVel, P: [p00, p01, p10, p11] };
}

function kalmanUpdate1D(pos, vel, P, z, rMeas) {
    const y = z - pos;
    const S = P[0] + rMeas;
    const invS = Math.abs(S) > 1e-9 ? (1 / S) : 0;
    const K0 = P[0] * invS;
    const K1 = P[2] * invS;
    const uPos = pos + K0 * y;
    const uVel = Math.max(-2.2, Math.min(2.2, vel + K1 * y));
    const uP = [
        (1 - K0) * P[0],
        (1 - K0) * P[1],
        P[2] - K1 * P[0],
        P[3] - K1 * P[1]
    ];
    return { pos: uPos, vel: uVel, P: uP };
}

function kalmanPredictTrack(kf, dtSec) {
    const dt = Math.max(0.015, Math.min(0.25, dtSec));
    const qPos = 0.0005 * dt;
    const qVel = 0.75 * dt;
    const ru = kalmanPredict1D(kf.u, kf.vu, kf.pu, dt, qPos, qVel);
    const rv = kalmanPredict1D(kf.v, kf.vv, kf.pv, dt, qPos, qVel);
    kf.u = ru.pos; kf.vu = ru.vel; kf.pu = ru.P;
    kf.v = rv.pos; kf.vv = rv.vel; kf.pv = rv.P;
    return { u: kf.u, v: kf.v, vu: kf.vu, vv: kf.vv };
}

function kalmanUpdateTrack(kf, measU, measV) {
    const rMeas = 0.0008;
    const ru = kalmanUpdate1D(kf.u, kf.vu, kf.pu, measU, rMeas);
    const rv = kalmanUpdate1D(kf.v, kf.vv, kf.pv, measV, rMeas);
    kf.u = ru.pos; kf.vu = ru.vel; kf.pu = ru.P;
    kf.v = rv.pos; kf.vv = rv.vel; kf.pv = rv.P;
}

// Exact Kuhn-Munkres (Hungarian) O(N^3) minimum-cost assignment for rectangular costMatrix [numRows][numCols]
function solveHungarianAssignment(costMatrix, maxValidCost) {
    const nRows = costMatrix.length;
    const nCols = nRows ? costMatrix[0].length : 0;
    if (!nRows || !nCols) return [];

    const n = Math.max(nRows, nCols);
    const BIG = 1e4;
    const a = Array.from({ length: n + 1 }, () => new Float64Array(n + 1));
    for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
            const c = (i < nRows && j < nCols && Number.isFinite(costMatrix[i][j])) ? costMatrix[i][j] : BIG;
            a[i + 1][j + 1] = c > maxValidCost ? BIG : c;
        }
    }

    const u = new Float64Array(n + 1);
    const v = new Float64Array(n + 1);
    const p = new Int32Array(n + 1);
    const way = new Int32Array(n + 1);

    for (let i = 1; i <= n; i++) {
        p[0] = i;
        let j0 = 0;
        const minv = new Float64Array(n + 1).fill(Infinity);
        const used = new Uint8Array(n + 1);
        do {
            used[j0] = 1;
            const i0 = p[j0];
            let delta = Infinity;
            let j1 = 0;
            for (let j = 1; j <= n; j++) {
                if (used[j]) continue;
                const cur = a[i0][j] - u[i0] - v[j];
                if (cur < minv[j]) {
                    minv[j] = cur;
                    way[j] = j0;
                }
                if (minv[j] < delta) {
                    delta = minv[j];
                    j1 = j;
                }
            }
            for (let j = 0; j <= n; j++) {
                if (used[j]) {
                    u[p[j]] += delta;
                    v[j] -= delta;
                } else {
                    minv[j] -= delta;
                }
            }
            j0 = j1;
        } while (p[j0] !== 0);

        do {
            const j1 = way[j0];
            p[j0] = p[j1];
            j0 = j1;
        } while (j0 !== 0);
    }

    const matches = [];
    for (let j = 1; j <= nCols; j++) {
        const i = p[j];
        if (i >= 1 && i <= nRows) {
            const cost = costMatrix[i - 1][j - 1];
            if (Number.isFinite(cost) && cost <= maxValidCost) {
                matches.push([i - 1, j - 1]);
            }
        }
    }
    return matches;
}

function updateTracksWithKalmanAndHungarian(detections, dtSec = 0.056, nowMs = performance.now(), forceConfirm = false) {
    const dt = Math.max(0.02, Math.min(0.25, dtSec));
    const UNMATCHABLE_COST = 999;
    const MAX_MATCH_COST = 1.65;

    // 1. Predict next bottom-center foot position & shifted bbox for every active track using its 2D Kalman state
    const predicted = activeTracks.map(tr => {
        if (!tr.kf) {
            const initFoot = getTrackFootUV(tr, false);
            tr.kf = createKalmanFoot(initFoot.u, initFoot.v);
        }
        const prevFootU = Number.isFinite(tr.footU) ? tr.footU : tr.kf.u;
        const prevFootV = Number.isFinite(tr.footV) ? tr.footV : tr.kf.v;
        const pred = kalmanPredictTrack(tr.kf, dt);
        const du = pred.u - prevFootU;
        const dv = pred.v - prevFootV;
        const predBbox = {
            x: tr.bbox.x + du,
            y: tr.bbox.y + dv,
            w: tr.bbox.w,
            h: tr.bbox.h
        };
        return { u: pred.u, v: pred.v, vu: pred.vu, vv: pred.vv, predBbox, prevFootU, prevFootV };
    });

    // 2. Build combined cost matrix: predicted foot distance + predicted bbox IoU + HSV similarity + momentum vector lock
    const matchedTracks = new Set();
    const usedDet = new Set();

    if (activeTracks.length > 0 && detections.length > 0) {
        const costMatrix = activeTracks.map((tr, tIdx) => {
            const pred = predicted[tIdx];
            const speed = Math.hypot(pred.vu, pred.vv);
            // Allow slightly wider gate while coasting through short 1-3 frame cross occlusions
            const maxFootGate = 0.16 + Math.min(0.10, tr.missedFrames * 0.025);

            return detections.map(det => {
                const detU = Number.isFinite(det.footU) ? det.footU : (det.bbox.x + det.bbox.w / 2);
                const detV = Number.isFinite(det.footV) ? det.footV : (det.bbox.y + det.bbox.h);
                const footDist = Math.hypot(pred.u - detU, pred.v - detV);
                const iou = computeIoU(pred.predBbox, det.bbox);

                if (footDist > maxFootGate && iou < 0.08) return UNMATCHABLE_COST;

                const hsvCost = (tr.hsv && det.hsv) ? hsvJerseyDistance(tr.hsv, det.hsv) : 0.2;

                // Momentum direction penalty: prevents ID swaps when two same-jersey players cross in opposite directions!
                let dirPenalty = 0;
                if ((tr.hits || 0) >= 2 && speed > 0.18) {
                    const dispU = detU - pred.prevFootU;
                    const dispV = detV - pred.prevFootV;
                    const dispMag = Math.hypot(dispU, dispV);
                    if (dispMag > 0.012) {
                        const cosSim = (dispU * pred.vu + dispV * pred.vv) / (dispMag * speed);
                        if (cosSim < -0.25) dirPenalty = 0.85; // opposite momentum vector!
                        else if (cosSim > 0.4) dirPenalty = -0.08;
                    }
                }

                return Math.max(0, (footDist / 0.14) * 0.58 + (1 - iou) * 0.24 + hsvCost * 0.18 + dirPenalty);
            });
        });

        const assignments = solveHungarianAssignment(costMatrix, MAX_MATCH_COST);

        assignments.forEach(([tIdx, dIdx]) => {
            matchedTracks.add(tIdx);
            usedDet.add(dIdx);

            const tr = activeTracks[tIdx];
            const pred = predicted[tIdx];
            const det = detections[dIdx];
            const detFootU = Number.isFinite(det.footU) ? det.footU : (det.bbox.x + det.bbox.w / 2);
            const detFootV = Number.isFinite(det.footV) ? det.footV : (det.bbox.y + det.bbox.h);

            // Bootstrap initial velocity on 2nd hit so Kalman momentum locks immediately before back-crosses!
            if ((tr.hits || 0) === 1 && dt > 0.01) {
                const bootVu = Math.max(-2.0, Math.min(2.0, (detFootU - pred.prevFootU) / dt));
                const bootVv = Math.max(-2.0, Math.min(2.0, (detFootV - pred.prevFootV) / dt));
                tr.kf.u = detFootU;
                tr.kf.v = detFootV;
                tr.kf.vu = bootVu;
                tr.kf.vv = bootVv;
            } else {
                kalmanUpdateTrack(tr.kf, detFootU, detFootV);
            }

            tr.vFootU = tr.kf.vu;
            tr.vFootV = tr.kf.vv;
            tr.vx = tr.kf.vu;
            tr.vy = tr.kf.vv;

            tr.bbox = det.bbox;
            tr.footU = tr.kf.u;
            tr.footV = tr.kf.v;
            tr.cx = det.cx;
            tr.cy = det.cy;
            tr.score = Number.isFinite(det.score) ? det.score : (tr.score || 0.75);
            tr.rgb = det.rgb;
            if (det.hsv) {
                tr.hsv = tr.hsv
                    ? {
                        h: det.hsv.h,
                        s: tr.hsv.s * 0.45 + det.hsv.s * 0.55,
                        v: tr.hsv.v * 0.45 + det.hsv.v * 0.55
                    }
                    : det.hsv;
            }
            tr.suggestedTeam = det.suggestedTeam;
            tr.rawIsReferee = Boolean(det.isReferee);

            // Track consecutive frames inside either 6m goal crease for automatic #1 GK lock
            const courtPt = projectToCourtCoords(tr.footU, tr.footV);
            const dTop = distanceToGoalMouth(courtPt, true);
            const dBot = distanceToGoalMouth(courtPt, false);
            const in6m = Math.min(dTop, dBot) <= 84;
            tr.gkCreaseFrames = in6m ? Math.min(30, (tr.gkCreaseFrames || 0) + 1) : 0;

            // Preserve GK override if this track is inside 6m with a contrasting GK jersey
            tr.isReferee = Boolean(det.isReferee) && !(in6m && Boolean(det.isReferee)) && !trackBindings[tr.trackId]?.gkLock;

            tr.missedFrames = 0;
            tr.hits = (tr.hits || 1) + 1;
            tr.lastUpdatePerfMs = nowMs;
        });
    }

    // 3. Coast unmatched tracks along their Kalman momentum vector during short occlusions (8-12 frames)
    activeTracks.forEach((tr, tIdx) => {
        if (matchedTracks.has(tIdx)) return;
        tr.missedFrames++;
        if (tr.kf) {
            tr.kf.vu *= 0.88;
            tr.kf.vv *= 0.88;
            tr.footU = Math.max(0.01, Math.min(0.99, tr.kf.u));
            tr.footV = Math.max(0.02, Math.min(0.99, tr.kf.v));
            tr.vFootU = tr.kf.vu;
            tr.vFootV = tr.kf.vv;
            tr.vx = tr.kf.vu;
            tr.vy = tr.kf.vv;
            tr.bbox = {
                x: Math.max(0, Math.min(1 - tr.bbox.w, tr.footU - tr.bbox.w / 2)),
                y: Math.max(0, Math.min(1 - tr.bbox.h, tr.footV - tr.bbox.h)),
                w: tr.bbox.w,
                h: tr.bbox.h
            };
        }
    });

    // 4. Spawn new Kalman-initialized tracks for unmatched detections
    detections.forEach((det, idx) => {
        if (usedDet.has(idx)) return;
        const detFootU = Number.isFinite(det.footU) ? det.footU : (det.bbox.x + det.bbox.w / 2);
        const detFootV = Number.isFinite(det.footV) ? det.footV : (det.bbox.y + det.bbox.h);
        const courtPt = projectToCourtCoords(detFootU, detFootV);
        const in6m = Math.min(distanceToGoalMouth(courtPt, true), distanceToGoalMouth(courtPt, false)) <= 84;
        const rawRef = Boolean(det.isReferee);

        activeTracks.push({
            trackId: `T${nextTrackSeq++}`,
            kf: createKalmanFoot(detFootU, detFootV),
            bbox: det.bbox,
            smoothBbox: { ...det.bbox },
            footU: detFootU,
            footV: detFootV,
            smoothFootU: detFootU,
            smoothFootV: detFootV,
            vFootU: 0,
            vFootV: 0,
            cx: det.cx,
            cy: det.cy,
            vx: 0,
            vy: 0,
            score: Number.isFinite(det.score) ? det.score : 0.75,
            rgb: det.rgb,
            hsv: det.hsv || (det.rgb ? rgbToHsv(det.rgb.r, det.rgb.g, det.rgb.b) : null),
            suggestedTeam: det.suggestedTeam,
            rawIsReferee: rawRef,
            isReferee: rawRef && !in6m,
            gkCreaseFrames: in6m ? (forceConfirm ? 2 : 1) : 0,
            missedFrames: 0,
            hits: forceConfirm ? MIN_CONFIRM_HITS : 1,
            lastUpdatePerfMs: nowMs
        });
    });

    // 5. Occlusion coasting window (AUTO_RELEASE_MISSED_FRAMES = 10 frames) & Off-Camera handling
    let offFrameChanged = false;
    activeTracks.forEach(tr => {
        const bound = trackBindings[tr.trackId];
        if (!bound) return;
        const key = playerKey(bound.team, bound.nomor);

        if (!bound.manual) {
            if (tr.missedFrames >= AUTO_RELEASE_MISSED_FRAMES) {
                delete tokenTargets[key]; // stop gliding; hold last known position
                delete trackBindings[tr.trackId];
            }
            return;
        }

        if (tr.missedFrames >= 18 && trackerState.tokenPositions[key] && !trackerState.tokenPositions[key].offFrame) {
            trackerState.tokenPositions[key].offFrame = true;
            delete tokenTargets[key];
            offFrameChanged = true;
        } else if (tr.missedFrames === 0 && trackerState.tokenPositions[key]?.offFrame) {
            trackerState.tokenPositions[key].offFrame = false;
            offFrameChanged = true;
        }
    });

    // Keep coasting tracks alive for 10 frames so occluded back-cross players smoothly re-acquire their ID!
    activeTracks = activeTracks.filter(tr => {
        const isBound = Boolean(trackBindings[tr.trackId]);
        const maxCoast = isBound ? 28 : ((tr.hits || 0) >= MIN_CONFIRM_HITS ? AUTO_RELEASE_MISSED_FRAMES : 4);
        const keep = tr.missedFrames < maxCoast;
        if (!keep && isBound) {
            const b = trackBindings[tr.trackId];
            delete tokenTargets[playerKey(b.team, b.nomor)];
            delete trackBindings[tr.trackId];
        }
        return keep;
    });

    if (offFrameChanged) {
        renderOffFrameTray();
        renderRosters();
    }

    // Deduplicate overlapping tracks on the same player so duplicate rings/badges never stack
    deduplicateOverlappingTracks();

    // Automatic track -> roster assignment (GK lock + 7v7 cap + HSV clustering + phase badge)
    autoAssignTracksToRoster();
}

function deduplicateOverlappingTracks() {
    if (activeTracks.length < 2) return;
    const toDrop = new Set();
    for (let i = 0; i < activeTracks.length; i++) {
        if (toDrop.has(i)) continue;
        const a = activeTracks[i];
        // Never merge an established track that is coasting through a cross occlusion!
        if (a.missedFrames > 0) continue;
        const fa = getTrackFootUV(a, false);
        for (let j = i + 1; j < activeTracks.length; j++) {
            if (toDrop.has(j)) continue;
            const b = activeTracks[j];
            if (b.missedFrames > 0) continue;
            // Only deduplicate when at least one track is a newly spawned duplicate ghost and velocities are not opposing
            if ((a.hits || 0) > 3 && (b.hits || 0) > 3) continue;
            const velDiff = Math.hypot((a.vFootU || 0) - (b.vFootU || 0), (a.vFootV || 0) - (b.vFootV || 0));
            if (velDiff > 0.18) continue;

            const fb = getTrackFootUV(b, false);
            const footDist = Math.hypot(fa.u - fb.u, fa.v - fb.v);
            const iou = computeIoU(a.bbox, b.bbox);
            if (footDist < 0.018 && iou > 0.62) {
                const bindA = trackBindings[a.trackId];
                const bindB = trackBindings[b.trackId];
                const prioA = (bindA ? (bindA.manual ? 10 : 5) : 0) + (a.hits || 0);
                const prioB = (bindB ? (bindB.manual ? 10 : 5) : 0) + (b.hits || 0);
                const dropIdx = prioA >= prioB ? j : i;
                const dropTr = activeTracks[dropIdx];
                if (trackBindings[dropTr.trackId] && !trackBindings[dropTr.trackId].manual) {
                    const ob = trackBindings[dropTr.trackId];
                    delete tokenTargets[playerKey(ob.team, ob.nomor)];
                    delete trackBindings[dropTr.trackId];
                }
                toDrop.add(dropIdx);
                if (dropIdx === i) break;
            }
        }
    }
    if (toDrop.size > 0) {
        activeTracks = activeTracks.filter((_, idx) => !toDrop.has(idx));
    }
}

// Keep backwards-compatible alias
const updateTracksWithIoUAndCentroid = updateTracksWithKalmanAndHungarian;

function smoothAndRenderTracks() {
    let needFullTokenRebuild = false;
    const alpha = 0.35;
    const now = performance.now();

    activeTracks.forEach(tr => {
        // Short-term velocity prediction between detection ticks for responsive fast-break motion
        const dtPred = tr.missedFrames === 0
            ? Math.min(0.14, Math.max(0, (now - (tr.lastUpdatePerfMs || now)) / 1000))
            : 0;
        const targetX = Math.max(0, Math.min(1 - tr.bbox.w, tr.bbox.x + (tr.vx || 0) * dtPred));
        const targetY = Math.max(0, Math.min(1 - tr.bbox.h, tr.bbox.y + (tr.vy || 0) * dtPred));

        tr.smoothBbox.x += (targetX - tr.smoothBbox.x) * alpha;
        tr.smoothBbox.y += (targetY - tr.smoothBbox.y) * alpha;
        tr.smoothBbox.w += (tr.bbox.w - tr.smoothBbox.w) * alpha;
        tr.smoothBbox.h += (tr.bbox.h - tr.smoothBbox.h) * alpha;

        // Smooth bottom-center foot-ring ground point (single source of truth for video ring + vertical court)
        const baseFootU = Number.isFinite(tr.footU) ? tr.footU : (tr.bbox.x + tr.bbox.w / 2);
        const baseFootV = Number.isFinite(tr.footV) ? tr.footV : (tr.bbox.y + tr.bbox.h);
        const predFootU = Math.max(0, Math.min(1, baseFootU + (tr.vFootU ?? tr.vx ?? 0) * dtPred));
        const predFootV = Math.max(0, Math.min(1, baseFootV + (tr.vFootV ?? tr.vy ?? 0) * dtPred));
        if (!Number.isFinite(tr.smoothFootU)) tr.smoothFootU = predFootU;
        if (!Number.isFinite(tr.smoothFootV)) tr.smoothFootV = predFootV;
        tr.smoothFootU += (predFootU - tr.smoothFootU) * alpha;
        tr.smoothFootV += (predFootV - tr.smoothFootV) * alpha;

        // Update court target for bound (manual or auto-assigned) tracks that are currently visible
        const bound = trackBindings[tr.trackId];
        if (!bound || !autoFollowEnabled) return;
        const maxMissed = bound.manual ? 18 : AUTO_RELEASE_MISSED_FRAMES;
        if (tr.missedFrames >= maxMissed) return; // hold last known position while undetected

        const key = playerKey(bound.team, bound.nomor);
        if (dragContext && playerKey(dragContext.side, dragContext.nomor) === key) return;
        if (isPlayerManuallyLocked(key)) return;

        const courtPt = getTrackFootCourtPoint(tr, true);
        if (!courtPt) return;

        if (!trackerState.tokenPositions[key]) {
            trackerState.tokenPositions[key] = { x: courtPt.x, y: courtPt.y, offFrame: false };
            needFullTokenRebuild = true;
        } else if (trackerState.tokenPositions[key].offFrame && tr.missedFrames === 0) {
            trackerState.tokenPositions[key].offFrame = false;
            needFullTokenRebuild = true;
        }
        tokenTargets[key] = { x: courtPt.x, y: courtPt.y };
    });

    renderTrackBoxesDOM();

    if (needFullTokenRebuild) {
        renderCourtTokens();
        renderOffFrameTray();
        renderRosters();
    }

    // Continuous lerp render of the vertical court tokens toward their tracked targets
    const anyMoved = renderCourtCanvas(now);

    if (anyMoved) {
        const video = document.getElementById('tactical-video');
        const t = video?.currentTime || 0;
        if (video && !video.paused && Math.abs(t - lastAutoKeyframeTime) >= 1.5) {
            lastAutoKeyframeTime = t;
            const snapshot = JSON.parse(JSON.stringify(trackerState.tokenPositions));
            const existingIdx = trackerState.keyframes.findIndex(k => Math.abs(k.time - t) < 0.5);
            const kf = { time: Number(t.toFixed(2)), positions: snapshot };
            if (existingIdx >= 0) trackerState.keyframes[existingIdx] = kf;
            else trackerState.keyframes.push(kf);
            trackerState.keyframes.sort((a, b) => a.time - b.time);
            renderKeyframeTicks();
        }
    }
}

function renderTrackBoxesDOM() {
    // Legacy DOM full-body boxes replaced by lightweight canvas foot-ring + stick pointers
    renderAIOverlayCanvas();
}

// ============================================================
// 1-CLICK PLAYER BINDING & RE-LINKING MODAL
// ============================================================
function openTrackBindModal(trackId) {
    activeBindTrackId = trackId;
    const tr = activeTracks.find(t => t.trackId === trackId);
    const bound = trackBindings[trackId];

    document.getElementById('bind-modal-title').textContent = bound
        ? `🔄 Re-Link Track ${trackId}`
        : `🤖 Hubungkan Track ${trackId} ke Pemain`;

    const infoEl = document.getElementById('bind-track-info');
    const rgbStr = tr?.rgb ? `rgb(${tr.rgb.r},${tr.rgb.g},${tr.rgb.b})` : '#64748B';
    const sugSide = tr?.isReferee ? null : (tr?.autoTeam || tr?.suggestedTeam || null);
    const sugName = tr?.isReferee
        ? 'UNASSIGNED / REFEREE'
        : sugSide === 'A'
            ? trackerState.teamA.name
            : sugSide === 'B'
                ? trackerState.teamB.name
                : 'UNASSIGNED / REFEREE';
    infoEl.innerHTML = `
        <span>Track ID: <strong>${escapeHtml(trackId)}</strong> | Dugaan Tim: <strong>${escapeHtml(sugName)}</strong></span>
        <span style="display:inline-flex;align-items:center;gap:5px;">
            Warna Jersey: <span style="width:14px;height:14px;border-radius:4px;background:${rgbStr};border:1px solid #fff;display:inline-block;"></span>
        </span>
    `;

    // 1-Click active player shortcut
    const quickWrap = document.getElementById('bind-quick-active-wrap');
    if (trackerState.selectedPlayer) {
        const { team, nomor } = trackerState.selectedPlayer;
        const tObj = team === 'A' ? trackerState.teamA : trackerState.teamB;
        const pObj = tObj.players.find(p => p.nomor === nomor);
        document.getElementById('btn-bind-active-player').textContent =
            `⚡ 1-Klik Hubungkan ke ${tObj.name} #${nomor} ${pObj?.nama || ''}`;
        quickWrap.style.display = 'block';
    } else {
        quickWrap.style.display = 'none';
    }

    document.getElementById('bind-label-A').textContent = `${trackerState.teamA.name} (Court)`;
    document.getElementById('bind-label-B').textContent = `${trackerState.teamB.name} (Court)`;
    renderBindTeamList('A');
    renderBindTeamList('B');

    document.getElementById('btn-unbind-track').style.display = bound ? 'inline-block' : 'none';
    document.getElementById('modal-track-bind').style.display = 'flex';
}

function renderBindTeamList(side) {
    const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
    const listEl = document.getElementById(`bind-list-${side}`);
    listEl.innerHTML = '';

    const courtPlayers = team.players.filter(p => team.playerState[p.nomor] === 'court');
    courtPlayers.forEach(p => {
        const existingTrack = Object.keys(trackBindings).find(
            tid => trackBindings[tid].team === side && trackBindings[tid].nomor === p.nomor
        );
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `tt-bind-pbtn ${existingTrack ? 'already-bound' : ''}`;
        btn.innerHTML = `
            <span>#${escapeHtml(p.nomor)} ${escapeHtml(p.nama)}</span>
            <span style="font-size:10px;color:var(--text-muted);">${existingTrack ? existingTrack : p.posisi}</span>
        `;
        btn.onclick = () => {
            assignTrackToPlayer(activeBindTrackId, side, p.nomor);
            closeModal('modal-track-bind');
        };
        listEl.appendChild(btn);
    });
}

function bindTrackToActivePlayer() {
    if (!activeBindTrackId || !trackerState.selectedPlayer) return;
    assignTrackToPlayer(activeBindTrackId, trackerState.selectedPlayer.team, trackerState.selectedPlayer.nomor);
    closeModal('modal-track-bind');
}

function assignTrackToPlayer(trackId, side, nomor) {
    // Manual bind/re-link: remove any previous track bound to this same player (manual or auto)
    releaseBindingsForPlayer(side, nomor, false);
    const key = playerKey(side, nomor);
    delete manualLockUntil[key];
    trackBindings[trackId] = { team: side, nomor, manual: true, auto: false };

    // Immediately project and move bound player's token on Vertical Full Court
    const tr = activeTracks.find(t => t.trackId === trackId);
    if (tr) {
        const courtPt = getTrackFootCourtPoint(tr, true);
        if (courtPt) {
            trackerState.tokenPositions[key] = {
                x: courtPt.x,
                y: courtPt.y,
                offFrame: false
            };
            tokenTargets[key] = { x: courtPt.x, y: courtPt.y };
        }
    }

    selectPlayer(side, nomor);
    renderTrackBoxesDOM();
    renderOffFrameTray();
    const teamName = side === 'A' ? trackerState.teamA.name : trackerState.teamB.name;
    showToast(`🔒 ${trackId} dikunci manual ke ${teamName} #${nomor}`);
}

function unbindCurrentTrack() {
    if (activeBindTrackId && trackBindings[activeBindTrackId]) {
        const b = trackBindings[activeBindTrackId];
        delete tokenTargets[playerKey(b.team, b.nomor)];
        delete trackBindings[activeBindTrackId];
        renderTrackBoxesDOM();
        showToast(`Tautan ${activeBindTrackId} dilepas`);
    }
    closeModal('modal-track-bind');
}
