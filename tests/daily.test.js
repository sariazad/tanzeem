// حيّاك — اختبارات خيار «دخول جديد كل يوم».
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startServer, login, one, run } from './helpers.js';
import { dayStart } from '../shared/day.js';

let S, admin, ev, vid;
const HOUR = 3600_000;
beforeAll(async () => {
    S = await startServer();
    admin = await login(S.base, 'superadmin@tanzeem.demo');
    ev = Number(run(S.db, "INSERT INTO events (title_ar, status, starts_at, ends_at) VALUES ('أيام', 'running', ?, ?)", new Date(Date.now() - 48 * HOUR).toISOString(), new Date(Date.now() + 48 * HOUR).toISOString()).lastInsertRowid);
    vid = Number(run(S.db, "INSERT INTO visitors (name_ar) VALUES ('زائر')").lastInsertRowid);
    run(S.db, "INSERT INTO registrations (event_id, visitor_id, source) VALUES (?, ?, 'import')", ev, vid);
});
afterAll(() => S.close());
const scan = async (direction = 'in') => (await admin.post('/api/v1/attendance/scan', { visitor_id: vid, subject_id: ev, direction })).data;
const yesterday = () => run(S.db, 'UPDATE presence SET last_at = ? WHERE subject_id = ? AND visitor_id = ?', new Date(Date.parse(dayStart()) - HOUR).toISOString(), ev, vid);
const setDaily = (v) => admin.put(`/api/v1/events/${ev}`, { daily_reset: v });

describe('طباعة البطاقة مرة واحدة', () => {
    const print = async (auto) => (await admin.post('/api/v1/print', { visitor_id: vid, subject_id: ev, auto })).data;
    it('التلقائي يتكرر افتراضياً، ويتوقف عند التفعيل، واليدوي متاح، والفاشلة لا تُحسب', async () => {
        expect((await print(true)).svg).toContain('<svg');
        expect((await print(true)).svg).toContain('<svg');
        expect((await admin.put(`/api/v1/events/${ev}`, { print_once: true })).status).toBe(200);
        expect(await print(true)).toEqual({ skipped: true });
        expect((await print(false)).svg).toContain('<svg');
        run(S.db, "UPDATE print_jobs SET status = 'failed' WHERE subject_id = ? AND visitor_id = ?", ev, vid);
        expect((await print(true)).svg).toContain('<svg');
        expect(await print(true)).toEqual({ skipped: true });
    });
});

describe('دخول جديد كل يوم', () => {
    it('اليوم يبدأ 4 فجراً بتوقيت الرياض', () => {
        expect(dayStart('2027-01-18T00:59:00Z')).toBe('2027-01-17T01:00:00.000Z');
        expect(dayStart('2027-01-18T01:00:00Z')).toBe('2027-01-18T01:00:00.000Z');
    });
    it('معطّل افتراضياً: من لم يُمسح خروجه أمس يُرفض', async () => {
        expect((await scan()).ok).toBe(true);
        yesterday();
        S.app.attendance.resetDaily();
        expect((await scan()).code).toBe('already_inside');
    });
    it('مفعّل: دخول جديد في اليوم التالي، ومنع التكرار في اليوم نفسه، والسجل محفوظ', async () => {
        expect((await setDaily(true)).status).toBe(200);
        expect((await scan('auto')).direction).toBe('in');
        expect((await scan()).code).toBe('already_inside');
        expect(one(S.db, 'SELECT COUNT(*) n FROM attendance_logs WHERE subject_id = ? AND visitor_id = ?', ev, vid).n).toBe(2);
    });
    it('العدد يُصفَّر تلقائياً دون مسح، ولا يمس الفعاليات الأخرى', async () => {
        yesterday();
        const others = one(S.db, 'SELECT COUNT(*) n FROM presence WHERE inside = 1 AND subject_id != ?', ev).n;
        expect(S.app.attendance.resetDaily()).toBe(1);
        expect(S.app.attendance.occupancy('event', ev)).toBe(0);
        expect(one(S.db, 'SELECT COUNT(*) n FROM presence WHERE inside = 1 AND subject_id != ?', ev).n).toBe(others);
        expect((await admin.get(`/api/v1/attendance/offline-pack?subject_id=${ev}`)).data.daily).toBe(true);
    });
});
