/* eclipsed — serverless p2p chat. single file. */
(function () {
"use strict";

/* ============================== utils ============================== */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const NSH = "http://www.w3.org/1999/xhtml";
const ROOT = document.getElementById("root") || document.documentElement;
const el = (tag, props, kids) => {
  const n = document.createElementNS(NSH, tag);
  if (props) for (const k in props) {
    if (k === "class") n.className = props[k];
    else if (k === "text") n.textContent = props[k];
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), props[k]);
    else if (props[k] != null) n.setAttribute(k, props[k]);
  }
  (kids || []).forEach((c) => c && n.appendChild(c));
  return n;
};
const uid = () => {
  const a = new Uint8Array(9); crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
};
const now = () => Date.now();
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clock = (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const b64e = (o) => {
  const bytes = new TextEncoder().encode(JSON.stringify(o));
  let s = ""; bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const b64d = (t) => {
  const s = atob(t.replace(/-/g, "+").replace(/_/g, "/").trim());
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes));
};
const LS = {
  get(k, d) { try { const v = localStorage.getItem("eclipsed." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("eclipsed." + k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem("eclipsed." + k); } catch (e) {} },
};

/* ============================== identity ============================== */
// Permanent hex colour, generated once, never changes with the name.
function mintColor() {
  const r = new Uint8Array(3); crypto.getRandomValues(r);
  // Bias into the luminous end of the deep-ocean spectrum so every colour is readable on dark glass.
  const h = (r[0] / 255) * 360;
  const s = 55 + (r[1] / 255) * 35;
  const l = 58 + (r[2] / 255) * 18;
  const c = (1 - Math.abs((2 * l) / 100 - 1)) * (s / 100);
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l / 100 - c / 2;
  const seg = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(h / 60) % 6];
  return "#" + seg.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("");
}
const ME = (() => {
  // Device identity lives in localStorage; every tab/window is a distinct peer,
  // so a stable per-tab suffix (sessionStorage, survives reloads) is appended.
  let base = LS.get("id"), color = LS.get("color");
  if (!base) { base = uid(); LS.set("id", base); }
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) { color = mintColor(); LS.set("color", color); }
  let tab = "";
  try { tab = sessionStorage.getItem("eclipsed.tab") || ""; } catch (e) {}
  if (!tab) { tab = uid().slice(0, 6); try { sessionStorage.setItem("eclipsed.tab", tab); } catch (e) {} }
  return { id: tab ? base + "-" + tab : base, color, name: LS.get("name", "") || "" };
})();
const setName = (n) => { ME.name = n.slice(0, 24); LS.set("name", ME.name); Net.announce(); UI.renderRoster(); };

/* ============================== state ============================== */
const GLOBAL = "global";
const State = {
  room: GLOBAL,
  rooms: new Map(),          // id -> {id, messages:[], kind:'room'|'dm', peer}
  roster: new Map(),         // id -> {id,name,color,rooms:Set,online,lastSeen,admin,frozen}
  friends: new Set(LS.get("friends", [])),
  pendingIn: new Set(),      // friend requests received
  pendingOut: new Set(LS.get("pendingOut", [])),
  dmSent: new Set(LS.get("dmSent", [])), // ids we've used our single non-friend DM on
  admin: false,
  frozen: false,
  seen: new Set(),
  typingTargets: new Set(),
};
function room(id) {
  if (!State.rooms.has(id))
    State.rooms.set(id, { id, messages: [], kind: id.startsWith("dm:") ? "dm" : "room" });
  return State.rooms.get(id);
}
room(GLOBAL);
(LS.get("rooms", []) || []).forEach((r) => room(r));
const saveRooms = () => LS.set("rooms", Array.from(State.rooms.keys()).filter((r) => !r.startsWith("dm:")));
const dmId = (a, b) => "dm:" + [a, b].sort().join("~");
const dmOther = (rid) => rid.slice(3).split("~").find((x) => x !== ME.id);

