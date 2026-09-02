function getConnectedRouter(cmd, ctx) {
    const conn = ctx.activeConnections[cmd.routerId];
    return conn && conn.status === 'connected' ? conn : null;
}

module.exports = { getConnectedRouter };
