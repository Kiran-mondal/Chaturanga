// ==========================================
// 1. GLOBAL VARIABLES & UI ROUTING
// ==========================================
let currentMode = "Vs-AI", isGameOver = false, capturedWhite = [], capturedBlack = [], initialSetup = {};
let selectedSquare = null, highlightedMoves = [], isPlayer1Turn = true;
let isAiThinking = false;   // S7: blocks input while the AI is deciding
let gameMetrics = { currentStage: 1, userAggressionCount: 0, userMistakes: [], matchMoveHistory: [], consecutiveUserLosses: 0, adaptiveDifficultyScore: 50 };

const pieceSigns = { "Raja": "👑", "Mantri": "📜", "Gaja": "🐘", "Ashva": "🐎", "Ratha": "🛕", "Padati": "⚔️" };
const markedSquares = ["0-0", "0-3", "0-4", "0-7", "3-0", "3-3", "3-4", "3-7", "4-0", "4-3", "4-4", "4-7", "7-0", "7-3", "7-4", "7-7"];

// ⚡ BOLT OPTIMIZATION: Cache board coordinate strings and piece scores to avoid expensive object creation/string allocation during Minimax
const SQUARE_KEYS = Array.from({length: 8}, (_, r) => Array.from({length: 8}, (_, c) => `${r}-${c}`));
const PIECE_SCORES = { 'Raja': 10000, 'Mantri': 90, 'Ratha': 50, 'Gaja': 40, 'Ashva': 30, 'Padati': 10 };

// ==========================================
// 2. SOCKET.IO CONNECTION
// ==========================================
let socket = null, currentRoom = null;
// S5: online play needs a shared room code, e.g. ?room=AB12C
const ROOM_CODE = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 8);

if (typeof io !== 'undefined' && ROOM_CODE) {
    currentRoom = ROOM_CODE;
    socket = io('https://chaturanga-t6mt.onrender.com');
    socket.on('connect', () => socket.emit('joinRoom', currentRoom));

    socket.on('updateBoard', (moveData) => {
        if (currentMode !== '2-Player' || !initialSetup[moveData.from]) return;

        const fromR = +moveData.from[0], fromC = +moveData.from[2];
        const toR = +moveData.to[0], toC = +moveData.to[2];
        const piece = initialSetup[moveData.from];

        // never trust a move that arrives over the wire
        if (!checkLegalMove(piece, fromR, fromC, toR, toC)) return;

        const target = initialSetup[moveData.to];
        if (target) { (target.isWhite ? capturedWhite : capturedBlack).push(target.name); playCaptureSound(target.name); }
        else playMoveSound();

        let deployed = piece.name;
        if (deployed === 'Padati' && (toR === 0 || toR === 7)) deployed = 'Mantri';

        delete initialSetup[moveData.from];
        initialSetup[moveData.to] = { name: deployed, isWhite: piece.isWhite };
        logMoveToHistory(piece.name, moveData.to, !!target, piece.isWhite);
        isPlayer1Turn = moveData.nextTurn;
        createBoard();

        if (target && target.name === 'Raja') {
            isGameOver = true;
            showEndGameModal(piece.isWhite ? "WHITE WINS" : "RED WINS",
                             "The Raja has fallen.", "👑", piece.isWhite);
        }
    });
}

// ==================================
// 3. UI TAB SWITCH FIX & DYNAMIC VIDEO BACKGROUND
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    
    // All three background videos live in the DOM with preload="auto".
    // Switching a tab only toggles opacity - no src swap, no load(), no re-download.
    const bgVideos = Array.from(document.querySelectorAll('.bg-video'));

    function showVideo(page) {
        bgVideos.forEach(video => {
            const active = video.dataset.page === page;
            video.classList.toggle('opacity-0', !active);
            if (active) {
                if (video.paused) video.play().catch(() => {});
            } else if (!video.paused) {
                video.pause();   // a hidden video should not keep decoding
            }
        });
    }
    window.showVideo = showVideo;

    const originalShowPage = window.showPage;
    window.showPage = function(targetPage) {
        if(originalShowPage) originalShowPage(targetPage);

        if (bgVideos.length) showVideo(targetPage);

        // থ্রিডি বোর্ড ফিক্স এবং ব্ল্যাক স্ক্রিন দূর করার লজিক
        if(targetPage === 'game') {
            // two frames: the first lets the loading state paint, the second builds
            // the board. No fixed 200ms delay - the build starts as soon as it is on screen.
            requestAnimationFrame(() => requestAnimationFrame(() => {
                const container = document.getElementById('three-game-container');
                if(container) {
                    if(!isThreeInitialized) {
                        initThreeJS();
                    }
                    if(renderer && camera && container.clientWidth > 0) {
                        let newW = container.clientWidth;
                        let newH = container.clientHeight || newW;
                        camera.aspect = newW / newH;
                        camera.updateProjectionMatrix();
                        renderer.setSize(newW, newH);
                    }
                    createBoard();
                }
            }));
        }
    };
    window.showPage('home');
    window.triggerReset();
    loadStrategyBook();
});

