// حيّاك — اختبارات تكامل Zoom Events مقابل خادم زوم وهمي: السحب، الإلغاء، الإبلاغ بالحضور، التوقيع، وترحيل القاعدة.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, login, client, one, run } from './helpers.js';
import { all, openDb } from '../server/db.js';

const TT = 'TT_inperson', SECRET = 'hook-secret';
const Z = { tickets: [], checkins: [], down: false, reject: new Set(), scope: 'zoom_events:update:batch_attendee_actions:admin zoom_events:update:batch_session_attendee_actions:admin' };
const ticket = (n, extra = {}) => ({ ticket_id: `t${n}`, ticket_type_id: TT, email: `z${n}@example.com`, first_name: 'Zoom', last_name: `User${n}`, organization: 'KSU', ...extra });
const qr = (id, t = 9) => `https://zoom.us/qr?t=${t}&ein=Ak-${id}~x_Y`;
let mock, S, admin, integ, ev;
const until = async (fn) => { for (let i = 0; i < 100; i++) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };

beforeAll(async () => {
    mock = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (c) => { raw += c; }).on('end', () => {
            const u = new URL(req.url, 'http://x');
            const out = (s, b) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
            if (u.pathname === '/token') return req.headers.authorization === 'Basic ' + Buffer.from('cid:csec').toString('base64') ? out(200, { access_token: 'tok', expires_in: 3599, scope: Z.scope }) : out(400, { reason: 'Invalid client_id or client_secret' });
            if (req.headers.authorization !== 'Bearer tok') return out(401, {});
            if (Z.down) return out(500, { message: 'down' });
            if (u.pathname.endsWith('/ticket_types')) return out(200, { ticket_types: [{ ticket_type_id: TT, name: 'In person' }] });
            const single = u.pathname.match(/\/tickets\/([^/]+)$/);
            if (single) { const t = Z.tickets.find((x) => x.ticket_id === single[1]); return t ? out(200, { ...t, qr_code_url: qr(single[1]) }) : out(404, {}); }
            if (u.pathname.endsWith('/tickets')) {
                const rows = Z.tickets.filter((t) => !u.searchParams.get('email') || t.email === u.searchParams.get('email'));
                const at = Number(u.searchParams.get('next_page_token') || 0); // صفحتان من تذكرتين للتحقق من الترقيم
                return out(200, { tickets: rows.slice(at, at + 2), next_page_token: at + 2 < rows.length ? String(at + 2) : '', total_records: rows.length });
            }
            if (u.pathname.endsWith('/attendee_action')) {
                const b = JSON.parse(raw);
                Z.checkins.push({ path: u.pathname, emails: b.attendees.map((a) => a.email), action: b.attendees[0].action });
                return out(201, { errors: b.attendees.filter((a) => Z.reject.has(a.email)).map((a) => ({ email: a.email, message: "User doesn't have an on-site ticket" })) });
            }
            return out(404, {});
        });
    });
    await new Promise((r) => mock.listen(0, '127.0.0.1', r));
    S = await startServer();
    admin = await login(S.base, 'superadmin@tanzeem.demo');
});
afterAll(() => { S.close(); mock.close(); });

const scan = (v) => admin.post('/api/v1/attendance/scan', { visitor_id: v, subject_type: 'event', subject_id: ev, method: 'manual' });
const visitor = (n) => one(S.db, 'SELECT * FROM visitors WHERE email = ?', `z${n}@example.com`);
const reg = (n) => one(S.db, 'SELECT * FROM registrations WHERE event_id = ? AND visitor_id = ?', ev, visitor(n).id);
const sync = async () => (await admin.post(`/api/v1/integrations/${integ}/zoom/sync`)).data;
const hook = (body, { secret = SECRET, ts = Math.floor(Date.now() / 1000) } = {}) => {
    const raw = JSON.stringify(body);
    return client(S.base).post(`/api/public/zoom/${integ}`, body, { 'x-zm-request-timestamp': String(ts), 'x-zm-signature': 'v0=' + crypto.createHmac('sha256', secret).update(`v0:${ts}:${raw}`).digest('hex') });
};

