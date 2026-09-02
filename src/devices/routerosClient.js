const net = require('net');
const tls = require('tls');
const logger = require('../utils/logger.js');
const { DEFAULT_API_PORT, SSL_API_PORT, CONNECTION_TIMEOUT_MS } = require('../config/constants.js');

function openSocket(router, { onConnect, onTimeout }) {
    const targetPort = router.port || DEFAULT_API_PORT;
    const useSSL = targetPort === SSL_API_PORT;
    const protocolLabel = useSSL ? 'TLS/SSL' : 'TCP';
    const scope = `ROUTER: ${router.name}`;

    logger.info(scope, `Attempting ${protocolLabel} connection to ${router.ip}:${targetPort}...`);

    const handleSocketConnect = () => onConnect(protocolLabel);

    const client = useSSL
        ? tls.connect(targetPort, router.ip, { rejectUnauthorized: false }, handleSocketConnect)
        : new net.Socket();

    if (!useSSL) client.connect(targetPort, router.ip, handleSocketConnect);

    client.setTimeout(CONNECTION_TIMEOUT_MS);
    client.on('timeout', () => {
        logger.error(scope, 'Connection TIMEOUT. Router is unreachable.');
        client.destroy();
        if (onTimeout) onTimeout();
    });

    return client;
}

module.exports = { openSocket };
