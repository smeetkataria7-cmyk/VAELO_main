/* Vaelo Messages: Phase 1 prototype. Sample data only, stored in localStorage. */
(function () {
  const KEY = "vaelo-messages-v1";
  const TEAM = [
    { id: "u1", name: "Smeet", role: "Owner" },
    { id: "u2", name: "Team member", role: "Agent" },
  ];
  const seedThreads = () => [
    { id: "t1", name: "Aarav Mehta", channel: "whatsapp", status: "open", assignee: "u1", unread: true, stage: "Lead",
      messages: [
        { dir: "in", text: "Hi, what is the price for a product shoot?", at: "10:12" },
        { dir: "out", text: "Hello Aarav, thanks for reaching out. Could you share the number of products?", at: "10:13" },
        { dir: "in", text: "About 20 SKUs for a catalogue", at: "10:20" },
      ] },
    { id: "t2", name: "Priya Shah", channel: "instagram", status: "pending", assignee: null, unread: true, stage: "Customer",
      messages: [
        { dir: "in", text: "Loved your reel! Are you taking new clients?", at: "09:40" },
      ] },
    { id: "t3", name: "Rohan Desai", channel: "whatsapp", status: "closed", assignee: "u2", unread: false, stage: "Customer",
      messages: [
        { dir: "in", text: "Files received, thank you", at: "Yesterday" },
        { dir: "out", text: "Great, we will deliver by Friday.", at: "Yesterday" },
      ] },
    { id: "t4", name: "Nisha Kapoor", channel: "instagram", status: "open", assignee: null, unread: false, stage: "Lead",
      messages: [
        { dir: "in", text: "Do you do Instagram reels for brands?", at: "Mon" },
      ] },
  ];
  const seedContacts = () => [
    { name: "Aarav Mehta", channel: "whatsapp", stage: "Lead", engaged: true },
    { name: "Priya Shah", channel: "instagram", stage: "Customer", engaged: true },
    { name: "Rohan Desai", channel: "whatsapp", stage: "Customer", engaged: true },
    { name: "Nisha Kapoor", channel: "instagram", stage: "Lead", engaged: false },
  ];
  const seedRules = () => [
    { id: "r1", channel: "whatsapp", keyword: "price", reply: "Our pricing depends on scope. Share your brief and we will send a quote.", on: true },
  ];

  let state = load() || { threads: seedThreads(), contacts: seedContacts(), rules: seedRules(), filter: { ch: "all", st: "open" }, sel: "t1" };

  function load() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const userName = (id) => (TEAM.find((u) => u.id === id) || {}).name || "Unassigned";

  // ---- navigation
  document.querySelectorAll(".nav-item").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((x) => x.classList.toggle("active", x === b));
    document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === "page-" + b.dataset.page));
    renderAll();
  }));

  // ---- inbox
  function renderThreads() {
    const q = ($("#search").value || "").toLowerCase();
    const list = state.threads.filter((t) =>
      (state.filter.ch === "all" || t.channel === state.filter.ch) &&
      t.status === state.filter.st &&
      (!q || t.name.toLowerCase().includes(q)));
    $("#threads").innerHTML = list.map((t) => {
      const last = t.messages[t.messages.length - 1];
      return `<li data-id="${t.id}" class="${t.id === state.sel ? "sel" : ""}">
        <div class="row1"><span>${esc(t.name)}${t.unread ? '<span class="unread"></span>' : ""}</span>
        <span class="badge ${t.channel === "whatsapp" ? "wa" : "ig"}">${t.channel === "whatsapp" ? "WhatsApp" : "Instagram"}</span></div>
        <div class="preview">${esc(last ? last.text : "")}</div></li>`;
    }).join("") || '<li class="muted">No conversations here</li>';
    document.querySelectorAll("#threads li[data-id]").forEach((li) => li.addEventListener("click", () => {
      state.sel = li.dataset.id;
      const t = current(); if (t) t.unread = false;
      save(); renderAll();
    }));
    const n = state.threads.filter((t) => t.unread).length;
    $("#unreadCount").textContent = n ? n : "";
  }

  function current() { return state.threads.find((t) => t.id === state.sel); }

  function renderThread() {
    const t = current();
    if (!t) { $("#threadView").innerHTML = '<div class="empty">Select a conversation</div>'; return; }
    const assigneeOpts = [`<option value="">Unassigned</option>`].concat(TEAM.map((u) =>
      `<option value="${u.id}" ${t.assignee === u.id ? "selected" : ""}>${esc(u.name)}</option>`)).join("");
    const stOpts = ["open", "pending", "closed"].map((s) =>
      `<option value="${s}" ${t.status === s ? "selected" : ""}>${s[0].toUpperCase() + s.slice(1)}</option>`).join("");
    $("#threadView").innerHTML = `
      <div class="tv-head">
        <div><h2>${esc(t.name)}</h2><div class="muted small">${t.channel === "whatsapp" ? "WhatsApp" : "Instagram"} · ${esc(t.stage)} · ${esc(userName(t.assignee))}</div></div>
        <div class="tv-actions">
          <select class="ctl" id="assignSel">${assigneeOpts}</select>
          <select class="ctl" id="statusSel">${stOpts}</select>
          <button class="btn ghost" id="simIn">Simulate incoming</button>
        </div>
      </div>
      <div class="msgs">${t.messages.map((m) => `<div class="msg ${m.dir}">${m.auto ? '<div class="msg auto">AUTOMATION</div>' : ""}${esc(m.text)}<div class="muted small" style="${m.dir === "out" ? "color:#333" : ""}">${esc(m.at)}</div></div>`).join("")}</div>
      <div class="composer">
        <div class="suggest">Copilot suggestions (sample, no AI call yet):
          <div>${["Thanks for reaching out, happy to help.", "Could you share a little more about your brief?", "Our team will get back to you today."].map((s) => `<button data-sug="${esc(s)}">${esc(s)}</button>`).join("")}</div>
        </div>
        <div class="composer-row">
          <textarea id="reply" placeholder="Type a reply"></textarea>
          <button class="btn" id="send">Send</button>
        </div>
      </div>`;

    $("#assignSel").addEventListener("change", (e) => { t.assignee = e.target.value || null; save(); renderAll(); });
    $("#statusSel").addEventListener("change", (e) => { t.status = e.target.value; save(); renderAll(); });
    $("#simIn").addEventListener("click", () => simulateIncoming(t));
    $("#send").addEventListener("click", () => sendReply(t));
    document.querySelectorAll("[data-sug]").forEach((b) => b.addEventListener("click", () => { $("#reply").value = b.dataset.sug; }));
  }

  function now() { return new Date().toTimeString().slice(0, 5); }

  function sendReply(t) {
    const text = $("#reply").value.trim();
    if (!text) return;
    t.messages.push({ dir: "out", text, at: now() });
    t.status = "open";
    save(); renderAll();
  }

  // Simulates an incoming message and runs keyword automations.
  function simulateIncoming(t) {
    const samples = ["What is the price?", "Can you send more samples?", "Thanks, looks good!"];
    const text = samples[Math.floor(Math.random() * samples.length)];
    t.messages.push({ dir: "in", text, at: now() });
    t.unread = t.id !== state.sel;
    t.status = "open";
    const rule = state.rules.find((r) => r.on && r.channel === t.channel && text.toLowerCase().includes(r.keyword.toLowerCase()));
    if (rule) t.messages.push({ dir: "out", text: rule.reply, at: now(), auto: true });
    save(); renderAll();
  }

  // ---- automations
  function renderRules() {
    $("#rules").innerHTML = state.rules.map((r) => `
      <li><div><strong>${esc(r.channel === "whatsapp" ? "WhatsApp" : "Instagram")}</strong> · keyword "<em>${esc(r.keyword)}</em>"<div class="muted small">${esc(r.reply)}</div></div>
      <div><button class="toggle" data-toggle="${r.id}">${r.on ? "On" : "Off"}</button>
      <button class="toggle" data-del="${r.id}">Delete</button></div></li>`).join("") || '<li class="muted">No rules yet</li>';
    document.querySelectorAll("[data-toggle]").forEach((b) => b.addEventListener("click", () => {
      const r = state.rules.find((x) => x.id === b.dataset.toggle); r.on = !r.on; save(); renderAll();
    }));
    document.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => {
      state.rules = state.rules.filter((x) => x.id !== b.dataset.del); save(); renderAll();
    }));
  }
  $("#ruleForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const ch = $("#ruleChannel").value.trim().toLowerCase();
    if (ch !== "whatsapp" && ch !== "instagram") { alert("Channel must be whatsapp or instagram"); return; }
    state.rules.push({ id: "r" + Date.now(), channel: ch, keyword: $("#ruleKeyword").value.trim(), reply: $("#ruleReply").value.trim(), on: true });
    e.target.reset(); save(); renderAll();
  });

  // ---- contacts
  function renderContacts() {
    $("#contactRows").innerHTML = state.contacts.map((c) => `<tr><td>${esc(c.name)}</td>
      <td>${c.channel === "whatsapp" ? "WhatsApp" : "Instagram"}</td><td>${esc(c.stage)}</td>
      <td>${c.engaged ? "Yes" : "No"}</td></tr>`).join("");
  }

  // ---- team
  function renderTeam() {
    $("#seatCount").textContent = TEAM.length + " of 5 (Pro)";
    $("#teamList").innerHTML = TEAM.map((u) => `<li><span><strong>${esc(u.name)}</strong></span><span class="muted">${esc(u.role)}</span></li>`).join("");
  }

  // ---- billing calculator (placeholder curve through BotSpace's public points, for planning only)
  const CURVE = [[500, 15], [2500, 20], [10000, 65], [100000, 420], [1000000, 3500], [2000000, 6600]];
  function proPrice(n) {
    if (n <= CURVE[0][0]) return CURVE[0][1];
    for (let i = 1; i < CURVE.length; i++) {
      const [x0, y0] = CURVE[i - 1], [x1, y1] = CURVE[i];
      if (n <= x1) return y0 + (y1 - y0) * (n - x0) / (x1 - x0);
    }
    return CURVE[CURVE.length - 1][1];
  }
  function renderCalc() {
    const n = +$("#engRange").value;
    $("#engVal").textContent = n.toLocaleString("en-US");
    $("#engPrice").textContent = "$" + Math.round(proPrice(n)).toLocaleString("en-US") + "/mo";
  }
  $("#engRange").addEventListener("input", renderCalc);

  // ---- search and filters
  $("#search").addEventListener("input", renderThreads);
  document.querySelectorAll("[data-ch]").forEach((b) => b.addEventListener("click", () => {
    state.filter.ch = b.dataset.ch; document.querySelectorAll("[data-ch]").forEach((x) => x.classList.toggle("active", x === b)); save(); renderThreads();
  }));
  document.querySelectorAll("[data-st]").forEach((b) => b.addEventListener("click", () => {
    state.filter.st = b.dataset.st; document.querySelectorAll("[data-st]").forEach((x) => x.classList.toggle("active", x === b)); save(); renderThreads();
  }));

  function renderAll() { renderThreads(); renderThread(); renderRules(); renderContacts(); renderTeam(); renderCalc(); }
  // restore active filter chips
  document.querySelectorAll("[data-ch]").forEach((x) => x.classList.toggle("active", x.dataset.ch === state.filter.ch));
  document.querySelectorAll("[data-st]").forEach((x) => x.classList.toggle("active", x.dataset.st === state.filter.st));
  renderAll();
})();
