const { sendCommand, sendCommandThenRefresh, appendOptionalFields } = require('../../utils/wsCommand.js');
const { getConnectedRouter } = require('./shared.js');
const { COMMAND_REFRESH_DELAY_MS } = require('../../config/constants.js');

const REFRESH_IP_LIST = ['/ip/address/print', '.tag=ip'];

function handleGetIp(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    sendCommand(conn, REFRESH_IP_LIST);
}

function handleAddIp(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    const command = appendOptionalFields(
        ['/ip/address/add', `=address=${cmd.address}`, `=interface=${cmd.interface}`],
        cmd,
        [{ source: 'network' }, { source: 'comment' }]
    );
    sendCommandThenRefresh(conn, command, REFRESH_IP_LIST, COMMAND_REFRESH_DELAY_MS);
}

function handleEditIp(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    const command = appendOptionalFields(
        ['/ip/address/set', `=.id=${cmd.id}`],
        cmd,
        [
            { source: 'address' },
            { source: 'interface' },
            { source: 'comment', allowEmpty: true }
        ]
    );
    sendCommandThenRefresh(conn, command, REFRESH_IP_LIST, COMMAND_REFRESH_DELAY_MS);
}

function handleIpAction(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    const actionCmd = cmd.action.split('-')[0];

    if (cmd.id) {
        sendCommand(conn, [`/ip/address/${actionCmd}`, `=.id=${cmd.id}`]);
    } else if (cmd.ids && Array.isArray(cmd.ids)) {
        cmd.ids.forEach(id => sendCommand(conn, [`/ip/address/${actionCmd}`, `=.id=${id}`]));
    }

    setTimeout(() => sendCommand(conn, REFRESH_IP_LIST), COMMAND_REFRESH_DELAY_MS);
}

module.exports = {
    'get-ip': handleGetIp,
    'get-ips': handleGetIp,
    'add-ip': handleAddIp,
    'edit-ip': handleEditIp,
    'remove-ip': handleIpAction,
    'enable-ip': handleIpAction,
    'disable-ip': handleIpAction
};