// ==========================================
// 4. AUDIO ENGINE
// ==========================================
let audioCtx;
function initAudio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
}
function playMoveSound() {
    triggerVibration(40); 
    initAudio();
    try {
        const osc = audioCtx.createOscillator(), gainNode = audioCtx.createGain();
        osc.type = 'sine'; osc.frequency.setValueAtTime(200, audioCtx.currentTime);
        gainNode.gain.setValueAtTime(0.5, audioCtx.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.1);
        osc.connect(gainNode); gainNode.connect(audioCtx.destination);
        osc.start(); osc.stop(audioCtx.currentTime + 0.1);
    } catch(e) {}
}
function playCaptureSound(capturedPieceName) {
    triggerVibration([100, 50, 100]); 
    let audioSrc = "assets/audio/universfield-sad-trumpet-278822.mp3"; 
    switch(capturedPieceName) {
        case "Ashva": audioSrc = "assets/audio/scottishperson-sound-effect-horse-whinny-03-372258.mp3"; break;
        case "Gaja": audioSrc = "assets/audio/universfield-sad-trumpet-278822.mp3"; break;
        case "Ratha": audioSrc = "assets/audio/freesound_community-slosh-a-101500.mp3"; break;
        case "Padati": audioSrc = "assets/audio/data_pion-st3-footstep-sfx-323056.mp3"; break;
    }
    new Audio(audioSrc).play().catch(e => console.log("Audio Error:", e));
}
function triggerVibration(pattern) { if (navigator.vibrate) navigator.vibrate(pattern); }

// ==========================================
// 5. CORE GAME ENGINE LOGIC
// ==========================================
function resetInitialSetup() {
    initialSetup = {
        "0-0": { name: "Ratha", isWhite: false }, "0-1": { name: "Ashva", isWhite: false }, "0-2": { name: "Gaja", isWhite: false },  "0-3": { name: "Mantri", isWhite: false }, "0-4": { name: "Raja", isWhite: false },  "0-5": { name: "Gaja", isWhite: false }, "0-6": { name: "Ashva", isWhite: false }, "0-7": { name: "Ratha", isWhite: false },
        "1-0": { name: "Padati", isWhite: false }, "1-1": { name: "Padati", isWhite: false }, "1-2": { name: "Padati", isWhite: false }, "1-3": { name: "Padati", isWhite: false }, "1-4": { name: "Padati", isWhite: false }, "1-5": { name: "Padati", isWhite: false }, "1-6": { name: "Padati", isWhite: false }, "1-7": { name: "Padati", isWhite: false },
        "6-0": { name: "Padati", isWhite: true }, "6-1": { name: "Padati", isWhite: true }, "6-2": { name: "Padati", isWhite: true }, "6-3": { name: "Padati", isWhite: true }, "6-4": { name: "Padati", isWhite: true }, "6-5": { name: "Padati", isWhite: true }, "6-6": { name: "Padati", isWhite: true }, "6-7": { name: "Padati", isWhite: true },
        "7-0": { name: "Ratha", isWhite: true }, "7-1": { name: "Ashva", isWhite: true }, "7-2": { name: "Gaja", isWhite: true },  "7-3": { name: "Mantri", isWhite: true }, "7-4": { name: "Raja", isWhite: true },  "7-5": { name: "Gaja", isWhite: true }, "7-6": { name: "Ashva", isWhite: true }, "7-7": { name: "Ratha", isWhite: true }
    };
}
window.switchMode = function(mode) {
    currentMode = mode;
    if (mode === "Vs-AI") { gameMetrics.currentStage = 1; gameMetrics.consecutiveUserLosses = 0; }
    isCameraAnimating = true;
    if (camera) camera.position.set(0, 25, 0); 
    window.triggerReset();
}
window.triggerReset = function() {
    selectedSquare = null; highlightedMoves = []; isPlayer1Turn = true; isGameOver = false; isAiThinking = false; currentGameMoves = []; capturedWhite = []; capturedBlack = []; gameMetrics.matchMoveHistory = [];
    resetInitialSetup(); 
    
    const modal = document.getElementById('gameOverModal');
    if (modal) modal.classList.add('hidden');
    
    const historyFeed = document.getElementById('move-history-feed');
    if (historyFeed) {
        historyFeed.textContent = '';
        const msgDiv = document.createElement('div');
        msgDiv.className = 'text-stone-500 italic text-center mt-6';
        msgDiv.textContent = 'The battlefield awaits...';
        historyFeed.appendChild(msgDiv);
    }

    const btn2P = document.getElementById('btn2P');
    const btnAI = document.getElementById('btnAI');
    if (btn2P) btn2P.className = currentMode === '2-Player' ? 'flex-1 py-1.5 text-[11px] font-bold bg-amber-600 text-stone-950 rounded uppercase tracking-wider' : 'flex-1 py-1.5 text-[11px] font-bold bg-stone-900/60 rounded mode-button';
    if (btnAI) btnAI.className = currentMode === 'Vs-AI' ? 'flex-1 py-1.5 text-[11px] font-bold bg-amber-600 text-stone-950 rounded uppercase tracking-wider' : 'flex-1 py-1.5 text-[11px] font-bold bg-stone-900/60 rounded mode-button';
    
    createBoard();
}
// 🛡️ Sentinel: Fixed DOM-based XSS via innerHTML. Using textContent for safe dynamic updates.
function logMoveToHistory(pieceName, toSquare, isCapture, isWhite) {
    const historyFeed = document.getElementById('move-history-feed');
    if (!historyFeed) return;
    if (historyFeed.innerText.includes('awaits')) historyFeed.textContent = '';

    const entry = document.createElement('div');
    entry.className = 'border-b border-stone-800/50 pb-1 opacity-0 animate-fade-in';

    const textPrefix = document.createTextNode('> ');
    entry.appendChild(textPrefix);

    const colorLabel = document.createElement('span');
    colorLabel.className = isWhite ? 'text-amber-500 font-bold' : 'text-red-500 font-bold';
    colorLabel.textContent = currentMode === '2-Player'
        ? (isWhite ? 'White' : 'Red')
        : (isWhite ? 'Player' : 'Computer');
    entry.appendChild(colorLabel);

    const pieceText = document.createTextNode(`'s ${pieceName} `);
    entry.appendChild(pieceText);

    const actionSpan = document.createElement('span');
    actionSpan.className = isCapture ? 'text-red-400 font-bold' : '';
    actionSpan.textContent = isCapture ? 'captured on' : 'moved to';
    entry.appendChild(actionSpan);

    const targetText = document.createTextNode(` [${toSquare}]`);
    entry.appendChild(targetText);

    historyFeed.appendChild(entry);
    historyFeed.scrollTop = historyFeed.scrollHeight;
}

