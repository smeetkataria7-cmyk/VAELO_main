const path = require("path");
const express = require("express");
const auth = require("./auth");
const meta = require("./meta");
const { PLANS, proPrice } = require("./pricing");

function createApp(pool) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb", verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use(express.static(path.join(__dirname, "..", "..", "public")));

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const q = (text, params) => pool.query(text, params);

  // ---- session helpers
  async function requireUser(req, res, next) {
    const s = auth.currentSession(req);
    if (!s) return res.status(401).json({ error: "Not signed in" });
    const { rows } = await q(
      "select id, org_id, email, name, role from users where id = $1 and org_id = $2", [s.uid, s.org]);
    if (!rows[0]) return res.status(401).json({ error: "Not signed in" });
    req.user = rows[0];
    next();
  }
  const requireRole = (...roles) => (req, res, next) =>
    roles.includes(req.user.role) ? next() : res.status(403).json({ error: "Not allowed for your role" });

  async function orgRow(orgId) {
    const { rows } = await q("select * from orgs where id = $1", [orgId]);
    return rows[0];
  }

  // ---- auth
  app.post("/api/signup", wrap(async (req, res) => {
    const { orgName, name, email, password } = req.body || {};
    if (!orgName || !name || !email || !password || password.length < 8) {
      return res.status(400).json({ error: "Fill in every field. Password needs 8+ characters." });
    }
    const exists = await q("select 1 from users where email = $1", [String(email).toLowerCase()]);
    if (exists.rows[0]) return res.status(409).json({ error: "That email is already registered" });
    const org = (await q("insert into orgs (name) values ($1) returning id", [orgName])).rows[0];
    const user = (await q(
      "insert into users (org_id, email, name, role, password_hash) values ($1,$2,$3,'owner',$4) returning id, org_id, email, name, role",
      [org.id, String(email).toLowerCase(), name, auth.hashPassword(password)])).rows[0];
    auth.setSession(res, user);
    res.status(201).json({ user });
  }));

  app.post("/api/login", wrap(async (req, res) => {
    const { email, password } = req.body || {};
    const { rows } = await q("select * from users where email = $1", [String(email || "").toLowerCase()]);
    const user = rows[0];
    if (!user || !auth.verifyPassword(String(password || ""), user.password_hash)) {
      return res.status(401).json({ error: "Wrong email or password" });
    }
    auth.setSession(res, user);
    res.json({ user: { id: user.id, org_id: user.org_id, email: user.email, name: user.name, role: user.role } });
  }));

  app.post("/api/logout", (_req, res) => { auth.clearSession(res); res.json({ ok: true }); });

  app.get("/api/me", requireUser, wrap(async (req, res) => {
    const org = await orgRow(req.user.org_id);
    res.json({ user: req.user, org: { id: org.id, name: org.name, plan: org.plan,
      waPhoneNumberId: org.wa_phone_number_id, igAccountId: org.ig_account_id,
      devMode: meta.mockMode() } });
  }));

  app.patch("/api/org", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    const { waPhoneNumberId, igAccountId, plan } = req.body || {};
    if (plan && !PLANS[plan]) return res.status(400).json({ error: "Unknown plan" });
    await q(
      `update orgs set wa_phone_number_id = coalesce($2, wa_phone_number_id),
         ig_account_id = coalesce($3, ig_account_id), plan = coalesce($4, plan) where id = $1`,
      [req.user.org_id, waPhoneNumberId || null, igAccountId || null, plan || null]);
    res.json({ ok: true });
  }));

  // ---- inbox
  app.get("/api/conversations", requireUser, wrap(async (req, res) => {
    const { channel, status, q: search } = req.query;
    const { rows } = await q(
      `select c.id, c.channel, c.status, c.unread, c.assignee_id, c.updated_at,
              ct.name, ct.stage,
              (select body from messages m where m.conversation_id = c.id order by created_at desc limit 1) as last_text
         from conversations c join contacts ct on ct.id = c.contact_id
        where c.org_id = $1
          and ($2::text is null or c.channel = $2)
          and ($3::text is null or c.status = $3)
          and ($4::text is null or ct.name ilike '%' || $4 || '%')
        order by c.updated_at desc limit 200`,
      [req.user.org_id, channel || null, status || null, search || null]);
    res.json({ conversations: rows });
  }));

  app.get("/api/conversations/:id", requireUser, wrap(async (req, res) => {
    const conv = await convForOrg(req.user.org_id, req.params.id);
    if (!conv) return res.status(404).json({ error: "Not found" });
    const msgs = await q(
      "select id, direction, body, auto, created_at from messages where conversation_id = $1 order by created_at, id",
      [conv.id]);
    await q("update conversations set unread = false where id = $1", [conv.id]);
    res.json({ conversation: conv, messages: msgs.rows });
  }));

  async function convForOrg(orgId, id) {
    const { rows } = await q(
      `select c.*, ct.name, ct.external_id, ct.stage from conversations c
         join contacts ct on ct.id = c.contact_id where c.id = $1 and c.org_id = $2`, [id, orgId]);
    return rows[0];
  }

  app.patch("/api/conversations/:id", requireUser, wrap(async (req, res) => {
    const conv = await convForOrg(req.user.org_id, req.params.id);
    if (!conv) return res.status(404).json({ error: "Not found" });
    const { status, assigneeId } = req.body || {};
    if (status && !["open", "pending", "closed"].includes(status)) return res.status(400).json({ error: "Bad status" });
    if (assigneeId) {
      const ok = await q("select 1 from users where id = $1 and org_id = $2", [assigneeId, req.user.org_id]);
      if (!ok.rows[0]) return res.status(400).json({ error: "Unknown team member" });
    }
    await q(
      `update conversations set status = coalesce($2, status),
         assignee_id = case when $3::boolean then $4::int else assignee_id end, updated_at = now()
       where id = $1`,
      [conv.id, status || null, assigneeId !== undefined, assigneeId || null]);
    res.json({ ok: true });
  }));

  app.post("/api/conversations/:id/messages", requireUser, wrap(async (req, res) => {
    const conv = await convForOrg(req.user.org_id, req.params.id);
    if (!conv) return res.status(404).json({ error: "Not found" });
    const text = String((req.body && req.body.text) || "").trim();
    if (!text || text.length > 4000) return res.status(400).json({ error: "Message must be 1 to 4000 characters" });
    const org = await orgRow(req.user.org_id);
    const accountId = conv.channel === "whatsapp" ? org.wa_phone_number_id : org.ig_account_id;
    const sent = await meta.sendText({ channel: conv.channel, accountId, to: conv.external_id, text });
    const { rows } = await q(
      "insert into messages (org_id, conversation_id, contact_id, direction, body, external_id) values ($1,$2,$3,'out',$4,$5) returning id, direction, body, auto, created_at",
      [req.user.org_id, conv.id, conv.contact_id, text, sent.id]);
    await q("update conversations set status = 'open', updated_at = now() where id = $1", [conv.id]);
    res.status(201).json({ message: rows[0], mock: sent.mock });
  }));

  // ---- automations
  app.get("/api/rules", requireUser, wrap(async (req, res) => {
    const { rows } = await q("select id, channel, keyword, reply, enabled from rules where org_id = $1 order by id", [req.user.org_id]);
    res.json({ rules: rows });
  }));

  app.post("/api/rules", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    const { channel, keyword, reply } = req.body || {};
    if (!["whatsapp", "instagram"].includes(channel) || !keyword || !reply) {
      return res.status(400).json({ error: "Channel, keyword and reply are required" });
    }
    const org = await orgRow(req.user.org_id);
    const limit = PLANS[org.plan].rules;
    if (limit !== null) {
      const n = (await q("select count(*)::int as n from rules where org_id = $1", [org.id])).rows[0].n;
      if (n >= limit) return res.status(402).json({ error: `Your ${org.plan} plan allows ${limit} automations. Upgrade to add more.` });
    }
    const { rows } = await q(
      "insert into rules (org_id, channel, keyword, reply) values ($1,$2,$3,$4) returning id, channel, keyword, reply, enabled",
      [org.id, channel, String(keyword).trim(), String(reply).trim()]);
    res.status(201).json({ rule: rows[0] });
  }));

  app.patch("/api/rules/:id", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    const r = await q("update rules set enabled = coalesce($3, enabled) where id = $1 and org_id = $2 returning id",
      [req.params.id, req.user.org_id, typeof (req.body || {}).enabled === "boolean" ? req.body.enabled : null]);
    if (!r.rows[0]) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true });
  }));

  app.delete("/api/rules/:id", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    await q("delete from rules where id = $1 and org_id = $2", [req.params.id, req.user.org_id]);
    res.json({ ok: true });
  }));

  // ---- contacts, team, billing
  app.get("/api/contacts", requireUser, wrap(async (req, res) => {
    const { rows } = await q(
      `select ct.id, ct.name, ct.channel, ct.stage,
              exists (
                select 1 from messages m where m.contact_id = ct.id
                  and m.created_at >= date_trunc('month', now())
                group by m.contact_id
                having bool_or(m.direction = 'in') and bool_or(m.direction = 'out')
              ) as engaged
         from contacts ct where ct.org_id = $1 order by ct.name limit 500`, [req.user.org_id]);
    res.json({ contacts: rows });
  }));

  app.get("/api/team", requireUser, wrap(async (req, res) => {
    const { rows } = await q("select id, name, email, role from users where org_id = $1 order by id", [req.user.org_id]);
    res.json({ team: rows });
  }));

  app.post("/api/team", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    const { name, email, password, role } = req.body || {};
    if (!name || !email || !password || password.length < 8 || !["admin", "agent"].includes(role)) {
      return res.status(400).json({ error: "Name, email, password (8+) and role (admin or agent) are required" });
    }
    const org = await orgRow(req.user.org_id);
    const seats = PLANS[org.plan].seats;
    if (seats !== null) {
      const n = (await q("select count(*)::int as n from users where org_id = $1", [org.id])).rows[0].n;
      if (n >= seats) return res.status(402).json({ error: `Your ${org.plan} plan includes ${seats} seat(s). Upgrade to add more.` });
    }
    try {
      const { rows } = await q(
        "insert into users (org_id, email, name, role, password_hash) values ($1,$2,$3,$4,$5) returning id, name, email, role",
        [org.id, String(email).toLowerCase(), name, role, auth.hashPassword(password)]);
      res.status(201).json({ member: rows[0] });
    } catch (err) {
      if (err.code === "23505") return res.status(409).json({ error: "That email is already registered" });
      throw err;
    }
  }));

  app.get("/api/billing", requireUser, wrap(async (req, res) => {
    const org = await orgRow(req.user.org_id);
    const engaged = (await q(
      `select count(*)::int as n from (
         select contact_id from messages where org_id = $1 and created_at >= date_trunc('month', now())
         group by contact_id having bool_or(direction = 'in') and bool_or(direction = 'out')) s`,
      [org.id])).rows[0].n;
    const seats = (await q("select count(*)::int as n from users where org_id = $1", [org.id])).rows[0].n;
    res.json({
      plan: org.plan, limits: PLANS[org.plan], seatsUsed: seats, engagedContacts: engaged,
      estimatedProPrice: Math.round(proPrice(engaged)),
      note: "Price curve is a placeholder until Vaelo's final price list is set.",
    });
  }));

  // ---- Meta webhooks
  app.get("/api/webhooks/meta", (req, res) => {
    const challenge = meta.verifyHandshake(req.query);
    if (challenge === null) return res.sendStatus(403);
    res.status(200).send(challenge);
  });

  app.post("/api/webhooks/meta", wrap(async (req, res) => {
    if (!meta.validSignature(req.rawBody || Buffer.alloc(0), req.headers["x-hub-signature-256"])) {
      return res.sendStatus(401);
    }
    // Acknowledge quickly; Meta retries if it doesn't get a 200.
    res.sendStatus(200);
    for (const ev of meta.parseInbound(req.body || {})) {
      const org = (await q("select id from orgs where wa_phone_number_id = $1 or ig_account_id = $1 limit 1",
        [ev.accountId])).rows[0];
      if (!org) { console.warn("No org for account", ev.accountId); continue; }
      await receiveInbound(org.id, ev).catch((err) => console.error("inbound failed", err));
    }
  }));

  // Dev-only: simulate an inbound message in mock mode. Disabled when a real Meta token is set.
  app.post("/api/dev/inbound", requireUser, wrap(async (req, res) => {
    if (!meta.mockMode()) return res.status(404).json({ error: "Not available" });
    const { channel, name, text } = req.body || {};
    if (!["whatsapp", "instagram"].includes(channel) || !text) return res.status(400).json({ error: "channel and text required" });
    const externalId = `mock-${String(name || "guest").toLowerCase().replace(/\W+/g, "-")}`;
    await receiveInbound(req.user.org_id, { channel, externalId, name: name || "Guest", text, messageId: null });
    res.status(201).json({ ok: true });
  }));

  // Stores an inbound message, then runs the first matching keyword rule.
  async function receiveInbound(orgId, ev) {
    const contact = (await q(
      `insert into contacts (org_id, channel, external_id, name) values ($1,$2,$3,$4)
       on conflict (org_id, channel, external_id) do update set name = excluded.name
       returning id`, [orgId, ev.channel, ev.externalId, ev.name])).rows[0];
    const conv = (await q(
      `insert into conversations (org_id, contact_id, channel, status, unread) values ($1,$2,$3,'open',true)
       on conflict (org_id, contact_id, channel) do update set status = 'open', unread = true, updated_at = now()
       returning id, assignee_id`, [orgId, contact.id, ev.channel])).rows[0];
    await q(
      "insert into messages (org_id, conversation_id, contact_id, direction, body, external_id) values ($1,$2,$3,'in',$4,$5)",
      [orgId, conv.id, contact.id, ev.text, ev.messageId]);

    const rule = (await q(
      `select keyword, reply from rules where org_id = $1 and channel = $2 and enabled
         and position(lower(keyword) in lower($3)) > 0 order by id limit 1`,
      [orgId, ev.channel, ev.text])).rows[0];
    if (!rule) return;
    const org = await orgRow(orgId);
    const accountId = ev.channel === "whatsapp" ? org.wa_phone_number_id : org.ig_account_id;
    const sent = await meta.sendText({ channel: ev.channel, accountId, to: ev.externalId, text: rule.reply });
    await q(
      "insert into messages (org_id, conversation_id, contact_id, direction, body, auto, external_id) values ($1,$2,$3,'out',$4,true,$5)",
      [orgId, conv.id, contact.id, rule.reply, sent.id]);
  }

  // Unknown API routes get JSON, everything else falls back to the app.
  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: "Something went wrong" });
  });

  return app;
}

module.exports = { createApp };
