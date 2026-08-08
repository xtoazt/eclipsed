/* ============================== chat ============================== */
const Chat = {
  post(rid, msg) {
    const r = room(rid);
    if (r.messages.some((m) => m.id === msg.id)) return;
    r.messages.push(msg);
    if (r.messages.length > 500) r.messages.splice(0, r.messages.length - 500);
    if (rid === State.room) UI.appendMessage(msg, true);
    else UI.renderRooms();
    this.maybeNotify(rid, msg);
  },
  maybeNotify(rid, msg) {
    if (msg.from === ME.id) return;
    const mentioned = new RegExp("@(" + (ME.name || "anon").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "|everyone)\\b", "i").test(msg.text || "");
    const isDM = rid.startsWith("dm:");
    const hidden = document.visibilityState !== "visible" || rid !== State.room;
    if (!hidden && !mentioned) return;
    if (mentioned || isDM || msg.kind === "system" || hidden) {
      Notif.push(
        isDM ? "DM · " + msg.name : (mentioned ? "You were pinged in #" + rid : msg.name + " · #" + rid),
        (msg.text || "").slice(0, 140),
        rid
      );
    }
  },
  send(text) {
    if (State.frozen) return UI.toast("Frozen", "An admin has frozen you. You can read, but not speak.");
    text = text.trim();
    if (!text) return;
    const rid = State.room;

    if (text.startsWith("/")) { if (Commands.run(text, rid)) return; }

    if (rid.startsWith("dm:")) {
      const other = dmOther(rid);
      if (!State.friends.has(other) && State.dmSent.has(other))
        return UI.toast("Blocked", "You get exactly one message to someone who isn't a friend yet. Send them a friend request.");
      if (!State.friends.has(other)) { State.dmSent.add(other); LS.set("dmSent", Array.from(State.dmSent)); }
    }
    if (/@everyone\b/.test(text) && !State.admin) {
      text = text.replace(/@everyone\b/g, "@ everyone");
      UI.toast("Nope", "@everyone is an admin-only ping.");
    }
    this.emit(rid, text, "user");
  },
  emit(rid, text, kind) {
    const msg = { id: uid(), room: rid, from: ME.id, name: ME.name || "anon", color: ME.color, text, ts: now(), kind: kind || "user" };
    this.post(rid, msg);
    Net.flood({ t: "msg", mid: msg.id, msg });
  },
};

Net.onMessage = (m) => {
  if (m.t === "msg") {
    const msg = m.msg;
    if (!msg || !msg.room) return;
    if (msg.room.startsWith("dm:") && !msg.room.includes(ME.id)) return; // not ours to see
    if (msg.room.startsWith("dm:") && !State.rooms.has(msg.room)) room(msg.room);
    Chat.post(msg.room, msg);
    if (msg.room.startsWith("dm:")) UI.renderRooms();
  } else if (m.t === "ctrl") {
    Admin.apply(m);
  } else if (m.t === "friend") {
    Friends.incoming(m);
  } else if (m.t === "call") {
    Calls.signal(m);
  }
};

