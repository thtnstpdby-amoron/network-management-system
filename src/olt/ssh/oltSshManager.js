const logger = require('../../utils/logger.js');
const vendors = require('../vendors/index.js');
const { OltSshSession, OltCliError } = require('./oltSshSession.js');

// One persistent session per OLT, created lazily and closed when idle.
const sessions = new Map();

const IDLE_MS = Number(process.env.OLT_SSH_IDLE_MS) || 5 * 60 * 1000;

function cliFor(olt) {
    const cli = vendors[olt.vendorProfile]?.cli;
    if (!cli) {
        throw new OltCliError(`Vendor "${olt.vendorProfile}" has no SSH/CLI support`);
    }
    return cli;
}

function sessionFor(olt) {
    if (olt._decryptionFailed) {
        throw new OltCliError('OLT credentials could not be decrypted');
    }
    if (!olt.sshUsername || !olt.sshPassword) {
        throw new OltCliError('SSH username/password are not configured for this OLT');
    }

    let session = sessions.get(olt.id);
    if (!session) {
        session = new OltSshSession({
            id: olt.id,
            host: olt.ip,
            port: Number(olt.sshPort) || 22,
            username: olt.sshUsername,
            password: olt.sshPassword,
            enablePassword: olt.enablePassword || null,
            legacy: olt.sshLegacy !== false,
            cli: cliFor(olt),
            idleMs: IDLE_MS
        });
        sessions.set(olt.id, session);
    }
    return session;
}

// Call after an OLT is edited or deleted so new credentials take effect.
function closeOlt(id) {
    const session = sessions.get(id);
    if (!session) return;
    session.close();
    sessions.delete(id);
}

function closeAll() {
    for (const id of [...sessions.keys()]) closeOlt(id);
}

// Runs a read command and throws on a real CLI error (empty results are fine).
async function read(olt, command, opts) {
    const session = sessionFor(olt);
    const { output, result } = await session.run(command, opts);

    if (result.kind === 'error') {
        throw new OltCliError(`OLT rejected "${command}": ${result.message || 'error'} (${result.code})`, {
            code: result.code, invalidCommand: result.invalidCommand
        });
    }
    return { output, empty: result.kind === 'empty' };
}

// ------------------------------------------------------------ operations

async function testConnection(olt) {
    const cli = cliFor(olt);
    const started = Date.now();

    const clock = await read(olt, cli.commands.clock());
    let version = null;
    try {
        version = cli.parseVersion((await read(olt, cli.commands.version())).output);
    } catch (err) {
        logger.warn('OLT-SSH', `[${olt.id}] version lookup failed: ${err.message}`);
    }

    return { ok: true, version, clock: clock.output.split('\n')[0] ?? null, ms: Date.now() - started };
}

async function getCards(olt) {
    const cli = cliFor(olt);
    const { output } = await read(olt, cli.commands.cards());
    const cards = cli.parseCards(output);

    return { cards, ponSlots: cards.filter(c => c.isPon).map(c => ({ slot: c.slot, ports: c.ports })), raw: output };
}

async function getUncfg(olt, slot, pon) {
    const cli = cliFor(olt);
    const { output, empty } = await read(olt, cli.commands.uncfg(slot, pon));
    const onus = empty ? [] : cli.parseUncfg(output);

    // Output that is not "empty" but parsed to nothing means the format differs
    // from what we expect: hand the raw text back instead of hiding it.
    return { onus, raw: onus.length === 0 && !empty ? output : null };
}

// Reads one command from a list of spellings, remembering which one the OLT
// accepted. Only an "invalid command" reply moves on to the next spelling.
async function readVariant(olt, session, key, variants) {
    const order = session.meta[key] !== undefined
        ? [session.meta[key], ...variants.keys()].filter((v, i, a) => a.indexOf(v) === i)
        : [...variants.keys()];

    let lastErr = null;

    for (const i of order) {
        try {
            const res = await read(olt, variants[i]);
            session.meta[key] = i;
            return res;
        } catch (err) {
            lastErr = err;
            if (!err.invalidCommand) throw err;
        }
    }

    throw lastErr;
}

async function getPonOnus(olt, slot, pon) {
    const cli = cliFor(olt);
    const { output, empty } = await read(olt, cli.commands.onuState(slot, pon));
    const onus = empty ? [] : cli.parseOnuState(output);

    return {
        onus,
        usedIds: onus.map(o => o.onuId),
        nextFreeId: cli.nextFreeOnuId(onus.map(o => o.onuId)),
        raw: onus.length === 0 && !empty ? output : null
    };
}

// An ONU config is two commands on this firmware (interface block + pon-onu-mng
// block). Either may legitimately be empty for a freshly registered ONU.
async function getOnuConfig(olt, slot, pon, onuId) {
    const cli = cliFor(olt);
    const session = sessionFor(olt);
    const warnings = [];

    const part = async (key, variants) => {
        try {
            return (await readVariant(olt, session, key, variants)).output;
        } catch (err) {
            if (!err.invalidCommand) throw err;
            warnings.push(`${key}: ${err.message}`);
            return '';
        }
    };

    const iface = await part('onuInterfaceVariant', cli.commands.onuInterfaceConfigVariants(slot, pon, onuId));
    const mng = await part('onuMngVariant', cli.commands.onuMngConfigVariants(slot, pon, onuId));

    const combined = [iface, mng].filter(t => t.trim()).join('\n!\n');

    if (!combined.trim()) {
        if (warnings.length === 2) {
            throw new OltCliError(`No ONU config command was accepted: ${warnings.join('; ')}`);
        }
        return { exists: false, summary: null, sections: null, warnings };
    }

    return {
        exists: true,
        summary: cli.summarizeOnuConfig(combined),
        sections: cli.parseOnuConfig(combined),
        warnings
    };
}

module.exports = { testConnection, getCards, getUncfg, getPonOnus, getOnuConfig, closeOlt, closeAll, OltCliError };