describe('تكامل Zoom Events', () => {
    it('يرفض الإعداد الناقص، ويُحفظ مع إخفاء الأسرار، وينجح الاختبار', async () => {
        const base = `http://127.0.0.1:${mock.address().port}`;
        S.close();
        const { createApp } = await import('../server/app.js');
        const { seedDemo } = await import('../server/seed.js');
        const { PASS } = await import('./helpers.js');
        const inst = createApp({ dbFile: ':memory:', secret: 'test-secret-'.padEnd(64, 'x'), seedDemo: false, noScheduler: true, log: () => {}, publicUrl: 'http://localhost', zoomApi: base, zoomAuth: `${base}/token` });
        seedDemo(inst.app, { password: PASS });
        await new Promise((r) => inst.server.listen(0, '127.0.0.1', r));
        S = { ...inst, base: `http://127.0.0.1:${inst.server.address().port}` };
        admin = await login(S.base, 'superadmin@tanzeem.demo');
        ev = Number(run(S.db, "INSERT INTO events (title_ar, status, starts_at, ends_at) VALUES ('ملتقى', 'published', ?, ?)", new Date().toISOString(), new Date(Date.now() + 3600_000).toISOString()).lastInsertRowid);
        const bad = await admin.post('/api/v1/integrations', { kind: 'zoom', name: 'z', config: { account_id: 'a' } });
        expect(bad.status).toBe(422);
        expect(bad.data.errors.map((e) => e.field)).toContain('ticket_type_id');
        const r = await admin.post('/api/v1/integrations', { kind: 'zoom', name: 'z', config: { account_id: 'a', client_id: 'cid', client_secret: 'csec', webhook_secret: SECRET, zoom_event_id: 'ZE1', ticket_type_id: ` ${TT} `, session_id: 'SE1', event_id: ev } });
        expect(r.status).toBe(200);
        integ = r.data.id;
        expect(r.data.config.client_secret).toBe('••••••');
        expect(r.data.config.webhook_secret).toBe('••••••');
        const t = await admin.post(`/api/v1/integrations/${integ}/test`, {});
        expect(t.data).toMatchObject({ ok: true, message: 'In person: 0' });
        const keep = Z.scope; Z.scope = 'zoom_events:read:list_tickets:admin';
        expect((await admin.post(`/api/v1/integrations/${integ}/test`, {})).data.message).toContain('missing scope');
        Z.scope = keep;
        await admin.post(`/api/v1/integrations/${integ}/test`, {});
    });
    it('يسحب كل الصفحات، يتجاهل التذاكر الأخرى، ولا يكرر ولا يستبدل زائراً موجوداً', async () => {
        run(S.db, "INSERT INTO visitors (name_ar, email) VALUES ('اسم محفوظ', 'z1@example.com')");
        Z.tickets = [ticket(1), ticket(2), ticket(3), ticket(4), ticket(9, { ticket_type_id: 'virtual' })];
        expect(await sync()).toMatchObject({ ok: true, added: 4, removed: 0 });
        expect(await sync()).toMatchObject({ added: 0, removed: 0 });
        expect(visitor(1).name_ar).toBe('اسم محفوظ');
        expect(visitor(2).name_ar).toBe('Zoom User2');
        expect(visitor(9)).toBeNull();
        expect(one(S.db, "SELECT COUNT(*) n FROM credentials WHERE subject_type = 'event' AND subject_id = ?", ev).n).toBe(4);
    });
    it('المسح يبلّغ زوم مرة واحدة على مستوى الفعالية والجلسة', async () => {
        expect((await scan(visitor(1).id)).data.ok).toBe(true);
        expect(await until(() => Z.checkins.length === 2)).toBe(true);
        expect(Z.checkins.map((c) => c.path)).toEqual(['/zoom_events/events/ZE1/attendee_action', '/zoom_events/events/ZE1/sessions/SE1/attendee_action']);
        expect(Z.checkins[0]).toMatchObject({ emails: ['z1@example.com'], action: 'check-in' });
        await admin.post('/api/v1/attendance/scan', { visitor_id: visitor(1).id, subject_type: 'event', subject_id: ev, direction: 'out' });
        await scan(visitor(1).id);
        await new Promise((r) => setTimeout(r, 80));
        expect(Z.checkins.length).toBe(2);
    });
    it('تعطّل زوم لا يمنع الدخول، ويُعاد الإرسال؛ والرفض يُسجَّل', async () => {
        Z.down = true;
        expect((await scan(visitor(2).id)).data.ok).toBe(true);
        expect(await until(() => one(S.db, "SELECT attempts FROM zoom_checkins WHERE email = 'z2@example.com'")?.attempts === 1)).toBe(true);
        Z.down = false;
        run(S.db, 'UPDATE zoom_checkins SET next_at = 0');
        await S.app.zoom.flush(integ);
        expect(one(S.db, "SELECT status FROM zoom_checkins WHERE email = 'z2@example.com'").status).toBe('done');
        Z.reject.add('z3@example.com');
        await scan(visitor(3).id);
        expect(await until(() => one(S.db, "SELECT status FROM zoom_checkins WHERE email = 'z3@example.com'")?.status === 'failed')).toBe(true);
        expect((await admin.get(`/api/v1/integrations/${integ}/zoom`)).data).toEqual({ tickets: 4, qr: 4, done: 2, pending: 0, failed: 1 });
    });
    it('إلغاء التذكرة يلغي تسجيل زوم فقط، والرد الفارغ لا يلغي أحداً', async () => {
        const all4 = Z.tickets;
        Z.tickets = [];
        expect(await sync()).toMatchObject({ removed: 0 });
        Z.tickets = all4.filter((t) => t.ticket_id !== 't4');
        expect(await sync()).toMatchObject({ removed: 1 });
        expect(reg(4).status).toBe('cancelled');
        expect((await scan(visitor(4).id)).data.ok).toBe(false);
    });
    it('Webhook: تحقق الرابط، ورفض التوقيع المزوّر والقديم، ومعالجة الإنشاء والحذف', async () => {
        const v = await client(S.base).post(`/api/public/zoom/${integ}`, { event: 'endpoint.url_validation', payload: { plainToken: 'abc123' } });
        expect(v.data).toEqual({ plainToken: 'abc123', encryptedToken: crypto.createHmac('sha256', SECRET).update('abc123').digest('hex') });
        expect((await client(S.base).post(`/api/public/zoom/${integ}`, { event: 'endpoint.url_validation', payload: { plainToken: 'v0:1:{}' } })).status).toBe(400);
        Z.tickets = [...Z.tickets, ticket(5)];
        const msg = (event, n) => ({ event, payload: { object: { event_id: 'ZE1', ticket_id: `t${n}`, email: `z${n}@example.com` } } });
        expect((await hook(msg('zoom_events.ticket_created', 5), { secret: 'x' })).status).toBe(401);
        expect((await hook(msg('zoom_events.ticket_created', 5), { ts: 1000 })).status).toBe(401);
        expect(visitor(5)).toBeNull();
        expect((await hook(msg('zoom_events.ticket_created', 5))).status).toBe(200);
        expect(await until(() => visitor(5) && reg(5)?.status === 'confirmed')).toBe(true);
        expect((await hook(msg('zoom_events.ticket_deleted', 5))).status).toBe(200);
        expect(reg(5).status).toBe('cancelled');
    });
});

