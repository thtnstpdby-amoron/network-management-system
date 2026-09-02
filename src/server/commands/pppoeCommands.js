const { sendCommand, sendCommandThenRefresh, appendOptionalFields } = require('../../utils/wsCommand.js');
const { getConnectedRouter } = require('./shared.js');
const { COMMAND_REFRESH_DELAY_MS } = require('../../config/constants.js');

const REFRESH_PPPOE_LIST = ['/ppp/secret/print', '.tag=pppoe'];

function handleGetPppoe(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    sendCommand(conn, REFRESH_PPPOE_LIST);
}

function handleGetPppProfiles(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    sendCommand(conn, ['/ppp/profile/print', '.tag=ppp-profiles']);
}

function handleGetPppActive(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    sendCommand(conn, ['/ppp/active/print', '.tag=ppp-active']);
}

function handleAddPppoe(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    const command = appendOptionalFields(
        ['/ppp/secret/add', `=name=${cmd.name}`, `=password=${cmd.password}`, `=service=${cmd.service || 'pppoe'}`],
        cmd,
        [{ source: 'profile' }, { source: 'comment' }, { source: 'remote-address' }]
    );
    sendCommandThenRefresh(conn, command, REFRESH_PPPOE_LIST, COMMAND_REFRESH_DELAY_MS);
}

function handleEditPppoe(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    const command = appendOptionalFields(
        ['/ppp/secret/set', `=.id=${cmd.id}`],
        cmd,
        [
            { source: 'name' },
            { source: 'password' },
            { source: 'service' },
            { source: 'profile' },
            { source: 'comment' },
            { source: 'remote-address' }
        ]
    );
    sendCommandThenRefresh(conn, command, REFRESH_PPPOE_LIST, COMMAND_REFRESH_DELAY_MS);
}

function handlePppoeAction(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    const actionCmd = cmd.action.split('-')[0];
    sendCommandThenRefresh(conn, [`/ppp/secret/${actionCmd}`, `=.id=${cmd.id}`], REFRESH_PPPOE_LIST, COMMAND_REFRESH_DELAY_MS);
}

function handleKickPppActive(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    sendCommandThenRefresh(conn, ['/ppp/active/remove', `=.id=${cmd.id}`], ['/ppp/active/print', '.tag=ppp-active'], COMMAND_REFRESH_DELAY_MS);
}

module.exports = {
    'get-pppoe': handleGetPppoe,
    'get-ppp-profiles': handleGetPppProfiles,
    'get-ppp-active': handleGetPppActive,
    'add-pppoe': handleAddPppoe,
    'edit-pppoe': handleEditPppoe,
    'remove-pppoe': handlePppoeAction,
    'enable-pppoe': handlePppoeAction,
    'disable-pppoe': handlePppoeAction,
    'kick-pppoe': handleKickPppActive
};