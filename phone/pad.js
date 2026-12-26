// Loaded only by serve.mjs, after the v6 game script.
(() => {
    const $ = id => document.getElementById(id);
    const menu = $('pairing'), open = $('phoneButton'), connect = $('connectPhone');
    const cancel = $('cancelPhone'), play = $('playHere'), invite = $('invite');
    const qr = invite.querySelector('img'), link = invite.querySelector('a');
    if (HASH.has('bot')) { menu.remove(); open.remove(); return; }
    gameContainer.append(open, menu);

    let room, seat, online, attempt = 0, surface, lastView, phase;
    const pad = { waiting: true, held: {}, taps: {}, sync };
    phonePad = pad;
    function release() { pad.held = {}; pad.taps = {}; }
    function status(title, info, action = '') {
        $('pairTitle').textContent = title;
        $('pairInfo').textContent = info;
        open.textContent = seat ? (online ? 'P1 phone • Paired' : 'P1 phone • Reconnect') : 'P1 phone';
        invite.hidden = true;
        connect.hidden = !action;
        connect.textContent = action;
        cancel.hidden = !!action;
        cancel.textContent = seat ? 'Disconnect' : 'Cancel';
        play.hidden = !action && !seat;
        play.textContent = pad.waiting ? (seat ? 'Start here' : 'Play here') : 'Back to game';
    }
    function stop() {
        attempt++;
        const previous = room;
        room = seat = lastView = phase = null;
        online = false;
        release();
        previous?.close();
        qr.removeAttribute('src');
        link.removeAttribute('href');
        status('HTML Stick Fighter', 'Play here or use your phone. Pairing opens a local Controller+ server for one phone on trusted Wi-Fi. No public relay.', 'Pair phone');
    }
    function failure() {
        stop();
        status('Pairing unavailable', 'Check the launcher, Wi-Fi address and port. You can keep playing here.', 'Retry');
    }
    function start() {
        pad.waiting = false;
        menu.close();
        open.blur();
        play.textContent = 'Back to game';
        if (online) $('pairInfo').textContent = 'Keyboard and touch still work.';
    }
    function paired() {
        status('Phone paired', 'P1 is ready. Tap Start on your phone.');
        if (!pad.waiting) start();
    }

    async function pair() {
        const ticket = ++attempt;
        status('Connecting…', 'Opening the local controller on this computer.');
        try {
            initAudio();
            Replay3D.load();
            const sdk = await import('/sdk/src/relay-host.mjs');
            surface = await import('/sdk/src/surface.mjs');
            if (ticket !== attempt) return;
            const response = await fetch('/room', { method: 'POST', signal: AbortSignal.timeout(8000) });
            if (!response.ok) throw Error();
            const local = new sdk.RelayRoom(await response.json(), WebSocket, { peer: false, localControllers: false });
            try { await local.session.connect(); }
            catch (error) { local.close(); throw error; }
            if (ticket !== attempt) { local.close(); return; }
            room = local;
            qr.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(room.qrSVG);
            link.href = room.joinURL;
            function scan() {
                status('Scan to play', 'On the same Wi-Fi, scan this code with your camera. Open in your browser and tap Play or Skip.');
                invite.hidden = false;
            }
            function roster() {
                if (room !== local) return;
                const player = local.players.values().next().value;
                if (!player) { scan(); return; }
                if (seat === player.id && online === player.connected) return;
                seat = player.id;
                online = player.connected;
                release();
                lastView = null;
                if (online) { paired(); sync(); }
                else status('Phone interrupted', 'Return to the same browser tab within five minutes to resume P1. Local controls still work.');
            }
            room.on('leave', () => { if (room === local) release(); });
            room.on('removed', () => { if (room === local) stop(); });
            room.session.on('disconnected', () => {
                if (room !== local) return;
                online = false;
                release();
                status('Reconnecting…', 'Waiting for the local server. Cancel to pair again.');
            });
            // A host reconnect may restore the roster without a new join.
            room.session.on('state', roster);
            room.on('error', e => {
                if (room === local && ['room_expired', 'unauthorized', 'invalid_view'].includes(e.code)) failure();
            });
            room.on('input', e => {
                if (room === local && online && e.playerId === seat) input(e.input.buttons, e.recovered);
            });
            room.on('event', e => {
                if (room !== local || e.playerId !== seat) return;
                if (e.event === 'controller-leave') { local.remove(seat); return; }
                if (!online || document.hidden || phase !== mode()) return;
                if (e.event === 'start' && pad.waiting) start();
                if (e.event === 'restart' && gameOver) pad.taps.restart = true;
                if (e.event === 'skip' && Replay3D.blocking()) Replay3D.skip();
                if (e.event === 'leisure' && phase === 'Fight' && canStartLeisure()) pad.taps.KeyL = true;
                if (e.event === 'resume' && phase === 'Leisure') pad.taps.KeyL = true;
            });
            roster();
        } catch { if (ticket === attempt) failure(); }
    }

    // The indices belong to this surface. Only keys in its current layout can reach P1.
    const active = new Map();
    function input(buttons, recovered) {
        if (mode() !== phase || currentLevel !== pad.level || document.hidden) return;
        const held = {};
        for (const [i, code] of active) {
            if (buttons[i] > 0.5) {
                held[code] = true;
                if (!pad.held[code] && !recovered) pad.taps[code] = true;
            }
        }
        pad.held = held;
    }
    function mode() {
        if (pad.waiting) return 'Ready';
        if (Replay3D.blocking()) return 'Replay';
        if (gameOver) return gameWon ? 'Victory' : 'Game over';
        if (levelTransitioning || levelEnding || isPlayerBeingEaten || godModeVictoryActive) return 'Next level';
        if (player.leisure) return 'Leisure';
        if (player.pinnedBy) return 'Pinned';
        if (currentLevel === 8) return 'God Mode';
        if (currentLevel === 9 && devil?.state === 'intro') return 'Soul Duel';
        return 'Fight';
    }

    function sync() {
        if (!online) return;
        const next = mode(), n = currentLevel, power = player.isPoweredUp;
        const tree = power && n === 6 && isOnTree(player);
        const jump = !player.onGround && player.airJumps > 0;
        const counter = n === 8 && bossBattleState === 'attacking';
        const signature = [next, n, power, tree, jump, counter].join('/');
        if (signature === lastView) return;
        // A new mode cancels all contacts. Keep the same surface ID for in-fight label changes.
        if (next !== phase || n !== pad.level) release();
        pad.level = n;
        phase = next;
        lastView = signature;
        const { column, row, keys, lcd } = surface;
        const teal = '#5eead4', gold = '#fbbf24', red = '#ce3650', blue = '#93c5fd';
        active.clear();
        function key(button, code, label, color = blue) {
            active.set(button, code);
            return { id: code, button, label, color };
        }
        const action = (event, label) => ({ id: event, event, label, color: teal });
        const tray = list => keys(list, { columns: list.length, shape: 'paddle' });
        let text = phase, controls;
        if (pad.waiting) controls = tray([action('start', 'Start')]);
        else if (phase === 'Replay') controls = tray([action('skip', 'Skip camera')]);
        else if (gameOver) controls = tray([action('restart', 'Restart')]);
        else if (phase === 'Leisure') controls = tray([action('resume', 'Resume')]);
        else if (phase === 'Pinned') {
            text = 'Tap to break free';
            controls = tray([key(2, 'KeyW', 'Struggle', gold), key(3, 'KeyF', 'Struggle', red)]);
        } else if (phase === 'God Mode') {
            text = counter ? 'Counter now' : 'God Mode';
            controls = tray([key(9, 'KeyQ', 'Shell', gold), key(10, 'KeyW', 'Rain'), key(11, 'KeyE', 'Mongoose', red)]);
        } else if (phase === 'Fight') {
            const duel = n === 9, shots = power && (n === 3 || n === 4);
            text = duel ? 'Soul Duel' : power ? 'Powered up' : n === 7 ? 'The path' : 'Dual swords';
            const extras = [];
            if (n <= 7) extras.push(action('leisure', 'Leisure'));
            if (power && n === 4) extras.push(key(7, 'KeyS', 'Ground pound', gold));
            if (power && n === 5) extras.push(key(8, 'KeyR', 'Grapple', gold));
            const left = tray([key(0, 'KeyA', 'Left'), key(1, 'KeyD', 'Right')]);
            const moves = [key(4, 'KeyG', duel ? 'Thunder' : n === 6 && power ? 'Grenade' : 'Spin', gold),
                key(5, 'KeyH', duel ? 'Snakes' : 'Dash', teal), key(6, 'ShiftLeft', duel ? 'Rain' : 'Flip')];
            controls = row([
                extras.length ? column([tray(extras), left]) : left,
                column([tray(moves), tray([key(2, 'KeyW', jump ? 'Double jump' : 'Jump', teal),
                    key(3, 'KeyF', tree ? 'Arrow' : shots ? 'Slash + shots' : 'Slash', red)])], { weight: 1.5 })
            ]);
        }
        const display = lcd({ title: 'HTML Stick Fighter', text: 'P1 PHONE / L' + n + ' / ' + text, size: 105 });
        const view = surface.surface({ id: 'stick/' + n + '/' + phase, root: column(controls ? [display, controls] : [display]) });
        try { room.view(seat, { ...view, playerLabel: 'P1 PHONE', playerColor: teal }); }
        catch { failure(); }
    }

    open.onclick = () => menu.showModal();
    open.onkeydown = e => { if (e.code === 'Space' || e.code === 'Enter') e.stopPropagation(); };
    menu.onkeydown = e => e.stopPropagation();
    connect.onclick = pair;
    play.onclick = () => { initAudio(); Replay3D.load(); start(); };
    cancel.onclick = () => { stop(); if (!pad.waiting) menu.close(); };
    menu.oncancel = e => { e.preventDefault(); if (!seat) stop(); start(); };
    document.addEventListener('visibilitychange', release);
    window.addEventListener('pagehide', stop);
    stop();
    menu.showModal();
})();