describe('رمز زوم وحده يكفي', () => {
    const scanQr = async (token, extra = {}) => (await admin.post('/api/v1/attendance/scan', { token, subject_type: 'event', subject_id: ev, ...extra })).data;
    it('يُقبل من القائمة أو من التذكرة المفردة، ويبلّغ زوم، ولا يتكرر الدخول', async () => {
        Z.tickets = [...Z.tickets, ticket(20), ticket(21, { qr_code_url: qr('t21', 5) })];
        await sync();
        expect(await scanQr(qr('t20'))).toMatchObject({ ok: true, code: 'checked_in', visitor: { id: visitor(20).id } });
        expect((await scanQr(qr('t20'))).code).toBe('already_inside');
        expect(await until(() => one(S.db, "SELECT status FROM zoom_checkins WHERE email = 'z20@example.com'")?.status === 'done')).toBe(true);
        expect((await scanQr(qr('t21'))).ok).toBe(true); // اختلاف t لا يؤثر
    });
    it('من سجّل للتو يُسحب لحظة المسح، والرمز المجهول أو المزوّر يُرفض', async () => {
        Z.tickets = [...Z.tickets, ticket(22)];
        expect((await scanQr(qr('t22'))).ok).toBe(true);
        expect((await scanQr(qr('nope'))).code).toBe('invalid_qr');
        expect((await scanQr('https://evil.example/zoom.us/qr?ein=Ak-t22~x_Y')).code).toBe('invalid_qr');
    });
    it('التذكرة الملغاة والمحظور يُرفضان، والرمز في حزمة دون اتصال', async () => {
        const { offlineFingerprint } = await import('../server/security.js');
        const pack = async () => (await admin.get(`/api/v1/attendance/offline-pack?subject_type=event&subject_id=${ev}`)).data.entries;
        expect((await pack()).find((e) => e.f === offlineFingerprint(qr('t22')))?.v).toBe(visitor(22).id);
        run(S.db, 'UPDATE visitors SET blocked = 1 WHERE id = ?', visitor(21).id);
        expect((await scanQr(qr('t21'), { direction: 'out' })).code).toBe('blocked');
        Z.tickets = Z.tickets.filter((t) => t.ticket_id !== 't22');
        await sync();
        expect((await scanQr(qr('t22'))).ok).toBe(false);
        expect((await pack()).some((e) => e.f === offlineFingerprint(qr('t22')))).toBe(false);
    });
});

