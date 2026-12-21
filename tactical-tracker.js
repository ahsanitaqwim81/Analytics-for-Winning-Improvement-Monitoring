/* ==========================================================================
   AWIM HANDBALL STATS — Tactical 3D & 2D Replay Studio
   tactical-tracker.js
   Zero-lag pre-processed YOLOv8-Pose (awim_tracking.json) + Synced Video
   ========================================================================== */

'use strict';

// ============================================================
// CONSTANTS & COCO 17-KEYPOINT SKELETON DEFINITION
// ============================================================
const COURT_LENGTH = 40; // meters (X: 0..40)
const COURT_WIDTH  = 20; // meters (Y / Z: 0..20)
const PLAYER_HEIGHT_M = 1.78;
const NOTES_STORAGE_KEY = 'awim_studio_coach_notes_v1';
const ROSTER_OVERRIDE_KEY = 'awim_studio_roster_overrides_v1';

// COCO-17 Keypoint indices:
// 0:Nose, 1:LEye, 2:REye, 3:LEar, 4:REar, 5:LShoulder, 6:RShoulder,
// 7:LElbow, 8:RElbow, 9:LWrist, 10:RWrist, 11:LHip, 12:RHip,
// 13:LKnee, 14:RKnee, 15:LAnkle, 16:RAnkle
const DEFAULT_ATHLETIC_KPS = [
    [ 0.00, 0.92], // 0 Nose
    [-0.03, 0.94], // 1 L Eye
    [ 0.03, 0.94], // 2 R Eye
    [-0.06, 0.93], // 3 L Ear
    [ 0.06, 0.93], // 4 R Ear
    [-0.14, 0.78], // 5 L Shoulder
    [ 0.14, 0.78], // 6 R Shoulder
    [-0.19, 0.61], // 7 L Elbow
    [ 0.19, 0.61], // 8 R Elbow
    [-0.21, 0.47], // 9 L Wrist
    [ 0.21, 0.47], // 10 R Wrist
    [-0.09, 0.51], // 11 L Hip
    [ 0.09, 0.51], // 12 R Hip
    [-0.10, 0.27], // 13 L Knee
    [ 0.10, 0.27], // 14 R Knee
    [-0.11, 0.03], // 15 L Ankle
    [ 0.11, 0.03]  // 16 R Ankle
];

const CHART_PALETTE = [
    '#14b8a6', '#f59e0b', '#38bdf8', '#f43f5e',
    '#a78bfa', '#22c55e', '#fb923c', '#e879f9'
];

// ============================================================
// GLOBAL STUDIO STATE
// ============================================================
const studio = {
    activeTab: 'replay3d',
    clipName: 'demo_7v7',
    videoLoaded: false,
    videoUrl: null,
    trackingData: null, // normalized { meta, playersMeta, frames, fps, duration }
    telemetry: null,    // precomputed per-player stats, team totals, tactical analysis

    teams: {
        A: { name: 'Tim A', color: '#14b8a6' },
        B: { name: 'Tim B', color: '#f59e0b' }
    },
    savedRoster: { A: [], B: [] },
    playerOverrides: {}, // { [id]: { number, name } }

    // Playback engine
    isPlaying: false,
    currentTime: 0,
    duration: 12.0,
    fps: 25,
    playbackRate: 1.0,
    loop: true,
    lastRafMs: 0,

    // Selection & UI options
    selectedPlayerId: null,
    options3D: { trails: true, labels: true, pipVisible: true, pipSizeIdx: 1 },
    videoOverlay: { trails: true, speed: true, teamA: true, teamB: true },
    map2D: {
        orientation: 'horizontal', // 'horizontal' | 'vertical'
        scope: 'full',             // 'full' | 'half'
        drawTool: null,            // null | 'arrow' | 'line'
        drawings: [],              // [{ type: 'arrow'|'line', color, points: [{x,y}] }]
        activeStroke: null,
        lastTransform: null
    },
    speedCompareIds: [],
    speedHoverTime: null,
    rosterDrawerOpen: false
};

// Three.js Engine Container
const threeCtx = {
    ready: false,
    scene: null,
    camera: null,
    renderer: null,
    controls: null,
    raycaster: null,
    playerMeshes: new Map(), // id -> { group, joints, limbs, head, ring, selectRing, labelSprite, trailLine, colorHex, labelNum }
    ballGroup: null,
    ballTrailLine: null,
    cameraPreset: 'auto',
    camTransition: null,     // { startPos, endPos, startTarget, endTarget, t }
    userInteracting: false
};

let toastTimer = null;

// ============================================================
// BOOTSTRAP
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    loadAwimSavedMatchContext();
    bindStudioEvents();
    initThreeScene();
    syncTeamInputsToDOM();
    loadCoachNotes();
    updatePlaybackUI();
    requestAnimationFrame(masterLoop);
});

function loadAwimSavedMatchContext() {
    try {
        const raw = localStorage.getItem('matchData');
        if (raw) {
            const m = JSON.parse(raw);
            if (m.teamA?.name) studio.teams.A.name = m.teamA.name;
            if (m.teamA?.color) studio.teams.A.color = m.teamA.color;
            if (m.teamB?.name) studio.teams.B.name = m.teamB.name;
            if (m.teamB?.color) studio.teams.B.color = m.teamB.color;
            if (Array.isArray(m.teamA?.players)) studio.savedRoster.A = m.teamA.players;
            if (Array.isArray(m.teamB?.players)) studio.savedRoster.B = m.teamB.players;
        }
        const savedOv = localStorage.getItem(ROSTER_OVERRIDE_KEY);
        if (savedOv) {
            studio.playerOverrides = JSON.parse(savedOv) || {};
        }
    } catch (err) {
        console.warn('[AWIM Studio] Gagal membaca matchData tersimpan:', err);
    }
}

function bindStudioEvents() {
    // File importers
    document.getElementById('video-file-input')?.addEventListener('change', handleVideoFileImport);
    document.getElementById('json-file-input')?.addEventListener('change', handleJsonFileImport);

    // Editable Match Header
    const inpA = document.getElementById('input-team-a');
    const inpB = document.getElementById('input-team-b');
    const colA = document.getElementById('input-color-a');
    const colB = document.getElementById('input-color-b');

    const onTeamMetaChange = () => {
        studio.teams.A.name = (inpA.value || 'Tim A').trim() || 'Tim A';
        studio.teams.B.name = (inpB.value || 'Tim B').trim() || 'Tim B';
        studio.teams.A.color = colA.value || '#14b8a6';
        studio.teams.B.color = colB.value || '#f59e0b';
        updateTeamFilterLabels();
        refreshAllPlayerVisualMetadata();
        renderRosterDrawer();
        renderTelemetryViews();
        renderAnalysisViews();
    };
    inpA?.addEventListener('input', onTeamMetaChange);
    inpB?.addEventListener('input', onTeamMetaChange);
    colA?.addEventListener('input', onTeamMetaChange);
    colB?.addEventListener('input', onTeamMetaChange);

    // Unified Scrubber
    const scrubber = document.getElementById('pb-scrubber');
    scrubber?.addEventListener('input', (e) => {
        seekToTime(Number(e.target.value), true);
    });

    // Keyboard shortcuts (Space: Play/Pause, Arrows: +/- 1 frame)
    window.addEventListener('keydown', (e) => {
        if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
        if (e.code === 'Space') {
            e.preventDefault();
            togglePlayback();
        } else if (e.code === 'ArrowLeft') {
            e.preventDefault();
            stepFrame(-1);
        } else if (e.code === 'ArrowRight') {
            e.preventDefault();
            stepFrame(1);
        }
    });

    // Coach notes autosave
    const notesEl = document.getElementById('coach-notes-input');
    notesEl?.addEventListener('input', () => {
        saveCoachNotes(notesEl.value);
    });

    // 2D Court interactive click + drawing
    bind2DCourtPointerEvents();

    // Speed Chart hover & click-to-seek
    bindSpeedChartPointerEvents();

    // Resize listener for 3D + 2D + Chart canvases
    window.addEventListener('resize', handleStudioResize);
}

function syncTeamInputsToDOM() {
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('input-team-a', studio.teams.A.name);
    setVal('input-team-b', studio.teams.B.name);
    setVal('input-color-a', studio.teams.A.color);
    setVal('input-color-b', studio.teams.B.color);
    updateTeamFilterLabels();
}

function updateTeamFilterLabels() {
    const la = document.getElementById('lbl-filter-a');
    const lb = document.getElementById('lbl-filter-b');
    if (la) la.textContent = studio.teams.A.name;
    if (lb) lb.textContent = studio.teams.B.name;
}

// ============================================================
// TAB SWITCHING & RESIZE
// ============================================================
function switchStudioTab(tabKey) {
    studio.activeTab = tabKey;
    document.querySelectorAll('.studio-tab').forEach(btn => {
        const isAct = btn.dataset.tab === tabKey;
        btn.classList.toggle('active', isAct);
        btn.setAttribute('aria-selected', String(isAct));
    });
    document.querySelectorAll('.tab-panel').forEach(panel => {
        panel.classList.toggle('active', panel.id === `panel-${tabKey}`);
    });

    handleStudioResize();
    if (tabKey === 'aducepat') renderSpeedChart();
    if (tabKey === 'analisis') renderAnalysisViews();
    if (tabKey === 'lapangan') render2DCourt(getInterpolatedFrame(studio.currentTime));
    if (tabKey === 'video') {
        syncVideoElements(true);
        renderVideoOverlay(getInterpolatedFrame(studio.currentTime));
    }
}

function handleStudioResize() {
    if (threeCtx.ready && threeCtx.renderer && threeCtx.camera) {
        const container = document.getElementById('three-container');
        if (container && container.clientWidth > 0 && container.clientHeight > 0) {
            threeCtx.camera.aspect = container.clientWidth / container.clientHeight;
            threeCtx.camera.updateProjectionMatrix();
            threeCtx.renderer.setSize(container.clientWidth, container.clientHeight);
        }
    }
    if (studio.activeTab === 'aducepat') renderSpeedChart();
}

function toggleRosterDrawer(forceState) {
    studio.rosterDrawerOpen = typeof forceState === 'boolean' ? forceState : !studio.rosterDrawerOpen;
    document.getElementById('roster-drawer')?.classList.toggle('open', studio.rosterDrawerOpen);
    document.getElementById('btn-toggle-roster')?.classList.toggle('active', studio.rosterDrawerOpen);
    if (studio.rosterDrawerOpen) renderRosterDrawer();
}

// ============================================================
// FILE IMPORTERS (VIDEO .MP4 & TRACKING .JSON)
// ============================================================
function triggerVideoImport() {
    document.getElementById('video-file-input')?.click();
}

function triggerJsonImport() {
    document.getElementById('json-file-input')?.click();
}

function handleVideoFileImport(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (studio.videoUrl) URL.revokeObjectURL(studio.videoUrl);
    studio.videoUrl = URL.createObjectURL(file);
    studio.videoLoaded = true;

    const mainVid = document.getElementById('main-video');
    const pipVid = document.getElementById('pip-video');
    if (mainVid) { mainVid.src = studio.videoUrl; mainVid.load(); }
    if (pipVid)  { pipVid.src = studio.videoUrl; pipVid.load(); }

    mainVid?.addEventListener('loadedmetadata', () => {
        if (!studio.trackingData && Number.isFinite(mainVid.duration) && mainVid.duration > 0) {
            studio.duration = mainVid.duration;
            updateScrubberBounds();
        }
        syncVideoElements(true);
    }, { once: true });

    document.getElementById('pip-placeholder')?.classList.add('hidden');
    document.getElementById('video-empty-banner')?.classList.add('hidden');

    const chip = document.getElementById('status-video-chip');
    if (chip) {
        chip.textContent = `Video: ${file.name.slice(0, 22)}`;
        chip.classList.add('ready');
    }
    showToast(`🎬 Video dimuat: ${file.name}`);
}

function handleJsonFileImport(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        try {
            const parsed = JSON.parse(reader.result);
            loadTrackingPayload(parsed, file.name);
            showToast(`📊 Tracking JSON dimuat (${studio.trackingData.frames.length} frame @ ${studio.fps} FPS)`);
        } catch (err) {
            console.error('[AWIM Studio JSON Error]', err);
            showToast(`❌ Gagal membaca JSON: ${err.message || 'Format tidak valid'}`);
        }
    };
    reader.readAsText(file);
    e.target.value = '';
}

// ============================================================
// JSON NORMALIZER & TELEMETRY / TACTICAL ANALYSIS ENGINE
// ============================================================
function normalizeTeamCode(raw) {
    if (raw === 'A' || raw === 'a' || raw === 0 || raw === '0' || String(raw).toLowerCase() === 'home') return 'A';
    return 'B';
}

function normalizeTrackingJSON(raw, sourceName = 'awim_tracking.json') {
    if (!raw || !Array.isArray(raw.frames) || raw.frames.length === 0) {
        throw new Error('JSON harus berisi array "frames" dengan minimal 1 frame.');
    }

    const meta = raw.meta || {};
    const fps = Number(meta.fps) > 0 ? Number(meta.fps) : 25;
    const courtL = Number(meta.court_length) || COURT_LENGTH;
    const courtW = Number(meta.court_width) || COURT_WIDTH;

    if (meta.teamA?.name) studio.teams.A.name = meta.teamA.name;
    if (meta.teamA?.color) studio.teams.A.color = meta.teamA.color;
    if (meta.teamB?.name) studio.teams.B.name = meta.teamB.name;
    if (meta.teamB?.color) studio.teams.B.color = meta.teamB.color;

    const playersMeta = {};
    if (raw.players_meta && typeof raw.players_meta === 'object') {
        Object.keys(raw.players_meta).forEach(k => {
            const pm = raw.players_meta[k];
            const id = String(pm.id ?? k);
            playersMeta[id] = {
                id,
                team: normalizeTeamCode(pm.team),
                number: String((pm.number ?? pm.nomor ?? id.replace(/[^\d]/g, '')) || '?'),
                name: String(pm.name ?? pm.nama ?? `Pemain #${pm.number ?? id}`),
                position: pm.position || pm.posisi || ''
            };
        });
    }

    // Track previous positions to auto-compute speed when speed is omitted
    const prevByPlayer = new Map();
    const frames = raw.frames.map((fr, idx) => {
        const t = Number.isFinite(Number(fr.t)) ? Number(fr.t) : (idx / fps);
        const players = (Array.isArray(fr.players) ? fr.players : []).map((p, pIdx) => {
            const team = normalizeTeamCode(p.team);
            const rawId = p.id ?? p.track_id ?? `${team}_${p.number ?? (pIdx + 1)}`;
            const id = String(rawId);

            // Clamp court meter coordinates into [0..40] x [0..20]
            const x = Math.max(0, Math.min(courtL, Number(p.x) || 0));
            const y = Math.max(0, Math.min(courtW, Number(p.y) || 0));

            // Video normalized [0..1] coords (fallback perspective projection if absent)
            const vx = Number.isFinite(Number(p.vx)) ? Number(p.vx) : Math.max(0.03, Math.min(0.97, x / courtL));
            const vy = Number.isFinite(Number(p.vy)) ? Number(p.vy) : Math.max(0.18, Math.min(0.92, 0.24 + (y / courtW) * 0.64));

            // Speed (km/jam)
            let speed = Number(p.speed);
            const prev = prevByPlayer.get(id);
            if (!Number.isFinite(speed)) {
                if (prev && (t - prev.t) > 0.005) {
                    const distM = Math.hypot(x - prev.x, y - prev.y);
                    const instKmh = (distM / (t - prev.t)) * 3.6;
                    speed = Math.min(34, prev.speed * 0.55 + instKmh * 0.45);
                } else {
                    speed = 0;
                }
            }
            speed = Math.max(0, Math.min(36, speed));
            prevByPlayer.set(id, { x, y, t, speed });

            // Register player metadata if not already present (merge saved AWIM roster by number)
            if (!playersMeta[id]) {
                const num = String(p.number ?? p.nomor ?? p.track_id ?? (pIdx + 1));
                const rosterMatch = (studio.savedRoster[team] || []).find(rp => String(rp.nomor) === num);
                playersMeta[id] = {
                    id,
                    team,
                    number: num,
                    name: p.name || p.nama || rosterMatch?.nama || `Pemain #${num}`,
                    position: p.position || p.posisi || rosterMatch?.posisi || ''
                };
            }

            // Normalize 17 COCO keypoints
            let kps = null;
            if (Array.isArray(p.kps) && p.kps.length >= 15) {
                kps = new Array(17).fill(null);
                for (let k = 0; k < 17; k++) {
                    const pt = p.kps[k];
                    if (Array.isArray(pt) && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
                        // Optional confidence threshold if 3rd element provided
                        if (pt.length >= 3 && Number.isFinite(pt[2]) && pt[2] < 0.2) {
                            kps[k] = null;
                        } else {
                            kps[k] = [Number(pt[0]), Number(pt[1])];
                        }
                    } else if (pt && typeof pt === 'object' && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
                        kps[k] = [Number(pt.x), Number(pt.y)];
                    }
                }
            }

            return {
                id,
                team,
                x, y,
                vx, vy,
                speed,
                zJump: Number.isFinite(Number(p.z)) ? Math.max(0, Number(p.z)) : 0,
                kps
            };
        });

        let ball = null;
        if (fr.ball && Number.isFinite(Number(fr.ball.x)) && Number.isFinite(Number(fr.ball.y))) {
            const bx = Math.max(-0.5, Math.min(courtL + 0.8, Number(fr.ball.x)));
            const by = Math.max(0, Math.min(courtW, Number(fr.ball.y)));
            const bz = Number.isFinite(Number(fr.ball.z)) ? Math.max(0.12, Number(fr.ball.z)) : 1.35;
            const bvx = Number.isFinite(Number(fr.ball.vx)) ? Number(fr.ball.vx) : Math.max(0.02, Math.min(0.98, bx / courtL));
            const bvy = Number.isFinite(Number(fr.ball.vy)) ? Number(fr.ball.vy) : Math.max(0.12, Math.min(0.90, 0.24 + (by / courtW) * 0.64 - bz * 0.08));
            ball = { x: bx, y: by, z: bz, vx: bvx, vy: bvy };
        }

        return {
            frame: Number.isFinite(Number(fr.frame)) ? Number(fr.frame) : idx,
            t,
            players,
            ball
        };
    });

    frames.sort((a, b) => a.t - b.t);
    const duration = Number(meta.duration) > 0
        ? Number(meta.duration)
        : Math.max(frames[frames.length - 1].t, (frames.length - 1) / fps);

    return {
        sourceName,
        meta,
        fps,
        duration,
        courtLength: courtL,
        courtWidth: courtW,
        playersMeta,
        frames
    };
}

