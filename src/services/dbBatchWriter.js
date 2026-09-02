

const logger = require('../utils/logger.js');
const { pool } = require('../db/pool.js');

let systemBuffer = [];
let interfaceBuffer = [];

function queueRouterMetrics(routerId, cpuLoad, activeUsers, latestStats, interfaces) {
    systemBuffer.push({
        router_id: routerId,
        cpu: latestStats?.cpu ?? cpuLoad ?? 0,
        mem: latestStats?.mem ?? 0,
    });

    if (!interfaces || interfaces.length === 0) return;

    interfaces.forEach(face => {
        interfaceBuffer.push({
            router_id: routerId,
            interface_name: face.name,
            rx_speed: face.rxSpeed || 0,
            tx_speed: face.txSpeed || 0,
        });
    });
}

async function flushSystemMetrics(batch) {
    if (batch.length === 0) return;

    const values = [];
    const placeholders = batch.map((m, i) => {
        const base = i * 3;
        values.push(m.router_id, m.cpu, m.mem);
        return `($${base + 1}, $${base + 2}, $${base + 3})`;
    }).join(', ');

    await pool.query(
        `INSERT INTO system_metrics (router_id, cpu, mem) VALUES ${placeholders}`,
        values
    );
}

async function flushInterfaceMetrics(batch) {
    if (batch.length === 0) return;

    const values = [];
    const placeholders = batch.map((m, i) => {
        const base = i * 4;
        values.push(m.router_id, m.interface_name, m.rx_speed, m.tx_speed);
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4})`;
    }).join(', ');

    await pool.query(
        `INSERT INTO interface_metrics (router_id, interface_name, rx_speed, tx_speed) VALUES ${placeholders}`,
        values
    );
}

async function flush() {
    if (systemBuffer.length === 0 && interfaceBuffer.length === 0) return;

    const systemBatch = systemBuffer;
    const interfaceBatch = interfaceBuffer;
    systemBuffer = [];
    interfaceBuffer = [];

    try {
        await flushSystemMetrics(systemBatch);
        await flushInterfaceMetrics(interfaceBatch);
    } catch (err) {
        logger.error('DB', 'Batch insert failed:', err.message);

        systemBuffer = [...systemBatch, ...systemBuffer];
        interfaceBuffer = [...interfaceBatch, ...interfaceBuffer];
    }
}

setInterval(flush, 30000).unref();

module.exports = { queueRouterMetrics };