function showEndGameModal(title, description, icon, userWon) {
    document.getElementById('modalTitle').innerText = title;

    const modalDesc = document.getElementById('modalDesc');
    modalDesc.textContent = ''; // Clear previous content safely
    const descSpan = document.createElement('span');
    descSpan.className = 'block mb-3';
    descSpan.textContent = description;
    modalDesc.appendChild(descSpan);

    document.getElementById('modalIcon').innerText = icon;
    document.getElementById('gameOverModal').classList.remove('hidden');
}

function checkLegalMove(piece, fromR, fromC, toR, toC) {
    if (toR < 0 || toR > 7 || toC < 0 || toC > 7 || (fromR === toR && fromC === toC)) return false;
    // ⚡ BOLT OPTIMIZATION: Replaced dynamic string allocation (`${toR}-${toC}`) with SQUARE_KEYS lookup
    // This reduces massive garbage collection overhead since checkLegalMove is called millions of times in minimax
    const rowDiff = Math.abs(toR - fromR), colDiff = Math.abs(toC - fromC), target = initialSetup[SQUARE_KEYS[toR][toC]];
    if (target && target.isWhite === piece.isWhite) return false;

    switch (piece.name) {
        case 'Padati': const dir = piece.isWhite ? -1 : 1; if (fromC === toC && toR === fromR + dir) return !target; if (colDiff === 1 && toR === fromR + dir) return target && target.isWhite !== piece.isWhite; return false;
        case 'Ratha': if (fromR !== toR && fromC !== toC) return false; const stepR = fromR === toR ? 0 : (toR > fromR ? 1 : -1), stepC = fromC === toC ? 0 : (toC > fromC ? 1 : -1); let checkR = fromR + stepR, checkC = fromC + stepC; while (checkR !== toR || checkC !== toC) { if (initialSetup[SQUARE_KEYS[checkR][checkC]]) return false; checkR += stepR; checkC += stepC; } return true;
        case 'Ashva': return (rowDiff === 2 && colDiff === 1) || (rowDiff === 1 && colDiff === 2);
        case 'Gaja': return rowDiff === 2 && colDiff === 2;
        case 'Raja': return rowDiff <= 1 && colDiff <= 1;
        case 'Mantri': return rowDiff === 1 && colDiff === 1;
        default: return false;
    }
}
function calculatePossibleMoves(row, col, piece) {
    const validDestinations = [];
    for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) { if (checkLegalMove(piece, row, col, r, c)) validDestinations.push(SQUARE_KEYS[r][c]); } }
    return validDestinations;
}
function hasAnyLegalMove(isWhite) {
    for (const key in initialSetup) {
        const piece = initialSetup[key];
        if (piece.isWhite !== isWhite) continue;
        const r = +key[0], c = +key[2];
        for (let tr = 0; tr < 8; tr++) {
            for (let tc = 0; tc < 8; tc++) {
                if (checkLegalMove(piece, r, c, tr, tc)) return true;
            }
        }
    }
    return false;
}
function updateGraveyardUI() {
    const bYard = document.getElementById('black-graveyard');
    const wYard = document.getElementById('white-graveyard');

    if (bYard) {
        bYard.textContent = '';
        capturedBlack.forEach(p => {
            const span = document.createElement('span');
            span.className = 'inline-block p-1 bg-stone-950/70 rounded border border-amber-500/10 text-xs';
            span.textContent = pieceSigns[p];
            bYard.appendChild(span);
        });
    }
    if (wYard) {
        wYard.textContent = '';
        capturedWhite.forEach(p => {
            const span = document.createElement('span');
            span.className = 'inline-block p-1 bg-stone-950/70 rounded border border-amber-500/10 text-xs';
            span.textContent = pieceSigns[p];
            wYard.appendChild(span);
        });
    }
}