function membersOf(rid) {
  const out = [];
  State.roster.forEach((p) => { if (p.online && p.rooms.has(rid)) out.push(p); });
  return out;
}
// Rule: when the last other person leaves a room, its history is destroyed.
function reapRoom(rid) {
  if (membersOf(rid).length === 0) {
    const r = State.rooms.get(rid);
    if (r && r.messages.length) {
      r.messages.length = 0;
      if (rid === State.room) { UI.renderLog(); UI.system("Room emptied — history destroyed."); }
    }
  }
}

/* ============================== notifications ============================== */
const Notif = {
  sw: null,
  async init() {
    try { if (navigator.serviceWorker) this.sw = await navigator.serviceWorker.getRegistration(); } catch (e) {}
    if (!this.sw && navigator.serviceWorker && location.protocol.startsWith("http")) {
      // Relative path so it resolves next to the SVG wherever it is served (jsdelivr, subpath, …)
      try { this.sw = await navigator.serviceWorker.register("sw.js"); } catch (e) {}
    }
  },
  granted() { return typeof Notification !== "undefined" && Notification.permission === "granted"; },
  async request() {
    if (typeof Notification === "undefined") return "unsupported";
    if (Notification.permission === "granted") return "granted";
    try { return await Notification.requestPermission(); } catch (e) { return "denied"; }
  },
  push(title, body, tag) {
    if (!this.granted()) return;
    const opts = { body, tag: tag || "eclipsed", badge: undefined, silent: false };
    try {
      if (this.sw && this.sw.showNotification) this.sw.showNotification(title, opts);
      else new Notification(title, opts);
    } catch (e) { try { new Notification(title, opts); } catch (_) {} }
  },
};

/* ============================== transport ============================== */
/*
 * Zero infrastructure. Two discovery paths, one mesh:
 *  - BroadcastChannel   : instant, same browser (every tab/window is a real peer)
 *  - Pairing codes      : offer/answer blobs exchanged by hand for the first cross-device link
 * Once any link exists, peers gossip their roster and relay signalling for each other,
 * so the mesh heals and grows without anyone ever touching a server.
 */
