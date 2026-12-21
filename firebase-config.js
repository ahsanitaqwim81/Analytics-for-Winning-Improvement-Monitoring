/* ==========================================================================
   AWIM HANDBALL STATS — Firebase Firestore Module (Web Modular SDK v10)
   firebase-config.js
   Provides real-time multi-device sync, offline persistence, and clean CRUD
   for `rosters`, `matches`, and append-only `matches/{matchId}/events`.
   ========================================================================== */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js';
import {
    initializeFirestore,
    getFirestore,
    persistentLocalCache,
    persistentMultipleTabManager,
    collection,
    doc,
    getDoc,
    getDocs,
    setDoc,
    addDoc,
    deleteDoc,
    onSnapshot,
    query,
    orderBy,
    limit,
    serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js';

export const firebaseConfig = {
    apiKey: "AIzaSyBPKbV_lG784I3GuBittOw3nh4RO-eowBc",
    authDomain: "handball-awim-base.firebaseapp.com",
    projectId: "handball-awim-base",
    storageBucket: "handball-awim-base.firebasestorage.app",
    messagingSenderId: "137326640110",
    appId: "1:137326640110:web:be3829961344562683ecff",
    measurementId: "G-KRK457ZYRN"
};

// Initialize Firebase App & Firestore with Multi-Tab Offline Persistence
export const app = initializeApp(firebaseConfig);

let dbInstance = null;
try {
    dbInstance = initializeFirestore(app, {
        localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager()
        })
    });
} catch (multiTabErr) {
    try {
        dbInstance = initializeFirestore(app, {
            localCache: persistentLocalCache()
        });
    } catch (fallbackErr) {
        dbInstance = getFirestore(app);
    }
}
export const db = dbInstance;

// ============================================================
// DEVICE ID & MATCH CODE HELPERS
// ============================================================
export function getDeviceId() {
    const key = 'awim_device_id';
    try {
        let id = localStorage.getItem(key);
        if (!id) {
            id = 'DEV-' + Math.random().toString(36).substring(2, 8).toUpperCase();
            localStorage.setItem(key, id);
        }
        return id;
    } catch {
        return 'DEV-' + Math.random().toString(36).substring(2, 8).toUpperCase();
    }
}

export function generateMatchCode() {
    const num = Math.floor(1000 + Math.random() * 9000);
    return `AWIM-${num}`;
}

export function normalizeMatchCode(raw) {
    if (!raw) return '';
    let clean = String(raw).trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (!clean) return '';
    if (/^\d{4,6}$/.test(clean)) return `AWIM-${clean}`;
    return clean;
}

export function rosterDocId(name) {
    return String(name || 'TEAM')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 60) || 'TEAM';
}

function timestampToIso(ts) {
    if (!ts) return null;
    if (typeof ts === 'string') return ts;
    if (typeof ts.toDate === 'function') return ts.toDate().toISOString();
    if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000).toISOString();
    return null;
}

// ============================================================
// COLLECTION: `rosters` (Saved Teams & Player Rosters)
// ============================================================
export async function loadRosters() {
    const snap = await getDocs(collection(db, 'rosters'));
    const formatted = {};
    snap.forEach(docSnap => {
        const item = docSnap.data();
        if (item && item.name) {
            const key = item.name.trim().toUpperCase();
            formatted[key] = {
                docId: docSnap.id,
                name: item.name,
                coach: item.coach || '',
                color: item.color || '#3498db',
                players: Array.isArray(item.players) ? item.players : [],
                updatedAt: timestampToIso(item.updatedAt)
            };
        }
    });
    return formatted;
}

export async function saveRoster(teamObj) {
    const id = rosterDocId(teamObj.name);
    const ref = doc(db, 'rosters', id);
    await setDoc(ref, {
        name: teamObj.name,
        coach: teamObj.coach || '',
        color: teamObj.color || '#3498db',
        players: Array.isArray(teamObj.players) ? teamObj.players : [],
        deviceId: getDeviceId(),
        updatedAt: serverTimestamp()
    }, { merge: true });
    return id;
}

export async function deleteRoster(teamNameOrId) {
    const id = rosterDocId(teamNameOrId);
    await deleteDoc(doc(db, 'rosters', id));
}