// ==========================================
// 6. THREE.JS RENDERING (CUSTOM GEOMETRIC PIECES)
// ==========================================
let scene, camera, renderer, boardGroup, piecesGroup;
let isThreeInitialized = false;

let targetCameraPos = new THREE.Vector3(0, 11, 7.5);
let isCameraAnimating = true;

function create3DPiece(name, isWhite) {
    const group = new THREE.Group();
    const pieceColor = isWhite ? 0xc49a6c : 0x4a2e15; 
    const mat = new THREE.MeshStandardMaterial({ 
        color: pieceColor, 
        roughness: 0.85,
        metalness: 0.05 
    });

    const baseGeo = new THREE.CylinderGeometry(0.42, 0.45, 0.15, 32);
    const base = new THREE.Mesh(baseGeo, mat);
    base.position.y = 0.075; base.castShadow = true; base.receiveShadow = true;
    group.add(base);
    
    const stepGeo = new THREE.CylinderGeometry(0.35, 0.42, 0.1, 32);
    const step = new THREE.Mesh(stepGeo, mat);
    step.position.y = 0.2; step.castShadow = true;
    group.add(step);

    if (name === 'Padati') { 
        let body = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), mat);
        body.position.y = 0.4; body.castShadow = true;
        let head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 16), mat);
        head.position.y = 0.6; head.castShadow = true;
        group.add(body, head);
    } else if (name === 'Ratha') { 
        let body = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.4, 0.45), mat);
        body.position.y = 0.45; body.castShadow = true;
        group.add(body);
    } else if (name === 'Ashva') { 
        let body = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 0.4, 16), mat);
        body.position.y = 0.45; body.castShadow = true;
        let head = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 0.4, 16), mat);
        head.position.set(0, 0.7, 0.15); head.rotation.x = Math.PI / 3; head.castShadow = true;
        group.add(body, head);
    } else if (name === 'Gaja') { 
        let body = new THREE.Mesh(new THREE.SphereGeometry(0.35, 32, 32), mat);
        body.position.y = 0.5; body.scale.z = 1.2; body.castShadow = true;
        let howdah = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.2, 0.25), mat);
        howdah.position.y = 0.9; howdah.castShadow = true;
        group.add(body, howdah);
    } else if (name === 'Mantri') { 
        let body = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 0.6, 32), mat);
        body.position.y = 0.55; body.castShadow = true;
        let crown = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.05, 16, 32), mat);
        crown.position.y = 0.9; crown.rotation.x = Math.PI / 2;
        group.add(body, crown);
    } else if (name === 'Raja') { 
        let body = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 0.7, 32), mat);
        body.position.y = 0.6; body.castShadow = true;
        let top = new THREE.Mesh(new THREE.SphereGeometry(0.25, 32, 32), mat);
        top.position.y = 1.0; top.castShadow = true;
        let point = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.3, 16), mat);
        point.position.y = 1.3; point.castShadow = true;
        group.add(body, top, point);
    }

    return group;
}

function initThreeJS() {
    if(isThreeInitialized) return;
    if(typeof THREE === 'undefined') return; 

    const container = document.getElementById('three-game-container');
    if(!container) return;

    let w = container.clientWidth || window.innerWidth - 30;
    let h = container.clientHeight || w;

    scene = new THREE.Scene();
    scene.background = null; 

    camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 1000);
    camera.position.set(0, 25, 0); 
    camera.lookAt(0, 0, 0); 

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); 
    renderer.setClearColor( 0x000000, 0 );
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const ambientLight = new THREE.AmbientLight(0xffe4ce, 0.9); 
    scene.add(ambientLight);
    
    const directionalLight = new THREE.DirectionalLight(0xffffff, 1.3);
    directionalLight.position.set(5, 15, 5);
    directionalLight.castShadow = true;
    directionalLight.shadow.mapSize.width = 2048; 
    directionalLight.shadow.mapSize.height = 2048;
    directionalLight.shadow.camera.left = -10; directionalLight.shadow.camera.right = 10;
    directionalLight.shadow.camera.top = 10; directionalLight.shadow.camera.bottom = -10;
    scene.add(directionalLight);

    const tableGeo = new THREE.CylinderGeometry(8.5, 8.5, 0.6, 64);
    const tableMat = new THREE.MeshStandardMaterial({ color: 0x3d2314, roughness: 0.9, metalness: 0.1 });
    const table = new THREE.Mesh(tableGeo, tableMat);
    table.position.set(0, -0.4, 0); 
    table.receiveShadow = true;
    scene.add(table);

    boardGroup = new THREE.Group();
    scene.add(boardGroup);
    piecesGroup = new THREE.Group();
    scene.add(piecesGroup);

    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();

    let pointerStart = null;

    container.addEventListener('pointerdown', (event) => {
        pointerStart = { x: event.clientX, y: event.clientY };
    });

    container.addEventListener('pointerup', (event) => {
        if (!pointerStart) return;
        const moved = Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y);
        pointerStart = null;
        if (moved > 12) return;   // a scroll gesture, not a move

        const rect = renderer.domElement.getBoundingClientRect();
        mouse.x = ( ( event.clientX - rect.left ) / rect.width ) * 2 - 1;
        mouse.y = - ( ( event.clientY - rect.top ) / rect.height ) * 2 + 1;
        raycaster.setFromCamera(mouse, camera);
        const intersects = raycaster.intersectObjects(boardGroup.children);
        if (intersects.length > 0) {
            const userData = intersects[0].object.userData;
            if(userData.row !== undefined) handleSquareClick(userData.row, userData.col);
        }
    });

    function animate() {
        requestAnimationFrame(animate);
        if (document.hidden || !container.offsetParent) return;   // S13: no drawing off-screen
        if(isCameraAnimating) {
            camera.position.lerp(targetCameraPos, 0.04); 
            camera.lookAt(0, 0, 0);
            if(camera.position.distanceTo(targetCameraPos) < 0.1) isCameraAnimating = false;
        }
        renderer.render(scene, camera);
    }
    animate();

    window.addEventListener('resize', () => {
        if(!container || container.clientWidth === 0) return;
        let newW = container.clientWidth;
        let newH = container.clientHeight || newW;
        camera.aspect = newW / newH;
        camera.updateProjectionMatrix();
        renderer.setSize(newW, newH);
    });

    isThreeInitialized = true;
}

