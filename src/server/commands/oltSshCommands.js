const oltStore = require('../../olt/oltStore.js');
const oltSsh = require('../../olt/ssh/oltSshManager.js');
const logger = require('../../utils/logger.js');
const { sendToClient } = require('../broadcast.js');

// Read-only SSH/CLI operations against an OLT. All of them are admin-only
// (see ADMIN_ONLY_ACTIONS in wsController) and area-checked through cmd.oltId.

function reply(ctx, op, oltId, payload) {
    sendToClient(ctx.ws, { type: 'olt-ssh', op, oltId, ...payload });
}

async function run(op, cmd, ctx, fn) {
    const olt = oltStore.findOlt(cmd.oltId);

    if (!olt) {
        return reply(ctx, op, cmd.oltId, { ok: false, error: 'OLT not found' });
    }

    try {
        const data = await fn(olt);
        reply(ctx, op, cmd.oltId, { ok: true, data });
    } catch (err) {
        logger.warn('OLT-SSH', `${op} failed for ${olt.name}: ${err.message}`);
        reply(ctx, op, cmd.oltId, { ok: false, error: err.message });
    }
}

const toInt = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));

module.exports = {
    'olt-ssh-test': (cmd, ctx) =>
        run('test', cmd, ctx, (olt) => oltSsh.testConnection(olt)),

    'olt-get-cards': (cmd, ctx) =>
        run('cards', cmd, ctx, (olt) => oltSsh.getCards(olt)),

    'olt-get-uncfg': (cmd, ctx) =>
        run('uncfg', cmd, ctx, (olt) => oltSsh.getUncfg(olt, toInt(cmd.slot), toInt(cmd.pon))),

    'olt-get-pon-onus': (cmd, ctx) =>
        run('pon-onus', cmd, ctx, (olt) => oltSsh.getPonOnus(olt, toInt(cmd.slot), toInt(cmd.pon))),

    'olt-get-onu-config': (cmd, ctx) =>
        run('onu-config', cmd, ctx, (olt) =>
            oltSsh.getOnuConfig(olt, toInt(cmd.slot), toInt(cmd.pon), toInt(cmd.onuId)))
};