/* ============================== commands ============================== */
const Commands = {
  run(text, rid) {
    const [cmd, ...rest] = text.slice(1).split(/\s+/);
    const arg = rest.join(" ");
    switch (cmd.toLowerCase()) {
      case "ai": if (!arg) { UI.system("Usage: /ai <message>"); return true; } AI.ask(arg, rid); return true;
      case "nick": if (arg) { setName(arg); UI.system("You are now " + (ME.name || "anon") + "."); } return true;
      case "join": if (arg) UI.joinRoom(arg.replace(/^#/, "")); return true;
      case "leave": UI.leaveRoom(rid); return true;
      case "help": UI.system("/ai · /nick · /join · /leave · /call · /hangup" + (State.admin ? " · /clear · /freeze <name> · /unfreeze <name> · /sys <msg> · @everyone" : "")); return true;
      case "call": Calls.start(rid); return true;
      case "hangup": Calls.end(); return true;
      case "clear": if (State.admin) { Admin.send({ action: "clear", room: rid }); return true; } break;
      case "freeze": if (State.admin) { Admin.freezeByName(arg, true); return true; } break;
      case "unfreeze": if (State.admin) { Admin.freezeByName(arg, false); return true; } break;
      case "sys": if (State.admin && arg) { Chat.emit(rid, arg, "system"); return true; } break;
    }
    return false;
  },
};

/* ============================== admin ============================== */
const Admin = {
  KEY: "#rohitanodih",
  buf: "",
  watch() {
    addEventListener("keydown", (e) => {
      if (e.key.length !== 1 && e.key !== "#") return;
      this.buf = (this.buf + e.key).slice(-40);
      if (this.buf.toLowerCase().includes(this.KEY)) { this.buf = ""; this.grant(); }
    }, true);
  },
  grant() {
    if (State.admin) return;
    State.admin = true;
    ROOT.classList.add("is-admin");
    Net.announce();
    UI.renderRoster(); UI.renderComposer();
    UI.toast("Admin granted", "Elevated controls unlocked: clear, freeze, system messages, @everyone.");
    UI.system("Admin access granted to " + (ME.name || "anon") + ".");
  },
  send(payload) {
    const m = Object.assign({ t: "ctrl", mid: uid(), by: ME.id, byName: ME.name || "anon" }, payload);
    this.apply(m); Net.flood(m);
  },
  apply(m) {
    if (m.action === "clear") {
      const r = State.rooms.get(m.room);
      if (r) { r.messages.length = 0; if (m.room === State.room) UI.renderLog(); }
      if (m.room === State.room) UI.system("Chat cleared by " + m.byName + ".");
    } else if (m.action === "freeze" || m.action === "unfreeze") {
      const frozen = m.action === "freeze";
      if (m.target === ME.id) {
        State.frozen = frozen; Net.announce(); UI.renderComposer();
        UI.toast(frozen ? "You were frozen" : "You were unfrozen", frozen ? "An admin muted you." : "You can speak again.");
      }
      const p = State.roster.get(m.target); if (p) p.frozen = frozen;
      UI.renderRoster();
      if (State.room === GLOBAL) UI.system(Roster.name(m.target) + (frozen ? " was frozen" : " was unfrozen") + " by " + m.byName + ".");
    }
  },
  freezeByName(name, on) {
    const p = Roster.known().find((k) => (k.name || "").toLowerCase() === name.toLowerCase());
    if (!p) return UI.system("No user named " + name + ".");
    this.send({ action: on ? "freeze" : "unfreeze", target: p.id });
  },
};

/* ============================== friends ============================== */
const Friends = {
  request(id) {
    if (State.friends.has(id)) return UI.toast("Already friends", Roster.name(id) + " is already on your list.");
    if (State.pendingOut.has(id) || State.pendingIn.has(id))
      return UI.toast("Request pending", "You already sent one to " + Roster.name(id) + ".");
    State.pendingOut.add(id); LS.set("pendingOut", Array.from(State.pendingOut));
    Net.flood({ t: "friend", mid: uid(), kind: "req", from: ME.id, name: ME.name || "anon", to: id });
    UI.toast("Request sent", "Waiting on " + Roster.name(id) + ".");
  },
  accept(id) {
    State.pendingIn.delete(id);
    State.friends.add(id); LS.set("friends", Array.from(State.friends));
    Net.flood({ t: "friend", mid: uid(), kind: "acc", from: ME.id, name: ME.name || "anon", to: id });
    UI.renderRoster();
  },
  incoming(m) {
    if (m.to !== ME.id) return;
    if (m.kind === "req") {
      if (State.friends.has(m.from)) return this.accept(m.from);
      State.pendingIn.add(m.from);
      Notif.push("Friend request", m.name + " wants to connect.", "fr-" + m.from);
      UI.toast("Friend request", m.name + " wants to connect.", [
        { label: "Accept", primary: true, fn: () => this.accept(m.from) },
        { label: "Ignore", fn: () => State.pendingIn.delete(m.from) },
      ]);
    } else if (m.kind === "acc") {
      State.pendingOut.delete(m.from); LS.set("pendingOut", Array.from(State.pendingOut));
      State.friends.add(m.from); LS.set("friends", Array.from(State.friends));
      State.dmSent.delete(m.from); LS.set("dmSent", Array.from(State.dmSent));
      Notif.push("Friend added", m.name + " accepted your request.", "fa-" + m.from);
      UI.toast("Friend added", m.name + " accepted your request.");
      UI.renderRoster();
    }
  },
};

/* ============================== voice ============================== */
const Calls = {
  active: null, // {room, peers:Set}
  audios: new Map(),
  async start(rid) {
    if (this.active) return UI.toast("In a call", "Hang up first.");
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e) { return UI.toast("Microphone blocked", "Voice needs mic permission."); }
    Net.localStream = stream;
    this.active = { room: rid, muted: false };
    Net.peers.forEach((p) => { try { stream.getTracks().forEach((t) => p.pc.addTrack(t, stream)); } catch (e) {} });
    Net.flood({ t: "call", mid: uid(), kind: "join", from: ME.id, name: ME.name || "anon", room: rid });
    UI.renderCallbar();
    UI.system("Voice channel opened by " + (ME.name || "anon") + ".");
  },
  end() {
    if (!this.active) return;
    if (Net.localStream) { Net.localStream.getTracks().forEach((t) => t.stop()); }
    Net.peers.forEach((p) => { p.pc.getSenders().forEach((s) => { if (s.track) try { p.pc.removeTrack(s); } catch (e) {} }); });
    Net.localStream = null;
    Net.flood({ t: "call", mid: uid(), kind: "leave", from: ME.id, room: this.active.room });
    this.active = null;
    this.audios.forEach((a) => a.remove()); this.audios.clear();
    UI.renderCallbar();
  },
  toggleMute() {
    if (!Net.localStream) return;
    const t = Net.localStream.getAudioTracks()[0]; if (!t) return;
    t.enabled = !t.enabled; this.active.muted = !t.enabled; UI.renderCallbar();
  },
  peerLeft(id) {
    // Peer vanished mid-call: drop their remote audio and refresh the callbar.
    const a = this.audios.get(id);
    if (a) { a.remove(); this.audios.delete(id); }
    UI.renderCallbar();
  },
  signal(m) {
    if (m.from === ME.id) return;
    if (m.kind === "join") {
      if (this.active && this.active.room === m.room) UI.system(m.name + " joined the voice channel.");
      else {
        Notif.push("Voice call", m.name + " opened a voice channel in #" + m.room, "call");
        UI.toast("Voice channel", m.name + " is calling in #" + m.room, [
          { label: "Join", primary: true, fn: () => this.start(m.room) },
          { label: "Dismiss", fn: () => {} },
        ]);
      }
    } else if (m.kind === "leave") {
      const a = this.audios.get(m.from); if (a) { a.remove(); this.audios.delete(m.from); }
      UI.renderCallbar();
    }
  },
  onRemoteTrack(id, stream) {
    if (!stream) return;
    let a = this.audios.get(id);
    if (!a) { a = document.createElementNS(NSH, "audio"); a.autoplay = true; ROOT.appendChild(a); this.audios.set(id, a); }
    a.srcObject = stream;
    a.play().catch(() => {});
    UI.renderCallbar();
  },
};

/* ============================== on-device AI ============================== */
const AI = {
  engine: null, loading: null, progress: "",
  async boot() {
    if (this.engine || this.loading) return this.loading;
    UI.setAIState("loading", "waking Chatty…");
    this.loading = (async () => {
      const webllm = await import("https://esm.run/@mlc-ai/web-llm");
      const list = (webllm.prebuiltAppConfig && webllm.prebuiltAppConfig.model_list) || [];
      const pick = list.find((m) => /smollm.*135m.*instruct/i.test(m.model_id)) ||
                   list.find((m) => /smollm.*135m/i.test(m.model_id));
      if (!pick) throw new Error("SmolLM 135M unavailable in this build");
      this.engine = await webllm.CreateMLCEngine(pick.model_id, {
        initProgressCallback: (r) => UI.setAIState("loading", (r.text || "").slice(0, 46)),
      });
      UI.setAIState("ready", "Chatty ready");
      return this.engine;
    })().catch((e) => { this.loading = null; UI.setAIState("error", "Chatty unavailable"); throw e; });
    return this.loading;
  },
  async ask(prompt, rid) {
    Chat.emit(rid, "/ai " + prompt, "user");
    try { await this.boot(); } catch (e) {
      return Chat.emit(rid, "Chatty could not load on this device (" + (e.message || e) + ").", "system");
    }
    UI.setAIState("busy", "Chatty is thinking…");
    try {
      const reply = await this.engine.chat.completions.create({
        messages: [
          { role: "system", content: 'You are a friendly AI assistant named "Chatty"' },
          { role: "user", content: prompt },
        ],
        temperature: 0.7, max_tokens: 300,
      });
      const text = (reply.choices[0].message.content || "").trim() || "…";
      const msg = { id: uid(), room: rid, from: "chatty", name: "Chatty", color: "#8fd6ff", text, ts: now(), kind: "ai" };
      Chat.post(rid, msg);
      Net.flood({ t: "msg", mid: msg.id, msg });
    } catch (e) {
      Chat.emit(rid, "Chatty tripped over itself: " + (e.message || e), "system");
    } finally { UI.setAIState("ready", "Chatty ready"); }
  },
};