function hideBoardLoader() {
    const loader = document.getElementById('board-loading');
    const container = document.getElementById('three-game-container');
    if (!loader) return;
    // keep it until the board is actually on screen (createBoard also runs at
    // startup, when the game page is still hidden)
    if (container && container.clientWidth === 0) return;
    loader.remove();
}

function purgeGroup(group) {
    if (!group) return;
    while (group.children.length > 0) {
        const child = group.children[0];
        if (child.geometry) child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach(m => m && m.dispose());
        else if (child.material) child.material.dispose();
        group.remove(child);
    }
}

// P2: a plain 8x8 DOM board, used when the Three.js CDN is unavailable
function renderDomBoard() {
    const container = document.getElementById('three-game-container');
    if (!container) return;
    let grid = document.getElementById('board-fallback');
    if (!grid) {
        grid = document.createElement('div');
        grid.id = 'board-fallback';
        grid.style.cssText = 'display:grid;grid-template-columns:repeat(8,1fr);width:100%;aspect-ratio:1/1;border-radius:6px;overflow:hidden;';
        container.appendChild(grid);
    }
    grid.textContent = '';
    for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
            const id = r + '-' + c, piece = initialSetup[id];
            const cell = document.createElement('div');
            const dark = (r + c) % 2 === 1;
            let bg = dark ? '#5c3a21' : '#d2a679';
            if (selectedSquare && selectedSquare.row === r && selectedSquare.col === c) bg = '#f59e0b';
            else if (selectedSquare && highlightedMoves.includes(id)) bg = piece ? '#ef4444' : '#22c55e';
            cell.style.cssText = 'display:flex;align-items:center;justify-content:center;background:' + bg +
                ';font-size:clamp(14px,4.5vw,30px);line-height:1;cursor:pointer;user-select:none;';
            cell.textContent = piece ? pieceSigns[piece.name] : '';
            cell.addEventListener('click', () => handleSquareClick(r, c));
            grid.appendChild(cell);
        }
    }
    updateGraveyardUI();
}

function createBoard() {
    if(typeof THREE !== 'undefined') initThreeJS();
    if(!isThreeInitialized) { renderDomBoard(); hideBoardLoader(); return; }
    
    purgeGroup(boardGroup);
    purgeGroup(piecesGroup);

    const boardSize = 8;
    const tileSize = 1;
    const offset = (boardSize * tileSize) / 2 - (tileSize / 2);

    for (let row = 0; row < boardSize; row++) {
        for (let col = 0; col < boardSize; col++) {
            const squareId = `${row}-${col}`;
            const isBlack = (row + col) % 2 === 1;
            
            let tileColor = isBlack ? 0x5c3a21 : 0xd2a679; 
            if (markedSquares.includes(squareId)) tileColor = isBlack ? 0x4a2e1a : 0xb58c60;
            if (selectedSquare && selectedSquare.row === row && selectedSquare.col === col) tileColor = 0xf59e0b; 
            if (selectedSquare && highlightedMoves.includes(squareId)) tileColor = initialSetup[squareId] ? 0xef4444 : 0x22c55e; 

            const tileGeometry = new THREE.BoxGeometry(tileSize, 0.2, tileSize, 4, 1, 4);
            const tileMaterial = new THREE.MeshStandardMaterial({ color: tileColor, roughness: 0.8, metalness: 0.1 });
            const tile = new THREE.Mesh(tileGeometry, tileMaterial);
            tile.receiveShadow = true;
            
            const xPos = col * tileSize - offset;
            const zPos = row * tileSize - offset;
            
            tile.position.set(xPos, -0.1, zPos);
            tile.userData = { row: row, col: col }; 
            boardGroup.add(tile);

            const pieceData = initialSetup[squareId];
            if (pieceData) {
                const pieceMesh = create3DPiece(pieceData.name, pieceData.isWhite);
                pieceMesh.position.set(xPos, 0.1, zPos);
                piecesGroup.add(pieceMesh);
            }
        }
    }
    
    updateGraveyardUI();
    hideBoardLoader();
            }
    // ==========================================
