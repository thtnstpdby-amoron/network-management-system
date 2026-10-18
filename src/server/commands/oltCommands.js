const oltStore = require('../../olt/oltStore.js');
const topologyService = require('../../services/topologyService.js');
const oltSsh = require('../../olt/ssh/oltSshManager.js');
const { sendToClient } = require('../broadcast.js');

async function handleAddOlt(cmd, ctx) {
    const data = { ...cmd.data };
    for (const key of ['sshUsername', 'sshPassword', 'enablePassword', 'sshPort']) {
        if (data[key] === '' || data[key] === null || data[key] === undefined) delete data[key];
    }

    const newOlt = await oltStore.addOlt(data);
    ctx.connectToOlt(newOlt);
}

function handleDeleteOlt(cmd, ctx) {
    oltStore.deleteOlt(cmd.id);
    ctx.disconnectOlt(cmd.id);
    oltSsh.closeOlt(cmd.id);

    topologyService.deleteTopologyForOlt(cmd.id);
}

async function handleEditOlt(cmd, ctx) {
    // Blank secret fields mean "keep the stored value".
    const data = { ...cmd.data };
    for (const key of ['sshUsername', 'sshPassword', 'enablePassword', 'sshPort']) {
        if (data[key] === '' || data[key] === null || data[key] === undefined) delete data[key];
    }

    const updated = await oltStore.updateOlt(cmd.id, data);
    if (!updated) return;

    oltSsh.closeOlt(cmd.id);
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
            sshUsername: olt.sshUsername ?? null,
            sshPort: olt.sshPort ?? null,
            // Secrets are never sent back to the browser, only whether they exist.
            hasSshPassword: !!olt.sshPassword,
            hasEnablePassword: !!olt.enablePassword,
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
