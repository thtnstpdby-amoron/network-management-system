const tsdLogger = require('../../services/tsdLogger.js');
const { sendToClient } = require('../broadcast.js');

async function handleGetInterfaceHistory(cmd, ctx) {
    try {
        const historyData = await tsdLogger.queryHistory(cmd.routerId, cmd.interface, cmd.window);

        sendToClient(ctx.ws, {
            type: 'interface-history',
            routerId: cmd.routerId,
            interface: cmd.interface,
            window: cmd.window,
            data: historyData
        });
    } catch (error) {
        console.error('[WS] Error fetching interface history:', error);

        sendToClient(ctx.ws, {
            type: 'interface-history',
            routerId: cmd.routerId,
            interface: cmd.interface,
            window: cmd.window,
            data: []
        });
    }
}

module.exports = {
    'get-interface-history': handleGetInterfaceHistory
};