// 6.5 AI LEARNING MEMORY (LOCAL STORAGE)
// ==========================================
const AI_MEMORY_DEFAULT = { skillLevel: 1, userAggression: 0, totalMatches: 0 };
let aiMemory = (() => {
    try {
        const saved = JSON.parse(localStorage.getItem('chaturanga_ai_memory'));
        return saved && typeof saved === 'object' ? Object.assign({}, AI_MEMORY_DEFAULT, saved) : Object.assign({}, AI_MEMORY_DEFAULT);
    } catch (err) {
        console.warn('AI memory was unreadable, starting fresh:', err.message);
        return Object.assign({}, AI_MEMORY_DEFAULT);
    }
})();

// ==========================================
// 6.6 STRATEGY BOOK - learns from finished games
// Every completed game against the AI is sent to /api/save-strategy as
//   <result>|<from>to;<from>to;...
// result 1 = the AI won, 0 = the player won or drew. The player moves first,
// so the AI's own moves sit at odd indexes. /api/get-strategies returns the
// last 50 games, and the AI prefers the moves that appear in games it won.
// ==========================================
const STRATEGY_API = 'https://chaturanga-t6mt.onrender.com';
const strategyBook = { winning: new Set(), losing: new Set() };
let currentGameMoves = [];

function recordMoveForLearning(fromKey, toKey) {
    if (currentMode !== 'Vs-AI') return;
    currentGameMoves.push(fromKey + '>' + toKey);
}

function strategyBias(fromKey, toKey) {
    const key = fromKey + '>' + toKey;
    if (strategyBook.winning.has(key)) return 0.75;
    if (strategyBook.losing.has(key)) return -0.5;
    return 0;
}

async function loadStrategyBook() {
    try {
        const res = await fetch(STRATEGY_API + '/api/get-strategies');
        if (!res.ok) return;
        const data = await res.json();
        (data.traps || []).forEach(row => {
            const parts = String(row).split('|');
            if (parts.length !== 2) return;
            const [result, moves] = parts;
            moves.split(';').filter(Boolean).forEach((mv, i) => {
                if (i % 2 === 0) return;                 // even index = player's move
                if (result === '1') strategyBook.winning.add(mv);
                else strategyBook.losing.add(mv);
            });
        });
    } catch (err) {
        console.warn('Strategy book unavailable, playing as before:', err.message);
    }
}

function recordFinishedGame(aiWon) {
    if (currentMode !== 'Vs-AI' || currentGameMoves.length < 4) { currentGameMoves = []; return; }
    let moves = '';
    for (const mv of currentGameMoves) {
        if (moves.length + mv.length + 1 > 460) break;
        moves += (moves ? ';' : '') + mv;
    }
    currentGameMoves = [];
    try {
        fetch(STRATEGY_API + '/api/save-strategy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ move: (aiWon ? '1' : '0') + '|' + moves })
        }).catch(() => {});
    } catch (err) {
        console.warn('Could not save the game:', err.message);
    }
}

