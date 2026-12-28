// تنظيم — تكامل Zoom Events: سحب مسجّلي التذكرة الحضورية إلى فعالية في تنظيم، وإبلاغ زوم بالحضور عند مسح البطاقة.
// القواعد: زوم مصدر التسجيل؛ لا يُلغى إلا تسجيل أنشأه هذا التكامل؛ بريد التذكرة هو المستخدم في الإبلاغ؛ تعطّل زوم لا يوقف الدخول أبداً.
import crypto from 'node:crypto';
import { one, all, run } from '../db.js';
import { fail, readBody } from '../http.js';
import { normPhone } from '../../shared/resources.js';
import { sha256, offlineFingerprint } from '../security.js';

const BACKOFF = [30, 60, 300, 900, 1800, 3600, 7200]; // ثوانٍ
const PULL_EVERY = 5 * 60_000;
const BATCH = 300;
const REQUIRED = ['account_id', 'client_id', 'client_secret', 'zoom_event_id', 'ticket_type_id', 'event_id'];
const QR_FILL = 50; // أقصى عدد تذاكر يُجلب رمزها منفردة في كل سحب
const actor = { name: 'zoom' };

/** مفتاح رمز QR من زوم (رابط zoom.us): يعتمد على الجزء المميز ein وحده إن وُجد، ويُحفظ مشفّراً. غير ذلك null. */
export function zoomQrKey(raw) {
    const s = String(raw || '').trim();
    if (s.length > 2000 || !/^https:\/\/([\w-]+\.)*zoom\.us\//i.test(s)) return null;
    return sha256(s.match(/[?&]ein=([^&#]+)/)?.[1] || s);
}

/** الحقول المطلوبة قبل الحفظ. */
export function validateZoomConfig(db, cfg) {
    for (const k of Object.keys(cfg)) if (typeof cfg[k] === 'string') cfg[k] = cfg[k].trim();
    const missing = REQUIRED.filter((k) => !cfg[k]);
    if (missing.length) fail(422, 'invalid', { errors: missing.map((field) => ({ field, code: 'required' })) });
    if (!one(db, 'SELECT id FROM events WHERE id = ?', Number(cfg.event_id))) fail(422, 'invalid', { errors: [{ field: 'event_id', code: 'option' }] });
}

export function makeZoom(app) {
    const { db } = app;
    const API = app.cfg.zoomApi || 'https://api.zoom.us/v2';
    const AUTH = app.cfg.zoomAuth || 'https://zoom.us/oauth/token';
    const tokens = new Map();
    const locks = new Map();
    const lastPull = new Map();
    let lastLookup = 0;

    const load = (id) => {
        const row = one(db, "SELECT * FROM integrations WHERE id = ? AND kind = 'zoom'", Number(id));
        return row ? { ...app.integrations.decode(row), __id: row.id, __enabled: !!row.enabled } : null;
    };
    const active = () => all(db, "SELECT id FROM integrations WHERE kind = 'zoom' AND enabled = 1").map((r) => load(r.id));
    const eventOf = (c) => one(db, 'SELECT * FROM events WHERE id = ?', Number(c.event_id));

    /** تنفيذ متسلسل لكل تكامل حتى لا يتداخل سحبان أو إرسالان. */
    function serial(key, fn) {
        const next = (locks.get(key) || Promise.resolve()).catch(() => {}).then(fn);
        locks.set(key, next);
        return next;
    }

    /* ───────── الاتصال بزوم ───────── */
    async function token(c) {
        const key = `${c.account_id}:${c.client_id}:${c.client_secret}`;
        const hit = tokens.get(c.__id);
        if (hit && hit.key === key && hit.exp > Date.now()) return hit;
        const r = await fetch(AUTH, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + Buffer.from(`${c.client_id}:${c.client_secret}`).toString('base64') },
            body: new URLSearchParams({ grant_type: 'account_credentials', account_id: c.account_id }),
            signal: AbortSignal.timeout(15000),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.access_token) throw new Error(`Zoom OAuth: ${j.reason || j.error || `HTTP ${r.status}`}`);
        const t = { key, value: j.access_token, scope: String(j.scope || ''), exp: Date.now() + (Number(j.expires_in || 3600) - 120) * 1000 };
        tokens.set(c.__id, t);
        return t;
    }
    async function call(c, method, path, body) {
        const t = await token(c);
        const r = await fetch(API + path, {
            method, headers: { Authorization: `Bearer ${t.value}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
        });
        const j = await r.json().catch(() => ({}));
        if (r.status === 401) tokens.delete(c.__id);
        if (!r.ok) throw Object.assign(new Error(`Zoom ${r.status}${j.code ? ` (${j.code})` : ''}: ${j.message || 'request failed'}`), { zoomStatus: r.status });
        return j;
    }
    const evPath = (c) => `/zoom_events/events/${encodeURIComponent(c.zoom_event_id)}`;

    /* ───────── التذاكر ← التسجيلات ───────── */
    function visitorFor(t, ev) {
        const email = String(t.email).trim();
        const found = one(db, 'SELECT * FROM visitors WHERE email = ? ORDER BY id LIMIT 1', email);
        if (found) return found; // لا نستبدل بيانات زائر موجود ببيانات زوم
        const name = [t.first_name, t.last_name].map((x) => String(x || '').trim()).filter(Boolean).join(' ') || email.split('@')[0];
        let phone = t.phone ? normPhone(t.phone) : null;
        if (phone && (!/^\+?\d{8,15}$/.test(phone) || one(db, 'SELECT 1 FROM visitors WHERE phone = ?', phone))) phone = null;
        const id = Number(run(db, 'INSERT INTO visitors (name_ar, name_en, email, phone, org_name, job_title, category, source) VALUES (?,?,?,?,?,?,?,?)',
            name.slice(0, 150), /^[\x20-\x7e]+$/.test(name) ? name.slice(0, 150) : null, email, phone, t.organization ? String(t.organization).slice(0, 150) : null,
            t.job_title ? String(t.job_title).slice(0, 150) : null, ev.type === 'students' ? 'student' : 'guest', 'zoom').lastInsertRowid);
        app.audit.record(actor, 'visitors.create', 'visitors', id, null, { source: 'zoom' });
        return one(db, 'SELECT * FROM visitors WHERE id = ?', id);
    }

    /** يسجّل تذكرة جديدة. التذكرة المعروفة لا تُلمس، فإلغاء الموظف لتسجيل يبقى كما هو. */
    function addTicket(c, ev, t) {
        if (!t.ticket_id || !t.email || t.ticket_type_id !== c.ticket_type_id) return null;
        const known = one(db, 'SELECT * FROM zoom_tickets WHERE integration_id = ? AND ticket_id = ?', c.__id, t.ticket_id);
        if (known?.active) return null;
        const v = visitorFor(t, ev);
        const reg = one(db, 'SELECT status FROM registrations WHERE event_id = ? AND visitor_id = ?', ev.id, v.id);
        const created = reg?.status !== 'confirmed';
        if (created) {
            run(db, `INSERT INTO registrations (event_id, visitor_id, source, answers) VALUES (?, ?, 'import', '{}')
                ON CONFLICT(event_id, visitor_id) DO UPDATE SET status = 'confirmed'`, ev.id, v.id);
        }
        if (!v.blocked) app.attendance.issue('event', ev.id, v.id);
        run(db, `INSERT INTO zoom_tickets (integration_id, ticket_id, event_id, visitor_id, email, created_reg, active) VALUES (?,?,?,?,?,?,1)
            ON CONFLICT(integration_id, ticket_id) DO UPDATE SET event_id = excluded.event_id, visitor_id = excluded.visitor_id, email = excluded.email, created_reg = excluded.created_reg, active = 1`,
        c.__id, t.ticket_id, ev.id, v.id, String(t.email).trim(), created ? 1 : 0);
        return v;
    }

    /* ───────── رمز QR من زوم: رمز واحد للزائر ───────── */
    function saveQr(c, ticketId, url) {
        const key = zoomQrKey(url);
        if (key) run(db, 'UPDATE zoom_tickets SET qr_key = ?, qr_fp = ? WHERE integration_id = ? AND ticket_id = ? AND qr_key IS NOT ?', key, offlineFingerprint(url), c.__id, ticketId, key);
    }
    /** يحفظ رموز التذاكر من القائمة، وما لم ترجعه القائمة يُجلب من التذكرة نفسها. الفشل هنا لا يُفشل السحب. */
    async function saveQrs(c, tickets) {
        for (const t of tickets) if (t.ticket_id) saveQr(c, t.ticket_id, t.qr_code_url);
        const ids = new Set(tickets.map((t) => t.ticket_id));
        const missing = all(db, 'SELECT ticket_id FROM zoom_tickets WHERE integration_id = ? AND active = 1 AND qr_key IS NULL ORDER BY id DESC', c.__id).filter((t) => ids.has(t.ticket_id)).slice(0, QR_FILL);
        try {
            for (const { ticket_id: id } of missing) saveQr(c, id, (await call(c, 'GET', `${evPath(c)}/tickets/${encodeURIComponent(id)}`)).qr_code_url);
        } catch (e) { app.log({ level: 'warn', msg: 'zoom.qr', error: String(e.message).slice(0, 200) }); }
    }
    /** رمز زوم الممسوح ← اعتماد تنظيم لصاحب التذكرة. */
    function credentialFor(raw, eventId) {
        const key = zoomQrKey(raw);
        return key && one(db, `SELECT c.* FROM zoom_tickets t JOIN integrations i ON i.id = t.integration_id AND i.enabled = 1
            JOIN credentials c ON c.subject_type = 'event' AND c.subject_id = t.event_id AND c.visitor_id = t.visitor_id
            WHERE t.qr_key = ? AND t.active = 1 ORDER BY t.event_id = ? DESC LIMIT 1`, key, Number(eventId) || 0);
    }
    /** رمز زوم غير معروف (سجّل للتو): سحب فوري قبل الرفض، بمهلة قصيرة ومرة كل 15 ثانية حتى لا يُستنزف زوم. */
    async function ensureKnown(raw) {
        if (!zoomQrKey(raw) || credentialFor(raw) || Date.now() - lastLookup < 15_000) return;
        const list = active();
        if (!list.length) return;
        lastLookup = Date.now();
        let timer;
        await Promise.race([
            Promise.all(list.map((c) => pull(c.__id).catch(() => {}))),
            new Promise((r) => { timer = setTimeout(r, 6000); }),
        ]);
        clearTimeout(timer);
    }

    function dropTicket(c, ticketId) {
        const t = one(db, 'SELECT * FROM zoom_tickets WHERE integration_id = ? AND ticket_id = ? AND active = 1', c.__id, String(ticketId || ''));
        if (!t) return false;
        run(db, 'UPDATE zoom_tickets SET active = 0 WHERE id = ?', t.id);
        const other = one(db, 'SELECT id FROM zoom_tickets WHERE event_id = ? AND visitor_id = ? AND active = 1', t.event_id, t.visitor_id);
        if (other) { if (t.created_reg) run(db, 'UPDATE zoom_tickets SET created_reg = 1 WHERE id = ?', other.id); return true; }
        if (t.created_reg) {
            run(db, "UPDATE registrations SET status = 'cancelled' WHERE event_id = ? AND visitor_id = ?", t.event_id, t.visitor_id);
            app.attendance.revoke('event', t.event_id, t.visitor_id);
            app.audit.record(actor, 'registrations.cancel', 'events', t.event_id, null, { visitor_id: t.visitor_id, source: 'zoom' });
        }
        return true;
    }

    async function list(c, email) {
        const out = [];
        let next = '';
        for (let page = 0; page < 200; page++) {
            const q = new URLSearchParams({ page_size: '300', ticket_type_id: c.ticket_type_id });
            if (email) q.set('email', email);
            if (next) q.set('next_page_token', next);
            const j = await call(c, 'GET', `${evPath(c)}/tickets?${q}`);
            out.push(...(j.tickets || []));
            next = j.next_page_token || '';
            if (!next) return { tickets: out, complete: true };
        }
        return { tickets: out, complete: false };
    }

    /** سحب كامل، أو سحب تذاكر بريد واحد بعد webhook. */
    const pull = (id, { email } = {}) => serial(`pull:${id}`, async () => {
        const c = load(id);
        const ev = c && eventOf(c);
        if (!c || !ev || ['cancelled', 'ended'].includes(ev.status)) return { added: 0, removed: 0, total: 0, skipped: true };
        if (!email) lastPull.set(c.__id, Date.now());
        try {
            const { tickets, complete } = await list(c, email);
            const mine = tickets.filter((t) => t.ticket_type_id === c.ticket_type_id);
            const added = [];
            for (const t of mine) { const v = addTicket(c, ev, t); if (v) added.push(v); }
            await saveQrs(c, mine);
            let removed = 0;
            // تذاكر أُلغيت في زوم دون أن يصل webhook. رد فارغ تماماً لا يُلغي شيئاً احتياطاً.
            if (!email && complete && mine.length) {
                const ids = new Set(mine.map((t) => t.ticket_id));
                for (const t of all(db, 'SELECT ticket_id FROM zoom_tickets WHERE integration_id = ? AND active = 1', c.__id)) if (!ids.has(t.ticket_id) && dropTicket(c, t.ticket_id)) removed++;
            }
            if (added.length || removed) {
                app.audit.record(actor, 'zoom.sync', 'events', ev.id, null, { added: added.length, removed });
                app.integrations.logIt(c.__id, true, 'sync', `+${added.length} −${removed} (${mine.length})`);
            } else run(db, "UPDATE integrations SET status = 'ok', last_error = NULL, last_sync = datetime('now') WHERE id = ?", c.__id);
            if (c.send_card) for (const v of added) if (!v.blocked) await app.events.sendConfirmation(ev.id, v.id, { channel: 'email' });
            return { added: added.length, removed, total: mine.length };
        } catch (e) {
            app.integrations.logIt(c.__id, false, 'sync', e.message);
            throw e;
        }
    });

    /* ───────── الحضور ← زوم ───────── */
    /** يُستدعى بعد كل دخول ناجح: يضع الإبلاغ في الطابور ثم يرسله في الخلفية. */
    function onCheckin(eventId, visitorId) {
        const rows = all(db, `SELECT t.integration_id id, t.email FROM zoom_tickets t JOIN integrations i ON i.id = t.integration_id
            WHERE t.event_id = ? AND t.visitor_id = ? AND t.active = 1 AND i.enabled = 1 GROUP BY t.integration_id`, eventId, visitorId);
        for (const r of rows) {
            const q = run(db, 'INSERT OR IGNORE INTO zoom_checkins (integration_id, visitor_id, email, next_at) VALUES (?,?,?,?)', r.id, visitorId, r.email, Date.now());
            if (q.changes) flush(r.id).catch((e) => app.log({ level: 'warn', msg: 'zoom.checkin', error: String(e.message).slice(0, 200) }));
        }
    }

    const flush = (id) => serial(`flush:${id}`, async () => {
        const c = load(id);
        if (!c || !c.__enabled) return;
        const due = all(db, "SELECT * FROM zoom_checkins WHERE integration_id = ? AND status = 'pending' AND next_at <= ? ORDER BY id LIMIT ?", c.__id, Date.now(), BATCH);
        if (!due.length) return;
        const body = { source: 'Tanzeem', attendees: due.map((d) => ({ email: d.email, action: 'check-in' })) };
        const errors = new Map();
        const paths = [`${evPath(c)}/attendee_action`];
        if (c.session_id) paths.push(`${evPath(c)}/sessions/${encodeURIComponent(c.session_id)}/attendee_action`);
        try {
            for (const p of paths) {
                const j = await call(c, 'PATCH', p, body);
                for (const e of j.errors || []) errors.set(String(e.email || '').toLowerCase(), String(e.message || 'rejected'));
            }
        } catch (e) {
            for (const d of due) {
                const wait = BACKOFF[d.attempts];
                run(db, 'UPDATE zoom_checkins SET attempts = attempts + 1, status = ?, next_at = ?, error = ? WHERE id = ?', wait ? 'pending' : 'failed', Date.now() + (wait || 0) * 1000, e.message.slice(0, 300), d.id);
            }
            app.integrations.logIt(c.__id, false, 'checkin', e.message);
            return;
        }
        let ok = 0;
        for (const d of due) {
            const err = errors.get(d.email.toLowerCase());
            if (!err) ok++;
            run(db, "UPDATE zoom_checkins SET attempts = attempts + 1, status = ?, error = ?, done_at = datetime('now') WHERE id = ?", err ? 'failed' : 'done', err ? err.slice(0, 300) : null, d.id);
        }
        const first = [...errors.values()][0];
        app.integrations.logIt(c.__id, !errors.size, 'checkin', errors.size ? `${ok}/${due.length} — ${first}` : `${ok}/${due.length}`);
    });

    /** كل 30 ثانية من المجدول. */
    async function tick() {
        for (const c of active()) {
            await flush(c.__id).catch(() => {});
            if (Date.now() - (lastPull.get(c.__id) || 0) >= PULL_EVERY) await pull(c.__id).catch(() => {});
        }
    }

    /* ───────── الاختبار والحالة ───────── */
    async function test(c) {
        tokens.delete(c.__id);
        const { scope } = await token(c);
        const types = (await call(c, 'GET', `${evPath(c)}/ticket_types`)).ticket_types || [];
        const type = types.find((t) => t.ticket_type_id === c.ticket_type_id);
        if (!type) throw new Error(`ticket type not found; available: ${types.map((t) => `${t.name} = ${t.ticket_type_id}`).join(', ') || '—'}`);
        const n = await call(c, 'GET', `${evPath(c)}/tickets?${new URLSearchParams({ page_size: '1', ticket_type_id: c.ticket_type_id })}`);
        const classic = scope.includes('zoom_events_attendee_actions:write');
        const missing = classic ? [] : ['zoom_events:update:batch_attendee_actions', ...(c.session_id ? ['zoom_events:update:batch_session_attendee_actions'] : [])].filter((s) => !scope.includes(s));
        if (missing.length) throw new Error(`missing scope: ${missing.join(', ')}`);
        return `${type.name || c.ticket_type_id}: ${n.total_records ?? (n.tickets || []).length}`;
    }
    function status(id) {
        const c = load(id) || fail(404, 'not_found');
        const n = (sql) => one(db, sql, c.__id).n;
        return {
            tickets: n('SELECT COUNT(*) n FROM zoom_tickets WHERE integration_id = ? AND active = 1'),
            qr: n('SELECT COUNT(*) n FROM zoom_tickets WHERE integration_id = ? AND active = 1 AND qr_key IS NOT NULL'),
            done: n("SELECT COUNT(*) n FROM zoom_checkins WHERE integration_id = ? AND status = 'done'"),
            pending: n("SELECT COUNT(*) n FROM zoom_checkins WHERE integration_id = ? AND status = 'pending'"),
            failed: n("SELECT COUNT(*) n FROM zoom_checkins WHERE integration_id = ? AND status = 'failed'"),
        };
    }
    function retryFailed(id) {
        run(db, "UPDATE zoom_checkins SET status = 'pending', attempts = 0, next_at = ? WHERE integration_id = ? AND status = 'failed'", Date.now(), Number(id));
    }

    /* ───────── Webhook الوارد ───────── */
    const hmac = (secret, s) => crypto.createHmac('sha256', secret).update(s).digest('hex');
    function webhook(id, headers, raw) {
        const c = load(id);
        if (!c || !c.__enabled || !c.webhook_secret) fail(404, 'not_found');
        let b;
        try { b = JSON.parse(raw); } catch { fail(400, 'bad_json'); }
        if (b.event === 'endpoint.url_validation') {
            // حصر شكل الرمز يمنع استعمال هذا الرد لاستخراج توقيع صالح لرسالة مزوّرة
            const plainToken = String(b.payload?.plainToken || '');
            if (!/^[\w-]{1,200}$/.test(plainToken)) fail(400, 'invalid');
            return { plainToken, encryptedToken: hmac(c.webhook_secret, plainToken) };
        }
        const ts = String(headers['x-zm-request-timestamp'] || '');
        const got = Buffer.from(String(headers['x-zm-signature'] || ''));
        const want = Buffer.from('v0=' + hmac(c.webhook_secret, `v0:${ts}:${raw}`));
        if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) fail(401, 'bad_signature');
        const at = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000;
        if (!(Math.abs(Date.now() - at) < 5 * 60_000)) fail(401, 'stale');
        const o = b.payload?.object || {};
        if (o.event_id !== c.zoom_event_id) return { ok: true, ignored: true };
        if (b.event === 'zoom_events.ticket_deleted') dropTicket(c, o.ticket_id);
        else if (['zoom_events.ticket_created', 'zoom_events.ticket_updated'].includes(b.event) && o.email) pull(c.__id, { email: String(o.email) }).catch(() => {});
        return { ok: true };
    }

    return { credentialFor, ensureKnown, pull, flush, tick, test, status, retryFailed, onCheckin, webhook };
}

export function registerZoom(r, app) {
    r.get('/api/v1/integrations/:id/zoom', { tag: 'integrations', summary: 'حالة تكامل Zoom Events: التذاكر والحضور المُبلَّغ' }, (ctx) => {
        app.auth.need(ctx, 'integrations', 'view');
        return app.zoom.status(ctx.params.id);
    });
    r.post('/api/v1/integrations/:id/zoom/sync', { tag: 'integrations', summary: 'مزامنة Zoom Events الآن وإعادة إرسال الحضور الفاشل' }, async (ctx) => {
        app.auth.need(ctx, 'integrations', 'update');
        app.zoom.status(ctx.params.id);
        app.zoom.retryFailed(ctx.params.id);
        try {
            const res = await app.zoom.pull(Number(ctx.params.id));
            await app.zoom.flush(Number(ctx.params.id));
            app.audit.record(app.auth.actorOf(ctx), 'integrations.zoom_sync', 'integrations', ctx.params.id, null, res);
            return { ok: true, ...res, status: app.zoom.status(ctx.params.id) };
        } catch (e) { return { ok: false, message: e.message }; }
    });
    // يصل من زوم مباشرة: الحماية بالتوقيع لا بالجلسة
    r.post('/api/public/zoom/:id', { public: true, tag: 'integrations', summary: 'استقبال Webhooks من Zoom Events' }, async (ctx) => {
        const raw = (await readBody(ctx.req, 200_000)).toString('utf8');
        return app.zoom.webhook(ctx.params.id, ctx.req.headers, raw);
    });
}