// Pure local mesh by default — zero external URLs, LAN/host candidates only.
// Crossing NATs needs a STUN reflector, so it is opt-in and off until you ask for it.
const STUN = ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"];
const rtcCfg = () => (LS.get("stun", false) ? { iceServers: [{ urls: STUN }] } : { iceServers: [] });
const Net = {
  peers: new Map(), // id -> {id, pc, dc, polite, making, ignore, ready, stream}
  bc: null,
  localStream: null,
  onMessage: null,

  init() {
    try {
      this.bc = new BroadcastChannel("eclipsed.mesh");
      this.bc.onmessage = (e) => this.onWire(e.data, null);
    } catch (e) { this.bc = null; }
    setInterval(() => this.announce(), 4000);
    addEventListener("beforeunload", () => this.wire({ t: "bye", from: ME.id }));
    this.announce();
  },

  wire(msg) { if (this.bc) try { this.bc.postMessage(msg); } catch (e) {} },

  announce() {
    const info = this.selfInfo();
    this.wire({ t: "hello", from: ME.id, info });
    this.flood({ t: "presence", from: ME.id, info });
  },
  selfInfo() {
    return {
      id: ME.id, name: ME.name || "anon", color: ME.color,
      rooms: Array.from(State.rooms.keys()).filter((r) => r === GLOBAL || r === State.room || r.startsWith("dm:")),
      admin: State.admin, frozen: State.frozen,
    };
  },

  /* -------- BroadcastChannel plane -------- */
  onWire(m, from) {
    if (!m || m.from === ME.id) return;
    if (m.t === "hello") {
      Roster.absorb(m.info);
      this.wire({ t: "hi-back", from: ME.id, to: m.from, info: this.selfInfo() });
      if (!this.peers.has(m.from) && ME.id > m.from) this.connect(m.from, true, "bc");
    } else if (m.t === "hi-back" && m.to === ME.id) {
      Roster.absorb(m.info);
      if (!this.peers.has(m.from) && ME.id > m.from) this.connect(m.from, true, "bc");
    } else if (m.t === "sig" && m.to === ME.id) {
      this.handleSignal(m.from, m.data, "bc");
    } else if (m.t === "bye") {
      Roster.offline(m.from);
    }
  },

  sendSignal(to, data, lane) {
    const p = this.peers.get(to);
    if (p && p.dc && p.dc.readyState === "open") { this.dsend(p, { t: "sig", from: ME.id, to, data }); return; }
    if (lane !== "bc-only") this.relay({ t: "sig", from: ME.id, to, data, mid: uid() });
    this.wire({ t: "sig", from: ME.id, to, data });
  },

  /* -------- peer connections -------- */
  connect(id, initiator, lane) {
    if (this.peers.has(id) || id === ME.id) return this.peers.get(id);
    const polite = ME.id < id;
    const pc = new RTCPeerConnection(rtcCfg());
    const p = { id, pc, dc: null, polite, making: false, ignore: false, ready: false, lane };
    this.peers.set(id, p);

    pc.onicecandidate = (e) => { if (e.candidate) this.sendSignal(id, { candidate: e.candidate.toJSON() }, lane); };
    pc.onnegotiationneeded = async () => {
      try {
        p.making = true;
        await pc.setLocalDescription();
        this.sendSignal(id, { desc: pc.localDescription.toJSON() }, lane);
      } catch (e) { console.warn(e); } finally { p.making = false; }
    };
    pc.onconnectionstatechange = () => {
      if (["failed", "closed", "disconnected"].includes(pc.connectionState)) this.drop(id);
      UI.renderStatus();
    };
    pc.ontrack = (e) => Calls.onRemoteTrack(id, e.streams[0]);
    pc.ondatachannel = (e) => this.bindChannel(p, e.channel);

    if (this.localStream) this.localStream.getTracks().forEach((t) => pc.addTrack(t, this.localStream));
    if (initiator) this.bindChannel(p, pc.createDataChannel("eclipsed", { ordered: true }));
    return p;
  },

  bindChannel(p, dc) {
    p.dc = dc;
    dc.onopen = () => {
      p.ready = true;
      this.dsend(p, { t: "presence", from: ME.id, info: this.selfInfo() });
      this.dsend(p, { t: "roster", from: ME.id, ids: Array.from(this.peers.keys()).concat([ME.id]) });
      UI.renderStatus();
    };
    dc.onclose = () => this.drop(p.id);
    dc.onmessage = (e) => { try { this.onPacket(JSON.parse(e.data), p); } catch (err) {} };
  },

  dsend(p, obj) { try { if (p.dc && p.dc.readyState === "open") p.dc.send(JSON.stringify(obj)); } catch (e) {} },

  drop(id) {
    const p = this.peers.get(id);
    if (!p) return;
    try { p.pc.close(); } catch (e) {}
    this.peers.delete(id);
    Roster.offline(id);
    if (typeof Calls !== "undefined" && Calls.peerLeft) Calls.peerLeft(id);
    UI.renderStatus();
  },

  async handleSignal(from, data, lane) {
    let p = this.peers.get(from);
    if (!p) p = this.connect(from, false, lane || "bc");
    const pc = p.pc;
    try {
      if (data.desc) {
        const offerCollision = data.desc.type === "offer" && (p.making || pc.signalingState !== "stable");
        p.ignore = !p.polite && offerCollision;
        if (p.ignore) return;
        await pc.setRemoteDescription(data.desc);
        if (data.desc.type === "offer") {
          await pc.setLocalDescription();
          this.sendSignal(from, { desc: pc.localDescription.toJSON() }, lane);
        }
      } else if (data.candidate) {
        try { await pc.addIceCandidate(data.candidate); } catch (e) { if (!p.ignore) throw e; }
      }
    } catch (e) { console.warn("signal", e); }
  },

  /* -------- mesh packet plane -------- */
  onPacket(m, via) {
    if (!m) return;
    if (m.mid) { if (State.seen.has(m.mid)) return; State.seen.add(m.mid); if (State.seen.size > 4000) State.seen = new Set(); }
    if (m.t === "sig") {
      if (m.to === ME.id) return this.handleSignal(m.from, m.data, "mesh");
      return this.relay(m, via);
    }
    if (m.t === "roster") {
      m.ids.forEach((id) => { if (id !== ME.id && !this.peers.has(id) && ME.id > id) this.connect(id, true, "mesh"); });
      return;
    }
    if (m.t === "presence") { Roster.absorb(m.info); this.relay(m, via); return; }
    if (this.onMessage) this.onMessage(m, via);
    this.relay(m, via);
  },

  relay(m, via) {
    if (!m.mid) m.mid = uid();
    State.seen.add(m.mid);
    this.peers.forEach((p) => { if (p !== via) this.dsend(p, m); });
  },

  flood(m) {
    m.mid = m.mid || uid();
    State.seen.add(m.mid);
    this.peers.forEach((p) => this.dsend(p, m));
  },

  /* -------- manual pairing (first cross-device link) -------- */
  async makeOffer() {
    const id = "pair-" + uid();
    const p = this.connect(id, true, "manual");
    await new Promise((res) => {
      if (p.pc.iceGatheringState === "complete") return res();
      const t = setTimeout(res, 2500);
      p.pc.onicegatheringstatechange = () => { if (p.pc.iceGatheringState === "complete") { clearTimeout(t); res(); } };
    });
    return b64e({ v: 1, from: ME.id, slot: id, desc: p.pc.localDescription.toJSON() });
  },
  async takeOffer(code) {
    const o = b64d(code);
    const p = this.connect(o.from, false, "manual");
    await p.pc.setRemoteDescription(o.desc);
    await p.pc.setLocalDescription();
    await new Promise((res) => {
      if (p.pc.iceGatheringState === "complete") return res();
      const t = setTimeout(res, 2500);
      p.pc.onicegatheringstatechange = () => { if (p.pc.iceGatheringState === "complete") { clearTimeout(t); res(); } };
    });
    return b64e({ v: 1, from: ME.id, slot: o.slot, desc: p.pc.localDescription.toJSON() });
  },
  async takeAnswer(code) {
    const a = b64d(code);
    const slot = this.peers.get(a.slot);
    if (!slot) throw new Error("This pairing code doesn't match an open invite.");
    this.peers.delete(a.slot);
    slot.id = a.from; slot.polite = ME.id < a.from;
    this.peers.set(a.from, slot);
    await slot.pc.setRemoteDescription(a.desc);
  },
};