window.handleSquareClick = async function(row, col) {
    if (isGameOver || isAiThinking) return;
    const squareId = `${row}-${col}`, targetPiece = initialSetup[squareId];

    if (selectedSquare === null) {
        if (targetPiece) {
            if (currentMode === '2-Player' && targetPiece.isWhite !== isPlayer1Turn) return;
            if (currentMode === 'Vs-AI' && !targetPiece.isWhite) return;
            selectedSquare = { row, col, piece: targetPiece }; highlightedMoves = calculatePossibleMoves(row, col, targetPiece); createBoard();
        }
    } else {
        const fromKey = `${selectedSquare.row}-${selectedSquare.col}`;
        if (!checkLegalMove(selectedSquare.piece, selectedSquare.row, selectedSquare.col, row, col)) { selectedSquare = null; highlightedMoves = []; createBoard(); return; }

        const isCapture = !!targetPiece;
        if (isCapture) playCaptureSound(targetPiece.name); else playMoveSound();
        logMoveToHistory(selectedSquare.piece.name, squareId, isCapture, selectedSquare.piece.isWhite);

        // --- AI LEARNING FROM USER MOVE ---
        if (isCapture && selectedSquare.piece.isWhite && currentMode === 'Vs-AI') {
            aiMemory.userAggression++;
            if (targetPiece.name === 'Mantri' || targetPiece.name === 'Ratha' || targetPiece.name === 'Gaja') {
                aiMemory.skillLevel += 2; // প্লেয়ার ভালো চাল দিলে এআই-এর স্কিল লেভেল বাড়বে
            } else {
                aiMemory.skillLevel += 0.5;
            }
            localStorage.setItem('chaturanga_ai_memory', JSON.stringify(aiMemory));
        }

        if (targetPiece) {
            if (targetPiece.isWhite) {
                capturedWhite.push(targetPiece.name);
                if (targetPiece.name === 'Raja') {
                    isGameOver = true; createBoard();
                    recordFinishedGame(true);
                    if (currentMode === '2-Player') showEndGameModal("RED WINS", "The white Raja has fallen.", "👑", false);
                    else showEndGameModal("DEFEAT", "The opponent has captured your Raja!", "💀", false);
                    return;
                }
            } else {
                capturedBlack.push(targetPiece.name);
                if (targetPiece.name === 'Raja') {
                    isGameOver = true; createBoard();
                    recordFinishedGame(false);
                    if (currentMode === 'Vs-AI') {          // S15: local games must not touch AI stats
                        aiMemory.totalMatches++;
                        localStorage.setItem('chaturanga_ai_memory', JSON.stringify(aiMemory));
                    }
                    if (currentMode === '2-Player') showEndGameModal("WHITE WINS", "The red Raja has fallen.", "👑", true);
                    else showEndGameModal("VICTORY!", "You have conquered the opposing throne!", "👑", true);
                    return;
                }
            }
        }

        let pieceNameToDeploy = selectedSquare.piece.name;
        if (pieceNameToDeploy === 'Padati' && (row === 0 || row === 7)) pieceNameToDeploy = 'Mantri';

        delete initialSetup[fromKey]; initialSetup[squareId] = { name: pieceNameToDeploy, isWhite: selectedSquare.piece.isWhite };
        recordMoveForLearning(fromKey, squareId);
        selectedSquare = null; highlightedMoves = []; createBoard();
        
        if (currentMode === '2-Player') {
            isPlayer1Turn = !isPlayer1Turn;   // S6: always local, socket is optional
            if (socket && socket.connected && currentRoom) {
                socket.emit('playerMove', { from: fromKey, to: squareId, nextTurn: isPlayer1Turn });
            }
        }

        if (isGameOver) return;

        // S4: if the player has nothing to play, the game is over
        if (currentMode !== '2-Player' && !hasAnyLegalMove(true)) {
            isGameOver = true;
            recordFinishedGame(false);
            showEndGameModal("DRAW", "No legal move left. The battle ends level.", "🏳️", false);
            return;
        }

        if (currentMode === 'Vs-AI') { 
            isAiThinking = true;
            setTimeout(triggerAiEngineLogic, 400); 
        } 
    }
}

// ==========================================
// 7. ADVANCED AI ENGINE LOGIC (ALPHA-BETA PRUNING & LEARNING)
// ==========================================

function evaluateBoardState() {
    let totalVal = 0;
    
    // প্লেয়ার খুব এগ্রেসিভ হলে এআই ডিফেন্স মজবুত করবে
    let defenseMultiplier = aiMemory.userAggression > 20 ? 1.2 : 1.0;

    for (const key in initialSetup) {
        const piece = initialSetup[key];
        const r = key.charCodeAt(0) - 48;
        let weight = PIECE_SCORES[piece.name];
        
        if (piece.name === 'Padati') {
            weight += piece.isWhite ? (7 - r) : r; 
        }
        
        if (piece.isWhite) {
            totalVal -= weight; 
        } else {
            totalVal += (weight * defenseMultiplier); 
        }
    }
    return totalVal;
}

// Alpha-Beta Pruning Algorithm 
function minimax(depth, isAiMaximizing, alpha, beta) {
    if (depth === 0 || isGameOver) return evaluateBoardState();
    
    // ⚡ BOLT OPTIMIZATION: Integrated move generation with pruning to avoid allocating/generating nodes that get pruned.
    let foundMove = false;

    if (isAiMaximizing) {
        let maxEval = -Infinity;
        for (const key in initialSetup) {
            if (!initialSetup[key].isWhite) {
                const fromR = key.charCodeAt(0) - 48, fromC = key.charCodeAt(2) - 48, piece = initialSetup[key];
                for (let toR = 0; toR < 8; toR++) {
                    for (let toC = 0; toC < 8; toC++) {
                        if (checkLegalMove(piece, fromR, fromC, toR, toC)) {
                            foundMove = true;
                            const toKey = SQUARE_KEYS[toR][toC];
                            const backup = initialSetup[toKey]; initialSetup[toKey] = initialSetup[key]; delete initialSetup[key];
                            let evaluation = minimax(depth - 1, false, alpha, beta);
                            initialSetup[key] = initialSetup[toKey]; if (backup) initialSetup[toKey] = backup; else delete initialSetup[toKey];

                            maxEval = Math.max(maxEval, evaluation);
                            alpha = Math.max(alpha, evaluation);
                            if (beta <= alpha) return maxEval; // Pruning triggers early exit from move generation loop
                        }
                    }
                }
            }
        }
        if (!foundMove) return evaluateBoardState();
        return maxEval;
    } else {
        let minEval = Infinity;
        for (const key in initialSetup) {
            if (initialSetup[key].isWhite) {
                const fromR = key.charCodeAt(0) - 48, fromC = key.charCodeAt(2) - 48, piece = initialSetup[key];
                for (let toR = 0; toR < 8; toR++) {
                    for (let toC = 0; toC < 8; toC++) {
                        if (checkLegalMove(piece, fromR, fromC, toR, toC)) {
                            foundMove = true;
                            const toKey = SQUARE_KEYS[toR][toC];
                            const backup = initialSetup[toKey]; initialSetup[toKey] = initialSetup[key]; delete initialSetup[key];
                            let evaluation = minimax(depth - 1, true, alpha, beta);
                            initialSetup[key] = initialSetup[toKey]; if (backup) initialSetup[toKey] = backup; else delete initialSetup[toKey];

                            minEval = Math.min(minEval, evaluation);
                            beta = Math.min(beta, evaluation);
                            if (beta <= alpha) return minEval; // Pruning triggers early exit from move generation loop
                        }
                    }
                }
            }
        }
        if (!foundMove) return evaluateBoardState();
        return minEval;
    }
}

