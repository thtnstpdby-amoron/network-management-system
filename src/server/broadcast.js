const WebSocket = require('ws');

function broadcastToAll(wss, payload) {
    const message = JSON.stringify(payload);
    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) client.send(message);
    });
}

function broadcastToAllClients(wss, payload) {
    wss.clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify(payload));
        }
    });
}

function sendToClient(ws, payload) {
    ws.send(JSON.stringify(payload));
}

module.exports = { broadcastToAll, broadcastToAllClients, sendToClient };
