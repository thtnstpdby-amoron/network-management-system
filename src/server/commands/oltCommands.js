const oltStore = require('../../olt/oltStore.js');
const topologyService = require('../../services/topologyService.js');
const { sendToClient } = require('../broadcast.js');

async function handleAddOlt(cmd, ctx) {
    const newOlt = await oltStore.addOlt(cmd.data);
    ctx.connectToOlt(newOlt);
}

function handleDeleteOlt(cmd, ctx) {
    oltStore.deleteOlt(cmd.id);
    ctx.disconnectOlt(cmd.id);

    topologyService.deleteTopologyForOlt(cmd.id);
}

async function handleEditOlt(cmd, ctx) {
    const updated = await oltStore.updateOlt(cmd.id, cmd.data);
    if (!updated) return;

    ctx.disconnectOlt(cmd.id);
    ctx.connectToOlt(updated);
}

function handleGetOltCredentials(cmd, ctx) {
    const olt = oltStore.findOlt(cmd.id);
    if (!olt) return;

    sendToClient(ctx.ws, {
        type: 'olt-credentials',
        id: cmd.id,
        data: {
            id: olt.id,
            name: olt.name,
            ip: olt.ip,
            port: olt.port,
            snmpVersion: olt.snmpVersion,
            community: olt.community,
            area: olt.area ?? null,
            vendorProfile: olt.vendorProfile ?? null,
        },
    });
}

function handleConnectOlt(cmd, ctx) {
    const target = oltStore.findOlt(cmd.id);
    if (target) ctx.connectToOlt(target);
}

function handleDisconnectOlt(cmd, ctx) {
    ctx.disconnectOlt(cmd.id);
}

async function handleGetOltDetail(cmd, ctx) {
    const olt = oltStore.findOlt(cmd.id);
    if (!olt) return;

    const conn = ctx.activeOltConnections[cmd.id];
    const rawOnus = conn ? conn.onus : [];

    const onus = await topologyService.attachTopologyToOnus(cmd.id, rawOnus);

    sendToClient(ctx.ws, {
        type: 'olt-detail',
        id: cmd.id,
        data: {
            onus
        }
    });
}

module.exports = {
    'add-olt': handleAddOlt,
    'delete-olt': handleDeleteOlt,
    'edit-olt': handleEditOlt,
    'get-olt-credentials': handleGetOltCredentials,
    'connect-olt': handleConnectOlt,
    'disconnect-olt': handleDisconnectOlt,
    'get-olt-detail': handleGetOltDetail
};
