/* ============================== UI ============================== */
const UI = {
  init() {
    this.log = $("#log");
    this.input = $("#input");
    this.ac = $("#autocomplete");
    this.acIndex = 0; this.acItems = [];

    $("#btn-link").addEventListener("click", () => this.pairModal());
    $("#btn-newroom").addEventListener("click", () => this.roomModal());
    $("#btn-call").addEventListener("click", () => (Calls.active ? Calls.end() : Calls.start(State.room)));
    $("#btn-mute").addEventListener("click", () => Calls.toggleMute());
    $("#btn-hangup").addEventListener("click", () => Calls.end());
    $("#send").addEventListener("click", () => this.submit());
    $("#btn-left").addEventListener("click", () => ROOT.classList.toggle("show-left"));
    $("#btn-right").addEventListener("click", () => ROOT.classList.toggle("show-right"));
    $("#me-name").addEventListener("change", (e) => setName(e.target.value));
    $("#modalwrap").addEventListener("click", (e) => { if (e.target.id === "modalwrap") this.closeModal(); });

    this.input.addEventListener("keydown", (e) => {
      if (this.ac.classList.contains("on")) {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          this.acIndex = (this.acIndex + (e.key === "ArrowDown" ? 1 : -1) + this.acItems.length) % this.acItems.length;
          this.paintAC(); return;
        }
        if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); this.pickMention(this.acItems[this.acIndex]); return; }
        if (e.key === "Escape") { this.hideAC(); return; }
      }
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); this.submit(); }
    });
    this.input.addEventListener("input", () => { this.autosize(); this.mentionScan(); });
    document.addEventListener("click", (e) => { if (!e.target.closest("#autocomplete") && !e.target.closest("#input")) this.hideAC(); });

    this.renderRooms(); this.renderRoster(); this.renderLog(); this.renderStatus(); this.renderComposer();
    setInterval(() => this.renderStatus(), 2000);
  },

  autosize() { this.input.style.height = "auto"; this.input.style.height = Math.min(this.input.scrollHeight, 128) + "px"; },
  submit() { const v = this.input.value; this.input.value = ""; this.autosize(); this.hideAC(); Chat.send(v); },

  /* ---------- rooms ---------- */
  renderRooms() {
    const box = $("#rooms"); box.innerHTML = "";
    const ids = Array.from(State.rooms.keys()).sort((a, b) => (a === GLOBAL ? -1 : b === GLOBAL ? 1 : a.localeCompare(b)));
    ids.forEach((rid) => {
      const isDM = rid.startsWith("dm:");
      const label = isDM ? "@ " + Roster.name(dmOther(rid)) : "# " + rid;
      const n = membersOf(rid).length;
      const b = el("button", { class: "room" + (rid === State.room ? " active" : ""), onclick: () => this.openRoom(rid) }, [
        el("span", { text: label, style: isDM ? "color:" + Roster.color(dmOther(rid)) : "" }),
        el("span", { class: "cnt mono", text: n ? String(n + 1) : "1" }),
      ]);
      if (rid !== GLOBAL) b.appendChild(el("span", {
        class: "iconbtn", text: "×", title: "leave",
        onclick: (e) => { e.stopPropagation(); this.leaveRoom(rid); },
      }));
      box.appendChild(b);
    });
  },
  openRoom(rid) {
    State.room = rid; room(rid);
    ROOT.classList.remove("show-left", "show-right");
    Net.announce();
    $("#room-title").textContent = rid.startsWith("dm:") ? "@ " + Roster.name(dmOther(rid)) : "# " + rid;
    this.renderRooms(); this.renderLog(); this.renderRoster(); this.renderComposer();
  },
  joinRoom(rid) {
    rid = (rid || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 32);
    if (!rid) return;
    room(rid); saveRooms(); this.openRoom(rid);
    this.system("Joined #" + rid + ". Share the room ID — anyone in the mesh can join it.");
  },
  leaveRoom(rid) {
    if (rid === GLOBAL) return;
    const r = State.rooms.get(rid); if (r) r.messages.length = 0;
    State.rooms.delete(rid); saveRooms();
    if (State.room === rid) this.openRoom(GLOBAL); else this.renderRooms();
    Net.announce();
  },

  /* ---------- log ---------- */
  renderLog() {
    this.log.innerHTML = "";
    room(State.room).messages.forEach((m) => this.appendMessage(m, false));
    this.log.scrollTop = this.log.scrollHeight;
  },
  appendMessage(m, scroll) {
    if (m.room !== State.room) return;
    const stick = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 90;
    const node = el("div", { class: "msg " + (m.kind === "system" ? "sys" : m.kind === "ai" ? "ai" : "") });
    const av = el("div", { class: "av" }); av.style.background = m.color; av.style.color = m.color;
    const who = el("span", { class: "who", text: m.name || "anon" }); who.style.color = m.color;
    if (m.from !== ME.id && m.from !== "chatty") this.attachHover(who, m.from);
    const head = el("div", null, [who, el("span", { class: "ts mono", text: clock(m.ts) })]);
    const txt = el("div", { class: "txt" });
    txt.innerHTML = esc(m.text).replace(/@([\w-]+)/g, '<span class="mention">@$1</span>');
    node.appendChild(av); node.appendChild(el("div", { class: "body" }, [head, txt]));
    this.log.appendChild(node);
    if (scroll !== false && stick) this.log.scrollTop = this.log.scrollHeight;
  },
  system(text) { Chat.post(State.room, { id: uid(), room: State.room, from: "system", name: "eclipsed", color: "#b3a37a", text, ts: now(), kind: "system" }); },

  attachHover(node, id) {
    node.addEventListener("click", (e) => { e.stopPropagation(); Friends.request(id); });
    node.addEventListener("mouseenter", () => {
      if (node.querySelector(".hovercard")) return;
      const card = el("div", { class: "hovercard glass thick" }, [
        el("button", { class: "btn sm", text: "DM", onclick: (e) => { e.stopPropagation(); this.openDM(id); } }),
        el("button", { class: "btn sm", text: State.friends.has(id) ? "Friends ✓" : "Add friend", onclick: (e) => { e.stopPropagation(); Friends.request(id); } }),
      ]);
      node.appendChild(card);
      const off = () => { card.remove(); node.removeEventListener("mouseleave", off); };
      node.addEventListener("mouseleave", off);
    });
  },
  openDM(id) {
    const rid = dmId(ME.id, id);
    room(rid); this.openRoom(rid);
    if (!State.friends.has(id))
      this.system("Not friends yet — you get one message. Click their name to send a friend request.");
  },

  /* ---------- roster ---------- */
  renderRoster() {
    const box = $("#roster"); if (!box) return;
    box.innerHTML = "";
    $("#me-name").value = ME.name;
    $("#me-swatch").style.background = ME.color;
    $("#me-hex").textContent = ME.color.toUpperCase();
    const list = Roster.known().sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0) || (a.name || "").localeCompare(b.name || ""));
    if (!list.length) box.appendChild(el("div", { class: "user dim tiny", text: "no one else yet — link a device" }));
    list.forEach((p) => {
      const row = el("div", { class: "user" });
      const dot = el("span", { class: "dot" + (p.online ? "" : " off") });
      if (p.online) dot.style.background = p.color;
      const nm = el("span", { class: "nm", text: p.name || "anon" }); nm.style.color = p.color;
      this.attachHover(nm, p.id);
      row.appendChild(dot); row.appendChild(nm);
      if (p.admin) row.appendChild(el("span", { class: "badge admin", text: "admin" }));
      if (p.frozen) row.appendChild(el("span", { class: "badge frozen", text: "frozen" }));
      if (State.friends.has(p.id)) row.appendChild(el("span", { class: "tiny dim", text: "★" }));
      const acts = el("div", { class: "acts" }, [
        el("button", { class: "iconbtn", text: "✉", title: "DM", onclick: () => this.openDM(p.id) }),
        State.pendingIn.has(p.id)
          ? el("button", { class: "iconbtn", text: "✓", title: "accept friend", onclick: () => Friends.accept(p.id) })
          : el("button", { class: "iconbtn", text: "+", title: "friend request", onclick: () => Friends.request(p.id) }),
      ]);
      if (State.admin) acts.appendChild(el("button", {
        class: "iconbtn", text: p.frozen ? "▶" : "❄", title: p.frozen ? "unfreeze" : "freeze",
        onclick: () => Admin.send({ action: p.frozen ? "unfreeze" : "freeze", target: p.id }),
      }));
      row.appendChild(acts);
      box.appendChild(row);
    });
    this.renderRooms();
  },

  /* ---------- mentions ---------- */
  mentionScan() {
    if (State.room === GLOBAL) return this.hideAC(); // pings are off in the global channel
    const v = this.input.value, pos = this.input.selectionStart;
    const m = /@([\w-]*)$/.exec(v.slice(0, pos));
    if (!m) return this.hideAC();
    const q = m[1].toLowerCase();
    let people = Roster.known().filter((p) => (p.name || "anon").toLowerCase().includes(q));
    if (State.admin && "everyone".includes(q)) people = [{ id: "*", name: "everyone", color: "#b3a37a" }].concat(people);
    if (!people.length) return this.hideAC();
    this.acItems = people.slice(0, 8); this.acIndex = 0; this.ac.classList.add("on"); this.paintAC();
  },
  paintAC() {
    this.ac.innerHTML = "";
    this.acItems.forEach((p, i) => {
      const d = el("span", { class: "dot" }); d.style.background = p.color;
      const b = el("button", { class: "ac-item" + (i === this.acIndex ? " sel" : ""), onclick: () => this.pickMention(p) },
        [d, el("span", { text: p.name || "anon" })]);
      this.ac.appendChild(b);
    });
  },
  pickMention(p) {
    if (!p) return;
    const v = this.input.value, pos = this.input.selectionStart;
    const before = v.slice(0, pos).replace(/@([\w-]*)$/, "@" + (p.name || "anon") + " ");
    this.input.value = before + v.slice(pos);
    this.input.focus(); this.hideAC(); this.autosize();
  },
  hideAC() { this.ac.classList.remove("on"); this.acItems = []; },

  /* ---------- chrome ---------- */
  renderStatus() {
    const n = Array.from(Net.peers.values()).filter((p) => p.ready).length;
    $("#peercount").textContent = n === 1 ? "1 peer" : n + " peers";
    $("#peerdot").className = "dot" + (n ? "" : " off");
  },
  renderComposer() {
    this.input.disabled = State.frozen;
    this.input.placeholder = State.frozen
      ? "You are frozen."
      : (State.room === GLOBAL ? "Message #global — /help for commands" : "Message " + $("#room-title").textContent + " — @ to ping");
    $("#send").disabled = State.frozen;
    $("#adminbadge").style.display = State.admin ? "inline-block" : "none";
  },
  renderCallbar() {
    const bar = $("#callbar");
    bar.classList.toggle("on", !!Calls.active);
    if (!Calls.active) return;
    $("#callroom").textContent = Calls.active.room.startsWith("dm:") ? "@" + Roster.name(dmOther(Calls.active.room)) : "#" + Calls.active.room;
    $("#callpeers").textContent = Calls.audios.size ? Calls.audios.size + " connected" : "waiting…";
    $("#btn-mute").textContent = Calls.active.muted ? "Unmute" : "Mute";
  },
  setAIState(state, text) {
    const n = $("#ai-state");
    n.textContent = text || "";
    n.className = "tiny dim" + (state === "busy" || state === "loading" ? " pulse" : "");
  },

  /* ---------- toasts + modal ---------- */
  toast(title, body, actions) {
    const box = $("#toasts");
    const t = el("div", { class: "toast glass thick" }, [el("div", { class: "t", text: title }), el("div", { class: "dim", text: body || "" })]);
    if (actions) {
      const row = el("div", { class: "acts" });
      actions.forEach((a) => row.appendChild(el("button", {
        class: "btn sm" + (a.primary ? " primary" : ""), text: a.label,
        onclick: () => { a.fn(); t.remove(); },
      })));
      t.appendChild(row);
    }
    box.appendChild(t);
    setTimeout(() => t.remove(), actions ? 22000 : 6000);
  },
  modal(title, nodes, actions) {
    const wrap = $("#modalwrap"); wrap.innerHTML = "";
    const m = el("div", { class: "modal glass thick" }, [el("h3", { text: title })].concat(nodes));
    const row = el("div", { class: "acts" });
    (actions || []).forEach((a) => row.appendChild(el("button", { class: "btn" + (a.primary ? " primary" : ""), text: a.label, onclick: a.fn })));
    row.appendChild(el("button", { class: "btn ghost", text: "Close", onclick: () => this.closeModal() }));
    m.appendChild(row); wrap.appendChild(m); wrap.classList.add("on");
    return m;
  },
  closeModal() { $("#modalwrap").classList.remove("on"); },

  roomModal() {
    const inp = el("input", { placeholder: "e.g. midnight-trench", maxlength: "32" });
    this.modal("Create or join a room", [
      el("div", { class: "fld" }, [el("label", { text: "Room ID" }), inp]),
      el("p", { class: "tiny dim", text: "Anyone who types the same ID lands in the same room. History dies when the room empties." }),
    ], [{ label: "Enter", primary: true, fn: () => { this.joinRoom(inp.value); this.closeModal(); } }]);
    inp.focus();
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { this.joinRoom(inp.value); this.closeModal(); } });
  },

  pairModal() {
    const out = el("textarea", { class: "code", readonly: "readonly", placeholder: "your code appears here" });
    const inp = el("textarea", { class: "code", placeholder: "paste the other side's code here" });
    const note = el("p", { class: "tiny dim", text: "Tabs on this device pair automatically. For another device, exchange these codes once — after that the mesh spreads on its own." });
    const stun = el("input", { type: "checkbox", style: "width:auto" });
    stun.checked = !!LS.get("stun", false);
    stun.addEventListener("change", () => LS.set("stun", stun.checked));
    const stunRow = el("label", { class: "tiny dim", style: "display:flex;gap:.5rem;align-items:center" },
      [stun, el("span", { text: "Use public STUN reflectors (needed only when the other device is on a different network)" })]);
    this.modal("Link a device", [
      el("div", { class: "fld" }, [el("label", { text: "1 · your code" }), out]),
      el("div", { class: "fld" }, [el("label", { text: "2 · their code" }), inp]),
      note, stunRow,
    ], [
      { label: "Create invite", fn: async () => { note.textContent = "gathering…"; out.value = await Net.makeOffer(); out.select(); note.textContent = "Send this to them, then paste their reply below and hit Accept."; } },
      { label: "Answer invite", fn: async () => { try { out.value = await Net.takeOffer(inp.value); out.select(); note.textContent = "Send this code back to them."; } catch (e) { note.textContent = "Bad code: " + e.message; } } },
      { label: "Accept reply", primary: true, fn: async () => { try { await Net.takeAnswer(inp.value); note.textContent = "Linked."; this.toast("Linked", "Peer connected."); } catch (e) { note.textContent = "Bad code: " + e.message; } } },
    ]);
  },
};

