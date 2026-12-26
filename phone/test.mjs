// Loopback only. Run from the game directory with the external SDK checkout.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const sdk = process.argv[2];
const { withControllerTest, waitFor } = await import(pathToFileURL(resolve(sdk, 'testing/index.mjs')));
const server = spawn(process.execPath, ['phone/serve.mjs', sdk], { stdio: ['ignore', 'pipe', 'inherit'] });
try {
    await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw Error('Launcher exited'); })]);
    await withControllerTest({}, async driver => {
        const game = await driver.openPage('http://127.0.0.1:49510/');
        const read = expression => game.evaluate(expression);
        const check = expression => game.waitFor(expression, { message: expression });
        await check('pairing.open && globalTimer > 0');
        const frame = await read('globalTimer');
        await read('connectPhone.click()');
        await check('!invite.hidden');
        const url = await read("invite.querySelector('a').href");
        assert.equal(new URL(url).origin, 'http://127.0.0.1:49511');
        const phone = await driver.openPhone(url, { askName: true, orientation: 'landscape' });
        const label = text => waitFor(async () => (await phone.controls()).some(k => k.label === text), { message: text });
        await waitFor(() => phone.evaluate("document.getElementById('name-prompt').open"));
        await phone.evaluate("document.getElementById('name-skip').click()");
        const seat = await phone.ready();
        await label('Start');
        assert.equal(await read('globalTimer'), frame);
        await phone.tap('start');
        await label('Jump');
        await phone.press('KeyD');
        await check('player.x > 110');
        await phone.press('KeyW');
        await check('phonePad.held.KeyD && phonePad.held.KeyW && player.y < 510');
        await phone.release('KeyW');
        await label('Double jump');
        await phone.tap('KeyW');
        await check('player.djump > 0 && phonePad.held.KeyD');
        await phone.disconnect();
        await check('!inputKeys().KeyD && phoneButton.textContent.includes("Reconnect")');
        await phone.release();
        assert.equal((await phone.reconnect()).playerId, seat.playerId);
        await check('phoneButton.textContent.includes("Paired") && !inputKeys().KeyD');
        await phone.tap('KeyF');
        await check('player.isSlashing');

        // Use the existing level loader and place a blue pickup at the hero's centre.
        const level = n => read('startLevel(' + n + ', true)');
        const power = () => read('powerUp = {x:player.x + player.width/2, y:player.y + player.height/2, radius:10}');
        await level(4);
        await power();
        await label('Ground pound');
        await phone.tap('KeyS');
        await check('player.groundPoundCooldown > 0');
        await level(5);
        await power();
        await label('Grapple');
        await phone.press('KeyR');
        await check('!!grapplingRope');
        // A held grapple must not restart the next game.
        await read('(playerLives = 1, player.health = 0)');
        await label('Restart');
        assert.equal(await read('gameOver'), true);
        await phone.release();
        await phone.tap('restart');
        await check('currentLevel === 1 && !gameOver && playerLives === 2');
        await label('Leisure');
        await phone.tap('leisure');
        await label('Resume');
        await phone.tap('resume');
        await check('!player.leisure');
        await level(6);
        await power();
        await label('Grenade');
        await phone.tap('KeyG');
        await check('player.grenadeCooldown > 0');
        await read('Object.assign(player, {x:390, y:490-player.height, vy:0}) && true');
        await label('Arrow');
        await phone.tap('KeyF');
        await check('player.arrowCooldown > 0');
        await level(8);
        await label('Shell');
        await check("bossBattleState === 'attacking'");
        await phone.tap(({ rain: 'KeyQ', thunder: 'KeyQ', fire: 'KeyW', snakes: 'KeyE' })[await read('currentBossAttack')]);
        await check('successfulRounds === 1');
        await level(9);
        await label('Thunder');
        await phone.tap('KeyG');
        await check('powerCd.thunder > 0 && devil.health < 700 && !Replay3D.available()');
        await phone.tap('KeyH');
        await check('snakes.length > 0');
        await phone.tap('ShiftLeft');
        await check('rainT > 0');
        await phone.press('KeyD');
        await check('phonePad.held.KeyD');
        await phone.evaluate("document.getElementById('game-origin-leave').click()");
        await check("phoneButton.textContent === 'P1 phone' && !inputKeys().KeyD");
        await waitFor(async () => !(await fetch(new URL(url).origin + '/join').catch(() => null)),
            { message: 'Controller server still listening after leave' });
        assert.deepEqual(game.errors(), []);
        assert.deepEqual(phone.errors(), []);
        console.log('P1 browser checks passed');
    });
} finally {
    server.kill();
}
