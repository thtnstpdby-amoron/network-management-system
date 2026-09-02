const { sendCommand } = require('../../utils/wsCommand.js');
const { getConnectedRouter } = require('./shared.js');
const deviceStore = require('../../devices/deviceStore.js');
const oltStore = require('../../olt/oltStore.js');

const { startPing, stopPing } = require('../../services/pingService.js');
const { sendToClient } = require('../broadcast.js');

function handleStartPing(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    sendCommand(conn, ['/ping', `=address=${cmd.target}`, `.tag=ping-${cmd.target}`]);
}

function handleStopPing(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    sendCommand(conn, ['/cancel', `=tag=ping-${cmd.target}`]);
}

function handleStartDevicePing(cmd, ctx) {

    const device =
        cmd.deviceType === 'router'
            ? deviceStore.findRouter(cmd.id)
            : oltStore.findOlt(cmd.id);

    if (!device) {
        return sendToClient(ctx.ws, {
            type: 'error',
            error: 'Device not found.'
        });
    }

    const key = `${ctx.session.id}:${cmd.deviceType}:${cmd.id}`;

    startPing(
        key,
        device.ip,

        (line) => {
            sendToClient(ctx.ws, {
                type: 'ping-result',
                targetIp: device.ip,
                data: {
                    status: 'output',
                    line
                }
            });
        },

        () => {
            sendToClient(ctx.ws, {
                type: 'ping-result',
                targetIp: device.ip,
                data: {
                    status: 'finished'
                }
            });
        }
    );
}

function handleStopDevicePing(cmd, ctx) {

    const key = `${ctx.session.id}:${cmd.deviceType}:${cmd.id}`;

    stopPing(key);
}

module.exports = {
    'start-ping': handleStartPing,
    'stop-ping': handleStopPing,
    'start-device-ping': handleStartDevicePing,
    'stop-device-ping': handleStopDevicePing
};