function getPlayerInfo(id) {
    const base = studio.trackingData?.playersMeta?.[id] || { id, team: 'A', number: '?', name: id, position: '' };
    const ov = studio.playerOverrides[id];
    return {
        id,
        team: base.team,
        number: (ov && ov.number !== undefined && ov.number !== '') ? String(ov.number) : String(base.number),
        name: (ov && ov.name !== undefined && ov.name !== '') ? String(ov.name) : String(base.name),
        position: base.position || ''
    };
}

function getTeamColor(team) {
    return team === 'A' ? studio.teams.A.color : studio.teams.B.color;
}

function computeTelemetryAndAnalysis(data) {
    const byId = new Map();
    const frames = data.frames;

    Object.keys(data.playersMeta).forEach((id, idx) => {
        const pm = data.playersMeta[id];
        byId.set(id, {
            id,
            team: pm.team,
            colorSlot: CHART_PALETTE[idx % CHART_PALETTE.length],
            peakSpeed: 0,
            peakTime: 0,
            speedSum: 0,
            speedCount: 0,
            totalDistance: 0,
            lastPos: null,
            series: [], // [{ t, speed }]
            penetrations6m: 0,
            penetrations9m: 0,
            in6mPrev: false,
            in9mPrev: false
        });
    });

    // Determine dominant attacking goal (left x=0 or right x=40) from ball or player density
    let meanX = 20, xCount = 0;
    frames.forEach(fr => {
        if (fr.ball) { meanX += fr.ball.x; xCount++; }
    });
    const attackRightGoal = xCount > 0 ? (meanX / xCount) >= 20 : true;
    const goalX = attackRightGoal ? COURT_LENGTH : 0;
    const goalY = COURT_WIDTH / 2;

    let total6mEntries = 0;
    let total9mEntries = 0;
    const gapMoments = []; // [{ t, attackerId, defenderId, dist, zone }]
    let minGapOverall = Infinity;
    let gapDistSum = 0;
    let gapDistSamples = 0;
    let lastGapMomentT = -5;

    frames.forEach((fr, fIdx) => {
        const teamA = [];
        const teamB = [];
        fr.players.forEach(p => {
            if (p.team === 'A') teamA.push(p);
            else teamB.push(p);

            const rec = byId.get(p.id);
            if (!rec) return;
            rec.series.push({ t: fr.t, speed: p.speed });
            rec.speedSum += p.speed;
            rec.speedCount++;
            if (p.speed > rec.peakSpeed) {
                rec.peakSpeed = p.speed;
                rec.peakTime = fr.t;
            }
            if (rec.lastPos) {
                const stepDist = Math.hypot(p.x - rec.lastPos.x, p.y - rec.lastPos.y);
                if (stepDist < 3.0) rec.totalDistance += stepDist; // ignore teleport outliers
            }
            rec.lastPos = { x: p.x, y: p.y };

            // Check 6m / 9m zone entry toward attacked goal
            const distGoal = Math.hypot(p.x - goalX, p.y - goalY);
            const isAttacker = attackRightGoal ? (p.team === 'A') : (p.team === 'B');
            if (isAttacker) {
                const in9m = distGoal <= 9.3;
                const in6m = distGoal <= 6.8;
                if (in9m && !rec.in9mPrev) { rec.penetrations9m++; total9mEntries++; }
                if (in6m && !rec.in6mPrev) { rec.penetrations6m++; total6mEntries++; }
                rec.in9mPrev = in9m;
                rec.in6mPrev = in6m;
            }
        });

        // Analyze ball-carrier / deepest attacker vs closest defender
        const attackers = attackRightGoal ? teamA : teamB;
        const defenders = attackRightGoal ? teamB : teamA;
        if (attackers.length > 0 && defenders.length > 0 && fIdx % 3 === 0) {
            // Find attacker closest to ball (or closest to goal inside 11m)
            let keyAttacker = null;
            if (fr.ball) {
                let bestBallD = 3.2;
                attackers.forEach(a => {
                    const bd = Math.hypot(a.x - fr.ball.x, a.y - fr.ball.y);
                    if (bd < bestBallD) { bestBallD = bd; keyAttacker = a; }
                });
            }
            if (!keyAttacker) {
                let bestG = 12;
                attackers.forEach(a => {
                    const gd = Math.hypot(a.x - goalX, a.y - goalY);
                    if (gd < bestG) { bestG = gd; keyAttacker = a; }
                });
            }
            if (keyAttacker) {
                const goalDist = Math.hypot(keyAttacker.x - goalX, keyAttacker.y - goalY);
                if (goalDist <= 11.5) {
                    let nearDef = null, nearD = Infinity;
                    defenders.forEach(d => {
                        const dd = Math.hypot(d.x - keyAttacker.x, d.y - keyAttacker.y);
                        if (dd < nearD) { nearD = dd; nearDef = d; }
                    });
                    if (nearDef && Number.isFinite(nearD)) {
                        gapDistSum += nearD;
                        gapDistSamples++;
                        if (nearD < minGapOverall) minGapOverall = nearD;
                        if (goalDist <= 9.6 && (fr.t - lastGapMomentT) >= 1.6) {
                            lastGapMomentT = fr.t;
                            gapMoments.push({
                                t: fr.t,
                                attackerId: keyAttacker.id,
                                defenderId: nearDef.id,
                                dist: nearD,
                                zone: goalDist <= 7.0 ? 'Area 6m' : 'Area 9m'
                            });
                        }
                    }
                }
            }
        }
    });

    const playersList = Array.from(byId.values()).map(rec => ({
        ...rec,
        avgSpeed: rec.speedCount > 0 ? (rec.speedSum / rec.speedCount) : 0
    }));
    playersList.sort((a, b) => b.peakSpeed - a.peakSpeed);

    const teamStats = {
        A: { totalDist: 0, avgSpeedSum: 0, count: 0 },
        B: { totalDist: 0, avgSpeedSum: 0, count: 0 }
    };
    playersList.forEach(p => {
        const ts = teamStats[p.team];
        ts.totalDist += p.totalDistance;
        ts.avgSpeedSum += p.avgSpeed;
        ts.count++;
    });

    return {
        attackRightGoal,
        playersList,
        byId,
        topSprinter: playersList[0] || null,
        total6mEntries,
        total9mEntries,
        minGapOverall: Number.isFinite(minGapOverall) ? minGapOverall : 0,
        avgGapOverall: gapDistSamples > 0 ? (gapDistSum / gapDistSamples) : 0,
        gapMoments: gapMoments.slice(0, 5),
        teamA: {
            totalDist: teamStats.A.totalDist,
            avgSpeed: teamStats.A.count ? teamStats.A.avgSpeedSum / teamStats.A.count : 0
        },
        teamB: {
            totalDist: teamStats.B.totalDist,
            avgSpeed: teamStats.B.count ? teamStats.B.avgSpeedSum / teamStats.B.count : 0
        }
    };
}

function loadTrackingPayload(rawJson, clipLabel = 'awim_tracking.json') {
    const normalized = normalizeTrackingJSON(rawJson, clipLabel);
    studio.trackingData = normalized;
    studio.clipName = clipLabel;
    studio.fps = normalized.fps;
    studio.duration = normalized.duration;
    studio.currentTime = 0;
    studio.telemetry = computeTelemetryAndAnalysis(normalized);

    // Default select top 4 sprinters in Adu Cepat and highlight fastest attacker
    studio.speedCompareIds = studio.telemetry.playersList.slice(0, 4).map(p => p.id);
    if (!studio.selectedPlayerId && studio.telemetry.topSprinter) {
        studio.selectedPlayerId = studio.telemetry.topSprinter.id;
    }

    syncTeamInputsToDOM();
    updateScrubberBounds();
    renderTimelineKeyMarkers();
    clear3DPlayerPool();
    document.getElementById('empty-state-3d')?.classList.add('hidden');

    const jsonChip = document.getElementById('status-json-chip');
    if (jsonChip) {
        jsonChip.textContent = `JSON: ${normalized.frames.length}f @ ${normalized.fps} FPS`;
        jsonChip.classList.add('ready');
    }
    const sub = document.getElementById('clip-meta-subtitle');
    if (sub) {
        sub.textContent = `${clipLabel} • ${Object.keys(normalized.playersMeta).length} Pemain Terlacak • ${normalized.duration.toFixed(1)}s`;
    }

    loadCoachNotes();
    renderRosterDrawer();
    renderTelemetryViews();
    renderAnalysisViews();
    updateSelectedChip();

    const frame0 = getInterpolatedFrame(0);
    renderActiveViews(frame0);
    updatePlaybackUI();
}

// ============================================================
// BUILT-IN 12-SECOND 7v7 HANDBALL ATTACK DEMO GENERATOR
// ============================================================
function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
}

// Evaluates piecewise smooth waypoints [{ t, x, y, jump? }]
function evalWaypoints(wps, t) {
    if (t <= wps[0].t) return { x: wps[0].x, y: wps[0].y, jump: wps[0].jump || 0 };
    for (let i = 0; i < wps.length - 1; i++) {
        const a = wps[i], b = wps[i + 1];
        if (t <= b.t) {
            const u = smoothstep(a.t, b.t, t);
            return {
                x: lerp(a.x, b.x, u),
                y: lerp(a.y, b.y, u),
                jump: lerp(a.jump || 0, b.jump || 0, u)
            };
        }
    }
    const last = wps[wps.length - 1];
    return { x: last.x, y: last.y, jump: last.jump || 0 };
}

// Generates realistic 17 normalized COCO keypoints [dx_norm, dy_norm] for running, defense, GK, and jump-shot!
function synthesizePoseKps(t, speedKmh, role, isJumping, jumpPhase, isShootingArm) {
    const strideFreq = 2.6 + clamp(speedKmh / 9, 0, 2.8);
    const phase = t * strideFreq * Math.PI * 2;
    const stride = clamp(speedKmh / 24, 0, 1);

    const kps = DEFAULT_ATHLETIC_KPS.map(pt => [pt[0], pt[1]]);

    if (isJumping) {
        // Explosive airborne handball jump-shot pose!
        const lift = Math.sin(clamp(jumpPhase, 0, 1) * Math.PI);
        const armUp = clamp(jumpPhase * 1.4, 0, 1);
        // Right arm raises high above shoulder & whips forward on release
        kps[6]  = [ 0.14, 0.80];
        kps[8]  = [ 0.24, 0.92 + armUp * 0.08];
        kps[10] = [ 0.18 + (jumpPhase > 0.65 ? -0.14 : 0.08), 1.06 + (jumpPhase > 0.65 ? -0.12 : 0.06)];
        // Left guide arm extends for balance
        kps[7]  = [-0.24, 0.72];
        kps[9]  = [-0.30, 0.64];
        // Airborne tucked legs (lead knee high, trail foot bent back)
        kps[13] = [-0.11, 0.34 + lift * 0.10];
        kps[15] = [-0.14, 0.12 + lift * 0.12];
        kps[14] = [ 0.12, 0.28 + lift * 0.04];
        kps[16] = [ 0.18, 0.08 + lift * 0.10];
        return kps;
    }

    if (role === 'DEF') {
        // Active 6-0 handball defensive stance: knees slightly bent, arms raised high to block shots!
        const sway = Math.sin(phase * 0.7) * 0.04;
        kps[7]  = [-0.24 + sway, 0.78];
        kps[9]  = [-0.28 + sway, 0.95];
        kps[8]  = [ 0.24 + sway, 0.78];
        kps[10] = [ 0.28 + sway, 0.95];
        kps[13] = [-0.13 + sway, 0.25];
        kps[14] = [ 0.13 + sway, 0.25];
        kps[15] = [-0.16, 0.02];
        kps[16] = [ 0.16, 0.02];
        return kps;
    }

    if (role === 'GK') {
        const dive = isShootingArm ? 1 : 0; // Reuse flag for GK reaction stretch
        kps[7]  = [-0.26, 0.75 + dive * 0.16];
        kps[9]  = [-0.36, 0.86 + dive * 0.20];
        kps[8]  = [ 0.26, 0.75 + dive * 0.12];
        kps[10] = [ 0.36, 0.86 + dive * 0.14];
        kps[13] = [-0.15, 0.24];
        kps[14] = [ 0.15, 0.24];
        kps[15] = [-0.18, 0.02];
        kps[16] = [ 0.18, 0.02];
        return kps;
    }

    // Running / passing athletic stride
    const legSwing = Math.sin(phase) * 0.16 * stride;
    const kneeLiftL = Math.max(0, Math.sin(phase)) * 0.09 * stride;
    const kneeLiftR = Math.max(0, -Math.sin(phase)) * 0.09 * stride;
    const armSwing = Math.sin(phase) * 0.11 * stride;

    kps[7]  = [-0.20, 0.62 - armSwing * 0.5];
    kps[9]  = [-0.23, 0.50 - armSwing];
    kps[8]  = [ 0.20, 0.62 + armSwing * 0.5];
    kps[10] = [ 0.23, 0.50 + armSwing];
    kps[13] = [-0.10 + legSwing * 0.5, 0.27 + kneeLiftL];
    kps[15] = [-0.11 + legSwing, 0.03 + kneeLiftL * 0.6];
    kps[14] = [ 0.10 - legSwing * 0.5, 0.27 + kneeLiftR];
    kps[16] = [ 0.11 - legSwing, 0.03 + kneeLiftR * 0.6];
    return kps;
}

// Simulates realistic broadcast sideline camera projection (x,y,z) -> video normalized (vx, vy)
function courtToDemoVideoUV(x, y, z = 0) {
    const uCourt = clamp((x - 16) / 26, 0, 1); // Camera framed on attacking half (16m..42m)
    const vDepth = clamp(y / 20, 0, 1);        // 0 = far sideline, 1 = near sideline
    const uLeft = 0.14 * (1 - vDepth) + 0.04 * vDepth;
    const uRight = 0.86 * (1 - vDepth) + 0.96 * vDepth;
    const vx = uLeft + uCourt * (uRight - uLeft);
    const vy = (0.34 + vDepth * 0.54) - z * 0.065;
    return { vx: clamp(vx, 0.02, 0.98), vy: clamp(vy, 0.08, 0.96) };
}

