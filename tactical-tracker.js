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
    showVideoMarkers: true,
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
    // Reset transient AI tracks & FPS state for the newly loaded video
    activeTracks = [];
    trackBindings = {};
    tokenTargets = {};
    liveCourtPoints = [];
    liveCourtLocked = false;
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
            if (liveCourtEnabled) runLiveCourtDetectionFromVideo();
            if (autoTrackEnabled) runDetectionFrame(true);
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
    if (!trackerState.showVideoMarkers) return;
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
    inputSize: 320,
    confThreshold: 0.34,
    iouThreshold: 0.45,
    maxDetections: 22
};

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

let calibrationPoints = []; // [{ u, v }] manual 4-point calibration (1:FarGoal, 2:NearGoal, 3:NearOpp, 4:FarOpp)
let liveCourtEnabled = false;   // [🟢 Live AI Lapangan: ON/OFF]
let liveCourtPoints = [];       // [{ u, v }] auto-detected & locked/smoothed 4-point court polygon
let liveCourtLocked = false;    // Detect-Once & Lock flag: locks homography while camera is static
let courtAnchorBgSig = null;    // Downscaled arena perimeter luminance signature for camera-motion check
let lastLiveCourtDetectMs = 0;
let lastCameraMotionCheckMs = 0;
const LIVE_COURT_INTERVAL_MS = 500;
const CAMERA_MOTION_CHECK_MS = 1000; // Lightweight ~1s background shift check
const CAMERA_PAN_THRESHOLD = 16.0;   // Mean perimeter luminance shift indicating genuine camera pan/shake
const CAMERA_LOCK_THRESHOLD = 10.0;  // Re-lock threshold once camera stabilizes

