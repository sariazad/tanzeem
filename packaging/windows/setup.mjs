// تنظيم — إعداد Windows بعد نسخ الملفات (يشغّله المثبّت بـ node.exe المرفق، بلا إنترنت):
//   الإعدادات (tanzeem.env) ← الجدار الناري ← خدمة Windows (WinSW) ← انتظار التشغيل
//   ← حساب المدير ← مهمة النسخ الاحتياطي اليومية ← ملخص التثبيت.
// الاستخدام:
//   node setup.mjs install --app "C:\Program Files\Tanzeem" --data "C:\ProgramData\Tanzeem" --port 443 --public-url https://tanzeem.ksu.edu.sa --admin a@ksu.edu.sa --pfx f.pfx --pfx-pass x
//   node setup.mjs uninstall --app "C:\Program Files\Tanzeem"
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const [cmd, ...rest] = process.argv.slice(2);
const opt = {};
for (let i = 0; i < rest.length; i++) {
    const k = rest[i].replace(/^--/, '');
    if (rest[i + 1] === undefined || rest[i + 1].startsWith('--')) opt[k] = true;
    else opt[k] = rest[++i];
}
const str = (v) => (v && v !== true ? String(v) : '');
const APP = path.resolve(opt.app || path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..'));
const NODE = path.join(APP, 'node', 'node.exe');
const SVC = path.join(APP, 'tanzeem-service.exe');
const CLI = path.join(APP, 'app', 'server', 'cli.js');
const say = (m) => console.log(`[tanzeem] ${m}`);
const sh = (file, args, o = {}) => spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: o.timeout || 120_000, env: o.env || process.env });