function buildDemoTrackingData() {
    const fps = 25;
    const duration = 12.0;
    const totalFrames = Math.round(duration * fps);

    // Choreographed 12-second 7v7 Handball Back-Cross & Right-Back Jump Shot!
    const scripts = [
        // TEAM A (Attacking Right Goal x = 40m)
        { id: 'A_1',  team: 'A', number: '1',  name: 'R. Pratama', role: 'GK', wps: [
            { t: 0, x: 4.5, y: 10.0 }, { t: 6, x: 6.2, y: 10.2 }, { t: 12, x: 5.0, y: 10.0 }
        ]},
        { id: 'A_4',  team: 'A', number: '4',  name: 'D. Saputra', role: 'ATK', wps: [
            { t: 0, x: 32.0, y: 1.8 }, { t: 4, x: 35.4, y: 1.5 }, { t: 8.5, x: 36.8, y: 2.4 }, { t: 12, x: 34.5, y: 3.0 }
        ]},
        { id: 'A_7',  team: 'A', number: '7',  name: 'F. Mahendra', role: 'ATK', wps: [
            { t: 0, x: 25.0, y: 4.8 }, { t: 2.2, x: 27.6, y: 5.5 }, { t: 4.4, x: 31.2, y: 9.8 }, // Back-cross drive!
            { t: 6.4, x: 29.8, y: 12.8 }, { t: 9.2, x: 30.8, y: 11.2 }, { t: 12, x: 28.0, y: 8.5 }
        ]},
        { id: 'A_9',  team: 'A', number: '9',  name: 'A. Nugroho', role: 'ATK', wps: [
            { t: 0, x: 23.5, y: 10.4 }, { t: 2.5, x: 27.0, y: 10.2 }, { t: 4.6, x: 29.0, y: 6.8 }, // Cross behind #7!
            { t: 6.6, x: 30.2, y: 9.2 }, { t: 9.0, x: 31.4, y: 8.0 }, { t: 12, x: 29.2, y: 9.6 }
        ]},
        { id: 'A_11', team: 'A', number: '11', name: 'B. Wijaya', role: 'ATK', wps: [
            { t: 0, x: 24.4, y: 15.8 }, { t: 3.5, x: 25.8, y: 16.4 }, { t: 6.0, x: 26.2, y: 15.6 },
            { t: 7.4, x: 31.8, y: 13.0 }, // Explosive sprint burst (~24+ km/jam)!
            { t: 8.35, x: 34.4, y: 11.4, jump: 0.0 },
            { t: 8.95, x: 36.1, y: 10.6, jump: 0.92 }, // Peak airborne jump shot over 6m!
            { t: 9.45, x: 36.8, y: 10.4, jump: 0.0 },
            { t: 12, x: 33.8, y: 11.8 }
        ]},
        { id: 'A_14', team: 'A', number: '14', name: 'K. Hidayat', role: 'ATK', wps: [
            { t: 0, x: 31.8, y: 18.2 }, { t: 4.5, x: 35.2, y: 18.5 }, { t: 8.6, x: 36.6, y: 17.6 }, { t: 12, x: 34.4, y: 17.0 }
        ]},
        { id: 'A_10', team: 'A', number: '10', name: 'H. Santoso', role: 'ATK', wps: [
            { t: 0, x: 32.6, y: 8.2 }, { t: 4.0, x: 32.8, y: 10.2 }, { t: 7.2, x: 33.1, y: 12.1 }, // Sets clean legal screen on #6!
            { t: 9.5, x: 33.8, y: 13.4 }, { t: 12, x: 32.6, y: 11.2 }
        ]},

        // TEAM B (6-0 Defense protecting Right Goal x = 40m)
        { id: 'B_1',  team: 'B', number: '1',  name: 'M. Rizki', role: 'GK', wps: [
            { t: 0, x: 38.7, y: 9.8 }, { t: 4.2, x: 38.6, y: 9.2 }, { t: 7.2, x: 38.5, y: 10.6 },
            { t: 9.1, x: 38.4, y: 10.2 }, { t: 12, x: 38.8, y: 10.0 }
        ]},
        { id: 'B_2',  team: 'B', number: '2',  name: 'E. Kurniawan', role: 'DEF', wps: [
            { t: 0, x: 35.5, y: 3.4 }, { t: 4.2, x: 35.2, y: 3.0 }, { t: 8.6, x: 35.6, y: 4.0 }, { t: 12, x: 35.5, y: 3.6 }
        ]},
        { id: 'B_3',  team: 'B', number: '3',  name: 'Y. Firmansyah', role: 'DEF', wps: [
            { t: 0, x: 33.8, y: 6.4 }, { t: 4.2, x: 32.8, y: 6.6 }, { t: 7.5, x: 33.6, y: 7.4 }, { t: 12, x: 34.0, y: 6.8 }
        ]},
        { id: 'B_5',  team: 'B', number: '5',  name: 'R. Gunawan', role: 'DEF', wps: [
            { t: 0, x: 33.6, y: 9.0 }, { t: 4.4, x: 33.0, y: 9.1 }, { t: 7.8, x: 33.6, y: 9.3 },
            { t: 8.9, x: 34.4, y: 9.2 }, { t: 12, x: 33.8, y: 9.2 }
        ]},
        { id: 'B_6',  team: 'B', number: '6',  name: 'T. Wibowo', role: 'DEF', wps: [
            { t: 0, x: 33.8, y: 11.4 }, { t: 4.5, x: 33.7, y: 11.5 }, { t: 7.4, x: 34.1, y: 13.0 }, // Screened by Pivot #10 -> opens ~2.2m gap!
            { t: 8.9, x: 34.7, y: 12.7 }, { t: 12, x: 34.1, y: 11.8 }
        ]},
        { id: 'B_8',  team: 'B', number: '8',  name: 'S. Permana', role: 'DEF', wps: [
            { t: 0, x: 34.2, y: 14.2 }, { t: 5.5, x: 33.6, y: 14.8 }, { t: 8.5, x: 34.2, y: 14.4 }, { t: 12, x: 34.4, y: 14.0 }
        ]},
        { id: 'B_12', team: 'B', number: '12', name: 'I. Ramadhan', role: 'DEF', wps: [
            { t: 0, x: 35.6, y: 16.8 }, { t: 5.5, x: 35.4, y: 17.2 }, { t: 8.8, x: 35.8, y: 16.6 }, { t: 12, x: 35.6, y: 16.8 }
        ]}
    ];

    const players_meta = {};
    scripts.forEach(s => {
        players_meta[s.id] = { id: s.id, team: s.team, number: s.number, name: s.name, position: s.role };
    });

    const frames = [];
    for (let f = 0; f <= totalFrames; f++) {
        const t = Number((f / fps).toFixed(3));
        const posMap = {};
        const framePlayers = scripts.map(s => {
            const cur = evalWaypoints(s.wps, t);
            const prev = evalWaypoints(s.wps, Math.max(0, t - 1 / fps));
            const speed = f === 0 ? 0 : Math.hypot(cur.x - prev.x, cur.y - prev.y) * fps * 3.6;

            const isJumpShot = s.id === 'A_11' && t >= 8.35 && t <= 9.50;
            const jumpPhase = isJumpShot ? clamp((t - 8.35) / 1.15, 0, 1) : 0;
            const gkDive = s.id === 'B_1' && t >= 8.85 && t <= 9.8;
            const kps = synthesizePoseKps(t, speed, s.role, isJumpShot, jumpPhase, gkDive);
            const uv = courtToDemoVideoUV(cur.x, cur.y, cur.jump);

            posMap[s.id] = cur;
            return {
                id: s.id,
                team: s.team,
                number: s.number,
                name: s.name,
                x: Number(cur.x.toFixed(3)),
                y: Number(cur.y.toFixed(3)),
                z: Number(cur.jump.toFixed(3)),
                vx: Number(uv.vx.toFixed(4)),
                vy: Number(uv.vy.toFixed(4)),
                speed: Number(speed.toFixed(2)),
                kps
            };
        });

        // Ball trajectory: #9 CB -> pass to #7 LB -> pass back to #9 CB -> pass to #11 RB -> JUMP SHOT into Top Goal Corner!
        let bx, by, bz;
        if (t < 2.2) {
            const p = posMap['A_9'];
            bx = p.x + 0.35; by = p.y - 0.15; bz = 1.15 + Math.abs(Math.sin(t * 7)) * 0.45;
        } else if (t < 2.8) {
            const u = (t - 2.2) / 0.6;
            const a = posMap['A_9'], b = posMap['A_7'];
            bx = lerp(a.x, b.x, u); by = lerp(a.y, b.y, u); bz = 1.45 + Math.sin(u * Math.PI) * 0.55;
        } else if (t < 4.5) {
            const p = posMap['A_7'];
            bx = p.x + 0.3; by = p.y + 0.2; bz = 1.25 + Math.abs(Math.sin(t * 8)) * 0.35;
        } else if (t < 5.05) {
            const u = (t - 4.5) / 0.55;
            const a = posMap['A_7'], b = posMap['A_9'];
            bx = lerp(a.x, b.x, u); by = lerp(a.y, b.y, u); bz = 1.45 + Math.sin(u * Math.PI) * 0.42;
        } else if (t < 6.1) {
            const p = posMap['A_9'];
            bx = p.x + 0.35; by = p.y + 0.25; bz = 1.35;
        } else if (t < 6.75) {
            const u = (t - 6.1) / 0.65;
            const a = posMap['A_9'], b = posMap['A_11'];
            bx = lerp(a.x, b.x, u); by = lerp(a.y, b.y, u); bz = 1.45 + Math.sin(u * Math.PI) * 0.60;
        } else if (t < 8.95) {
            const p = posMap['A_11'];
            const raise = smoothstep(8.35, 8.95, t);
            bx = p.x + 0.35; by = p.y - 0.15; bz = 1.25 + p.jump + raise * 0.72;
        } else if (t < 9.48) {
            // Explosive jump-shot flight into top-left goal corner (x=40.35, y=8.95, z=1.78)!
            const u = (t - 8.95) / 0.53;
            const rel = evalWaypoints(scripts.find(s => s.id === 'A_11').wps, 8.95);
            bx = lerp(rel.x + 0.35, 40.35, u);
            by = lerp(rel.y - 0.15, 8.95, u);
            bz = lerp(2.85, 1.72, u) + Math.sin(u * Math.PI) * 0.28;
        } else {
            // Ball drops inside the goal net & settles on floor
            const u = clamp((t - 9.48) / 0.7, 0, 1);
            bx = lerp(40.35, 40.55, u);
            by = lerp(8.95, 9.25, u);
            bz = Math.max(0.14, 1.72 * (1 - u * u));
        }

        const buv = courtToDemoVideoUV(bx, by, bz);
        frames.push({
            frame: f,
            t,
            players: framePlayers,
            ball: {
                x: Number(bx.toFixed(3)),
                y: Number(by.toFixed(3)),
                z: Number(bz.toFixed(3)),
                vx: Number(buv.vx.toFixed(4)),
                vy: Number(buv.vy.toFixed(4))
            }
        });
    }

    return {
        meta: {
            fps,
            duration,
            court_length: COURT_LENGTH,
            court_width: COURT_WIDTH,
            teamA: { name: studio.teams.A.name, color: studio.teams.A.color },
            teamB: { name: studio.teams.B.name, color: studio.teams.B.color }
        },
        players_meta,
        frames
    };
}

function loadDemoSimulation() {
    const demo = buildDemoTrackingData();
    loadTrackingPayload(demo, 'Demo 7v7 Back-Cross & Jump Shot (12s)');
    studio.currentTime = 0;
    studio.isPlaying = true;
    updatePlayButtonUI();
    showToast('🎬 Simulasi 3D 7v7 (12 detik, 300 frame) dimulai!');
}

// ============================================================
// 60 FPS SMOOTH INTERPOLATION ENGINE
// ============================================================
function getInterpolatedFrame(t) {
    const data = studio.trackingData;
    if (!data || !data.frames.length) return null;
    const frames = data.frames;
    const lastIdx = frames.length - 1;
    if (t <= frames[0].t) return { ...frames[0], frameFloat: 0 };
    if (t >= frames[lastIdx].t) return { ...frames[lastIdx], frameFloat: lastIdx };

    // Binary search for bracketing frames [lo, lo+1]
    let lo = 0, hi = lastIdx;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (frames[mid].t <= t) lo = mid;
        else hi = mid;
    }

    const fA = frames[lo];
    const fB = frames[hi];
    const span = Math.max(1e-5, fB.t - fA.t);
    const alpha = clamp((t - fA.t) / span, 0, 1);

    const mapB = new Map();
    fB.players.forEach(p => mapB.set(p.id, p));

    const players = fA.players.map(pA => {
        const pB = mapB.get(pA.id);
        if (!pB) return pA;
        let kps = pA.kps;
        if (pA.kps && pB.kps) {
            kps = new Array(17);
            for (let k = 0; k < 17; k++) {
                const a = pA.kps[k], b = pB.kps[k];
                if (a && b) kps[k] = [lerp(a[0], b[0], alpha), lerp(a[1], b[1], alpha)];
                else kps[k] = a || b || null;
            }
        }
        return {
            id: pA.id,
            team: pA.team,
            x: lerp(pA.x, pB.x, alpha),
            y: lerp(pA.y, pB.y, alpha),
            zJump: lerp(pA.zJump || 0, pB.zJump || 0, alpha),
            vx: lerp(pA.vx, pB.vx, alpha),
            vy: lerp(pA.vy, pB.vy, alpha),
            speed: lerp(pA.speed, pB.speed, alpha),
            dx: pB.x - pA.x,
            dy: pB.y - pA.y,
            kps
        };
    });

    let ball = null;
    if (fA.ball && fB.ball) {
        ball = {
            x: lerp(fA.ball.x, fB.ball.x, alpha),
            y: lerp(fA.ball.y, fB.ball.y, alpha),
            z: lerp(fA.ball.z, fB.ball.z, alpha),
            vx: lerp(fA.ball.vx, fB.ball.vx, alpha),
            vy: lerp(fA.ball.vy, fB.ball.vy, alpha)
        };
    } else {
        ball = fA.ball || fB.ball || null;
    }

    return {
        frame: Math.round(lo + alpha),
        frameFloat: lo + alpha,
        t,
        players,
        ball
    };
}

function getTrailPointsForPlayer(playerId, endTime, windowSec = 2.4) {
    const data = studio.trackingData;
    if (!data) return [];
    const frames = data.frames;
    const startT = Math.max(0, endTime - windowSec);
    const pts = [];
    for (let i = 0; i < frames.length; i++) {
        const fr = frames[i];
        if (fr.t < startT) continue;
        if (fr.t > endTime) break;
        const p = fr.players.find(pl => pl.id === playerId);
        if (p) pts.push({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, t: fr.t });
    }
    return pts;
}

function getBallTrailPoints(endTime, windowSec = 1.6) {
    const data = studio.trackingData;
    if (!data) return [];
    const frames = data.frames;
    const startT = Math.max(0, endTime - windowSec);
    const pts = [];
    for (let i = 0; i < frames.length; i++) {
        const fr = frames[i];
        if (fr.t < startT) continue;
        if (fr.t > endTime) break;
        if (fr.ball) pts.push(fr.ball);
    }
    return pts;
}

// ============================================================
// PLAYBACK & VIDEO SYNC CONTROLS
// ============================================================
function togglePlayback() {
    if (!studio.trackingData && !studio.videoLoaded) {
        loadDemoSimulation();
        return;
    }
    studio.isPlaying = !studio.isPlaying;
    if (studio.isPlaying && studio.currentTime >= studio.duration - 0.02) {
        studio.currentTime = 0;
    }
    updatePlayButtonUI();
    syncVideoElements(true);
}

function setPlaybackRate(rate) {
    studio.playbackRate = rate;
    document.querySelectorAll('.spd-btn').forEach(b => {
        b.classList.toggle('active', Number(b.dataset.rate) === rate);
    });
    const mainVid = document.getElementById('main-video');
    const pipVid = document.getElementById('pip-video');
    if (mainVid) mainVid.playbackRate = rate;
    if (pipVid) pipVid.playbackRate = rate;
}

function toggleLoop() {
    studio.loop = !studio.loop;
    document.getElementById('btn-loop-toggle')?.classList.toggle('active', studio.loop);
}

function stepFrame(deltaFrames) {
    studio.isPlaying = false;
    updatePlayButtonUI();
    const dt = deltaFrames / (studio.fps || 25);
    seekToTime(studio.currentTime + dt, true);
}

function stepTime(deltaSec) {
    seekToTime(studio.currentTime + deltaSec, true);
}