/* ============================== liquid glass ============================== */
/* The lens is a feTurbulence + feDisplacementMap filter defined inline in the SVG
   (see shell.svg). It bends the looping video behind the frosted panels, in the
   spirit of liquidglass — zero images, zero code, a calm static swell. */
function lensCheck() {
  // Root element is <svg>, so the enabling selector is svg.lens-ok #bgvid.
  if (window.CSS && CSS.supports && CSS.supports("filter", "url(#lg-lens)"))
    document.documentElement.classList.add("lens-ok");
}

/* ============================== boot ============================== */
async function boot() {
  lensCheck();
  Admin.watch();
  await Notif.init();

  const gate = $("#gate");
  const nameInput = $("#gate-name");
  const sw = $("#gate-swatch");
  sw.style.background = ME.color;
  $("#gate-hex").textContent = ME.color.toUpperCase();
  nameInput.value = ME.name;

  const enter = async () => {
    const res = await Notif.request();
    if (res !== "granted") {
      $("#gate-err").textContent = res === "unsupported"
        ? "This browser has no Notification API — eclipsed needs it."
        : "Notifications are required. Allow them in the browser prompt (or the padlock menu) and try again.";
      return;
    }
    setName(nameInput.value.trim() || "anon");
    gate.remove();
    Net.init();
    UI.init();
    UI.openRoom(GLOBAL);
    UI.system("Connected. No server, no database — this room lives on the devices in it.");
    AI.boot().catch(() => {});
  };
  $("#gate-enter").addEventListener("click", enter);
  nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") enter(); });

  const v = $("#bgvid");
  if (v) { v.muted = true; v.play().catch(() => {}); }
}
window.eclipsed = { ME, State, Net, Roster, Chat, Commands, Admin, Friends, Calls, AI, UI };

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
