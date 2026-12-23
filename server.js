'use strict';

/*
 * E-Mike — your phone is the mic.
 * One Node.js process, one file: the web page (HTML/CSS/JS below) +
 * WebSocket signaling rooms. Audio itself flows peer-to-peer via WebRTC
 * (mic phone -> speaker devices); the server never touches the audio.
 * No other files needed at runtime.
 *
 * Rooms/state are in-memory, fine for a single free-tier instance
 * (see README for the honest limitations, incl. TURN).
 */

const http = require('http');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

const MAX_ROOMS = 500;
const MAX_MEMBERS_PER_ROOM = 20; // 1 mic + up to 19 speakers
const EMPTY_ROOM_GRACE_MS = 5 * 60 * 1000;
const MAX_MESSAGE_BYTES = 64 * 1024; // SDP offers are a few KB

/* The whole web page, embedded so this app is a single file. */
const INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0a0c0a">
<title>E-Mike — your phone is the mic</title>
<meta name="description" content="Turn your phone into a live microphone. Create a room, share the 6-digit code, and your voice plays on every speaker device in the room.">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ccircle cx='50' cy='50' r='46' fill='%2322c55e'/%3E%3Ctext x='50' y='66' font-size='52' font-family='Arial' font-weight='bold' text-anchor='middle' fill='%23000'%3EE%3C/text%3E%3C/svg%3E">
<style>
:root { --bg:#0a0c0a; --card:#161a16; --card-border:#262c26; --text:#f5f7f5; --muted:#9aa39a; --accent:#22c55e; --accent-dark:#16a34a; --danger:#e5484d; --warn:#e8b93e; --radius:20px; }
* { box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
html, body { margin:0; padding:0; }
body { background:radial-gradient(900px 500px at 50% -10%, #14301c 0%, var(--bg) 55%); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; min-height:100dvh; }
.topbar { display:flex; align-items:baseline; gap:12px; flex-wrap:wrap; max-width:640px; margin:0 auto; padding:22px 20px 6px; }
.logo { font-size:26px; font-weight:800; display:flex; align-items:center; gap:10px; }
.logo-badge { display:inline-flex; align-items:center; justify-content:center; width:38px; height:38px; border-radius:50%; background:var(--accent); color:#04150a; font-size:22px; font-weight:900; box-shadow:0 0 24px rgba(34,197,94,.45); }
.tagline { color:var(--muted); font-size:14px; }
main { max-width:640px; margin:0 auto; padding:16px 16px 40px; }
.card { background:var(--card); border:1px solid var(--card-border); border-radius:var(--radius); padding:24px 20px; margin-bottom:16px; }
.center { text-align:center; }
h1 { font-size:27px; margin:14px 0 8px; }
h2 { font-size:19px; margin:0 0 8px; }
.sub { color:var(--muted); margin:0 0 20px; line-height:1.45; font-size:15px; }
.hint { color:var(--muted); font-size:13.5px; line-height:1.5; margin:16px 0 0; }
.error { color:var(--danger); font-size:14px; min-height:18px; margin:10px 0 0; }
.listening { color:var(--muted); font-size:14px; display:flex; align-items:center; justify-content:center; gap:8px; }
.dot { width:9px; height:9px; border-radius:50%; background:var(--accent); box-shadow:0 0 10px var(--accent); animation:pulse 1.8s infinite; }
@keyframes pulse { 0%,100% {opacity:1;} 50% {opacity:.35;} }
.role-row { display:grid; grid-template-columns:1fr 1fr; gap:12px; margin:18px 0; }
.role-btn { background:#101410; border:2px solid #2c332c; color:var(--text); border-radius:16px; padding:20px 10px; cursor:pointer; font-size:16px; font-weight:700; }
.role-btn .icon { font-size:36px; display:block; margin-bottom:8px; }
.role-btn small { display:block; color:var(--muted); font-weight:500; font-size:12.5px; margin-top:5px; line-height:1.35; }
.role-btn.selected { border-color:var(--accent); background:rgba(34,197,94,.12); }
.code-input { width:100%; text-align:center; font-size:34px; font-weight:800; letter-spacing:12px; text-indent:12px; background:#101410; color:var(--text); border:1.5px solid #333a33; border-radius:14px; padding:14px 8px; outline:none; caret-color:var(--accent); }
.code-input:focus { border-color:var(--accent); box-shadow:0 0 0 3px rgba(34,197,94,.25); }
.nickname-row { display:flex; gap:8px; justify-content:center; align-items:baseline; flex-wrap:wrap; color:var(--muted); margin-bottom:6px; }
.nickname-row strong { color:var(--text); }
.link-btn { background:none; border:none; color:var(--muted); font-size:14px; cursor:pointer; padding:4px; text-decoration:underline; }
.btn { display:block; width:100%; border:none; cursor:pointer; font-size:17px; font-weight:700; border-radius:999px; padding:16px 20px; margin-top:12px; transition:transform .08s, opacity .15s; }
.btn:active { transform:scale(.98); }
.btn:disabled { opacity:.35; cursor:default; }
.btn-primary { background:#fff; color:#0a0c0a; }
.btn-accent { background:var(--accent); color:#04150a; }
.btn-small { display:inline-block; width:auto; margin:0; padding:9px 16px; font-size:14px; background:#232823; color:var(--text); border:1px solid #333a33; }
.btn-danger { color:var(--danger); }
.features { display:grid; grid-template-columns:1fr; gap:12px; }
@media (min-width:560px) { .features { grid-template-columns:repeat(3,1fr); } }
.feature { background:var(--card); border:1px solid var(--card-border); border-radius:var(--radius); padding:18px; }
.feature-icon { font-size:26px; }
.feature h3 { margin:8px 0 6px; font-size:16px; }
.feature p { margin:0; color:var(--muted); font-size:13.5px; line-height:1.45; }
.room-code-label { color:var(--muted); font-size:12px; letter-spacing:2.5px; }
.room-code { font-size:52px; font-weight:900; letter-spacing:10px; margin:4px 0 14px; text-indent:10px; }
.room-actions { display:flex; gap:8px; justify-content:center; flex-wrap:wrap; }
.members { list-style:none; margin:18px 0 0; padding:0; text-align:left; }
.members li { display:flex; align-items:center; gap:10px; padding:11px 12px; border-radius:12px; background:#101410; border:1px solid #262c26; margin-bottom:8px; font-size:15px; }
.members .who { flex:1; overflow-wrap:anywhere; }
.members .role-tag { color:var(--accent); font-weight:700; font-size:12.5px; }
.members .status { color:var(--muted); font-size:12.5px; }
.members .status.ok { color:var(--accent); }
.members .status.bad { color:var(--danger); }
.mic-big { width:150px; height:150px; border-radius:50%; border:none; cursor:pointer; font-size:58px; background:var(--danger); color:#fff; box-shadow:0 0 40px rgba(229,72,77,.5); margin:10px auto; display:block; transition:transform .08s; }
.mic-big:active { transform:scale(.96); }
.mic-big.muted { background:#2a2f2a; color:var(--muted); box-shadow:none; }
.live-label { font-weight:800; letter-spacing:2px; color:var(--danger); font-size:14px; }
.live-label.muted { color:var(--muted); }
.meter { height:14px; background:#101410; border:1px solid #262c26; border-radius:99px; overflow:hidden; margin:16px 0 6px; }
.meter-fill { height:100%; width:0%; background:linear-gradient(90deg, var(--accent) 60%, var(--warn) 85%, var(--danger)); transition:width .05s linear; }
.volume-row { display:flex; align-items:center; gap:10px; margin-top:16px; color:var(--muted); font-size:14px; }
.volume-row input[type="range"] { flex:1; accent-color:var(--accent); height:28px; }
.warn-box { background:rgba(232,185,62,.1); border:1px solid rgba(232,185,62,.4); color:#f3d98b; border-radius:14px; padding:13px 15px; font-size:14px; line-height:1.5; margin-top:16px; text-align:left; }
.hidden { display:none !important; }
</style>
</head>
<body>
<header class="topbar">
  <div class="logo"><span class="logo-badge">E</span>E-Mike</div>
  <div class="tagline">your phone is the mic</div>
</header>
<main>
  <!-- HOME -->
  <section id="homeView">
    <div class="card center">
      <div class="listening"><span class="dot"></span><span id="peopleNow">connecting…</span></div>
      <h1>Use your phone as a mic</h1>
      <p class="sub">One phone becomes the microphone. Every other phone or laptop in the room becomes the speaker.</p>
      <div class="nickname-row">You will join as <strong id="nicknameLabel">…</strong><button class="link-btn" id="regenNickname" type="button">Regenerate</button></div>
      <div class="role-row">
        <button class="role-btn selected" id="roleMic" type="button"><span class="icon">🎤</span>Mic<small>This phone is the microphone. I will speak.</small></button>
        <button class="role-btn" id="roleSpeaker" type="button"><span class="icon">🔊</span>Speaker<small>This device plays the voice out loud.</small></button>
      </div>
      <input class="code-input" id="joinCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="------" aria-label="Room code">
      <button class="btn btn-primary" id="joinBtn" type="button">Join room</button>
      <button class="btn btn-accent" id="createBtn" type="button">+ Create new room</button>
      <p class="error" id="homeError"></p>
      <p class="hint">Example: you create a room as 🎤 Mic, friends join the same code as 🔊 Speaker. Keep the mic phone away from the speakers, or you will hear a loud feedback sound.</p>
    </div>
    <div class="features">
      <div class="feature"><div class="feature-icon">🎤</div><h3>Phone = mic</h3><p>No mic hardware. Your phone microphone streams live.</p></div>
      <div class="feature"><div class="feature-icon">🔢</div><h3>6-digit code</h3><p>No sign-up. Share the code, speakers join in seconds.</p></div>
      <div class="feature"><div class="feature-icon">🔊</div><h3>Many speakers</h3><p>One mic can play on many phones and laptops at once.</p></div>
    </div>
  </section>

  <!-- ROOM -->
  <section id="roomView" class="hidden">
    <div class="card center">
      <div class="room-code-label">ROOM CODE</div>
      <div class="room-code" id="roomCodeLabel">------</div>
      <div class="room-actions">
        <button class="btn btn-small" id="copyCodeBtn" type="button">Copy code</button>
        <button class="btn btn-small" id="copyLinkBtn" type="button">Copy invite link</button>
        <button class="btn btn-small btn-danger" id="leaveBtn" type="button">Leave</button>
      </div>
      <ul class="members" id="membersList"></ul>
    </div>

    <div class="card center hidden" id="micCard">
      <div class="live-label" id="liveLabel">● LIVE</div>
      <button class="mic-big" id="muteBtn" type="button" aria-label="Mute or unmute">🎤</button>
      <div id="muteHint">Tap to mute</div>
      <div class="meter"><div class="meter-fill" id="meterFill"></div></div>
      <div class="hint" style="margin-top:0">Mic level — speak and watch it move</div>
      <div class="warn-box">⚠️ Keep this mic phone <b>away from the speakers</b>. If the mic hears its own voice from a speaker, you get a loud feedback sound (keee…). Headphones on the speaker side also help.</div>
      <p class="error" id="micError"></p>
    </div>

    <div class="card center hidden" id="speakerCard">
      <h2 id="speakerTitle">🔊 Speaker</h2>
      <p class="sub" id="speakerSub">Waiting for the mic…</p>
      <button class="btn btn-accent" id="enableSoundBtn" type="button">Tap to enable sound</button>
      <div class="volume-row"><span>🔈</span><input type="range" id="volumeSlider" min="0" max="100" value="100"><span>🔊</span></div>
      <button class="btn btn-small" id="listenMuteBtn" type="button" style="margin-top:14px">Mute listening</button>
      <div class="warn-box">⚠️ Keep this speaker <b>away from the mic phone</b>, or use headphones — otherwise feedback sound will come.</div>
    </div>
  </section>
</main>
<script>
'use strict';
var $ = function (id) { return document.getElementById(id); };
var ADJ = ['happy','brave','calm','swift','bright','lucky','merry','proud','gentle','bold'];
var ANIMAL = ['cobra','tiger','panda','eagle','fox','lion','wolf','deer','hawk','bear'];
function randomNickname() {
  return ADJ[Math.floor(Math.random() * ADJ.length)] + '-' + ANIMAL[Math.floor(Math.random() * ANIMAL.length)];
}
var nickname = randomNickname();
$('nicknameLabel').textContent = nickname;
$('regenNickname').onclick = function () { nickname = randomNickname(); $('nicknameLabel').textContent = nickname; };

var myRole = 'mic';
function setRole(role) {
  myRole = role;
  $('roleMic').classList.toggle('selected', role === 'mic');
  $('roleSpeaker').classList.toggle('selected', role === 'speaker');
}
$('roleMic').onclick = function () { setRole('mic'); };
$('roleSpeaker').onclick = function () { setRole('speaker'); };

var params = new URLSearchParams(location.search);
var prefill = (params.get('room') || '').replace(/[^0-9]/g, '').slice(0, 6);
if (prefill) { $('joinCode').value = prefill; setRole('speaker'); }

/* ---------- state ---------- */
var ws = null, wsReady = false, reconnectTimer = null, reconnectDelay = 1000;
var roomCode = null, selfId = null, members = {}; // id -> {id, role, nickname}
var peers = {}; // peerId -> {pc, audioEl, status, iceQueue}
var localStream = null, micMuted = false, audioCtx = null, analyser = null, meterRaf = null;
var soundEnabled = false, listenMuted = false, volume = 1;
var pendingAction = null; // {kind:'create'} or {kind:'join', code}
var intentionalLeave = false;

var ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' }
];

/* ---------- signaling socket ---------- */
function connectWs() {
  var proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
  ws = new WebSocket(proto + location.host);
  ws.onopen = function () {
    wsReady = true; reconnectDelay = 1000;
    if (pendingAction) { sendAction(pendingAction); }
    else if (roomCode) { send({ type: 'join', code: roomCode, role: myRole, nickname: nickname }); }
  };
  ws.onmessage = function (ev) {
    var msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
    handleMessage(msg);
  };
  ws.onclose = function () {
    wsReady = false;
    if (intentionalLeave) return;
    setAllStatus('reconnecting…');
    reconnectTimer = setTimeout(connectWs, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 15000);
  };
  ws.onerror = function () { try { ws.close(); } catch (e) {} };
}
function send(obj) { if (ws && wsReady) ws.send(JSON.stringify(obj)); }
function sendAction(action) {
  if (action.kind === 'create') send({ type: 'create', role: myRole, nickname: nickname });
  else send({ type: 'join', code: action.code, role: myRole, nickname: nickname });
}
connectWs();

function fetchStats() {
  fetch('/api/stats').then(function (r) { return r.json(); }).then(function (s) {
    $('peopleNow').textContent = s.people + (s.people === 1 ? ' person' : ' people') + ' in rooms now';
  }).catch(function () { $('peopleNow').textContent = 'live mic rooms'; });
}
fetchStats(); setInterval(fetchStats, 15000);

/* ---------- home actions ---------- */
$('createBtn').onclick = function () { startJoin({ kind: 'create' }); };
$('joinBtn').onclick = function () {
  var code = $('joinCode').value.replace(/[^0-9]/g, '');
  if (code.length !== 6) { $('homeError').textContent = 'Enter the 6-digit room code.'; return; }
  startJoin({ kind: 'join', code: code });
};
function startJoin(action) {
  $('homeError').textContent = '';
  intentionalLeave = false;
  pendingAction = action;
  if (wsReady) sendAction(action);
  else if (!ws || ws.readyState > 1) connectWs();
}

/* ---------- room handling ---------- */
function handleMessage(msg) {
  if (msg.type === 'joined') {
    pendingAction = null;
    roomCode = msg.code; selfId = msg.selfId;
    closeAllPeers();
    members = {};
    msg.members.forEach(function (m) { members[m.id] = m; });
    showRoom();
    if (myRole === 'mic') {
      ensureMic().then(function () {
        Object.keys(members).forEach(function (id) {
          if (members[id].role === 'speaker') startCallTo(id);
        });
      }).catch(micFailed);
    }
    renderMembers();
  } else if (msg.type === 'member-joined') {
    members[msg.member.id] = msg.member;
    renderMembers();
    if (myRole === 'mic' && msg.member.role === 'speaker') {
      ensureMic().then(function () { startCallTo(msg.member.id); }).catch(micFailed);
    }
    if (myRole === 'speaker' && msg.member.role === 'mic') {
      $('speakerSub').textContent = 'Mic joined. Connecting…';
    }
  } else if (msg.type === 'member-left') {
    var gone = members[msg.id];
    delete members[msg.id];
    closePeer(msg.id);
    renderMembers();
    if (myRole === 'speaker' && gone && gone.role === 'mic') {
      $('speakerSub').textContent = 'Mic left. Waiting for a new mic…';
    }
  } else if (msg.type === 'signal') {
    handleSignal(msg.from, msg.data);
  } else if (msg.type === 'error') {
    pendingAction = null;
    if (roomCode) { $('micError').textContent = msg.message; }
    else { $('homeError').textContent = msg.message; }
  }
}

function showRoom() {
  $('homeView').classList.add('hidden');
  $('roomView').classList.remove('hidden');
  $('roomCodeLabel').textContent = roomCode;
  $('micCard').classList.toggle('hidden', myRole !== 'mic');
  $('speakerCard').classList.toggle('hidden', myRole !== 'speaker');
  if (myRole === 'speaker') {
    var hasMic = Object.keys(members).some(function (id) { return members[id].role === 'mic'; });
    $('speakerSub').textContent = hasMic ? 'Mic is in the room. Tap below so you can hear it.' : 'Waiting for the mic to join…';
  }
  history.replaceState(null, '', '?room=' + roomCode);
}

function renderMembers() {
  var list = $('membersList');
  list.innerHTML = '';
  Object.keys(members).forEach(function (id) {
    var m = members[id];
    var li = document.createElement('li');
    var icon = m.role === 'mic' ? '🎤' : '🔊';
    var you = id === selfId ? ' (you)' : '';
    var peer = peers[id];
    var status = id === selfId ? '' : (peer ? peer.status : 'waiting…');
    var cls = status === 'connected' ? 'status ok' : (status === 'failed' || status === 'disconnected' ? 'status bad' : 'status');
    li.innerHTML = '<span>' + icon + '</span><span class="who"></span><span class="role-tag">' +
      (m.role === 'mic' ? 'MIC' : 'SPEAKER') + '</span><span class="' + cls + '">' + status + '</span>';
    li.querySelector('.who').textContent = m.nickname + you;
    list.appendChild(li);
  });
}
function setAllStatus(s) {
  Object.keys(peers).forEach(function (id) { peers[id].status = s; });
  if (roomCode) renderMembers();
}

/* ---------- mic ---------- */
function ensureMic() {
  if (localStream) return Promise.resolve(localStream);
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return Promise.reject(new Error('Microphone needs HTTPS. Open this site with https:// link.'));
  }
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false
  }).then(function (stream) {
    localStream = stream;
    startMeter(stream);
    return stream;
  });
}
function micFailed(err) {
  $('micError').textContent = 'Mic permission problem: ' + (err && err.message ? err.message : err) +
    ' — allow microphone in browser settings, then leave and join again.';
}
function startMeter(stream) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    var src = audioCtx.createMediaStreamSource(stream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    var data = new Uint8Array(analyser.frequencyBinCount);
    var tick = function () {
      if (!analyser) return;
      analyser.getByteTimeDomainData(data);
      var sum = 0;
      for (var i = 0; i < data.length; i++) { var v = (data[i] - 128) / 128; sum += v * v; }
      var rms = Math.sqrt(sum / data.length);
      var pct = micMuted ? 0 : Math.min(100, Math.round(rms * 320));
      $('meterFill').style.width = pct + '%';
      meterRaf = requestAnimationFrame(tick);
    };
    tick();
  } catch (e) { /* meter is optional */ }
}
$('muteBtn').onclick = function () {
  micMuted = !micMuted;
  if (localStream) localStream.getAudioTracks().forEach(function (t) { t.enabled = !micMuted; });
  $('muteBtn').classList.toggle('muted', micMuted);
  $('muteBtn').textContent = micMuted ? '🔇' : '🎤';
  $('liveLabel').textContent = micMuted ? 'MUTED' : '● LIVE';
  $('liveLabel').classList.toggle('muted', micMuted);
  $('muteHint').textContent = micMuted ? 'Tap to unmute' : 'Tap to mute';
};

/* ---------- WebRTC ---------- */
function makePeer(peerId) {
  closePeer(peerId);
  var pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  var peer = { pc: pc, audioEl: null, status: 'connecting…', iceQueue: [] };
  peers[peerId] = peer;
  pc.onicecandidate = function (ev) {
    if (ev.candidate) send({ type: 'signal', to: peerId, data: { kind: 'ice', candidate: ev.candidate } });
  };
  pc.onconnectionstatechange = function () {
    peer.status = pc.connectionState === 'connected' ? 'connected' : pc.connectionState;
    renderMembers();
    if (myRole === 'speaker' && pc.connectionState === 'connected') {
      $('speakerSub').textContent = soundEnabled ? 'You are hearing the mic live.' : 'Connected! Tap below to hear the mic.';
    }
  };
  pc.ontrack = function (ev) {
    if (!peer.audioEl) {
      peer.audioEl = document.createElement('audio');
      peer.audioEl.autoplay = true;
      peer.audioEl.setAttribute('playsinline', '');
      document.body.appendChild(peer.audioEl);
    }
    peer.audioEl.srcObject = ev.streams[0];
    peer.audioEl.volume = volume;
    peer.audioEl.muted = listenMuted;
    if (soundEnabled) peer.audioEl.play().catch(function () {});
  };
  return peer;
}
function startCallTo(speakerId) {
  if (!localStream) return;
  var peer = makePeer(speakerId);
  localStream.getAudioTracks().forEach(function (track) { peer.pc.addTrack(track, localStream); });
  peer.pc.createOffer().then(function (offer) {
    return peer.pc.setLocalDescription(offer);
  }).then(function () {
    send({ type: 'signal', to: speakerId, data: { kind: 'offer', sdp: peer.pc.localDescription } });
    renderMembers();
  }).catch(function (err) {
    peer.status = 'failed'; renderMembers();
  });
}
function handleSignal(from, data) {
  if (!data || !members[from]) return;
  if (data.kind === 'offer' && myRole === 'speaker') {
    var peer = makePeer(from);
    peer.pc.setRemoteDescription(new RTCSessionDescription(data.sdp)).then(function () {
      flushIce(peer);
      return peer.pc.createAnswer();
    }).then(function (answer) {
      return peer.pc.setLocalDescription(answer);
    }).then(function () {
      send({ type: 'signal', to: from, data: { kind: 'answer', sdp: peer.pc.localDescription } });
      renderMembers();
    }).catch(function () { peer.status = 'failed'; renderMembers(); });
  } else if (data.kind === 'answer' && myRole === 'mic') {
    var p = peers[from]; if (!p) return;
    p.pc.setRemoteDescription(new RTCSessionDescription(data.sdp)).then(function () { flushIce(p); }).catch(function () {});
  } else if (data.kind === 'ice') {
    var q = peers[from]; if (!q) return;
    if (q.pc.remoteDescription) q.pc.addIceCandidate(new RTCIceCandidate(data.candidate)).catch(function () {});
    else q.iceQueue.push(data.candidate);
  }
}
function flushIce(peer) {
  peer.iceQueue.forEach(function (c) { peer.pc.addIceCandidate(new RTCIceCandidate(c)).catch(function () {}); });
  peer.iceQueue = [];
}
function closePeer(peerId) {
  var peer = peers[peerId];
  if (!peer) return;
  try { peer.pc.close(); } catch (e) {}
  if (peer.audioEl) { peer.audioEl.srcObject = null; peer.audioEl.remove(); }
  delete peers[peerId];
}
function closeAllPeers() { Object.keys(peers).forEach(closePeer); }

/* ---------- speaker controls ---------- */
$('enableSoundBtn').onclick = function () {
  soundEnabled = true;
  $('enableSoundBtn').textContent = '🔊 Sound on';
  $('enableSoundBtn').disabled = true;
  Object.keys(peers).forEach(function (id) {
    if (peers[id].audioEl) peers[id].audioEl.play().catch(function () {});
  });
  $('speakerSub').textContent = 'Sound on. When the mic speaks, you will hear it here.';
};
$('volumeSlider').oninput = function () {
  volume = Number($('volumeSlider').value) / 100;
  Object.keys(peers).forEach(function (id) { if (peers[id].audioEl) peers[id].audioEl.volume = volume; });
};
$('listenMuteBtn').onclick = function () {
  listenMuted = !listenMuted;
  $('listenMuteBtn').textContent = listenMuted ? 'Unmute listening' : 'Mute listening';
  Object.keys(peers).forEach(function (id) { if (peers[id].audioEl) peers[id].audioEl.muted = listenMuted; });
};

/* ---------- room buttons ---------- */
function copyText(text, btn) {
  var done = function () { var old = btn.textContent; btn.textContent = 'Copied ✓'; setTimeout(function () { btn.textContent = old; }, 1500); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(done);
  else done();
}
$('copyCodeBtn').onclick = function () { copyText(roomCode, $('copyCodeBtn')); };
$('copyLinkBtn').onclick = function () { copyText(location.origin + '/?room=' + roomCode, $('copyLinkBtn')); };
$('leaveBtn').onclick = function () {
  intentionalLeave = true;
  send({ type: 'leave' });
  closeAllPeers();
  if (localStream) { localStream.getTracks().forEach(function (t) { t.stop(); }); localStream = null; }
  if (meterRaf) cancelAnimationFrame(meterRaf);
  analyser = null;
  roomCode = null; selfId = null; members = {};
  $('roomView').classList.add('hidden');
  $('homeView').classList.remove('hidden');
  history.replaceState(null, '', location.pathname);
  fetchStats();
};
</script>
</body>
</html>`;

/* ---------- HTTP ---------- */
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(INDEX_HTML);
  } else if (url.pathname === '/api/stats') {
    let people = 0;
    for (const room of rooms.values()) people += room.members.size;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify({ rooms: rooms.size, people }));
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
});

/* ---------- rooms + signaling ---------- */
// rooms: code -> { code, members: Map(id -> {id, role, nickname, ws}), emptyTimer }
const rooms = new Map();

function newRoomCode() {
  for (let i = 0; i < 100; i++) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    if (!rooms.has(code)) return code;
  }
  return null;
}
function publicMembers(room) {
  return [...room.members.values()].map(m => ({ id: m.id, role: m.role, nickname: m.nickname }));
}
function sendTo(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(room, obj, exceptId) {
  for (const m of room.members.values()) {
    if (m.id !== exceptId) sendTo(m.ws, obj);
  }
}
function scheduleCleanup(room) {
  clearTimeout(room.emptyTimer);
  room.emptyTimer = setTimeout(() => {
    if (room.members.size === 0) rooms.delete(room.code);
  }, EMPTY_ROOM_GRACE_MS);
}

const wss = new WebSocketServer({ server, maxPayload: MAX_MESSAGE_BYTES });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  let me = null;   // {id, role, nickname, ws}
  let room = null;

  function leaveRoom() {
    if (!room || !me) return;
    room.members.delete(me.id);
    broadcast(room, { type: 'member-left', id: me.id });
    if (room.members.size === 0) scheduleCleanup(room);
    room = null; me = null;
  }

  function joinRoom(targetRoom, role, nickname) {
    if (targetRoom.members.size >= MAX_MEMBERS_PER_ROOM) {
      sendTo(ws, { type: 'error', message: 'This room is full.' });
      return false;
    }
    if (role === 'mic') {
      for (const m of targetRoom.members.values()) {
        if (m.role === 'mic') {
          sendTo(ws, { type: 'error', message: 'This room already has a mic. Join as Speaker, or ask the mic to leave first.' });
          return false;
        }
      }
    }
    clearTimeout(targetRoom.emptyTimer);
    me = { id: crypto.randomBytes(6).toString('hex'), role, nickname, ws };
    room = targetRoom;
    room.members.set(me.id, me);
    sendTo(ws, { type: 'joined', code: room.code, selfId: me.id, role, members: publicMembers(room) });
    broadcast(room, { type: 'member-joined', member: { id: me.id, role, nickname } }, me.id);
    return true;
  }

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'ping') { sendTo(ws, { type: 'pong', t: msg.t }); return; }

    if (msg.type === 'create' || msg.type === 'join') {
      if (room) leaveRoom();
      const role = msg.role === 'speaker' ? 'speaker' : 'mic';
      const nickname = String(msg.nickname || 'guest').slice(0, 40).replace(/[<>]/g, '') || 'guest';
      if (msg.type === 'create') {
        if (rooms.size >= MAX_ROOMS) {
          sendTo(ws, { type: 'error', message: 'Too many rooms right now. Try again in a few minutes.' });
          return;
        }
        const code = newRoomCode();
        if (!code) { sendTo(ws, { type: 'error', message: 'Could not create a room. Try again.' }); return; }
        const newRoom = { code, members: new Map(), emptyTimer: null };
        rooms.set(code, newRoom);
        if (!joinRoom(newRoom, role, nickname)) { rooms.delete(code); }
      } else {
        const code = String(msg.code || '').replace(/[^0-9]/g, '');
        const target = rooms.get(code);
        if (!target) {
          sendTo(ws, { type: 'error', message: 'Room not found. Check the code — the mic phone must create the room first.' });
          return;
        }
        joinRoom(target, role, nickname);
      }
      return;
    }

    if (msg.type === 'leave') { leaveRoom(); return; }

    if (msg.type === 'signal') {
      if (!room || !me) return;
      const target = room.members.get(String(msg.to || ''));
      if (!target || target.id === me.id) return;
      // Only mic <-> speaker signaling; speakers never talk to each other.
      if (target.role === me.role) return;
      const data = msg.data;
      if (!data || !['offer', 'answer', 'ice'].includes(data.kind)) return;
      sendTo(target.ws, { type: 'signal', from: me.id, data });
      return;
    }
  });

  ws.on('close', leaveRoom);
  ws.on('error', () => { try { ws.close(); } catch {} });
});

// Drop dead sockets so mic/speaker slots free up.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);

server.listen(PORT, HOST, () => {
  console.log('E-Mike listening on http://' + HOST + ':' + PORT);
});