function seekToTime(targetSec, forceVideoSync = false) {
    studio.currentTime = clamp(targetSec, 0, Math.max(0.01, studio.duration));
    updatePlaybackUI();
    syncVideoElements(forceVideoSync);
    const interp = getInterpolatedFrame(studio.currentTime);
    renderActiveViews(interp);
}

function jumpToMoment(tSec, targetTab = null, playerId = null) {
    if (playerId) selectPlayer(playerId);
    if (targetTab) switchStudioTab(targetTab);
    seekToTime(tSec, true);
    showToast(`⏩ Lompat ke ${formatTimeMs(tSec)}`);
}

function updatePlayButtonUI() {
    const btn = document.getElementById('btn-play-pause');
    if (btn) btn.textContent = studio.isPlaying ? '⏸ Pause' : '▶ Play';
}

function updateScrubberBounds() {
    const scrubber = document.getElementById('pb-scrubber');
    if (scrubber) {
        scrubber.min = 0;
        scrubber.max = studio.duration.toFixed(3);
        scrubber.step = (1 / Math.max(60, studio.fps * 2)).toFixed(4);
    }
    const tot = document.getElementById('pb-time-total');
    if (tot) tot.textContent = formatTimeMs(studio.duration);
}

function renderTimelineKeyMarkers() {
    const box = document.getElementById('pb-key-markers');
    if (!box || !studio.telemetry) return;
    box.innerHTML = '';
    const dur = Math.max(0.01, studio.duration);
    const markers = [];
    if (studio.telemetry.topSprinter) {
        markers.push({ t: studio.telemetry.topSprinter.peakTime, title: 'Puncak Sprint' });
    }
    studio.telemetry.gapMoments.forEach(gm => markers.push({ t: gm.t, title: `Celah ${gm.zone}` }));
    markers.forEach(m => {
        const dot = document.createElement('div');
        dot.className = 'pb-key-dot';
        dot.style.left = `${clamp((m.t / dur) * 100, 1, 99)}%`;
        dot.title = m.title;
        box.appendChild(dot);
    });
}

function updatePlaybackUI() {
    const curEl = document.getElementById('pb-time-current');
    if (curEl) curEl.textContent = formatTimeMs(studio.currentTime);

    const scrubber = document.getElementById('pb-scrubber');
    if (scrubber) scrubber.value = studio.currentTime;

    const frameEl = document.getElementById('pb-frame-readout');
    if (frameEl) {
        const totalF = studio.trackingData ? studio.trackingData.frames.length : 0;
        const curF = totalF > 0 ? Math.min(totalF, Math.round(studio.currentTime * studio.fps) + 1) : 0;
        frameEl.textContent = `Frame ${curF} / ${totalF}`;
    }
}

function syncVideoElements(forceSeek = false) {
    if (!studio.videoLoaded) return;
    const vids = [];
    const mainVid = document.getElementById('main-video');
    const pipVid = document.getElementById('pip-video');
    if (studio.activeTab === 'video' && mainVid) vids.push(mainVid);
    if (studio.activeTab === 'replay3d' && studio.options3D.pipVisible && pipVid) vids.push(pipVid);

    // Pause hidden video elements to save decode bandwidth
    if (mainVid && !vids.includes(mainVid) && !mainVid.paused) mainVid.pause();
    if (pipVid && !vids.includes(pipVid) && !pipVid.paused) pipVid.pause();

    vids.forEach(v => {
        if (v.readyState < 1) return;
        v.playbackRate = studio.playbackRate;
        const target = Math.min(studio.currentTime, Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.02) : studio.currentTime);
        if (forceSeek || Math.abs(v.currentTime - target) > 0.12) {
            try { v.currentTime = target; } catch (e) { /* ignore seek race */ }
        }
        if (studio.isPlaying && v.paused) {
            v.play().catch(() => {});
        } else if (!studio.isPlaying && !v.paused) {
            v.pause();
        }
    });
}

function formatTimeMs(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const mins = Math.floor(s / 60);
    const rem = s - mins * 60;
    const whole = Math.floor(rem);
    const cs = Math.floor((rem - whole) * 100);
    return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

// ============================================================
// MASTER 60 FPS ANIMATION LOOP
// ============================================================
function masterLoop(nowMs) {
    const rawDt = studio.lastRafMs ? (nowMs - studio.lastRafMs) / 1000 : 1 / 60;
    const dt = clamp(rawDt, 0, 0.08);
    studio.lastRafMs = nowMs;

    if (studio.isPlaying && studio.duration > 0) {
        studio.currentTime += dt * studio.playbackRate;
        if (studio.currentTime >= studio.duration) {
            if (studio.loop) {
                studio.currentTime = 0;
                syncVideoElements(true);
            } else {
                studio.currentTime = studio.duration;
                studio.isPlaying = false;
                updatePlayButtonUI();
                syncVideoElements(true);
            }
        } else {
            syncVideoElements(false);
        }
        updatePlaybackUI();
    }

    const interp = getInterpolatedFrame(studio.currentTime);
    renderActiveViews(interp, dt);

    requestAnimationFrame(masterLoop);
}

function renderActiveViews(interp, dt = 1 / 60) {
    if (studio.activeTab === 'replay3d') {
        update3DScene(interp, dt);
    } else if (studio.activeTab === 'video') {
        renderVideoOverlay(interp);
    } else if (studio.activeTab === 'lapangan') {
        render2DCourt(interp);
    } else if (studio.activeTab === 'aducepat') {
        renderSpeedChart();
    }
}

// ============================================================
// TAB 1 — THREE.JS 3D HANDBALL COURT & ARTICULATED STICKMEN
// ============================================================
function initThreeScene() {
    const container = document.getElementById('three-container');
    if (!container || typeof THREE === 'undefined') {
        console.warn('[AWIM 3D] Three.js belum termuat.');
        return;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07131f);
    scene.fog = new THREE.Fog(0x07131f, 48, 105);

    const w = container.clientWidth || 960;
    const h = container.clientHeight || 540;
    const camera = new THREE.PerspectiveCamera(44, w / h, 0.2, 160);
    camera.position.set(27, 15.5, 31);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Arena Lighting
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x0b1b2b, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 0.9);
    keyLight.position.set(20, 28, 22);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -26;
    keyLight.shadow.camera.right = 26;
    keyLight.shadow.camera.top = 18;
    keyLight.shadow.camera.bottom = -18;
    keyLight.target.position.set(20, 0, 10);
    scene.add(keyLight);
    scene.add(keyLight.target);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.35);
    rimLight.position.set(10, 16, -18);
    scene.add(rimLight);

    // Build 40m x 20m Arena Apron & Court Floor
    build3DCourtAndGoals(scene);

    // Build 3D Handball + Glow + Trail
    build3DBall(scene);

    // OrbitControls
    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.target.set(26, 0.8, 10);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minDistance = 6;
    controls.maxDistance = 62;
    controls.addEventListener('start', () => {
        threeCtx.userInteracting = true;
        threeCtx.camTransition = null;
    });
    controls.addEventListener('end', () => {
        threeCtx.userInteracting = false;
    });
    controls.update();

    threeCtx.scene = scene;
    threeCtx.camera = camera;
    threeCtx.renderer = renderer;
    threeCtx.controls = controls;
    threeCtx.raycaster = new THREE.Raycaster();
    threeCtx.ready = true;

    // Click to select player in 3D viewport
    let downPt = null;
    renderer.domElement.addEventListener('pointerdown', (e) => { downPt = { x: e.clientX, y: e.clientY }; });
    renderer.domElement.addEventListener('pointerup', (e) => {
        if (!downPt || Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y) > 6) return;
        pick3DPlayer(e.clientX, e.clientY);
    });
}

function createCourtSurfaceTexture() {
    const cw = 2048, ch = 1024;
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const ctx = c.getContext('2d');

    const pxPerM = cw / COURT_LENGTH; // 51.2 px per meter

    // Base polished indoor arena surface (rich navy-teal wood-plank feel)
    const grad = ctx.createLinearGradient(0, 0, cw, ch);
    grad.addColorStop(0, '#12334d');
    grad.addColorStop(0.5, '#153b58');
    grad.addColorStop(1, '#102d45');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);

    // Subtle wood/parquet horizontal plank bands
    for (let i = 0; i < 40; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.025)';
        ctx.fillRect(0, i * (ch / 40), cw, ch / 40);
    }

    // Subtle 2m tactical grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1.5;
    for (let m = 2; m < COURT_LENGTH; m += 2) {
        ctx.beginPath(); ctx.moveTo(m * pxPerM, 0); ctx.lineTo(m * pxPerM, ch); ctx.stroke();
    }
    for (let m = 2; m < COURT_WIDTH; m += 2) {
        ctx.beginPath(); ctx.moveTo(0, m * pxPerM); ctx.lineTo(cw, m * pxPerM); ctx.stroke();
    }

    const drawGoalCrease = (isRight) => {
        const gx = isRight ? cw : 0;
        const dir = isRight ? -1 : 1;
        const yPostTop = 8.5 * pxPerM;
        const yPostBot = 11.5 * pxPerM;
        const r6 = 6 * pxPerM;
        const r9 = 9 * pxPerM;

        // 6m Shaded Goal Area Crease
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(gx, yPostTop - r6);
        if (isRight) {
            ctx.arc(gx, yPostTop, r6, -Math.PI / 2, Math.PI, true);
            ctx.lineTo(gx - r6, yPostBot);
            ctx.arc(gx, yPostBot, r6, Math.PI, Math.PI / 2, true);
        } else {
            ctx.arc(gx, yPostTop, r6, -Math.PI / 2, 0, false);
            ctx.lineTo(gx + r6, yPostBot);
            ctx.arc(gx, yPostBot, r6, 0, Math.PI / 2, false);
        }
        ctx.closePath();
        ctx.fillStyle = isRight ? 'rgba(245, 158, 11, 0.19)' : 'rgba(20, 184, 166, 0.19)';
        ctx.fill();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 4.5;
        ctx.stroke();
        ctx.restore();

        // 9m Free-Throw Dashed Arc
        ctx.save();
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
        ctx.lineWidth = 3.5;
        ctx.setLineDash([18, 14]);
        ctx.beginPath();
        if (isRight) {
            const angTop = Math.asin(clamp(8.5 / 9, -1, 1));
            ctx.arc(gx, yPostTop, r9, Math.PI - angTop, Math.PI, false);
            ctx.lineTo(gx - r9, yPostBot);
            ctx.arc(gx, yPostBot, r9, Math.PI, Math.PI + angTop, false);
        } else {
            const angTop = Math.asin(clamp(8.5 / 9, -1, 1));
            ctx.arc(gx, yPostTop, r9, -angTop, 0, false);
            ctx.lineTo(gx + r9, yPostBot);
            ctx.arc(gx, yPostBot, r9, 0, angTop, false);
        }
        ctx.stroke();
        ctx.restore();

        // 7m Penalty Mark & 4m GK Line
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(gx + dir * 7 * pxPerM, 9.5 * pxPerM);
        ctx.lineTo(gx + dir * 7 * pxPerM, 10.5 * pxPerM);
        ctx.stroke();

        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(gx + dir * 4 * pxPerM, 9.75 * pxPerM);
        ctx.lineTo(gx + dir * 4 * pxPerM, 10.25 * pxPerM);
        ctx.stroke();
    };

    drawGoalCrease(false);
    drawGoalCrease(true);

    // Center Line & Center Circle
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(cw / 2, 0);
    ctx.lineTo(cw / 2, ch);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cw / 2, ch / 2, 2.0 * pxPerM, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Crisp White Outer Sidelines & Goal Lines
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, cw - 8, ch - 8);

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 8;
    return tex;
}

function build3DCourtAndGoals(scene) {
    // Outer Arena Surround Apron (52m x 32m)
    const apronGeo = new THREE.PlaneGeometry(54, 34);
    const apronMat = new THREE.MeshStandardMaterial({ color: 0x0a1929, roughness: 0.9, metalness: 0.05 });
    const apron = new THREE.Mesh(apronGeo, apronMat);
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(20, -0.02, 10);
    apron.receiveShadow = true;
    scene.add(apron);

    // 40m x 20m Playable Handball Court Floor
    const courtGeo = new THREE.PlaneGeometry(COURT_LENGTH, COURT_WIDTH);
    const courtMat = new THREE.MeshStandardMaterial({
        map: createCourtSurfaceTexture(),
        roughness: 0.55,
        metalness: 0.08
    });
    const courtMesh = new THREE.Mesh(courtGeo, courtMat);
    courtMesh.rotation.x = -Math.PI / 2;
    courtMesh.position.set(COURT_LENGTH / 2, 0, COURT_WIDTH / 2);
    courtMesh.receiveShadow = true;
    scene.add(courtMesh);

    // Low Arena Perimeter Boards for depth context
    const boardMat = new THREE.MeshStandardMaterial({ color: 0x0f2740, roughness: 0.8 });
    const backBoard = new THREE.Mesh(new THREE.BoxGeometry(46, 0.85, 0.25), boardMat);
    backBoard.position.set(20, 0.425, -2.6);
    scene.add(backBoard);

    // Build 3D Handball Goals at X = 0m and X = 40m (3m wide x 2m tall x 1.1m deep)
    const buildGoal = (xPos, outDir) => {
        const g = new THREE.Group();
        const postR = 0.055;
        const goalW = 3.0;
        const goalH = 2.0;
        const depth = 1.1;

        // Striped Red & White Goalposts Texture
        const stripeC = document.createElement('canvas');
        stripeC.width = 64; stripeC.height = 256;
        const sctx = stripeC.getContext('2d');
        for (let i = 0; i < 8; i++) {
            sctx.fillStyle = i % 2 === 0 ? '#ef4444' : '#ffffff';
            sctx.fillRect(0, i * 32, 64, 32);
        }
        const postMat = new THREE.MeshStandardMaterial({ map: new THREE.CanvasTexture(stripeC), roughness: 0.35 });

        const postGeo = new THREE.CylinderGeometry(postR, postR, goalH, 12);
        const postL = new THREE.Mesh(postGeo, postMat);
        postL.position.set(0, goalH / 2, -goalW / 2);
        postL.castShadow = true;
        const postRMesh = new THREE.Mesh(postGeo, postMat);
        postRMesh.position.set(0, goalH / 2, goalW / 2);
        postRMesh.castShadow = true;

        const barGeo = new THREE.CylinderGeometry(postR, postR, goalW + postR * 2, 12);
        barGeo.rotateX(Math.PI / 2);
        const bar = new THREE.Mesh(barGeo, postMat);
        bar.position.set(0, goalH, 0);
        bar.castShadow = true;

        // Rear support frame
        const frameMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.5, metalness: 0.5 });
        const rearBar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, goalW, 8).rotateX(Math.PI / 2), frameMat);
        rearBar.position.set(outDir * depth, 0.04, 0);
        const rearTop = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, goalW, 8).rotateX(Math.PI / 2), frameMat);
        rearTop.position.set(outDir * (depth * 0.78), goalH - 0.04, 0);

        // Translucent Mesh Net (Back + Top + 2 Sides)
        const netMat = new THREE.MeshBasicMaterial({
            color: 0xe2e8f0,
            wireframe: true,
            transparent: true,
            opacity: 0.36
        });
        const backNet = new THREE.Mesh(new THREE.PlaneGeometry(goalW, goalH, 12, 8), netMat);
        backNet.rotation.y = Math.PI / 2;
        backNet.position.set(outDir * (depth * 0.88), goalH / 2, 0);

        const topNet = new THREE.Mesh(new THREE.PlaneGeometry(depth * 0.88, goalW, 4, 12), netMat);
        topNet.rotation.x = Math.PI / 2;
        topNet.position.set(outDir * (depth * 0.44), goalH, 0);

        const sideNetGeo = new THREE.PlaneGeometry(depth * 0.88, goalH, 4, 8);
        const sideL = new THREE.Mesh(sideNetGeo, netMat);
        sideL.position.set(outDir * (depth * 0.44), goalH / 2, -goalW / 2);
        const sideR = new THREE.Mesh(sideNetGeo, netMat);
        sideR.position.set(outDir * (depth * 0.44), goalH / 2, goalW / 2);

        g.add(postL, postRMesh, bar, rearBar, rearTop, backNet, topNet, sideL, sideR);
        g.position.set(xPos, 0, COURT_WIDTH / 2);
        scene.add(g);
    };

    buildGoal(0, -1);
    buildGoal(COURT_LENGTH, 1);
}