export function subscribeRosters(onUpdate, onError) {
    return onSnapshot(
        collection(db, 'rosters'),
        (snap) => {
            const formatted = {};
            snap.forEach(docSnap => {
                const item = docSnap.data();
                if (item && item.name) {
                    const key = item.name.trim().toUpperCase();
                    formatted[key] = {
                        docId: docSnap.id,
                        name: item.name,
                        coach: item.coach || '',
                        color: item.color || '#3498db',
                        players: Array.isArray(item.players) ? item.players : [],
                        updatedAt: timestampToIso(item.updatedAt)
                    };
                }
            });
            onUpdate(formatted);
        },
        (err) => { if (onError) onError(err); }
    );
}

// ============================================================
// COLLECTION: `matches` & SUBCOLLECTION `matches/{matchId}/events`
// ============================================================
export async function createMatchDocument(matchCode, matchData) {
    const code = normalizeMatchCode(matchCode) || generateMatchCode();
    const durMin = Number(matchData.info?.duration) || 30;
    const totalSec = durMin * 60;
    const elapsedSec = Math.max(0, totalSec - (matchData.timeLeft ?? totalSec));

    const initialStateA = { ...(matchData.teamA?.initialPlayerState || matchData.teamA?.playerState || {}) };
    const initialStateB = { ...(matchData.teamB?.initialPlayerState || matchData.teamB?.playerState || {}) };

    const docPayload = {
        matchCode: code,
        teamA: {
            name: matchData.teamA?.name || 'HOME',
            coach: matchData.teamA?.coach || 'COACH',
            color: matchData.teamA?.color || '#e74c3c'
        },
        teamB: {
            name: matchData.teamB?.name || 'AWAY',
            coach: matchData.teamB?.coach || 'COACH',
            color: matchData.teamB?.color || '#1abc9c'
        },
        rosters: {
            teamA: {
                players: Array.isArray(matchData.teamA?.players) ? matchData.teamA.players : [],
                initialPlayerState: initialStateA,
                playerState: { ...(matchData.teamA?.playerState || initialStateA) }
            },
            teamB: {
                players: Array.isArray(matchData.teamB?.players) ? matchData.teamB.players : [],
                initialPlayerState: initialStateB,
                playerState: { ...(matchData.teamB?.playerState || initialStateB) }
            }
        },
        info: {
            venue: matchData.info?.venue || '-',
            date: matchData.info?.date || '-',
            competition: matchData.info?.competition || '-',
            referee: matchData.info?.referee || '-',
            duration: durMin,
            periods: Number(matchData.info?.periods) || 2
        },
        timer: {
            running: false,
            startedAt: null,
            elapsedSec,
            half: Number(matchData.currentPeriod) || 1
        },
        scoreDeltaA: Number(matchData.scoreDeltaA) || 0,
        scoreDeltaB: Number(matchData.scoreDeltaB) || 0,
        sideSwapped: Boolean(matchData.sideSwapped),
        status: matchData.isFinished ? 'finished' : 'live',
        summaryScoreA: Number(matchData.scoreA) || 0,
        summaryScoreB: Number(matchData.scoreB) || 0,
        finishedAt: matchData.finishedAt || null,
        createdByDevice: getDeviceId(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    };

    await setDoc(doc(db, 'matches', code), docPayload, { merge: true });
    return code;
}

export async function updateMatchFields(matchCode, fields) {
    const code = normalizeMatchCode(matchCode);
    if (!code) return;
    await setDoc(
        doc(db, 'matches', code),
        { ...fields, updatedAt: serverTimestamp() },
        { merge: true }
    );
}

export async function getMatchWithEvents(matchCode) {
    const code = normalizeMatchCode(matchCode);
    if (!code) return null;
    const matchSnap = await getDoc(doc(db, 'matches', code));
    if (!matchSnap.exists()) return null;

    const eventsSnap = await getDocs(
        query(collection(db, 'matches', code, 'events'), orderBy('clientTs', 'asc'))
    );
    const events = [];
    eventsSnap.forEach(evDoc => {
        events.push({ eventId: evDoc.id, ...evDoc.data() });
    });

    return {
        matchCode: code,
        matchDoc: { id: matchSnap.id, ...matchSnap.data() },
        events
    };
}

export async function appendMatchEvent(matchCode, eventData) {
    const code = normalizeMatchCode(matchCode);
    if (!code) return null;
    const payload = {
        ...eventData,
        deviceId: getDeviceId(),
        clientTs: eventData.clientTs || Date.now(),
        createdAt: serverTimestamp()
    };
    const ref = await addDoc(collection(db, 'matches', code, 'events'), payload);
    // Touch match updatedAt lightly (non-blocking) so recent match history orders accurately
    setDoc(doc(db, 'matches', code), { updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
    return ref.id;
}

export async function deleteMatchEvent(matchCode, eventId) {
    const code = normalizeMatchCode(matchCode);
    if (!code || !eventId) return;
    await deleteDoc(doc(db, 'matches', code, 'events', eventId));
    setDoc(doc(db, 'matches', code), { updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
}

export function subscribeToMatch(matchCode, { onMatchDoc, onEvents, onError }) {
    const code = normalizeMatchCode(matchCode);
    if (!code) return () => {};

    const unsubMatch = onSnapshot(
        doc(db, 'matches', code),
        (snap) => {
            if (!snap.exists()) {
                if (onMatchDoc) onMatchDoc(null, snap.metadata);
                return;
            }
            if (onMatchDoc) {
                onMatchDoc({ id: snap.id, ...snap.data() }, snap.metadata);
            }
        },
        (err) => { if (onError) onError(err); }
    );

    const eventsQuery = query(
        collection(db, 'matches', code, 'events'),
        orderBy('clientTs', 'asc')
    );
    const unsubEvents = onSnapshot(
        eventsQuery,
        (snap) => {
            const list = [];
            snap.forEach(docSnap => {
                list.push({ eventId: docSnap.id, ...docSnap.data() });
            });
            if (onEvents) onEvents(list, snap.metadata);
        },
        (err) => { if (onError) onError(err); }
    );

    return () => {
        try { unsubMatch(); } catch (e) {}
        try { unsubEvents(); } catch (e) {}
    };
}

export async function listRecentMatches(maxCount = 15) {
    const q = query(collection(db, 'matches'), orderBy('updatedAt', 'desc'), limit(maxCount));
    const snap = await getDocs(q);
    const results = [];
    snap.forEach(docSnap => {
        const d = docSnap.data();
        results.push({
            id: docSnap.id,
            matchCode: d.matchCode || docSnap.id,
            ...d,
            createdAtIso: timestampToIso(d.createdAt),
            updatedAtIso: timestampToIso(d.updatedAt),
            finishedAt: d.finishedAt || timestampToIso(d.updatedAt) || timestampToIso(d.createdAt)
        });
    });
    return results;
}

export async function deleteMatchDocument(matchCode) {
    const code = normalizeMatchCode(matchCode);
    if (!code) return;
    // Delete append-only events subcollection documents first
    const evSnap = await getDocs(collection(db, 'matches', code, 'events'));
    await Promise.all(evSnap.docs.map(d => deleteDoc(d.ref)));
    await deleteDoc(doc(db, 'matches', code));
}

// ============================================================
// EXPOSE GLOBALLY FOR CLASSIC SCRIPTS (index.html, app.js, report.html)
// ============================================================
export const AWIMFirebase = {
    app,
    db,
    firebaseConfig,
    getDeviceId,
    generateMatchCode,
    normalizeMatchCode,
    rosterDocId,
    loadRosters,
    saveRoster,
    deleteRoster,
    subscribeRosters,
    createMatchDocument,
    updateMatchFields,
    getMatchWithEvents,
    appendMatchEvent,
    deleteMatchEvent,
    subscribeToMatch,
    listRecentMatches,
    deleteMatchDocument
};

if (typeof window !== 'undefined') {
    window.AWIMFirebase = AWIMFirebase;
    if (typeof window.__resolveAwimFirebaseReady === 'function') {
        window.__resolveAwimFirebaseReady(AWIMFirebase);
    }
    window.dispatchEvent(new CustomEvent('awim:firebase-ready', { detail: AWIMFirebase }));
}