function triggerAiEngineLogic() {
    if (isGameOver) return;
    const allLegalAiMoves = [];
    
    for (const key in initialSetup) {
        if (!initialSetup[key].isWhite) {
            const fromR = key.charCodeAt(0) - 48, fromC = key.charCodeAt(2) - 48, piece = initialSetup[key];
            for (let toR = 0; toR < 8; toR++) { 
                for (let toC = 0; toC < 8; toC++) { 
                    if (checkLegalMove(piece, fromR, fromC, toR, toC)) {
                        allLegalAiMoves.push({ fromKey: key, toKey: SQUARE_KEYS[toR][toC], piece: piece, targetPiece: initialSetup[SQUARE_KEYS[toR][toC]] });
                    }
                } 
            }
        }
    }
    
    if (allLegalAiMoves.length === 0) { isGameOver = true; isAiThinking = false; recordFinishedGame(false); showEndGameModal("STALEMATE", "The battle ended in a draw.", "🏳️", false); return; }

    // প্লেয়ারের স্কিল যত বেশি, এআই তত গভীরে (Depth) ভাববে
    const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
    const lowPowerDevice = (navigator.hardwareConcurrency || 4) <= 4;
    let thinkingDepth = (aiMemory.skillLevel > 15 && !coarsePointer && !lowPowerDevice) ? 3 : 2; 

    for (const move of allLegalAiMoves) {
        const backup = initialSetup[move.toKey]; initialSetup[move.toKey] = initialSetup[move.fromKey]; delete initialSetup[move.fromKey];
        // Alpha-Beta Pruning ব্যবহার করে স্কোর বের করা
        move.minimaxWeight = minimax(thinkingDepth, false, -Infinity, Infinity) + strategyBias(move.fromKey, move.toKey); 
        initialSetup[move.fromKey] = initialSetup[move.toKey]; if (backup) initialSetup[move.toKey] = backup; else delete initialSetup[move.toKey];
    }
    
    // চালগুলোকে স্কোরের ভিত্তিতে সাজানো
    allLegalAiMoves.sort((a, b) => b.minimaxWeight - a.minimaxWeight);
    const bestScore = allLegalAiMoves[0].minimaxWeight;
    
    // সমান স্কোরের সেরা চালগুলো থেকে রেন্ডমলি একটি বেছে নেওয়া
    const topMoves = allLegalAiMoves.filter(move => move.minimaxWeight === bestScore);
    const bestMove = topMoves[Math.floor(Math.random() * topMoves.length)];
    
    const isCapture = !!bestMove.targetPiece;
    if (isCapture) playCaptureSound(bestMove.targetPiece.name); else playMoveSound();
    logMoveToHistory(bestMove.piece.name, bestMove.toKey, isCapture, false);

    if (bestMove.targetPiece) { 
        capturedWhite.push(bestMove.targetPiece.name); 
        if (bestMove.targetPiece.name === 'Raja') { 
            isGameOver = true; createBoard(); 
            // প্লেয়ার হেরে গেলে এআই-এর স্কিল কিছুটা ব্যালেন্স করা
            aiMemory.skillLevel = Math.max(1, aiMemory.skillLevel - 1);
            localStorage.setItem('chaturanga_ai_memory', JSON.stringify(aiMemory));
            isAiThinking = false;
            recordFinishedGame(true);
            showEndGameModal("DEFEAT", "The computer has captured your Raja!", "💀", false);
            return;
        } 
    }
    
    // S3: the AI promotes its Padati on the last rank, like the player does
    const aiPieceName = bestMove.piece.name;
    const aiDeployed = (aiPieceName === 'Padati' && bestMove.toKey.startsWith('7-')) ? 'Mantri' : aiPieceName;
    delete initialSetup[bestMove.fromKey];
    initialSetup[bestMove.toKey] = { name: aiDeployed, isWhite: false };
    recordMoveForLearning(bestMove.fromKey, bestMove.toKey);
    isAiThinking = false; 
    createBoard();
    }
        