/* ============================== roster ============================== */
const Roster = {
  absorb(info) {
    if (!info || info.id === ME.id) return;
    const cur = State.roster.get(info.id) || { id: info.id, rooms: new Set(), firstSeen: now() };
    cur.name = info.name || "anon";
    cur.color = info.color || "#7fb8cc";
    cur.admin = !!info.admin;
    cur.frozen = !!info.frozen;
    cur.online = true;
    cur.lastSeen = now();
    const before = new Set(cur.rooms);
    cur.rooms = new Set(info.rooms || [GLOBAL]);
    State.roster.set(info.id, cur);
    LS.set("known", Array.from(State.roster.values()).map((p) => ({ id: p.id, name: p.name, color: p.color })));
    before.forEach((r) => { if (!cur.rooms.has(r)) reapRoom(r); });
    UI.renderRoster();
  },
  offline(id) {
    const p = State.roster.get(id);
    if (!p) return;
    p.online = false;
    const rooms = Array.from(p.rooms);
    p.rooms = new Set();
    rooms.forEach(reapRoom);
    UI.renderRoster();
  },
  get(id) { return State.roster.get(id) || (LS.get("known", []).find((k) => k.id === id)); },
  name(id) { return id === ME.id ? (ME.name || "you") : ((this.get(id) || {}).name || "unknown"); },
  color(id) { return id === ME.id ? ME.color : ((this.get(id) || {}).color || "#7fb8cc"); },
  known() {
    const map = new Map();
    (LS.get("known", []) || []).forEach((k) => map.set(k.id, Object.assign({ online: false, rooms: new Set() }, k)));
    State.roster.forEach((p, id) => map.set(id, p));
    return Array.from(map.values());
  },
};
