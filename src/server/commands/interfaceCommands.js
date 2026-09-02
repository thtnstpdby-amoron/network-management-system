const { sendCommand, appendOptionalFields } = require('../../utils/wsCommand.js');
const { getConnectedRouter } = require('./shared.js');

function handleEditInterface(cmd, ctx) {
    const conn = getConnectedRouter(cmd, ctx);
    if (!conn) return;
    const command = appendOptionalFields(
        ['/interface/set', `=.id=${cmd.id}`],
        cmd,
        [
            { source: 'name' },
            { source: 'comment', allowEmpty: true }
        ]
    );
    sendCommand(conn, command);
}

module.exports = {
    'edit-interface': handleEditInterface
};