function build3DBall(scene) {
    const group = new THREE.Group();
    const ballMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 18, 18),
        new THREE.MeshStandardMaterial({
            color: 0xfef08a,
            emissive: 0xf59e0b,
            emissiveIntensity: 0.75,
            roughness: 0.25
        })
    );
    ballMesh.castShadow = true;
    group.add(ballMesh);

    const halo = new THREE.Mesh(
        new THREE.SphereGeometry(0.24, 14, 14),
        new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.28 })
    );
    group.add(halo);

    // Floor shadow ring directly below ball
    const floorRing = new THREE.Mesh(
        new THREE.RingGeometry(0.14, 0.22, 20).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
    );
    floorRing.name = 'ballFloorRing';
    scene.add(floorRing);

    group.visible = false;
    floorRing.visible = false;
    scene.add(group);
    threeCtx.ballGroup = group;
    threeCtx.ballFloorRing = floorRing;

    // 3D Ball Motion Arc Trail
    const trailGeo = new THREE.BufferGeometry();
    const trailMat = new THREE.LineBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.85 });
    const trailLine = new THREE.Line(trailGeo, trailMat);
    trailLine.frustumCulled = false;
    scene.add(trailLine);
    threeCtx.ballTrailLine = trailLine;
}

function createJerseySprite(numberStr, colorHex, isSelected = false) {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');

    ctx.beginPath();
    ctx.arc(64, 64, 48, 0, Math.PI * 2);
    ctx.fillStyle = colorHex;
    ctx.fill();
    ctx.lineWidth = isSelected ? 11 : 7;
    ctx.strokeStyle = isSelected ? '#ffffff' : '#06121c';
    ctx.stroke();

    ctx.fillStyle = '#04121d';
    ctx.font = '800 54px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(numberStr), 64, 67);

    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.75, 0.75, 1);
    return sprite;
}

function create3DStickmanRig(playerId, team, numberStr, colorHex) {
    const group = new THREE.Group();
    group.userData.playerId = playerId;

    const mainMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(colorHex),
        roughness: 0.35,
        metalness: 0.15
    });
    const limbMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(colorHex).lerp(new THREE.Color(0xffffff), 0.18),
        roughness: 0.45
    });
    const headMat = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.4
    });

    // Head sphere
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 14, 14), headMat);
    head.castShadow = true;
    head.userData.playerId = playerId;
    group.add(head);

    // Articulated limbs (unit-length cylinders scaled & oriented between joint positions each frame)
    const makeLimb = (rad, mat) => {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, 1, 8), mat);
        m.castShadow = true;
        m.userData.playerId = playerId;
        group.add(m);
        return m;
    };

    const limbs = {
        spine:      makeLimb(0.082, mainMat),
        shoulders:  makeLimb(0.056, mainMat),
        hips:       makeLimb(0.058, mainMat),
        lUpperArm:  makeLimb(0.044, limbMat),
        lForeArm:   makeLimb(0.038, limbMat),
        rUpperArm:  makeLimb(0.044, limbMat),
        rForeArm:   makeLimb(0.038, limbMat),
        lThigh:     makeLimb(0.055, mainMat),
        lShin:      makeLimb(0.045, limbMat),
        rThigh:     makeLimb(0.055, mainMat),
        rShin:      makeLimb(0.045, limbMat)
    };

    // Glowing floor foot ring
    const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.32, 0.46, 28).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(colorHex), transparent: true, opacity: 0.78, side: THREE.DoubleSide })
    );
    ring.position.y = 0.025;
    ring.userData.playerId = playerId;
    group.add(ring);

    // Selection highlight ring
    const selectRing = new THREE.Mesh(
        new THREE.RingGeometry(0.50, 0.64, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, side: THREE.DoubleSide })
    );
    selectRing.position.y = 0.03;
    selectRing.visible = false;
    group.add(selectRing);

    // Floating jersey number badge
    const labelSprite = createJerseySprite(numberStr, colorHex, false);
    labelSprite.position.set(0, PLAYER_HEIGHT_M + 0.48, 0);
    labelSprite.userData.playerId = playerId;
    group.add(labelSprite);

    threeCtx.scene.add(group);

    // Dashed trailing movement path in world space
    const trailMat = new THREE.LineDashedMaterial({
        color: new THREE.Color(colorHex),
        dashSize: 0.35,
        gapSize: 0.22,
        transparent: true,
        opacity: 0.72
    });
    const trailLine = new THREE.Line(new THREE.BufferGeometry(), trailMat);
    trailLine.frustumCulled = false;
    threeCtx.scene.add(trailLine);

    return {
        group,
        head,
        limbs,
        ring,
        selectRing,
        labelSprite,
        trailLine,
        mainMat,
        limbMat,
        colorHex,
        labelNum: numberStr,
        selectedDrawn: false,
        facingAngle: team === 'A' ? 0 : Math.PI
    };
}

let _vecA = null, _vecB = null, _vecDir = null, _vecUp = null, _quatTmp = null;

function placeLimbBetween(mesh, a, b) {
    if (!_vecA) {
        _vecA = new THREE.Vector3();
        _vecB = new THREE.Vector3();
        _vecDir = new THREE.Vector3();
        _vecUp = new THREE.Vector3(0, 1, 0);
        _quatTmp = new THREE.Quaternion();
    }
    _vecA.set(a[0], a[1], a[2]);
    _vecB.set(b[0], b[1], b[2]);
    _vecDir.subVectors(_vecB, _vecA);
    const len = _vecDir.length();
    if (len < 0.02) {
        mesh.visible = false;
        return;
    }
    mesh.visible = true;
    mesh.position.copy(_vecA).add(_vecB).multiplyScalar(0.5);
    mesh.scale.set(1, len, 1);
    _vecDir.normalize();
    _quatTmp.setFromUnitVectors(_vecUp, _vecDir);
    mesh.quaternion.copy(_quatTmp);
}

// Converts 17 normalized COCO keypoints [dx_norm, dy_norm] into local 3D skeleton coordinates scaled to ~1.78m
function resolveStickmanJoints3D(kps, zJump = 0) {
    // Detect whether input dy_norm is Y-up (0 at feet -> ~0.95 at head) or image Y-down (head < feet)
    let flipY = false;
    if (Array.isArray(kps) && kps[0] && (kps[15] || kps[16])) {
        const footY = kps[15] && kps[16] ? (kps[15][1] + kps[16][1]) * 0.5 : (kps[15] || kps[16])[1];
        if (kps[0][1] < footY - 0.1) flipY = true;
    }

    const pts = new Array(17);
    for (let k = 0; k < 17; k++) {
        const raw = Array.isArray(kps) ? kps[k] : null;
        const def = DEFAULT_ATHLETIC_KPS[k];
        let dx = def[0];
        let dy = def[1];
        if (raw && Number.isFinite(raw[0]) && Number.isFinite(raw[1])) {
            dx = clamp(raw[0], -0.55, 0.55);
            dy = flipY ? clamp(1.0 - raw[1], 0.0, 1.35) : clamp(raw[1], 0.0, 1.35);
        }
        // Local 3D stickman coords: lateral X = dx * H, height Y = dy * H + zJump, slight athletic forward depth Z
        let dz = 0;
        if (k === 7 || k === 8) dz = 0.06;
        else if (k === 9 || k === 10) dz = 0.14;
        else if (k === 13 || k === 14) dz = 0.05;
        pts[k] = [dx * PLAYER_HEIGHT_M, Math.max(0.04, dy * PLAYER_HEIGHT_M + zJump), dz];
    }
    return pts;
}

function clear3DPlayerPool() {
    if (!threeCtx.ready) return;
    threeCtx.playerMeshes.forEach(rig => {
        threeCtx.scene.remove(rig.group);
        threeCtx.scene.remove(rig.trailLine);
    });
    threeCtx.playerMeshes.clear();
}

function refreshAllPlayerVisualMetadata() {
    if (!threeCtx.ready) return;
    threeCtx.playerMeshes.forEach((rig, id) => {
        const info = getPlayerInfo(id);
        const col = getTeamColor(info.team);
        const isSel = studio.selectedPlayerId === id;
        rig.mainMat.color.set(col);
        rig.limbMat.color.set(col).lerp(new THREE.Color(0xffffff), 0.18);
        rig.ring.material.color.set(col);
        rig.trailLine.material.color.set(col);
        rig.selectRing.visible = isSel;

        if (rig.colorHex !== col || rig.labelNum !== info.number || rig.selectedDrawn !== isSel) {
            rig.group.remove(rig.labelSprite);
            rig.labelSprite.material.map?.dispose();
            rig.labelSprite.material.dispose();
            rig.labelSprite = createJerseySprite(info.number, col, isSel);
            rig.labelSprite.position.set(0, PLAYER_HEIGHT_M + 0.48, 0);
            rig.labelSprite.userData.playerId = id;
            rig.group.add(rig.labelSprite);
            rig.colorHex = col;
            rig.labelNum = info.number;
            rig.selectedDrawn = isSel;
        }
    });
}

function update3DScene(interp, dt) {
    if (!threeCtx.ready) return;

    const seenIds = new Set();
    let actionSumX = 0, actionSumZ = 0, actionCount = 0;

    if (interp && Array.isArray(interp.players)) {
        interp.players.forEach(p => {
            seenIds.add(p.id);
            const info = getPlayerInfo(p.id);
            const col = getTeamColor(info.team);
            const isSel = studio.selectedPlayerId === p.id;

            let rig = threeCtx.playerMeshes.get(p.id);
            if (!rig) {
                rig = create3DStickmanRig(p.id, info.team, info.number, col);
                threeCtx.playerMeshes.set(p.id, rig);
            }
            if (rig.colorHex !== col || rig.labelNum !== info.number || rig.selectedDrawn !== isSel) {
                rig.group.remove(rig.labelSprite);
                rig.labelSprite.material.map?.dispose();
                rig.labelSprite.material.dispose();
                rig.labelSprite = createJerseySprite(info.number, col, isSel);
                rig.labelSprite.userData.playerId = p.id;
                rig.group.add(rig.labelSprite);
                rig.colorHex = col;
                rig.labelNum = info.number;
                rig.selectedDrawn = isSel;
                rig.selectRing.visible = isSel;
            }

            rig.group.visible = true;
            rig.group.position.set(p.x, 0, p.y);
            rig.labelSprite.visible = studio.options3D.labels;

            // Smooth facing orientation (face movement direction when running, else face ball)
            let desiredYaw = rig.facingAngle;
            if (Math.hypot(p.dx || 0, p.dy || 0) > 0.015) {
                desiredYaw = Math.atan2(p.dx, p.dy);
            } else if (interp.ball) {
                desiredYaw = Math.atan2(interp.ball.x - p.x, interp.ball.y - p.y);
            }
            let diff = desiredYaw - rig.facingAngle;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            rig.facingAngle += diff * Math.min(1, dt * 10);
            rig.group.rotation.y = rig.facingAngle;

            // Apply 17 COCO keypoints to articulated limbs
            const j = resolveStickmanJoints3D(p.kps, p.zJump || 0);
            const midShoulder = [(j[5][0] + j[6][0]) * 0.5, (j[5][1] + j[6][1]) * 0.5, (j[5][2] + j[6][2]) * 0.5];
            const midHip      = [(j[11][0] + j[12][0]) * 0.5, (j[11][1] + j[12][1]) * 0.5, (j[11][2] + j[12][2]) * 0.5];

            rig.head.position.set(j[0][0], j[0][1], j[0][2]);
            rig.labelSprite.position.set(0, j[0][1] + 0.52, 0);

            placeLimbBetween(rig.limbs.spine, midHip, midShoulder);
            placeLimbBetween(rig.limbs.shoulders, j[5], j[6]);
            placeLimbBetween(rig.limbs.hips, j[11], j[12]);
            placeLimbBetween(rig.limbs.lUpperArm, j[5], j[7]);
            placeLimbBetween(rig.limbs.lForeArm,  j[7], j[9]);
            placeLimbBetween(rig.limbs.rUpperArm, j[6], j[8]);
            placeLimbBetween(rig.limbs.rForeArm,  j[8], j[10]);
            placeLimbBetween(rig.limbs.lThigh,    j[11], j[13]);
            placeLimbBetween(rig.limbs.lShin,     j[13], j[15]);
            placeLimbBetween(rig.limbs.rThigh,    j[12], j[14]);
            placeLimbBetween(rig.limbs.rShin,     j[14], j[16]);

            // Dashed Trailing Path
            if (studio.options3D.trails) {
                const tPts = getTrailPointsForPlayer(p.id, studio.currentTime, 2.3);
                if (tPts.length >= 2) {
                    const positions = new Float32Array((tPts.length + 1) * 3);
                    for (let i = 0; i < tPts.length; i++) {
                        positions[i * 3]     = tPts[i].x;
                        positions[i * 3 + 1] = 0.04;
                        positions[i * 3 + 2] = tPts[i].y;
                    }
                    positions[tPts.length * 3]     = p.x;
                    positions[tPts.length * 3 + 1] = 0.04;
                    positions[tPts.length * 3 + 2] = p.y;

                    rig.trailLine.geometry.dispose();
                    rig.trailLine.geometry = new THREE.BufferGeometry();
                    rig.trailLine.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
                    rig.trailLine.computeLineDistances();
                    rig.trailLine.visible = true;
                } else {
                    rig.trailLine.visible = false;
                }
            } else {
                rig.trailLine.visible = false;
            }

            if (p.x > 12) {
                actionSumX += p.x;
                actionSumZ += p.y;
                actionCount++;
            }
        });

        const countEl = document.getElementById('hud-3d-active-count');
        if (countEl) countEl.textContent = `${interp.players.length} Pemain`;
    }

    // Hide players not present in current frame
    threeCtx.playerMeshes.forEach((rig, id) => {
        if (!seenIds.has(id)) {
            rig.group.visible = false;
            rig.trailLine.visible = false;
        }
    });

    // Update 3D Ball & Glow Arc Trail
    if (interp && interp.ball && threeCtx.ballGroup) {
        threeCtx.ballGroup.visible = true;
        threeCtx.ballGroup.position.set(interp.ball.x, interp.ball.z, interp.ball.y);
        threeCtx.ballFloorRing.visible = true;
        threeCtx.ballFloorRing.position.set(interp.ball.x, 0.03, interp.ball.y);

        const bTrail = getBallTrailPoints(studio.currentTime, 1.5);
        if (bTrail.length >= 2) {
            const arr = new Float32Array((bTrail.length + 1) * 3);
            for (let i = 0; i < bTrail.length; i++) {
                arr[i * 3]     = bTrail[i].x;
                arr[i * 3 + 1] = bTrail[i].z;
                arr[i * 3 + 2] = bTrail[i].y;
            }
            arr[bTrail.length * 3]     = interp.ball.x;
            arr[bTrail.length * 3 + 1] = interp.ball.z;
            arr[bTrail.length * 3 + 2] = interp.ball.y;
            threeCtx.ballTrailLine.geometry.dispose();
            threeCtx.ballTrailLine.geometry = new THREE.BufferGeometry();
            threeCtx.ballTrailLine.geometry.setAttribute('position', new THREE.BufferAttribute(arr, 3));
            threeCtx.ballTrailLine.visible = true;
        } else {
            threeCtx.ballTrailLine.visible = false;
        }
    } else if (threeCtx.ballGroup) {
        threeCtx.ballGroup.visible = false;
        threeCtx.ballFloorRing.visible = false;
        threeCtx.ballTrailLine.visible = false;
    }

    // Camera Presets & Smooth Automatic Action Tracking
    if (threeCtx.camTransition) {
        threeCtx.camTransition.t = Math.min(1, threeCtx.camTransition.t + dt * 2.1);
        const e = smoothstep(0, 1, threeCtx.camTransition.t);
        threeCtx.camera.position.lerpVectors(threeCtx.camTransition.startPos, threeCtx.camTransition.endPos, e);
        threeCtx.controls.target.lerpVectors(threeCtx.camTransition.startTarget, threeCtx.camTransition.endTarget, e);
        if (threeCtx.camTransition.t >= 1) threeCtx.camTransition = null;
    } else if (threeCtx.cameraPreset === 'auto' && !threeCtx.userInteracting && (interp?.ball || actionCount > 0)) {
        const focusX = interp?.ball
            ? lerp(actionCount ? actionSumX / actionCount : interp.ball.x, interp.ball.x, 0.55)
            : (actionSumX / Math.max(1, actionCount));
        const focusZ = interp?.ball
            ? lerp(actionCount ? actionSumZ / actionCount : interp.ball.y, interp.ball.y, 0.45)
            : (actionSumZ / Math.max(1, actionCount));

        const desiredTarget = new THREE.Vector3(clamp(focusX, 8, 36), 0.9, clamp(focusZ, 5, 15));
        const desiredCam = new THREE.Vector3(clamp(focusX - 5.5, 4, 34), 12.2, clamp(focusZ + 17.5, 22, 31));
        const k = Math.min(1, dt * 2.4);
        threeCtx.controls.target.lerp(desiredTarget, k);
        threeCtx.camera.position.lerp(desiredCam, k);
    }

    threeCtx.controls.update();
    threeCtx.renderer.render(threeCtx.scene, threeCtx.camera);
}