let homographyMatrix = null;    // Video (u, v) -> Vertical Court (X, Y)
let invHomographyMatrix = null; // Vertical Court (X, Y) -> Video (u, v) for floor grid overlay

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
        wrap.addEventListener('mousemove', (e) => {
            if (calibrationMode || !autoTrackEnabled || trackerState.mode !== 'video') {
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
            if (hoveredTrackId !== null) {
                hoveredTrackId = null;
                wrap.classList.remove('ai-track-hover');
                renderAIOverlayCanvas();
            }
        });
        // Capture-phase click so clicking a foot-ring / stick opens bind modal instead of dropping a pin
        wrap.addEventListener('click', (e) => {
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

    window.addEventListener('resize', () => {
        renderAIOverlayCanvas();
    });
    loadSavedCalibration();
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

// Compute 90°-rotated destination corners on Vertical Full Court (X: 10..290, Y: 10..550)
// Point order clicked on horizontal video:
//   1: Far Goal Corner, 2: Near Goal Corner, 3: Near Midline/Opposite, 4: Far Midline/Opposite
function getCalibrationDstCorners(srcPts) {
    let yGoal, yOpp;
    if (calibrationScope === 'half_top') {
        yGoal = 10;  // normY = 0.0 (Top Goal)
        yOpp  = 280; // normY = 0.5 (Center Line)
    } else if (calibrationScope === 'half_bottom') {
        yGoal = 550; // normY = 1.0 (Bottom Goal)
        yOpp  = 280; // normY = 0.5 (Center Line)
    } else {
        // Full Court
        yGoal = flipGoalOrientation ? 550 : 10;
        yOpp  = flipGoalOrientation ? 10  : 550;
    }

    // Match polygon winding (CCW when goal is on left of video, CW when goal is on right)
    // so horizontal videoX -> vertical courtY and depth videoY -> horizontal courtX with zero mirror/twist
    const srcCCW = polygonSignedArea2(srcPts) <= 0;
    const goalIsTop = yGoal < yOpp;
    let xFar, xNear;
    if (goalIsTop) {
        xFar  = srcCCW ? 290 : 10;
        xNear = srcCCW ? 10  : 290;
    } else {
        xFar  = srcCCW ? 10  : 290;
        xNear = srcCCW ? 290 : 10;
    }

    return [
        { x: xFar,  y: yGoal }, // 1: Sudut Atas Garis Gawang
        { x: xNear, y: yGoal }, // 2: Sudut Bawah Garis Gawang
        { x: xNear, y: yOpp  }, // 3: Sudut Bawah Garis Tengah / Lawan
        { x: xFar,  y: yOpp  }  // 4: Sudut Atas Garis Tengah / Lawan
    ];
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
    return Math.abs(polygonSignedArea2(pts)) > 0.015;
}

function rebuildHomographyMatrices() {
    const activePts = getActiveCourtPolygon();
    if (isValidQuad(activePts)) {
        const dst = getCalibrationDstCorners(activePts);
        homographyMatrix = computeHomography(activePts, dst);
        invHomographyMatrix = homographyMatrix
            ? computeHomography(
                dst.map(p => ({ u: p.x, v: p.y })),
                activePts.map(p => ({ x: p.u, y: p.v }))
            )
            : null;
    } else {
        homographyMatrix = null;
        invHomographyMatrix = null;
    }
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
            calibrationPoints = entry.points.length === 4 ? entry.points : [];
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
        courtAnchorBgSig = null;
        runLiveCourtDetectionFromVideo(true);
        updateLiveCourtButtonUI();
        startTrackingLoop();
        showToast(liveCourtLocked
            ? '🟢 AI Lapangan terdeteksi & DIKUNCI (0 jitter selama kamera statis)'
            : '🟢 Live AI Lapangan aktif: Mendeteksi batas lapangan...');
    } else {
        liveCourtLocked = false;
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
        if (camShift < CAMERA_PAN_THRESHOLD) {
            // Static camera -> keep homography 100% locked (zero tactical map jitter!)
            return true;
        }
        // Genuine camera pan / shake detected -> unlock for smooth recalibration!
        liveCourtLocked = false;
        updateLiveCourtButtonUI();
    }

    // 1. Sample central playing floor seed patch to estimate dominant court floor RGB
    const rs = [], gs = [], bs = [];
    const x0 = Math.floor(w * 0.26), x1 = Math.floor(w * 0.74);
    const y0 = Math.floor(h * 0.40), y1 = Math.floor(h * 0.80);
    for (let y = y0; y <= y1; y += 4) {
        for (let x = x0; x <= x1; x += 4) {
            const idx = (y * w + x) * 4;
            const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            if (lum < 20 || lum > 235) continue; // skip black borders & bright white paint lines
            rs.push(r); gs.push(g); bs.push(b);
        }
    }
    if (rs.length < 24) return false;
    rs.sort((a, b) => a - b);
    gs.sort((a, b) => a - b);
    bs.sort((a, b) => a - b);
    const floorR = medianOfSorted(rs);
    const floorG = medianOfSorted(gs);
    const floorB = medianOfSorted(bs);

    const dists = [];
    for (let y = y0; y <= y1; y += 6) {
        for (let x = x0; x <= x1; x += 6) {
            const idx = (y * w + x) * 4;
            dists.push(Math.hypot(imgData[idx] - floorR, imgData[idx + 1] - floorG, imgData[idx + 2] - floorB));
        }
    }
    dists.sort((a, b) => a - b);
    const mad = medianOfSorted(dists);
    const floorTol = Math.max(38, Math.min(72, mad * 2.3 + 26));

    const isFloorAt = (px, py) => {
        const idx = (py * w + px) * 4;
        const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
        return Math.hypot(r - floorR, g - floorG, b - floorB) <= floorTol;
    };
    const isBrightLineAt = (px, py) => {
        const idx = (py * w + px) * 4;
        const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        return (0.299 * r + 0.587 * g + 0.114 * b) >= 178 && (mx - mn) <= 62;
    };

    // 2. Scan 16 vertical strips to locate Far Sideline (top) & Near Sideline (bottom)
    const numStrips = 16;
    const topPts = [], botPts = [];
    const scanYMin = Math.floor(h * 0.14);
    const scanYMax = Math.floor(h * 0.96);

    for (let s = 0; s < numStrips; s++) {
        const u = 0.05 + (0.90 * (s + 0.5)) / numStrips;
        const px = Math.min(w - 2, Math.max(1, Math.round(u * w)));
        let firstFloorY = -1, lastFloorY = -1;

        for (let py = scanYMin; py <= scanYMax - 6; py += 2) {
            let hits = 0;
            for (let k = 0; k < 6; k += 2) {
                if (isFloorAt(px, py + k)) hits++;
            }
            if (hits >= 2) {
                if (firstFloorY < 0) firstFloorY = py;
                lastFloorY = py + 4;
            }
        }
        if (firstFloorY > 0 && lastFloorY > firstFloorY && (lastFloorY - firstFloorY) >= h * 0.24) {
            // Snap to bright white sideline paint near floor edge if present
            for (let dy = -5; dy <= 5; dy++) {
                const ty = Math.max(1, Math.min(h - 2, firstFloorY + dy));
                if (isBrightLineAt(px, ty)) { firstFloorY = ty; break; }
            }
            for (let dy = 5; dy >= -5; dy--) {
                const by = Math.max(1, Math.min(h - 2, lastFloorY + dy));
                if (isBrightLineAt(px, by)) { lastFloorY = by; break; }
            }
            topPts.push({ u, v: firstFloorY / h });
            botPts.push({ u, v: lastFloorY / h });
        }
    }
    if (topPts.length < 5) return false;

    const fitLineUV = (pts, maxSlope = 0.18) => {
        const mid = pts.length >> 1;
        const leftV = medianOfSorted(pts.slice(0, mid).map(p => p.v).sort((a, b) => a - b));
        const rightV = medianOfSorted(pts.slice(mid).map(p => p.v).sort((a, b) => a - b));
        const leftU = pts[mid >> 1].u;
        const rightU = pts[mid + ((pts.length - mid) >> 1)].u;
        const rawSlope = (rightU > leftU) ? (rightV - leftV) / (rightU - leftU) : 0;
        const slope = Math.max(-maxSlope, Math.min(maxSlope, rawSlope));
        const vCenter = (leftV + rightV) * 0.5;
        const uCenter = (leftU + rightU) * 0.5;
        const v0 = vCenter - slope * uCenter;
        return u => Math.max(0.04, Math.min(0.98, v0 + slope * u));
    };

    const vFarFn = fitLineUV(topPts, 0.18);
    const vNearFn = fitLineUV(botPts, 0.18);

    // 3. Scan horizontal chords across court depth to locate Left (Goal) & Right (Midline/Opposite) edges
    const leftUs = [], rightUs = [];
    const numChords = 10;
    for (let c = 0; c < numChords; c++) {
        const t = 0.10 + (0.80 * c) / (numChords - 1);
        const vMid = vFarFn(0.5) * (1 - t) + vNearFn(0.5) * t;
        const py = Math.max(2, Math.min(h - 3, Math.round(vMid * h)));

        // Left edge scan (u = 0.01 .. 0.44)
        let uL = 0.03;
        for (let px = Math.floor(w * 0.01); px <= Math.floor(w * 0.44); px += 2) {
            if (isFloorAt(px, py) && isFloorAt(Math.min(w - 1, px + 3), py)) {
                uL = px / w;
                for (let dx = -4; dx <= 6; dx++) {
                    const lx = Math.max(1, Math.min(w - 2, px + dx));
                    if (isBrightLineAt(lx, py)) { uL = lx / w; break; }
                }
                break;
            }
        }
        // Right edge scan (u = 0.99 .. 0.56)
        let uR = 0.97;
        for (let px = Math.floor(w * 0.99); px >= Math.floor(w * 0.56); px -= 2) {
            if (isFloorAt(px, py) && isFloorAt(Math.max(0, px - 3), py)) {
                uR = px / w;
                for (let dx = 4; dx >= -6; dx--) {
                    const rx = Math.max(1, Math.min(w - 2, px + dx));
                    if (isBrightLineAt(rx, py)) { uR = rx / w; break; }
                }
                break;
            }
        }
        leftUs.push({ t, u: uL });
        rightUs.push({ t, u: uR });
    }

    const halfC = numChords >> 1;
    let uFarLeft   = medianOfSorted(leftUs.slice(0, halfC).map(p => p.u).sort((a, b) => a - b));
    let uNearLeft  = medianOfSorted(leftUs.slice(halfC).map(p => p.u).sort((a, b) => a - b));
    let uFarRight  = medianOfSorted(rightUs.slice(0, halfC).map(p => p.u).sort((a, b) => a - b));
    let uNearRight = medianOfSorted(rightUs.slice(halfC).map(p => p.u).sort((a, b) => a - b));

    // Enforce perspective sanity so quad never collapses
    if (uFarRight - uFarLeft < 0.36) { uFarLeft = Math.min(uFarLeft, 0.16); uFarRight = Math.max(uFarRight, 0.84); }
    if (uNearRight - uNearLeft < 0.44) { uNearLeft = Math.min(uNearLeft, 0.06); uNearRight = Math.max(uNearRight, 0.94); }

    const rawQuad = [
        { u: uFarLeft,   v: vFarFn(uFarLeft)   }, // 1: Far Goal Corner
        { u: uNearLeft,  v: vNearFn(uNearLeft) }, // 2: Near Goal Corner
        { u: uNearRight, v: vNearFn(uNearRight) }, // 3: Near Midline/Opposite
        { u: uFarRight,  v: vFarFn(uFarRight)  }  // 4: Far Midline/Opposite
    ];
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
    if (!calibrationMode) return;
    if (calibrationPoints.length >= 4) {
        showToast('4 titik sudah lengkap. Klik Reset jika ingin mengulang.');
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
        rebuildHomographyMatrices();
        saveCalibrationToStorage();
        showToast('📐 Kalibrasi 4 titik tersimpan! Grid gawang & garis 6m/9m aktif.');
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

function projectCourtToVideoPx(courtX, courtY, vRect) {
    if (!invHomographyMatrix) return null;
    const h = invHomographyMatrix;
    const w = h[6] * courtX + h[7] * courtY + h[8];
    if (Math.abs(w) < 1e-6) return null;
    const u = (h[0] * courtX + h[1] * courtY + h[2]) / w;
    const v = (h[3] * courtX + h[4] * courtY + h[5]) / w;
    if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
    return { x: vRect.rx + u * vRect.rw, y: vRect.ry + v * vRect.rh };
}

function buildCourtGoalArcPoints(isTopGoal, radius) {
    const yBase = isTopGoal ? 10 : 550;
    const dir = isTopGoal ? 1 : -1;
    const pts = [];
    // Left arc around left goalpost (129, yBase), clipped to left sideline X >= 10
    const cosMinLeft = Math.max(-1, (10 - 129) / radius);
    const thetaStart = Math.acos(cosMinLeft); // PI when radius=84 (6m), ~2.80 rad when radius=126 (9m)
    const stepsArc = 10;
    for (let i = 0; i <= stepsArc; i++) {
        const th = thetaStart - (thetaStart - Math.PI / 2) * (i / stepsArc);
        pts.push({ x: 129 + radius * Math.cos(th), y: yBase + dir * radius * Math.sin(th) });
    }
    // Straight 3m segment parallel to goal line (129..171)
    for (let i = 1; i <= 3; i++) {
        pts.push({ x: 129 + (42 * i) / 4, y: yBase + dir * radius });
    }
    // Right arc around right goalpost (171, yBase), clipped to right sideline X <= 290
    const cosMaxRight = Math.min(1, (290 - 171) / radius);
    const thetaEnd = Math.acos(cosMaxRight); // 0 when radius=84 (6m), ~0.34 rad when radius=126 (9m)
    for (let i = 0; i <= stepsArc; i++) {
        const th = Math.PI / 2 - (Math.PI / 2 - thetaEnd) * (i / stepsArc);
        pts.push({ x: 171 + radius * Math.cos(th), y: yBase + dir * radius * Math.sin(th) });
    }
    return pts;
}

function strokeProjectedPolyline(ctx, courtPts, vRect, closePoly = false) {
    const pxPts = courtPts.map(p => projectCourtToVideoPx(p.x, p.y, vRect)).filter(Boolean);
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
    const yGoal = isTopGoal ? 10 : 550;
    const dir = isTopGoal ? 1 : -1;
    const accent = isTopGoal ? '#F59E0B' : '#14B8A6';

    // 6m Goal Area Crease (filled translucent + solid arc)
    const arc6m = buildCourtGoalArcPoints(isTopGoal, 84);
    const poly6m = [{ x: 45, y: yGoal }, ...arc6m, { x: 255, y: yGoal }];
    const px6m = poly6m.map(p => projectCourtToVideoPx(p.x, p.y, vRect)).filter(Boolean);
    if (px6m.length >= 4) {
        ctx.save();
        ctx.beginPath();
        px6m.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.closePath();
        ctx.globalAlpha = 0.09 * alphaMul;
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = 0.55 * alphaMul;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.4;
    if (ctx.setLineDash) ctx.setLineDash([]);
    strokeProjectedPolyline(ctx, arc6m, vRect, false);

    // 7m Penalty Mark & 4m GK mark
    const y7m = yGoal + dir * 98;
    const y4m = yGoal + dir * 56;
    strokeProjectedPolyline(ctx, [{ x: 142, y: y7m }, { x: 158, y: y7m }], vRect, false);
    strokeProjectedPolyline(ctx, [{ x: 145, y: y4m }, { x: 155, y: y4m }], vRect, false);

    // 9m Free-Throw Dashed Arc
    ctx.globalAlpha = 0.44 * alphaMul;
    ctx.lineWidth = 1.25;
    if (ctx.setLineDash) ctx.setLineDash([5, 4]);
    const arc9m = buildCourtGoalArcPoints(isTopGoal, 126);
    strokeProjectedPolyline(ctx, arc9m, vRect, false);

    // Goal Mouth (3m posts X: 129..171 on goal line)
    if (ctx.setLineDash) ctx.setLineDash([]);
    ctx.globalAlpha = 0.85 * alphaMul;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.4;
    strokeProjectedPolyline(ctx, [{ x: 129, y: yGoal }, { x: 171, y: yGoal }], vRect, false);
    ctx.restore();
}

function drawCalibratedCourtGrid(ctx, vRect) {
    const { rx, ry, rw, rh } = vRect;
    const activePts = getActiveCourtPolygon();
    const isLivePoly = !calibrationMode && liveCourtEnabled && liveCourtPoints.length === 4;
    const ptsPx = activePts.map(p => ({ x: rx + p.u * rw, y: ry + p.v * rh }));
    const alphaMul = calibrationMode ? 1.25 : (isLivePoly ? 0.85 : 0.72);

    // If < 4 points clicked so far, draw in-progress polygon & numbered handles
    if (activePts.length < 4 || !invHomographyMatrix) {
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

    // Full 4-point calibrated / live-detected perspective court & goal alignment grid
    ctx.save();
    const yMin = calibrationScope === 'half_bottom' ? 280 : 10;
    const yMax = calibrationScope === 'half_top' ? 280 : 550;

    // Outer calibrated / live-detected court boundary
    ctx.globalAlpha = (isLivePoly ? 0.52 : 0.36) * alphaMul;
    ctx.strokeStyle = isLivePoly ? '#22C55E' : '#38BDF8';
    ctx.lineWidth = isLivePoly ? 1.7 : 1.3;
    if (ctx.setLineDash) ctx.setLineDash(isLivePoly ? [8, 4] : []);
    strokeProjectedPolyline(ctx, [
        { x: 10, y: yMin }, { x: 290, y: yMin },
        { x: 290, y: yMax }, { x: 10, y: yMax }
    ], vRect, true);

    if (isLivePoly && ptsPx[0]) {
        if (ctx.setLineDash) ctx.setLineDash([]);
        ctx.globalAlpha = 0.88;
        ctx.fillStyle = 'rgba(11, 27, 43, 0.88)';
        const badgeTxt = liveCourtLocked ? '🟢 AI COURT 🔒 LOCKED' : '🟢 AI COURT (PANNING)';
        ctx.fillRect(ptsPx[0].x + 4, Math.max(6, ptsPx[0].y - 18), 118, 14);
        ctx.fillStyle = liveCourtLocked ? '#86EFAC' : '#FDE047';
        ctx.font = '700 9.5px Barlow, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeTxt, ptsPx[0].x + 8, Math.max(13, ptsPx[0].y - 11));
    }

    // Subtle longitudinal center axis guide (X = 150) for goal-to-midline symmetry check
    ctx.globalAlpha = 0.22 * alphaMul;
    if (ctx.setLineDash) ctx.setLineDash([4, 5]);
    strokeProjectedPolyline(ctx, [{ x: 150, y: yMin }, { x: 150, y: yMax }], vRect, false);

    // Center Line (Y = 280) & Center Circle arc
    if (ctx.setLineDash) ctx.setLineDash([]);
    ctx.globalAlpha = 0.42 * alphaMul;
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.3;
    strokeProjectedPolyline(ctx, [{ x: 10, y: 280 }, { x: 290, y: 280 }], vRect, false);

    const circlePts = [];
    for (let i = 0; i <= 24; i++) {
        const th = (Math.PI * 2 * i) / 24;
        const cy = 280 + 24 * Math.sin(th);
        if (cy >= yMin - 1 && cy <= yMax + 1) {
            circlePts.push({ x: 150 + 24 * Math.cos(th), y: cy });
        }
    }
    if (circlePts.length >= 2) {
        strokeProjectedPolyline(ctx, circlePts, vRect, calibrationScope === 'full');
    }
    ctx.restore();

    // Draw 6m, 7m, 9m & Goal Mouth for visible goal(s)
    if (calibrationScope === 'half_top' || calibrationScope === 'full') {
        drawCalibratedGoalZone(ctx, true, vRect, alphaMul);
    }
    if (calibrationScope === 'half_bottom' || calibrationScope === 'full') {
        drawCalibratedGoalZone(ctx, false, vRect, alphaMul);
    }

    // Highlight Goal Line edge (Point 1 -> Point 2) & show corner handles while calibrating
    if (calibrationMode) {
        ctx.save();
        ctx.strokeStyle = '#14B8A6';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(ptsPx[0].x, ptsPx[0].y);
        ctx.lineTo(ptsPx[1].x, ptsPx[1].y);
        ctx.stroke();

        ptsPx.forEach((p, idx) => {
            ctx.fillStyle = idx < 2 ? '#14B8A6' : '#F59E0B';
            ctx.beginPath();
            ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#06121C';
            ctx.font = 'bold 10px Barlow, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(idx + 1), p.x, p.y);

            const tag = CALIBRATION_POINT_TAGS[idx] || '';
            if (tag) {
                ctx.fillStyle = 'rgba(11, 27, 43, 0.85)';
                const tw = ctx.measureText(tag).width + 8;
                ctx.fillRect(p.x - tw / 2, p.y + 10, tw, 13);
                ctx.fillStyle = '#F8FAFC';
                ctx.font = '600 9.5px Barlow, sans-serif';
                ctx.fillText(tag, p.x, p.y + 16.5);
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

    // 2. Lightweight Foot-Ring + Directional/Center Stick Pointer Markers
    ctx.save();
    ctx.font = '700 10.5px "Barlow Condensed", Barlow, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    activeTracks.forEach(tr => {
        if (tr.missedFrames > 3 || (tr.hits || 0) < MIN_CONFIRM_HITS) return;
        const bound = trackBindings[tr.trackId];
        const isHovered = hoveredTrackId === tr.trackId;
        const { fx, fy, radX, radY, stemLen, badgeY } = getTrackStickMetrics(tr, vRect);
        if (!Number.isFinite(fx) || !Number.isFinite(fy) || !Number.isFinite(radX) || !Number.isFinite(radY) || radX <= 0 || radY <= 0) return;

        const isRef = !bound && Boolean(tr.isReferee);
        const teamSide = bound ? bound.team : (isRef ? null : (tr.autoTeam || tr.suggestedTeam || null));
        const baseColor = teamSide === 'A'
            ? (trackerState.teamA.color || '#14B8A6')
            : teamSide === 'B'
                ? (trackerState.teamB.color || '#F59E0B')
                : (isRef ? '#94A3B8' : '#38BDF8');
        const ringColor = isHovered ? '#FFFFFF' : baseColor;

        // (a) Ground Foot-Ring at bottom-center foot contact point
        ctx.beginPath();
        ctx.ellipse(fx, fy, radX, radY, 0, 0, Math.PI * 2);
        ctx.globalAlpha = bound ? 0.18 : 0.09;
        ctx.fillStyle = baseColor;
        ctx.fill();

        ctx.globalAlpha = bound || isHovered ? 0.95 : 0.72;
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = isHovered ? 2.2 : (bound ? 1.75 : 1.3);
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
            // Minimalist 2-tick arrowhead
            const ah = 4.5;
            ctx.moveTo(tipX - ux * ah - uy * (ah * 0.6), tipY - uy * ah + ux * (ah * 0.6));
            ctx.lineTo(tipX, tipY);
            ctx.lineTo(tipX - ux * ah + uy * (ah * 0.6), tipY - uy * ah - ux * (ah * 0.6));
            ctx.strokeStyle = ringColor;
            ctx.lineWidth = 1.5;
            ctx.stroke();
        }

        // (c) Subtle vertical stick stem from foot-ring center toward player torso
        const stemTopY = fy - stemLen;
        ctx.globalAlpha = bound || isHovered ? 0.82 : 0.55;
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        ctx.lineTo(fx, stemTopY);
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 1.25;
        ctx.stroke();

        // (d) Compact jersey / track badge at top of stick
        const label = bound
            ? (bound.manual ? `🔒#${bound.nomor}` : (bound.gkLock ? `🧤#${bound.nomor}` : `#${bound.nomor}`))
            : (isRef ? 'REF' : tr.trackId);
        const padX = 5;
        const textW = ctx.measureText(label).width;
        const pillW = Math.max(20, textW + padX * 2);
        const pillH = 14;
        const pillX = fx - pillW / 2;
        const pillY = badgeY - pillH / 2;

        ctx.globalAlpha = 0.92;
        ctx.fillStyle = bound ? baseColor : 'rgba(11, 27, 43, 0.88)';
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
        ctx.fillText(label, fx, badgeY + 0.5);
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

function projectToCourtCoords(u, v) {
    if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
    let cx, cy;
    if (homographyMatrix) {
        const h = homographyMatrix;
        const w = h[6] * u + h[7] * v + h[8];
        if (Math.abs(w) > 1e-6) {
            cx = (h[0] * u + h[1] * v + h[2]) / w;
            cy = (h[3] * u + h[4] * v + h[5]) / w;
        } else {
            return null;
        }
    } else {
        // 90°-rotated fallback for horizontal handball video -> vertical full-court map:
        //   videoX (u: left goal -> right midline/goal) => vertical length courtY
        //   videoY (v: far sideline -> near sideline)   => horizontal width courtX
        const uNorm = Math.max(0, Math.min(1, (u - 0.04) / 0.92));
        const vNorm = Math.max(0, Math.min(1, (v - 0.18) / 0.74));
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

        cx = 10 + normX * 280;
        cy = 10 + normY * 540;
    }
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
    return {
        x: Math.max(18, Math.min(282, cx)),
        y: Math.max(18, Math.min(542, cy))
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

// Density-medoid 2-cluster HSV jersey classifier (immune to lone referee / contrasting-GK outliers)
function classifyTracksByJerseyClusters(tracks) {
    tracks.forEach(tr => { tr.autoTeam = undefined; });
    // Exclude goalkeepers inside 6m crease & clear HSV referee outliers from distorting outfield team medoids
    const samples = tracks.filter(tr => tr.hsv && !(tr.isContrastingInCrease) && !tr.isReferee);
    if (samples.length < 4) {
        tracks.forEach(tr => {
            if (tr.isReferee) tr.autoTeam = null;
            else if (tr.suggestedTeam) tr.autoTeam = tr.suggestedTeam;
        });
        return false;
    }

    // Seed medoid 0 = densest HSV neighborhood; medoid 1 = densest point distinct from medoid 0
    let seed0 = 0, bestNeighbors0 = -1;
    for (let i = 0; i < samples.length; i++) {
        let nb = 0;
        for (let j = 0; j < samples.length; j++) {
            if (hsvJerseyDistance(samples[i].hsv, samples[j].hsv) <= 0.28) nb++;
        }
        if (nb > bestNeighbors0) { bestNeighbors0 = nb; seed0 = i; }
    }
    let seed1 = -1, bestScore1 = -1;
    for (let i = 0; i < samples.length; i++) {
        const sep = hsvJerseyDistance(samples[i].hsv, samples[seed0].hsv);
        if (sep < 0.22) continue;
        let nb = 0;
        for (let j = 0; j < samples.length; j++) {
            if (hsvJerseyDistance(samples[i].hsv, samples[j].hsv) <= 0.28) nb++;
        }
        const sc = nb * sep;
        if (sc > bestScore1) { bestScore1 = sc; seed1 = i; }
    }
    if (seed1 < 0) {
        tracks.forEach(tr => {
            tr.autoTeam = tr.isReferee ? null : (tr.suggestedTeam || null);
        });
        return false;
    }

    let centers = [{ ...samples[seed0].hsv }, { ...samples[seed1].hsv }];
    let labels = new Array(samples.length).fill(0);

    for (let iter = 0; iter < 5; iter++) {
        labels = samples.map(tr =>
            hsvJerseyDistance(tr.hsv, centers[0]) <= hsvJerseyDistance(tr.hsv, centers[1]) ? 0 : 1
        );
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

    // Map cluster 0/1 -> Team A / Team B using existing bindings first, else configured HSV jersey colors
    let voteStraight = 0, voteSwapped = 0;
    samples.forEach((tr, i) => {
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
        straight = (hsvJerseyDistance(centers[0], hsvA) + hsvJerseyDistance(centers[1], hsvB)) <=
                   (hsvJerseyDistance(centers[0], hsvB) + hsvJerseyDistance(centers[1], hsvA));
    }

    tracks.forEach(tr => {
        if (tr.isContrastingInCrease || trackBindings[tr.trackId]?.gkLock) {
            tr.isReferee = false;
            return;
        }
        if (!tr.hsv || tr.isReferee) {
            tr.autoTeam = null;
            return;
        }
        const d0 = hsvJerseyDistance(tr.hsv, centers[0]);
        const d1 = hsvJerseyDistance(tr.hsv, centers[1]);
        const minD = Math.min(d0, d1);
        if (minD > HSV_REFEREE_THRESHOLD + 0.04) {
            tr.autoTeam = null;
            tr.isReferee = true;
            return;
        }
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
        ['A', 'B'].forEach(side => {
            if (countBoundForTeam(side) >= MAX_COURT_PLAYERS_PER_TEAM) return;
            const team = side === 'A' ? trackerState.teamA : trackerState.teamB;
            team.players
                .filter(p => team.playerState[p.nomor] === 'court')
                .slice(0, MAX_COURT_PLAYERS_PER_TEAM)
                .forEach(p => {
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
        tokenTargets = {};
        hoveredTrackId = null;
        updateAIStatus('AI: Nonaktif', '');
        updateHandballPhaseIndicator();
        const tracksLayer = document.getElementById('ai-tracks-layer');
        if (tracksLayer) tracksLayer.innerHTML = '';
    }
    renderAIOverlayCanvas();
}

// Target 15–20 FPS AI detection cadence (50ms–66ms interval) on 320px WebGL canvas
const DETECTION_MIN_MS = 50;      // 20.0 FPS ceiling
const DETECTION_TARGET_MS = 56;   // ~17.9 FPS target center (15–20 FPS range)
const DETECTION_CANVAS_W = 320;   // Downscaled 320px width for sustained 15–20 FPS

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
            const predictions = await cocoModel.detect(offscreenCanvas, 20, 0.35);
            persons = Array.isArray(predictions)
                ? predictions.filter(p => p && p.class === 'person' && Array.isArray(p.bbox))
                : [];
            activeAIEngine = 'COCO-SSD';
        }

        const activeCourtPoly = getActiveCourtPolygon();
        const hasCourtROI = activeCourtPoly.length === 4;
        const detections = [];

        persons.forEach(p => {
            const [bx, by, bw, bh] = p.bbox;
            if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bw) || !Number.isFinite(bh)) return;
            const bbox = {
                x: bx / targetW,
                y: by / targetH,
                w: bw / targetW,
                h: bh / targetH
            };

            // Filter out abnormally large near-camera foreground occluders & tiny noise
            const area = bbox.w * bbox.h;
            if (bbox.h > 0.60 || area > 0.24 || bbox.h < 0.035 || bbox.w < 0.012) {
                return;
            }

            // Court ROI check using bottom-center foot point (manual or Live-AI polygon)
            const footU = bbox.x + bbox.w / 2;
            const footV = bbox.y + bbox.h;
            if (hasCourtROI && !isPointInPolygon(footU, footV, activeCourtPoly)) {
                return;
            }

            const { rgb, hsv } = sampleUpperTorsoColorAndHSV(offscreenCtx, bx, by, bw, bh, targetW, targetH);
            const cls = classifyJerseyTeamHSV(hsv);
            detections.push({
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
            });
        });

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

    // Automatic track -> roster assignment (GK lock + 7v7 cap + HSV clustering + phase badge)
    autoAssignTracksToRoster();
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