function readEnv(file) {
    const out = {};
    if (!fs.existsSync(file)) return out;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
        if (m) out[m[1]] = m[2];
    }
    return out;
}
function writeEnv(file, env) {
    const lines = ['# Tanzeem server settings (written by the installer). Edit, then run: tanzeem restart', ...Object.entries(env).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${v}`)];
    fs.writeFileSync(file, `${lines.join('\r\n')}\r\n`);
}
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function health(port, tls, ms = 120_000) {
    const t0 = Date.now();
    return new Promise((resolve) => {
        const tryOnce = () => {
            const mod = tls ? https : http;
            const req = mod.get({ host: '127.0.0.1', port, path: '/healthz', rejectUnauthorized: false, timeout: 3000 }, (res) => { res.resume(); if (res.statusCode === 200) resolve(true); else retry(); });
            req.on('error', retry);
            req.on('timeout', () => req.destroy());
        };
        const retry = () => (Date.now() - t0 > ms ? resolve(false) : setTimeout(tryOnce, 1500));
        tryOnce();
    });
}

const service = (action) => (fs.existsSync(SVC) ? sh(SVC, [action], { timeout: 90_000 }) : { status: 1 });
const serviceExists = () => sh('sc.exe', ['query', 'tanzeem']).status === 0;

async function install() {
    const dataDir = path.resolve(str(opt.data) || 'C:\\ProgramData\\Tanzeem');
    for (const d of ['data', 'logs', 'backups']) fs.mkdirSync(path.join(dataDir, d), { recursive: true });
    const envFile = path.join(dataDir, 'tanzeem.env');
    const prev = readEnv(envFile);
    const upgrade = Object.keys(prev).length > 0;
    const pfx = str(opt.pfx);
    const tls = pfx ? true : upgrade ? !!(prev.TLS_PFX || prev.TLS_CERT) : false;
    const port = Number(str(opt.port) || prev.PORT || (tls ? 443 : 80));
    const host = os.hostname().toLowerCase();
    const env = {
        NODE_ENV: 'production',
        // يوقّع رموز QR ويشتق مفاتيح التشفير: يُنشأ مرة واحدة ولا يتغير أبداً عند الترقية
        APP_SECRET: prev.APP_SECRET || crypto.randomBytes(32).toString('hex'),
        HOST: prev.HOST || '0.0.0.0',
        PORT: String(port),
        PUBLIC_URL: (str(opt['public-url']) || prev.PUBLIC_URL || `${tls ? 'https' : 'http'}://${host}${(tls && port === 443) || (!tls && port === 80) ? '' : `:${port}`}`).replace(/\/$/, ''),
        DATA_DIR: path.join(dataDir, 'data'),
        TLS_PFX: pfx ? path.join(dataDir, 'certificate.pfx') : prev.TLS_PFX,
        TLS_PFX_PASSPHRASE: pfx ? str(opt['pfx-pass']) : prev.TLS_PFX_PASSPHRASE,
        HTTP_REDIRECT_PORT: tls && (str(opt['redirect-port']) || prev.HTTP_REDIRECT_PORT || '80') !== '0' ? String(str(opt['redirect-port']) || prev.HTTP_REDIRECT_PORT || 80) : undefined,
        TRUST_PROXY: prev.TRUST_PROXY || '0',
    };
    // ما أضافه المشرف يدوياً يبقى كما هو
    for (const [k, v] of Object.entries(prev)) if (!(k in env)) env[k] = v;

    // نسخ الشهادة لمجلد البيانات حتى لا تضيع إن حُذف الملف الأصلي
    if (pfx) {
        const dest = env.TLS_PFX;
        if (path.resolve(pfx) !== dest) fs.copyFileSync(pfx, dest);
    }
    writeEnv(envFile, env);
    // الإعدادات فيها الأسرار: للمسؤولين والنظام فقط
    sh('icacls', [envFile, '/inheritance:r', '/grant:r', '*S-1-5-18:F', '*S-1-5-32-544:F']);
    if (env.TLS_PFX) sh('icacls', [env.TLS_PFX, '/inheritance:r', '/grant:r', '*S-1-5-18:F', '*S-1-5-32-544:F']);
    say(`${upgrade ? 'upgrade' : 'install'}: config ${envFile}`);

    // الجدار الناري
    sh('netsh', ['advfirewall', 'firewall', 'delete', 'rule', 'name=Tanzeem']);
    const ports = [port, env.HTTP_REDIRECT_PORT].filter(Boolean).join(',');
    sh('netsh', ['advfirewall', 'firewall', 'add', 'rule', 'name=Tanzeem', 'dir=in', 'action=allow', 'protocol=TCP', `localport=${ports}`]);
    say(`firewall: TCP ${ports}`);

    // الخدمة (WinSW): تبدأ مع Windows وتعيد التشغيل عند أي توقف
    const xml = `<service>
  <id>tanzeem</id>
  <name>Tanzeem (تنظيم)</name>
  <description>KSU events and visitors management platform</description>
  <executable>${xmlEsc(NODE)}</executable>
  <arguments>--max-old-space-size=1024 "${xmlEsc(path.join(APP, 'app', 'server', 'index.js'))}"</arguments>
  <workingdirectory>${xmlEsc(path.join(APP, 'app'))}</workingdirectory>
  <env name="TANZEEM_CONFIG" value="${xmlEsc(envFile)}" />
  <env name="NODE_NO_WARNINGS" value="1" />
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
  <onfailure action="restart" delay="10 sec" />
  <onfailure action="restart" delay="30 sec" />
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>20 sec</stoptimeout>
  <logpath>${xmlEsc(path.join(dataDir, 'logs'))}</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>10</keepFiles></log>
</service>
`;
    fs.writeFileSync(path.join(APP, 'tanzeem-service.xml'), xml);
    if (serviceExists()) { service('stop'); service('uninstall'); }
    const inst = service('install');
    if (inst.status !== 0) throw new Error(`service install failed: ${inst.stderr || inst.stdout}`);
    service('start');
    say('service: tanzeem started');

    // أوامر مساعدة: tanzeem.cmd (admin / backup / restore / restart / status / logs) والنسخ الاحتياطي اليومي
    const logFile = path.join(dataDir, 'logs', 'tanzeem-service.out.log');
    fs.writeFileSync(path.join(APP, 'tanzeem.cmd'), [
        '@echo off', 'setlocal', `set "TANZEEM_CONFIG=${envFile}"`, 'set "NODE_NO_WARNINGS=1"',
        `if /i "%~1"=="restart" ( "${SVC}" restart & goto :eof )`,
        `if /i "%~1"=="status" ( "${SVC}" status & goto :eof )`,
        `if /i "%~1"=="logs" ( powershell -NoProfile -Command "Get-Content -Tail 100 -Wait '${logFile}'" & goto :eof )`,
        `"${NODE}" "${CLI}" %*`, '',
    ].join('\r\n'));
    fs.writeFileSync(path.join(APP, 'tanzeem-backup.cmd'), `@echo off\r\nset "TANZEEM_CONFIG=${envFile}"\r\nset "NODE_NO_WARNINGS=1"\r\n"${NODE}" "${CLI}" backup "${path.join(dataDir, 'backups')}" >> "${path.join(dataDir, 'logs', 'backup.log')}" 2>&1\r\n`);
    sh('schtasks', ['/Create', '/F', '/TN', 'Tanzeem Backup', '/SC', 'DAILY', '/ST', '02:30', '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/TR', `"${path.join(APP, 'tanzeem-backup.cmd')}"`]);
    say('backup: daily 02:30 -> backups (keep 14)');

    const ok = await health(port, tls);
    if (!ok) {
        const log = path.join(dataDir, 'logs', 'tanzeem-service.err.log');
        throw new Error(`Tanzeem did not start on port ${port}. ${fs.existsSync(log) ? fs.readFileSync(log, 'utf8').slice(-1500) : ''}`);
    }
    say(`running: ${env.PUBLIC_URL}`);
    if (env.HTTP_REDIRECT_PORT) {
        const err = path.join(dataDir, 'logs', 'tanzeem-service.out.log');
        await new Promise((r) => setTimeout(r, 1500));
        if (fs.existsSync(err) && /http redirect port \d+: EADDRINUSE/.test(fs.readFileSync(err, 'utf8').slice(-4000))) say(`WARNING: port ${env.HTTP_REDIRECT_PORT} is used by another program (often IIS), so http:// does not redirect to https://. HTTPS works normally.`);
    }

    let adminText = '';
    if (str(opt.admin)) {
        const r = sh(NODE, [CLI, 'admin', str(opt.admin)], { timeout: 60_000, env: { ...process.env, TANZEEM_CONFIG: envFile, ADMIN_GENERATE: '1', NODE_NO_WARNINGS: '1' } });
        adminText = (r.stdout || '').trim();
        if (r.status !== 0) say(`admin: ${r.stderr}`);
    }
    const lines = [
        `Tanzeem ${upgrade ? 'upgraded' : 'installed'} - ${new Date().toISOString()}`,
        `URL: ${env.PUBLIC_URL}`,
        `Data: ${dataDir}`,
        `Config: ${envFile}`,
        adminText ? `\nAdmin account:\n${adminText}` : '',
        `\nCommands: "${path.join(APP, 'tanzeem.cmd')}" admin <email> | backup <dir> | restore <file> | restart | status | logs`,
        'Keep APP_SECRET in tanzeem.env safe: without it, encrypted data and issued QR codes cannot be recovered.',
    ];
    // المثبّت يقرأ الملخص بترميز Windows (ANSI)، فنُبقيه ASCII
    const ascii = lines.join('\r\n').replace(/[\u2013\u2014]/g, '-').replace(/[^\x00-\x7f]/g, '');
    fs.writeFileSync(path.join(dataDir, 'install-summary.txt'), ascii);
    sh('icacls', [path.join(dataDir, 'install-summary.txt'), '/inheritance:r', '/grant:r', '*S-1-5-18:F', '*S-1-5-32-544:F']);
    console.log(lines.join('\n'));
}

function uninstall() {
    if (serviceExists()) { service('stop'); service('uninstall'); }
    sh('netsh', ['advfirewall', 'firewall', 'delete', 'rule', 'name=Tanzeem']);
    sh('schtasks', ['/Delete', '/F', '/TN', 'Tanzeem Backup']);
    say('service, firewall rule and backup task removed (data kept)');
}

try {
    if (cmd === 'install') await install();
    else if (cmd === 'uninstall') uninstall();
    else if (cmd === 'stop') { if (serviceExists()) service('stop'); }
    else { console.error('usage: setup.mjs install|uninstall|stop ...'); process.exit(2); }
} catch (e) {
    console.error(`[tanzeem] ERROR: ${e.message}`);
    process.exit(1);
}
