const { sendToClient } = require('../broadcast.js');
const topologyService = require('../../services/topologyService.js');

async function handleAddRouter(cmd, ctx) {
    const newRouter = await ctx.deviceStore.addRouter(cmd.data);
    ctx.connectToRouter(newRouter);
}

async function handleDeleteRouter(cmd, ctx) {
    ctx.deviceStore.deleteRouter(cmd.id);
    ctx.disconnectRouter(cmd.id);
    await topologyService.deleteRouterLinks({ routerId: cmd.id });
}

async function handleEditRouter(cmd, ctx) {
    const updated = await ctx.deviceStore.updateRouter(cmd.id, cmd.data);
    if (!updated) return;

    ctx.disconnectRouter(cmd.id);
    ctx.connectToRouter(updated);
}

function handleGetRouterCredentials(cmd, ctx) {
    const router = ctx.deviceStore.findRouter(cmd.id);
    if (!router) return;

    sendToClient(ctx.ws, {
        type: 'router-credentials',
        id: cmd.id,
        data: {
            id: router.id,
            name: router.name,
            ip: router.ip,
            port: router.port,
            username: router.username,
            password: router.password,
            area: router.area ?? null
        }
    });
}

function handleDisconnectRouter(cmd, ctx) {
    ctx.disconnectRouter(cmd.id);
}

function handleConnectRouter(cmd, ctx) {
    const targetRouter = ctx.deviceStore.findRouter(cmd.id);
    if (targetRouter) ctx.connectToRouter(targetRouter);
}

function handleGetRouterDetail(cmd, ctx) {
    const router = ctx.deviceStore.findRouter(cmd.id);
    if (!router) return;

    const conn = ctx.activeConnections[cmd.id];

    sendToClient(ctx.ws, {
        type: 'router-detail',
        id: cmd.id,
        data: {
            interfaces: conn ? conn.interfaces : []
        }
    });
}

module.exports = {
    'add-router': handleAddRouter,
    'delete-router': handleDeleteRouter,
    'edit-router': handleEditRouter,
    'get-router-credentials': handleGetRouterCredentials,
    'disconnect-router': handleDisconnectRouter,
    'connect-router': handleConnectRouter,
    'get-router-detail': handleGetRouterDetail
};