describe('ترحيل القاعدة', () => {
    it('قاعدة قديمة تقبل النوع zoom مع بقاء التكاملات وسجلاتها', () => {
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tz-')), 'old.sqlite');
        openDb(file).close();
        const old = new DatabaseSync(file);
        old.exec(`PRAGMA foreign_keys = OFF; DROP TABLE zoom_tickets; DROP TABLE zoom_checkins;
            CREATE TABLE tmp_i AS SELECT * FROM integrations; DROP TABLE integrations;
            CREATE TABLE integrations (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK (kind IN ('smtp','sms','ldap','oidc','calendar','webhook','ai')), name TEXT NOT NULL, config_enc TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'unknown', last_sync TEXT, last_error TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
            DROP TABLE tmp_i; INSERT INTO integrations (id, kind, name) VALUES (7, 'smtp', 'mail'); INSERT INTO integration_logs (integration_id, ok, action) VALUES (7, 1, 'send');`);
        old.close();
        const db = openDb(file);
        expect(one(db, 'SELECT name FROM integrations WHERE id = 7').name).toBe('mail');
        run(db, "INSERT INTO integrations (kind, name) VALUES ('zoom', 'z')");
        expect(all(db, 'PRAGMA foreign_key_check').length).toBe(0);
        run(db, 'DELETE FROM integrations WHERE id = 7');
        expect(one(db, 'SELECT COUNT(*) n FROM integration_logs').n).toBe(0); // الربط ما زال يعمل
        db.close();
        openDb(file).close(); // التشغيل الثاني لا يعيد الترحيل
    });
});