function setCameraPreset(preset) {
    threeCtx.cameraPreset = preset;
    document.querySelectorAll('.cam-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.cam === preset);
    });
    if (!threeCtx.ready) return;

    const atkRight = studio.telemetry ? studio.telemetry.attackRightGoal : true;
    const goalX = atkRight ? COURT_LENGTH : 0;
    const outDir = atkRight ? 1 : -1;

    const configs = {
        auto: {
            pos: new THREE.Vector3(atkRight ? 26 : 14, 12.5, 27.5),
            target: new THREE.Vector3(atkRight ? 32 : 8, 0.9, 10)
        },
        tribun: {
            pos: new THREE.Vector3(20, 16.5, 34),
            target: new THREE.Vector3(20, 0.6, 10)
        },
        goal: {
            pos: new THREE.Vector3(goalX + outDir * 6.8, 5.2, 10),
            target: new THREE.Vector3(goalX - outDir * 10.5, 1.1, 10)
        },
        top: {
            pos: new THREE.Vector3(20, 39, 10.4),
            target: new THREE.Vector3(20, 0, 10)
        }
    };
    const cfg = configs[preset] || configs.tribun;
    threeCtx.camTransition = {
        startPos: threeCtx.camera.position.clone(),
        endPos: cfg.pos,
        startTarget: threeCtx.controls.target.clone(),
        endTarget: cfg.target,
        t: 0
    };
}

function toggle3DOption(key) {
    studio.options3D[key] = !studio.options3D[key];
    document.getElementById(`btn-3d-${key}`)?.classList.toggle('active', studio.options3D[key]);
}

function togglePiP(forceState) {
    studio.options3D.pipVisible = typeof forceState === 'boolean' ? forceState : !studio.options3D.pipVisible;
    document.getElementById('pip-window')?.classList.toggle('hidden', !studio.options3D.pipVisible);
    document.getElementById('btn-3d-pip')?.classList.toggle('active', studio.options3D.pipVisible);
    syncVideoElements(true);
}

function cyclePiPSize() {
    const sizes = ['size-s', 'size-m', 'size-l'];
    studio.options3D.pipSizeIdx = (studio.options3D.pipSizeIdx + 1) % sizes.length;
    const win = document.getElementById('pip-window');
    if (win) {
        sizes.forEach(s => win.classList.remove(s));
        win.classList.add(sizes[studio.options3D.pipSizeIdx]);
    }
}

function pick3DPlayer(clientX, clientY) {
    if (!threeCtx.ready) return;
    const rect = threeCtx.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1
    );
    threeCtx.raycaster.setFromCamera(ndc, threeCtx.camera);
    const targets = [];
    threeCtx.playerMeshes.forEach(rig => { if (rig.group.visible) targets.push(rig.group); });
    const hits = threeCtx.raycaster.intersectObjects(targets, true);
    if (hits.length > 0) {
        let obj = hits[0].object;
        while (obj && !obj.userData?.playerId) obj = obj.parent;
        if (obj?.userData?.playerId) selectPlayer(obj.userData.playerId);
    }
}

// ============================================================
// TAB 2 — VIDEO SYNCED OVERLAY PLAYER
// ============================================================
function syncVideoOverlayOptions() {
    studio.videoOverlay.trails = document.getElementById('vid-opt-trails')?.checked ?? true;
    studio.videoOverlay.speed  = document.getElementById('vid-opt-speed')?.checked ?? true;
    studio.videoOverlay.teamA  = document.getElementById('vid-opt-team-a')?.checked ?? true;
    studio.videoOverlay.teamB  = document.getElementById('vid-opt-team-b')?.checked ?? true;
    renderVideoOverlay(getInterpolatedFrame(studio.currentTime));
}

function getVideoContentRect(wrap, video) {
    const cw = wrap.clientWidth || 800;
    const ch = wrap.clientHeight || 450;
    const vw = (studio.videoLoaded && video?.videoWidth) ? video.videoWidth : 16;
    const vh = (studio.videoLoaded && video?.videoHeight) ? video.videoHeight : 9;
    const cRatio = cw / ch;
    const vRatio = vw / vh;
    let rw, rh, rx, ry;
    if (vRatio > cRatio) {
        rw = cw; rh = cw / vRatio; rx = 0; ry = (ch - rh) / 2;
    } else {
        rh = ch; rw = ch * vRatio; rx = (cw - rw) / 2; ry = 0;
    }
    return { rx, ry, rw, rh, cw, ch };
}

function renderVideoOverlay(interp) {
    const canvas = document.getElementById('video-overlay-canvas');
    const wrap = document.getElementById('video-stage-wrap');
    const video = document.getElementById('main-video');
    if (!canvas || !wrap) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = wrap.clientWidth || 800;
    const ch = wrap.clientHeight || 450;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    const rect = getVideoContentRect(wrap, video);

    // If no MP4 loaded yet, draw clean perspective arena guide backdrop so overlay is immediately visible!
    if (!studio.videoLoaded) {
        ctx.save();
        ctx.fillStyle = '#071726';
        ctx.fillRect(rect.rx, rect.ry, rect.rw, rect.rh);
        ctx.strokeStyle = 'rgba(20, 184, 166, 0.28)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(rect.rx + 0.14 * rect.rw, rect.ry + 0.34 * rect.rh);
        ctx.lineTo(rect.rx + 0.86 * rect.rw, rect.ry + 0.34 * rect.rh);
        ctx.lineTo(rect.rx + 0.96 * rect.rw, rect.ry + 0.88 * rect.rh);
        ctx.lineTo(rect.rx + 0.04 * rect.rw, rect.ry + 0.88 * rect.rh);
        ctx.closePath();
        ctx.fillStyle = 'rgba(20, 184, 166, 0.07)';
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    if (!interp) return;

    const opt = studio.videoOverlay;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    interp.players.forEach(p => {
        if (p.team === 'A' && !opt.teamA) return;
        if (p.team === 'B' && !opt.teamB) return;

        const info = getPlayerInfo(p.id);
        const col = getTeamColor(p.team);
        const isSel = studio.selectedPlayerId === p.id;
        const fx = rect.rx + p.vx * rect.rw;
        const fy = rect.ry + p.vy * rect.rh;

        // 1. Dashed Movement Trail
        if (opt.trails) {
            const trail = getTrailPointsForPlayer(p.id, studio.currentTime, 2.0);
            if (trail.length >= 2) {
                ctx.save();
                ctx.beginPath();
                trail.forEach((tp, idx) => {
                    const tx = rect.rx + tp.vx * rect.rw;
                    const ty = rect.ry + tp.vy * rect.rh;
                    if (idx === 0) ctx.moveTo(tx, ty);
                    else ctx.lineTo(tx, ty);
                });
                ctx.lineTo(fx, fy);
                ctx.strokeStyle = col;
                ctx.globalAlpha = 0.65;
                ctx.lineWidth = 2;
                ctx.setLineDash([5, 4]);
                ctx.stroke();
                ctx.restore();
            }
        }

        // 2. Glowing Ground Foot-Ring
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(fx, fy, isSel ? 20 : 16, isSel ? 8.5 : 6.8, 0, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.globalAlpha = isSel ? 0.30 : 0.16;
        ctx.fill();
        ctx.globalAlpha = 0.95;
        ctx.lineWidth = isSel ? 2.6 : 1.8;
        ctx.strokeStyle = isSel ? '#ffffff' : col;
        ctx.stroke();
        ctx.restore();

        // 3. Jersey Number Pill
        const numLabel = `#${info.number}`;
        ctx.font = '800 12px "Barlow Condensed", sans-serif';
        const pillW = Math.max(26, ctx.measureText(numLabel).width + 10);
        const pillY = fy - 24;
        ctx.fillStyle = col;
        roundRectPath(ctx, fx - pillW / 2, pillY - 9, pillW, 18, 9);
        ctx.fill();
        ctx.strokeStyle = isSel ? '#ffffff' : '#06121c';
        ctx.lineWidth = 1.4;
        ctx.stroke();

        ctx.fillStyle = '#04121d';
        ctx.fillText(numLabel, fx, pillY + 0.5);

        // 4. Live Speed Label (km/jam)
        if (opt.speed) {
            const spdTxt = `${p.speed.toFixed(1)} km/j`;
            ctx.font = '700 10.5px Barlow, sans-serif';
            const sw = ctx.measureText(spdTxt).width + 10;
            const sy = fy + 16;
            ctx.fillStyle = 'rgba(7, 19, 31, 0.85)';
            roundRectPath(ctx, fx - sw / 2, sy - 8, sw, 16, 4);
            ctx.fill();
            ctx.fillStyle = p.speed >= 20 ? '#fde047' : '#e2e8f0';
            ctx.fillText(spdTxt, fx, sy + 0.5);
        }
    });

    // 5. Tracked Ball Marker & Trail
    if (interp.ball) {
        const bx = rect.rx + interp.ball.vx * rect.rw;
        const by = rect.ry + interp.ball.vy * rect.rh;

        const bTrail = getBallTrailPoints(studio.currentTime, 1.2);
        if (opt.trails && bTrail.length >= 2) {
            ctx.beginPath();
            bTrail.forEach((bp, idx) => {
                const tx = rect.rx + bp.vx * rect.rw;
                const ty = rect.ry + bp.vy * rect.rh;
                if (idx === 0) ctx.moveTo(tx, ty);
                else ctx.lineTo(tx, ty);
            });
            ctx.lineTo(bx, by);
            ctx.strokeStyle = 'rgba(253, 224, 71, 0.8)';
            ctx.lineWidth = 2.4;
            ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = '#fef08a';
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#f59e0b';
        ctx.stroke();
    }

    ctx.restore();
}

function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) {
        ctx.roundRect(x, y, w, h, r);
    } else {
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    }
}

// ============================================================
// TAB 3 — LAPANGAN (PRECISION 2D TACTICAL MAP + COACH DRAWING)
// ============================================================
function set2DOrientation(orient) {
    studio.map2D.orientation = orient;
    document.getElementById('btn-2d-horiz')?.classList.toggle('active', orient === 'horizontal');
    document.getElementById('btn-2d-vert')?.classList.toggle('active', orient === 'vertical');
    render2DCourt(getInterpolatedFrame(studio.currentTime));
}

function set2DScope(scope) {
    studio.map2D.scope = scope;
    document.getElementById('btn-2d-full')?.classList.toggle('active', scope === 'full');
    document.getElementById('btn-2d-half')?.classList.toggle('active', scope === 'half');
    render2DCourt(getInterpolatedFrame(studio.currentTime));
}

function setDrawTool(tool) {
    studio.map2D.drawTool = studio.map2D.drawTool === tool ? null : tool;
    document.getElementById('btn-draw-arrow')?.classList.toggle('active', studio.map2D.drawTool === 'arrow');
    document.getElementById('btn-draw-free')?.classList.toggle('active', studio.map2D.drawTool === 'line');
    document.getElementById('court2d-canvas')?.classList.toggle('drawing', Boolean(studio.map2D.drawTool));
}

function clearCoachDrawings() {
    studio.map2D.drawings = [];
    render2DCourt(getInterpolatedFrame(studio.currentTime));
    showToast('🗑️ Coretan taktik dibersihkan');
}

function compute2DCourtTransform(cw, ch) {
    const pad = 28;
    const isVert = studio.map2D.orientation === 'vertical';
    const isHalf = studio.map2D.scope === 'half';
    const atkRight = studio.telemetry ? studio.telemetry.attackRightGoal : true;

    const minX = isHalf ? (atkRight ? 20 : 0) : 0;
    const maxX = isHalf ? (atkRight ? 40 : 20) : 40;
    const spanX = maxX - minX; // 40m or 20m
    const spanY = COURT_WIDTH; // 20m

    const worldW = isVert ? spanY : spanX;
    const worldH = isVert ? spanX : spanY;
    const scale = Math.min((cw - pad * 2) / worldW, (ch - pad * 2) / worldH);
    const drawW = worldW * scale;
    const drawH = worldH * scale;
    const ox = (cw - drawW) / 2;
    const oy = (ch - drawH) / 2;

    const toPx = (mx, my) => {
        if (!isVert) {
            return { x: ox + (mx - minX) * scale, y: oy + my * scale };
        }
        // Vertical orientation: attacked goal at TOP!
        const normLong = atkRight ? (maxX - mx) : (mx - minX);
        const normLat = atkRight ? (COURT_WIDTH - my) : my;
        return { x: ox + normLat * scale, y: oy + normLong * scale };
    };

    const toMeter = (px, py) => {
        if (!isVert) {
            return { x: minX + (px - ox) / scale, y: (py - oy) / scale };
        }
        const normLong = (py - oy) / scale;
        const normLat = (px - ox) / scale;
        return {
            x: atkRight ? (maxX - normLong) : (minX + normLong),
            y: atkRight ? (COURT_WIDTH - normLat) : normLat
        };
    };

    return { ox, oy, drawW, drawH, scale, minX, maxX, isVert, isHalf, atkRight, toPx, toMeter };
}

function render2DCourt(interp) {
    const canvas = document.getElementById('court2d-canvas');
    const stage = document.getElementById('court2d-stage');
    if (!canvas || !stage) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = stage.clientWidth - 24 || 800;
    const ch = stage.clientHeight - 24 || 450;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    const tf = compute2DCourtTransform(cw, ch);
    studio.map2D.lastTransform = tf;

    // 1. Draw Court Floor Surface
    ctx.save();
    ctx.fillStyle = '#11304a';
    ctx.fillRect(tf.ox, tf.oy, tf.drawW, tf.drawH);

    // Subtle 2m grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
    ctx.lineWidth = 1;
    for (let mx = Math.ceil(tf.minX / 2) * 2; mx <= tf.maxX; mx += 2) {
        const a = tf.toPx(mx, 0), b = tf.toPx(mx, COURT_WIDTH);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    for (let my = 2; my < COURT_WIDTH; my += 2) {
        const a = tf.toPx(tf.minX, my), b = tf.toPx(tf.maxX, my);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }

    // Clip to playable court rectangle for clean arcs
    ctx.save();
    ctx.beginPath();
    ctx.rect(tf.ox, tf.oy, tf.drawW, tf.drawH);
    ctx.clip();

    const drawCrease2D = (isRight) => {
        const gx = isRight ? COURT_LENGTH : 0;
        const dir = isRight ? -1 : 1;
        const buildArc = (radius) => {
            const pts = [];
            for (let i = 0; i <= 20; i++) {
                const th = -Math.PI / 2 + (Math.PI / 2) * (i / 20);
                pts.push({ x: gx + dir * radius * Math.cos(th), y: 8.5 + radius * Math.sin(th) });
            }
            for (let i = 0; i <= 20; i++) {
                const th = (Math.PI / 2) * (i / 20);
                pts.push({ x: gx + dir * radius * Math.cos(th), y: 11.5 + radius * Math.sin(th) });
            }
            return pts;
        };

        // 6m Crease Fill + Solid Line
        const arc6 = buildArc(6);
        ctx.beginPath();
        const pStart = tf.toPx(gx, 2.5);
        ctx.moveTo(pStart.x, pStart.y);
        arc6.forEach(pt => { const q = tf.toPx(pt.x, pt.y); ctx.lineTo(q.x, q.y); });
        const pEnd = tf.toPx(gx, 17.5);
        ctx.lineTo(pEnd.x, pEnd.y);
        ctx.closePath();
        ctx.fillStyle = isRight ? 'rgba(245, 158, 11, 0.16)' : 'rgba(20, 184, 166, 0.16)';
        ctx.fill();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 2;
        ctx.stroke();

        // 9m Dashed Arc
        const arc9 = buildArc(9);
        ctx.save();
        ctx.setLineDash([7, 5]);
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        arc9.forEach((pt, idx) => {
            const q = tf.toPx(pt.x, pt.y);
            if (idx === 0) ctx.moveTo(q.x, q.y);
            else ctx.lineTo(q.x, q.y);
        });
        ctx.stroke();
        ctx.restore();

        // 7m Penalty Mark & 4m GK Mark
        const m7a = tf.toPx(gx + dir * 7, 9.5), m7b = tf.toPx(gx + dir * 7, 10.5);
        ctx.beginPath(); ctx.moveTo(m7a.x, m7a.y); ctx.lineTo(m7b.x, m7b.y);
        ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 2.2; ctx.stroke();

        const m4a = tf.toPx(gx + dir * 4, 9.75), m4b = tf.toPx(gx + dir * 4, 10.25);
        ctx.beginPath(); ctx.moveTo(m4a.x, m4a.y); ctx.lineTo(m4b.x, m4b.y);
        ctx.lineWidth = 1.6; ctx.stroke();

        // Goal Mouth
        const ga = tf.toPx(gx, 8.5), gb = tf.toPx(gx, 11.5);
        ctx.beginPath(); ctx.moveTo(ga.x, ga.y); ctx.lineTo(gb.x, gb.y);
        ctx.strokeStyle = isRight ? '#f59e0b' : '#14b8a6';
        ctx.lineWidth = 5;
        ctx.stroke();
    };

    if (tf.minX <= 0.1) drawCrease2D(false);
    if (tf.maxX >= COURT_LENGTH - 0.1) drawCrease2D(true);

    // Center Line & Circle
    const ca = tf.toPx(20, 0), cb = tf.toPx(20, COURT_WIDTH);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ca.x, ca.y); ctx.lineTo(cb.x, cb.y); ctx.stroke();

    const cc = tf.toPx(20, 10);
    ctx.beginPath(); ctx.arc(cc.x, cc.y, 2 * tf.scale, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)'; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.restore();

    // Outer Court Border
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.4;
    ctx.strokeRect(tf.ox, tf.oy, tf.drawW, tf.drawH);

    // 2. Render Coach Drawings (Arrows & Tactical Freehand Lines)
    const allStrokes = studio.map2D.activeStroke
        ? [...studio.map2D.drawings, studio.map2D.activeStroke]
        : studio.map2D.drawings;

    allStrokes.forEach(st => {
        if (!st.points || st.points.length < 2) return;
        ctx.save();
        ctx.strokeStyle = st.color || '#fde047';
        ctx.fillStyle = st.color || '#fde047';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (st.type === 'arrow') {
            const p0 = tf.toPx(st.points[0].x, st.points[0].y);
            const p1 = tf.toPx(st.points[st.points.length - 1].x, st.points[st.points.length - 1].y);
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.stroke();

            const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
            const head = 12;
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p1.x - head * Math.cos(ang - 0.45), p1.y - head * Math.sin(ang - 0.45));
            ctx.lineTo(p1.x - head * Math.cos(ang + 0.45), p1.y - head * Math.sin(ang + 0.45));
            ctx.closePath();
            ctx.fill();
        } else {
            ctx.beginPath();
            st.points.forEach((pt, idx) => {
                const q = tf.toPx(pt.x, pt.y);
                if (idx === 0) ctx.moveTo(q.x, q.y);
                else ctx.lineTo(q.x, q.y);
            });
            ctx.stroke();
        }
        ctx.restore();
    });

    if (!interp) {
        ctx.restore();
        return;
    }

    // 3. Dashed Trails for Players
    interp.players.forEach(p => {
        const col = getTeamColor(p.team);
        const trail = getTrailPointsForPlayer(p.id, studio.currentTime, 2.5);
        if (trail.length >= 2) {
            ctx.save();
            ctx.beginPath();
            trail.forEach((tp, idx) => {
                const q = tf.toPx(tp.x, tp.y);
                if (idx === 0) ctx.moveTo(q.x, q.y);
                else ctx.lineTo(q.x, q.y);
            });
            const curQ = tf.toPx(p.x, p.y);
            ctx.lineTo(curQ.x, curQ.y);
            ctx.strokeStyle = col;
            ctx.globalAlpha = 0.55;
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 4]);
            ctx.stroke();
            ctx.restore();
        }
    });

    // 4. Real-Time Distance Measurement Line between Selected Player and Nearest Opponent Defender
    const distReadoutEl = document.getElementById('map2d-distance-readout');
    const selPlayer = interp.players.find(p => p.id === studio.selectedPlayerId);
    if (selPlayer) {
        let nearestOpp = null, minD = Infinity;
        interp.players.forEach(opp => {
            if (opp.team === selPlayer.team) return;
            const d = Math.hypot(opp.x - selPlayer.x, opp.y - selPlayer.y);
            if (d < minD) { minD = d; nearestOpp = opp; }
        });

        if (nearestOpp && Number.isFinite(minD)) {
            const pA = tf.toPx(selPlayer.x, selPlayer.y);
            const pB = tf.toPx(nearestOpp.x, nearestOpp.y);
            ctx.save();
            ctx.strokeStyle = '#fde047';
            ctx.lineWidth = 2.4;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.moveTo(pA.x, pA.y);
            ctx.lineTo(pB.x, pB.y);
            ctx.stroke();
            ctx.setLineDash([]);

            const midX = (pA.x + pB.x) * 0.5;
            const midY = (pA.y + pB.y) * 0.5;
            const label = `${minD.toFixed(1)} m`;
            ctx.font = '800 12px "Barlow Condensed", sans-serif';
            const tw = ctx.measureText(label).width + 14;
            ctx.fillStyle = '#07131f';
            roundRectPath(ctx, midX - tw / 2, midY - 10, tw, 20, 10);
            ctx.fill();
            ctx.strokeStyle = '#fde047';
            ctx.lineWidth = 1.6;
            ctx.stroke();
            ctx.fillStyle = '#fde047';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, midX, midY + 0.5);
            ctx.restore();

            const selInfo = getPlayerInfo(selPlayer.id);
            const oppInfo = getPlayerInfo(nearestOpp.id);
            if (distReadoutEl) {
                distReadoutEl.textContent = `📏 #${selInfo.number} ${selInfo.name} ↔ Bek #${oppInfo.number}: ${minD.toFixed(2)} m`;
            }
        }
    } else if (distReadoutEl) {
        distReadoutEl.textContent = '📏 Klik pemain untuk ukur jarak ke bek terdekat';
    }

    // 5. Player Tokens at Exact Meter Coordinates (x, y)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    interp.players.forEach(p => {
        if (p.x < tf.minX - 0.5 || p.x > tf.maxX + 0.5) return;
        const info = getPlayerInfo(p.id);
        const col = getTeamColor(p.team);
        const isSel = studio.selectedPlayerId === p.id;
        const q = tf.toPx(p.x, p.y);
        const rad = isSel ? 16 : 13.5;

        ctx.beginPath();
        ctx.arc(q.x, q.y, rad, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.lineWidth = isSel ? 3 : 2;
        ctx.strokeStyle = isSel ? '#ffffff' : '#06121c';
        ctx.stroke();

        ctx.fillStyle = '#04121d';
        ctx.font = '800 13px "Barlow Condensed", sans-serif';
        ctx.fillText(info.number, q.x, q.y + 0.5);
    });

    // 6. Ball Path & Ball Token
    if (interp.ball) {
        const bTrail = getBallTrailPoints(studio.currentTime, 1.5);
        if (bTrail.length >= 2) {
            ctx.beginPath();
            bTrail.forEach((bp, idx) => {
                const q = tf.toPx(bp.x, bp.y);
                if (idx === 0) ctx.moveTo(q.x, q.y);
                else ctx.lineTo(q.x, q.y);
            });
            const bq = tf.toPx(interp.ball.x, interp.ball.y);
            ctx.lineTo(bq.x, bq.y);
            ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
            ctx.lineWidth = 2.5;
            ctx.stroke();
        }
        const bq = tf.toPx(interp.ball.x, interp.ball.y);
        ctx.beginPath();
        ctx.arc(bq.x, bq.y, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#fef08a';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#f59e0b';
        ctx.stroke();
    }

    ctx.restore();
}

