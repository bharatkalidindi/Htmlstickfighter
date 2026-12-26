// Optional in-memory build. Only the controller port is reachable from the Wi-Fi network.
import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , directory, address = '127.0.0.1', three] = process.argv;
if (!directory || !isIPv4(address) || !/^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))
    throw Error('Usage: node phone/serve.mjs SDK_DIRECTORY [private IPv4 address] [three.min.js r128]');
const sdk = path => pathToFileURL(resolve(directory, path));
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
if (JSON.parse(await readFile(sdk('package.json'))).version !== '0.40.5') throw Error('Use Controller+ SDK v0.40.5');
const license = await readFile(sdk('LICENSE.md')), gameLicense = await read('../LICENSE');
const library = three && await readFile(three);
const { ControllerHost, serveControllerAssets } = await import(sdk('adapters/node-host.mjs'));
const panel = await read('panel.html') + '<script>' + await read('pad.js') + '</script>';
const game = (await read('../stickswordgame_v6.html'))
    .replace('https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js', '/three.min.js')
    .replace('</body>', () => panel + '</body>');
const desktop = 'http://127.0.0.1:49510', origin = 'http://' + address + ':49511';

function send(res, type, body) {
    res.writeHead(200, { 'Content-Type': type });
    res.end(body);
}

async function assets(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; connect-src 'self' ws://" + address + ':49511');
    if (req.url === '/sdk/LICENSE.md') return send(res, 'text/plain', license);
    // No install identifier or usage reports in this local build.
    if (req.url === '/sdk/web/telemetry.mjs') return send(res, 'text/javascript', 'export function track() {}');
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(404).end();
}

// A second tab must not take over an existing game. listen() fails if the port is in use.
async function openRoom() {
    const server = createServer(assets);
    await new Promise((ok, fail) => server.once('error', fail).listen(49511, address, ok));
    const host = new ControllerHost({ server, origin, allowedOrigins: [desktop], maxPlayers: 1,
        game: { id: 'stick-fighter', name: 'HTML Stick Fighter', controls: {} } });
    function close() {
        clearInterval(reaper);
        server.close();
        server.closeAllConnections();   // Include HTTP requests still loading the controller.
        host.close();
    }
    // Allow the game socket to reconnect, but also clean up a crashed tab or cancelled fetch.
    let idle = 0;
    const reaper = setInterval(() => {
        if (host.hosts.size) idle = 0;
        else if (++idle >= 15) close();
    }, 1000);
    host.on('command', ({ command }) => { if (command === 'end') close(); });
    host.setDefaultView({ kind: 'waiting', title: 'HTML Stick Fighter', text: 'Connecting P1' });
    return { ...host.credentials(), qrSVG: await host.qrSVG() };
}

createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    if (req.headers.host !== '127.0.0.1:49510') return res.writeHead(403).end();
    res.setHeader('Content-Security-Policy', "connect-src 'self' ws://" + address + ':49511');
    if (req.url === '/LICENSE') return send(res, 'text/plain', gameLicense);
    if (req.url === '/') return send(res, 'text/html; charset=utf-8', game);
    if (req.url === '/three.min.js') return send(res, 'text/javascript', library || '');
    if (req.url === '/room') {
        if (req.method !== 'POST' || req.headers.origin !== desktop) return res.writeHead(403).end();
        try { send(res, 'application/json', JSON.stringify(await openRoom())); }
        catch { res.writeHead(503).end(); }
        return;
    }
    if (req.url.startsWith('/sdk/src/') || req.url === '/sdk/LICENSE.md') return assets(req, res);
    res.writeHead(404).end();
}).listen(49510, '127.0.0.1', () => console.log('Open ' + desktop));
