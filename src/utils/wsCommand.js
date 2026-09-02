const parser = require('./parser.js');

function sendCommand(conn, words) {
    conn.socket.write(parser.buildCommandPayload(words));
}

function sendCommandThenRefresh(conn, words, refreshWords, delayMs) {
    sendCommand(conn, words);
    setTimeout(() => sendCommand(conn, refreshWords), delayMs);
}

function appendOptionalFields(command, cmd, fields) {
    for (const field of fields) {
        const key = field.key || field.source;
        const value = cmd[field.source];
        const isPresent = field.allowEmpty ? value !== undefined : Boolean(value);
        if (isPresent) command.push(`=${key}=${value}`);
    }
    return command;
}

module.exports = { sendCommand, sendCommandThenRefresh, appendOptionalFields };