function bind2DCourtPointerEvents() {
    const canvas = document.getElementById('court2d-canvas');
    if (!canvas) return;

    const getCanvasXY = (e) => {
        const r = canvas.getBoundingClientRect();
        return { px: e.clientX - r.left, py: e.clientY - r.top };
    };

    canvas.addEventListener('pointerdown', (e) => {
        const tf = studio.map2D.lastTransform;
        if (!tf) return;
        const { px, py } = getCanvasXY(e);

        if (studio.map2D.drawTool) {
            canvas.setPointerCapture?.(e.pointerId);
            const m = tf.toMeter(px, py);
            studio.map2D.activeStroke = {
                type: studio.map2D.drawTool,
                color: studio.map2D.drawTool === 'arrow' ? '#fde047' : '#38bdf8',
                points: [m, { ...m }]
            };
            render2DCourt(getInterpolatedFrame(studio.currentTime));
            return;
        }

        // Hit-test player token for selection & nearest-defender measurement
        const interp = getInterpolatedFrame(studio.currentTime);
        if (!interp) return;
        let hit = null, bestD = 22;
        interp.players.forEach(p => {
            const q = tf.toPx(p.x, p.y);
            const d = Math.hypot(px - q.x, py - q.y);
            if (d < bestD) { bestD = d; hit = p; }
        });
        if (hit) selectPlayer(hit.id);
    });

    canvas.addEventListener('pointermove', (e) => {
        if (!studio.map2D.activeStroke || !studio.map2D.lastTransform) return;
        const { px, py } = getCanvasXY(e);
        const m = studio.map2D.lastTransform.toMeter(px, py);
        if (studio.map2D.activeStroke.type === 'arrow') {
            studio.map2D.activeStroke.points[1] = m;
        } else {
            studio.map2D.activeStroke.points.push(m);
        }
        render2DCourt(getInterpolatedFrame(studio.currentTime));
    });

    const finishStroke = () => {
        if (!studio.map2D.activeStroke) return;
        const st = studio.map2D.activeStroke;
        const first = st.points[0], last = st.points[st.points.length - 1];
        if (Math.hypot(last.x - first.x, last.y - first.y) > 0.35) {
            studio.map2D.drawings.push(st);
        }
        studio.map2D.activeStroke = null;
        render2DCourt(getInterpolatedFrame(studio.currentTime));
    };
    canvas.addEventListener('pointerup', finishStroke);
    canvas.addEventListener('pointercancel', finishStroke);
}

// ============================================================
// TAB 4 — ADU CEPAT (SPEED CURVE CHART & LEADERBOARD)
// ============================================================
function selectTopSprinters(n = 4) {
    if (!studio.telemetry) return;
    studio.speedCompareIds = studio.telemetry.playersList.slice(0, n).map(p => p.id);
    renderTelemetryViews();
}

function clearSpeedSelection() {
    studio.speedCompareIds = [];
    renderTelemetryViews();
}

function toggleSpeedPlayer(playerId) {
    const idx = studio.speedCompareIds.indexOf(playerId);
    if (idx >= 0) studio.speedCompareIds.splice(idx, 1);
    else studio.speedCompareIds.push(playerId);
    renderTelemetryViews();
}

function renderTelemetryViews() {
    const chipsEl = document.getElementById('speed-player-chips');
    const tbody = document.getElementById('telemetry-leaderboard-body');
    const cntBadge = document.getElementById('telemetry-player-count');

    if (!studio.telemetry) {
        if (chipsEl) chipsEl.innerHTML = '<span class="card-sub">Muat Demo 3D atau Import JSON untuk melihat telemetri kecepatan.</span>';
        if (tbody) tbody.innerHTML = '';
        if (cntBadge) cntBadge.textContent = '0 Pemain';
        renderSpeedChart();
        return;
    }

    const list = studio.telemetry.playersList;
    if (cntBadge) cntBadge.textContent = `${list.length} Pemain`;

    if (chipsEl) {
        chipsEl.innerHTML = '';
        list.forEach(p => {
            const info = getPlayerInfo(p.id);
            const selected = studio.speedCompareIds.includes(p.id);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `player-chip ${selected ? 'selected' : ''}`;
            btn.style.color = selected ? p.colorSlot : '';
            btn.innerHTML = `<span class="chip-swatch" style="background:${p.colorSlot}"></span>#${escapeHtml(info.number)} ${escapeHtml(info.name)}`;
            btn.onclick = () => toggleSpeedPlayer(p.id);
            chipsEl.appendChild(btn);
        });
    }

    if (tbody) {
        tbody.innerHTML = '';
        list.forEach((p, idx) => {
            const info = getPlayerInfo(p.id);
            const tColor = getTeamColor(p.team);
            const tName = p.team === 'A' ? studio.teams.A.name : studio.teams.B.name;
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td class="mono">${idx + 1}</td>
                <td><strong>#${escapeHtml(info.number)}</strong> ${escapeHtml(info.name)}</td>
                <td><span class="team-pill-sm" style="background:${tColor}">${escapeHtml(tName)}</span></td>
                <td class="num peak-val mono">${p.peakSpeed.toFixed(1)}</td>
                <td class="num mono">${p.avgSpeed.toFixed(1)}</td>
                <td class="num mono">${p.totalDistance.toFixed(1)}</td>
                <td>
                    <button type="button" class="jump-mini-btn" onclick="jumpToMoment(${p.peakTime.toFixed(2)}, 'replay3d', '${escapeHtml(p.id)}')">⏩ ${formatTimeMs(p.peakTime)}</button>
                </td>
            `;
            tbody.appendChild(tr);
        });
    }

    renderSpeedChart();
}

function renderSpeedChart() {
    const canvas = document.getElementById('speed-chart-canvas');
    const wrap = document.getElementById('speed-chart-wrap');
    if (!canvas || !wrap) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = wrap.clientWidth || 640;
    const ch = wrap.clientHeight || 260;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr);
        canvas.height = Math.round(ch * dpr);
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    const pad = { l: 46, r: 18, t: 18, b: 30 };
    const plotW = Math.max(40, cw - pad.l - pad.r);
    const plotH = Math.max(40, ch - pad.t - pad.b);

    const dur = Math.max(0.5, studio.duration);
    let maxY = 30;
    if (studio.telemetry) {
        studio.speedCompareIds.forEach(id => {
            const p = studio.telemetry.byId.get(id);
            if (p && p.peakSpeed > maxY - 3) maxY = Math.ceil((p.peakSpeed + 4) / 5) * 5;
        });
    }

    const xOfT = t => pad.l + (clamp(t, 0, dur) / dur) * plotW;
    const yOfS = s => pad.t + plotH - (clamp(s, 0, maxY) / maxY) * plotH;

    // Gridlines & Y-Axis (km/jam)
    ctx.font = '600 10.5px Barlow, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const ySteps = 5;
    for (let i = 0; i <= ySteps; i++) {
        const val = (maxY * i) / ySteps;
        const y = yOfS(val);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + plotW, y); ctx.stroke();
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`${Math.round(val)}`, pad.l - 8, y);
    }

    // X-Axis (seconds)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xTicks = Math.min(12, Math.max(4, Math.round(dur)));
    for (let i = 0; i <= xTicks; i++) {
        const t = (dur * i) / xTicks;
        const x = xOfT(t);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
        ctx.beginPath(); ctx.moveTo(x, pad.t); ctx.lineTo(x, pad.t + plotH); ctx.stroke();
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`${t.toFixed(1)}s`, x, pad.t + plotH + 8);
    }

    // Draw selected player curves
    if (studio.telemetry && studio.speedCompareIds.length > 0) {
        studio.speedCompareIds.forEach(id => {
            const p = studio.telemetry.byId.get(id);
            if (!p || p.series.length < 2) return;
            ctx.save();
            ctx.strokeStyle = p.colorSlot;
            ctx.lineWidth = id === studio.selectedPlayerId ? 3 : 2.1;
            ctx.beginPath();
            p.series.forEach((pt, idx) => {
                const x = xOfT(pt.t);
                const y = yOfS(pt.speed);
                if (idx === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            });
            ctx.stroke();

            // Peak sprint dot
            const px = xOfT(p.peakTime), py = yOfS(p.peakSpeed);
            ctx.fillStyle = p.colorSlot;
            ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
        });
    } else {
        ctx.fillStyle = '#64748b';
        ctx.font = '600 13px Barlow, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Pilih 2+ pemain di atas untuk membandingkan kurva kecepatan (km/jam)', pad.l + plotW / 2, pad.t + plotH / 2);
    }

    // Synced Vertical Playhead
    const playX = xOfT(studio.currentTime);
    ctx.save();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(playX, pad.t); ctx.lineTo(playX, pad.t + plotH); ctx.stroke();
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.moveTo(playX - 5, pad.t - 2);
    ctx.lineTo(playX + 5, pad.t - 2);
    ctx.lineTo(playX, pad.t + 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
}

function bindSpeedChartPointerEvents() {
    const canvas = document.getElementById('speed-chart-canvas');
    const tooltip = document.getElementById('speed-chart-tooltip');
    if (!canvas) return;

    const timeFromEvent = (e) => {
        const r = canvas.getBoundingClientRect();
        const padL = 46, padR = 18;
        const rel = clamp((e.clientX - r.left - padL) / Math.max(1, r.width - padL - padR), 0, 1);
        return { t: rel * studio.duration, localX: e.clientX - r.left, localY: e.clientY - r.top, w: r.width };
    };

    let dragging = false;
    canvas.addEventListener('pointerdown', (e) => {
        dragging = true;
        const { t } = timeFromEvent(e);
        seekToTime(t, true);
    });
    window.addEventListener('pointerup', () => { dragging = false; });

    canvas.addEventListener('pointermove', (e) => {
        const { t, localX, localY, w } = timeFromEvent(e);
        if (dragging) seekToTime(t, true);
        if (!tooltip || !studio.telemetry || studio.speedCompareIds.length === 0) return;

        const interp = getInterpolatedFrame(t);
        if (!interp) return;
        const lines = [`<div class="mono" style="color:#14b8a6;font-weight:800;margin-bottom:3px;">⏱ ${formatTimeMs(t)}</div>`];
        studio.speedCompareIds.forEach(id => {
            const p = interp.players.find(pl => pl.id === id);
            const rec = studio.telemetry.byId.get(id);
            const info = getPlayerInfo(id);
            if (p && rec) {
                lines.push(`<div><span style="color:${rec.colorSlot}">●</span> #${escapeHtml(info.number)} ${escapeHtml(info.name)}: <strong>${p.speed.toFixed(1)} km/j</strong></div>`);
            }
        });
        tooltip.innerHTML = lines.join('');
        tooltip.style.display = 'block';
        tooltip.style.left = `${Math.min(w - 165, Math.max(8, localX + 12))}px`;
        tooltip.style.top = `${Math.max(8, localY - 24)}px`;
    });

    canvas.addEventListener('pointerleave', () => {
        if (tooltip) tooltip.style.display = 'none';
    });
}

