// حيّاك — تشغيل الخادم:  node server/index.js   (PORT, HOST, DATA_DIR, APP_SECRET, PUBLIC_URL في .env أو TANZEEM_CONFIG)
import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';

const app = createApp();
const scheme = config.tls ? 'https' : 'http';
app.server.listen(config.port, config.host, () => {
    console.log(JSON.stringify({ t: new Date().toISOString(), msg: `tanzeem on ${scheme}://${config.host}:${config.port}`, public: config.publicUrl }));
});

// تحويل http إلى https عند تشغيل الشهادة مباشرة (مثبّت Windows)
let redirect = null;
if (config.tls && config.httpRedirectPort) {
    const target = new URL(config.publicUrl);
    redirect = http.createServer((req, res) => {
        if (req.url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
        const host = (req.headers.host || target.host).replace(/:\d+$/, '');
        const port = config.port === 443 ? '' : `:${config.port}`;
        res.writeHead(301, { Location: `https://${host}${port}${req.url}` });
        res.end();
    });
    redirect.on('error', (e) => console.error(JSON.stringify({ t: new Date().toISOString(), level: 'warn', msg: `http redirect port ${config.httpRedirectPort}: ${e.code || e.message}` })));
    redirect.listen(config.httpRedirectPort, config.host);
}

const stop = () => {
    redirect?.close();
    app.close();
    process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