// ============================================================
// TAB 5 — ANALISIS (AUTOMATED TACTICAL INSIGHTS & EXPORT)
// ============================================================
function renderAnalysisViews() {
    const gapKpis = document.getElementById('analysis-gap-kpis');
    const gapMoments = document.getElementById('analysis-gap-moments');
    const sprintHero = document.getElementById('analysis-sprint-hero');
    const sprintList = document.getElementById('analysis-sprint-list');
    const teamCompare = document.getElementById('analysis-team-compare');

    if (!studio.telemetry) {
        const emptyMsg = '<p class="card-sub">Muat Demo 3D atau Import awim_tracking.json untuk analisis otomatis.</p>';
        if (gapKpis) gapKpis.innerHTML = '';
        if (gapMoments) gapMoments.innerHTML = emptyMsg;
        if (sprintHero) sprintHero.innerHTML = emptyMsg;
        if (sprintList) sprintList.innerHTML = '';
        if (teamCompare) teamCompare.innerHTML = emptyMsg;
        return;
    }

    const tel = studio.telemetry;

    // 1. Defensive Gap & 6m/9m Penetration Card
    if (gapKpis) {
        gapKpis.innerHTML = `
            <div class="kpi-box">
                <div class="kpi-label">Bek Terdekat (Min)</div>
                <div class="kpi-num amber">${tel.minGapOverall.toFixed(2)} m</div>
            </div>
            <div class="kpi-box">
                <div class="kpi-label">Penetrasi 6m</div>
                <div class="kpi-num teal">${tel.total6mEntries}×</div>
            </div>
            <div class="kpi-box">
                <div class="kpi-label">Masuk Area 9m</div>
                <div class="kpi-num">${tel.total9mEntries}×</div>
            </div>
        `;
    }

    if (gapMoments) {
        gapMoments.innerHTML = tel.gapMoments.length
            ? tel.gapMoments.map(m => {
                const atk = getPlayerInfo(m.attackerId);
                const def = getPlayerInfo(m.defenderId);
                return `
                    <div class="moment-row">
                        <div>
                            <strong>${escapeHtml(m.zone)}</strong> — #${escapeHtml(atk.number)} ${escapeHtml(atk.name)}
                            <div class="moment-meta">Jarak bek terdekat (#${escapeHtml(def.number)}): <strong>${m.dist.toFixed(2)} m</strong></div>
                        </div>
                        <button type="button" class="jump-mini-btn" onclick="jumpToMoment(${m.t.toFixed(2)}, 'lapangan', '${escapeHtml(m.attackerId)}')">⏩ ${formatTimeMs(m.t)}</button>
                    </div>
                `;
            }).join('')
            : '<div class="moment-row">Belum terdeteksi penetrasi serangan ke area 9m pada klip ini.</div>';
    }

    // 2. Peak Sprint & Transition Card
    if (sprintHero && tel.topSprinter) {
        const topInfo = getPlayerInfo(tel.topSprinter.id);
        const topTeamName = tel.topSprinter.team === 'A' ? studio.teams.A.name : studio.teams.B.name;
        sprintHero.innerHTML = `
            <div>
                <div class="moment-meta">PEMAIN TERCEPAT (${escapeHtml(topTeamName)})</div>
                <div style="font-size:17px;font-weight:800;margin-top:2px;">#${escapeHtml(topInfo.number)} ${escapeHtml(topInfo.name)}</div>
                <div class="moment-meta">Tercatat pada <strong>${formatTimeMs(tel.topSprinter.peakTime)}</strong> • Jarak ${tel.topSprinter.totalDistance.toFixed(1)} m</div>
            </div>
            <div style="text-align:right;">
                <div class="sprint-hero-val">${tel.topSprinter.peakSpeed.toFixed(1)} <span style="font-size:13px;">km/j</span></div>
                <button type="button" class="jump-mini-btn" style="margin-top:6px;" onclick="jumpToMoment(${tel.topSprinter.peakTime.toFixed(2)}, 'replay3d', '${escapeHtml(tel.topSprinter.id)}')">⏩ Lompat ke Momen</button>
            </div>
        `;
    }

    if (sprintList) {
        sprintList.innerHTML = tel.playersList.slice(1, 5).map(p => {
            const info = getPlayerInfo(p.id);
            return `
                <div class="moment-row">
                    <div>
                        <strong>#${escapeHtml(info.number)} ${escapeHtml(info.name)}</strong>
                        <span class="moment-meta"> • Puncak ${p.peakSpeed.toFixed(1)} km/j (${p.totalDistance.toFixed(1)} m)</span>
                    </div>
                    <button type="button" class="jump-mini-btn" onclick="jumpToMoment(${p.peakTime.toFixed(2)}, 'replay3d', '${escapeHtml(p.id)}')">⏩ ${formatTimeMs(p.peakTime)}</button>
                </div>
            `;
        }).join('');
    }

    // 3. Team Distance Comparison
    if (teamCompare) {
        const tot = Math.max(0.1, tel.teamA.totalDist + tel.teamB.totalDist);
        const pctA = (tel.teamA.totalDist / tot) * 100;
        const pctB = 100 - pctA;
        teamCompare.innerHTML = `
            <div class="compare-bar-track">
                <div class="compare-seg-a" style="width:${pctA.toFixed(1)}%;background:${studio.teams.A.color};"></div>
                <div class="compare-seg-b" style="width:${pctB.toFixed(1)}%;background:${studio.teams.B.color};"></div>
            </div>
            <div class="compare-stats-grid">
                <div class="compare-team-card">
                    <div class="compare-team-name" style="color:${studio.teams.A.color};">● ${escapeHtml(studio.teams.A.name)}</div>
                    <div class="compare-team-big">${tel.teamA.totalDist.toFixed(1)} <span style="font-size:13px;color:#94a3b8;">meter</span></div>
                    <div class="moment-meta">Rata-rata tim: <strong>${tel.teamA.avgSpeed.toFixed(1)} km/jam</strong> (${pctA.toFixed(0)}%)</div>
                </div>
                <div class="compare-team-card">
                    <div class="compare-team-name" style="color:${studio.teams.B.color};">● ${escapeHtml(studio.teams.B.name)}</div>
                    <div class="compare-team-big">${tel.teamB.totalDist.toFixed(1)} <span style="font-size:13px;color:#94a3b8;">meter</span></div>
                    <div class="moment-meta">Rata-rata tim: <strong>${tel.teamB.avgSpeed.toFixed(1)} km/jam</strong> (${pctB.toFixed(0)}%)</div>
                </div>
            </div>
        `;
    }
}

// ============================================================
// COACH NOTES & REPORT EXPORT
// ============================================================
function getNotesStorageMap() {
    try { return JSON.parse(localStorage.getItem(NOTES_STORAGE_KEY) || '{}') || {}; }
    catch { return {}; }
}

function loadCoachNotes() {
    const notesEl = document.getElementById('coach-notes-input');
    if (!notesEl) return;
    const all = getNotesStorageMap();
    notesEl.value = all[studio.clipName] || '';
}

function saveCoachNotes(text) {
    try {
        const all = getNotesStorageMap();
        all[studio.clipName] = text;
        localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(all));
        const hint = document.getElementById('notes-saved-status');
        if (hint) hint.textContent = `Tersimpan (${new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })})`;
    } catch (e) { /* storage full */ }
}

function exportAnalysisReport(format = 'txt') {
    const notes = document.getElementById('coach-notes-input')?.value || '';
    const tel = studio.telemetry;
    const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');

    let content = '', mime = 'text/plain;charset=utf-8', ext = 'txt';
    if (format === 'json') {
        ext = 'json';
        mime = 'application/json;charset=utf-8';
        content = JSON.stringify({
            exportedAt: nowStr,
            clip: studio.clipName,
            teams: studio.teams,
            coachNotes: notes,
            summary: tel ? {
                minDefenderGapMeters: Number(tel.minGapOverall.toFixed(2)),
                avgDefenderGapMeters: Number(tel.avgGapOverall.toFixed(2)),
                penetrations6m: tel.total6mEntries,
                penetrations9m: tel.total9mEntries,
                teamADistanceMeters: Number(tel.teamA.totalDist.toFixed(1)),
                teamBDistanceMeters: Number(tel.teamB.totalDist.toFixed(1)),
                leaderboard: tel.playersList.map(p => {
                    const info = getPlayerInfo(p.id);
                    return {
                        id: p.id,
                        team: p.team,
                        number: info.number,
                        name: info.name,
                        peakSpeedKmh: Number(p.peakSpeed.toFixed(2)),
                        peakTimeSec: Number(p.peakTime.toFixed(2)),
                        avgSpeedKmh: Number(p.avgSpeed.toFixed(2)),
                        totalDistanceMeters: Number(p.totalDistance.toFixed(2))
                    };
                })
            } : null
        }, null, 2);
    } else {
        const lines = [
            '====================================================',
            'AWIM HANDBALL STATS — TACTICAL 3D REPLAY SUMMARY',
            '====================================================',
            `Klip     : ${studio.clipName}`,
            `Pertandingan: ${studio.teams.A.name} vs ${studio.teams.B.name}`,
            `Diekspor : ${nowStr}`,
            ''
        ];
        if (tel) {
            lines.push('[ANALISIS CELAH & PERTAHANAN]');
            lines.push(`- Jarak Bek Terdekat (Min) : ${tel.minGapOverall.toFixed(2)} m`);
            lines.push(`- Penetrasi 6m / 9m        : ${tel.total6mEntries}x / ${tel.total9mEntries}x`);
            lines.push(`- Jarak Tempuh ${studio.teams.A.name}: ${tel.teamA.totalDist.toFixed(1)} m (rata-rata ${tel.teamA.avgSpeed.toFixed(1)} km/j)`);
            lines.push(`- Jarak Tempuh ${studio.teams.B.name}: ${tel.teamB.totalDist.toFixed(1)} m (rata-rata ${tel.teamB.avgSpeed.toFixed(1)} km/j)`);
            lines.push('');
            lines.push('[TELEMETRI PEMAIN]');
            tel.playersList.forEach((p, i) => {
                const info = getPlayerInfo(p.id);
                const tName = p.team === 'A' ? studio.teams.A.name : studio.teams.B.name;
                lines.push(`${i + 1}. #${info.number} ${info.name} (${tName}) | Puncak: ${p.peakSpeed.toFixed(1)} km/j @ ${formatTimeMs(p.peakTime)} | Rata2: ${p.avgSpeed.toFixed(1)} km/j | Jarak: ${p.totalDistance.toFixed(1)} m`);
            });
            lines.push('');
        }
        lines.push('[CATATAN PELATIH]');
        lines.push(notes || '(Belum ada catatan)');
        content = lines.join('\n');
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `AWIM_Tactical_Report_${Date.now()}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`💾 Laporan berhasil diekspor (.${ext.toUpperCase()})`);
}

// ============================================================
// ROSTER EDITOR SIDEBAR & PLAYER SELECTION
// ============================================================
function selectPlayer(playerId) {
    studio.selectedPlayerId = studio.selectedPlayerId === playerId ? null : playerId;
    updateSelectedChip();
    refreshAllPlayerVisualMetadata();
    renderRosterDrawer();
    renderActiveViews(getInterpolatedFrame(studio.currentTime));
}

function updateSelectedChip() {
    const chip = document.getElementById('status-selected-chip');
    if (!chip) return;
    if (!studio.selectedPlayerId) {
        chip.style.display = 'none';
        return;
    }
    const info = getPlayerInfo(studio.selectedPlayerId);
    chip.textContent = `Sorot: #${info.number} ${info.name}`;
    chip.style.display = 'inline-block';
}

function renderRosterDrawer() {
    const body = document.getElementById('roster-drawer-body');
    if (!body) return;
    if (!studio.trackingData) {
        body.innerHTML = '<p class="card-sub">Muat Demo 3D atau Import JSON terlebih dahulu untuk mengedit nama &amp; nomor pemain terlacak.</p>';
        return;
    }

    body.innerHTML = '';
    ['A', 'B'].forEach(side => {
        const sec = document.createElement('div');
        sec.className = 'drawer-team-section';
        const col = getTeamColor(side);
        const name = side === 'A' ? studio.teams.A.name : studio.teams.B.name;
        sec.innerHTML = `<h4><span class="drawer-team-dot" style="background:${col}"></span>${escapeHtml(name)}</h4>`;

        const ids = Object.keys(studio.trackingData.playersMeta)
            .filter(id => studio.trackingData.playersMeta[id].team === side)
            .sort((a, b) => Number(getPlayerInfo(a).number) - Number(getPlayerInfo(b).number));

        ids.forEach(id => {
            const info = getPlayerInfo(id);
            const row = document.createElement('div');
            row.className = `roster-edit-row ${studio.selectedPlayerId === id ? 'selected' : ''}`;

            const numInp = document.createElement('input');
            numInp.type = 'text';
            numInp.className = 'roster-num-input';
            numInp.value = info.number;
            numInp.maxLength = 3;
            numInp.title = 'Nomor punggung';

            const nameInp = document.createElement('input');
            nameInp.type = 'text';
            nameInp.className = 'roster-name-input';
            nameInp.value = info.name;
            nameInp.maxLength = 24;
            nameInp.title = 'Nama pemain';

            const saveOverride = () => {
                studio.playerOverrides[id] = {
                    number: numInp.value.trim() || info.number,
                    name: nameInp.value.trim() || info.name
                };
                try { localStorage.setItem(ROSTER_OVERRIDE_KEY, JSON.stringify(studio.playerOverrides)); } catch (e) {}
                refreshAllPlayerVisualMetadata();
                updateSelectedChip();
                renderTelemetryViews();
                renderAnalysisViews();
                renderActiveViews(getInterpolatedFrame(studio.currentTime));
            };
            numInp.addEventListener('change', saveOverride);
            nameInp.addEventListener('change', saveOverride);

            const focusBtn = document.createElement('button');
            focusBtn.type = 'button';
            focusBtn.className = 'roster-focus-btn';
            focusBtn.textContent = studio.selectedPlayerId === id ? '★' : '🎯';
            focusBtn.title = 'Sorot & ukur jarak pemain ini';
            focusBtn.onclick = () => selectPlayer(id);

            row.append(numInp, nameInp, focusBtn);
            sec.appendChild(row);
        });

        body.appendChild(sec);
    });
}

// ============================================================
// UTILITIES
// ============================================================
function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function showToast(msg) {
    const el = document.getElementById('studio-toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}
