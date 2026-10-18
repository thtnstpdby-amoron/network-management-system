const logger = require('../../utils/logger.js');
const vendors = require('../vendors/index.js');
const { OltSshSession, OltCliError } = require('./oltSshSession.js');
const zteConfig = require('./zteConfig.js');
const configStore = require('../oltConfigStore.js');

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

function isBusy(id) {
    return sessions.get(id)?.isBusy() ?? false;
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
// Returns the raw text; it can contain passwords, so it must stay on the backend.
async function readOnuConfigRaw(olt, slot, pon, onuId) {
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

    if (!combined.trim() && warnings.length === 2) {
        throw new OltCliError(`No ONU config command was accepted: ${warnings.join('; ')}`);
    }

    return { text: combined, warnings };
}

async function getOnuConfig(olt, slot, pon, onuId) {
    const cli = cliFor(olt);
    const { text, warnings } = await readOnuConfigRaw(olt, slot, pon, onuId);

    if (!text.trim()) {
        return { exists: false, summary: null, sections: null, warnings };
    }

    return {
        exists: true,
        summary: cli.summarizeOnuConfig(text),
        sections: cli.parseOnuConfig(text),
        warnings
    };
}

// PPPoE credentials as the OLT has them. The password is only returned when
// `reveal` is set (a separate, audited WS action).
async function getOnuPppoe(olt, slot, pon, onuId, { reveal = false } = {}) {
    const cli = cliFor(olt);
    const { text } = await readOnuConfigRaw(olt, slot, pon, onuId);
    const clean = cli.unwrap(text);

    const summary = text.trim() ? cli.summarizeOnuConfig(text) : null;
    const username = summary?.pppoeUsername ?? null;
    const password =
        (/wan-ip\s+\d+\s+mode\s+pppoe\s+username\s+\S+\s+password\s+(\S+)/i.exec(clean) ||
         /pppoe\s+\d+\s+nat\s+enable\s+user(?:name)?\s+\S+\s+password\s+(\S+)/i.exec(clean) || [])[1] ?? null;
    const vlanProfile = (/vlan-profile\s+(\S+)/i.exec(clean) || [])[1] ?? null;

    const onuIndex = cli.onuIndexOf(slot, pon, onuId);

    if (text.trim()) {
        await configStore.upsertPppoe(olt.id, onuIndex, { username, vlanProfile });
    }

    return {
        exists: !!text.trim(),
        username,
        passwordSet: !!password,
        password: reveal ? password : undefined,
        vlanProfile,
        services: summary?.services ?? [],
        vlans: summary?.vlans ?? [],
        style: /wan-ip\s+\d+\s+mode\s+pppoe/i.test(clean) ? 'service' : (username ? 'flow' : null),
        readAt: new Date().toISOString()
    };
}

// ------------------------------------------------------ plans & execution

function planErrorResult(err) {
    if (err instanceof zteConfig.PlanError) {
        return { ok: false, validation: { field: err.field, message: err.message } };
    }
    throw err;
}

// Read-only checks before registering. `errors` block the apply, `warnings` do not.
async function preflightRegister(olt, plan) {
    const errors = [];
    const warnings = [];

    const { ponSlots } = await getCards(olt);
    const slot = ponSlots.find(c => c.slot === plan.slot);
    if (!slot) errors.push(`Slot ${plan.slot} is not a GPON card on this OLT`);
    else if (plan.pon > slot.ports) errors.push(`Slot ${plan.slot} has only ${slot.ports} PON ports`);

    if (errors.length === 0) {
        const pons = await getPonOnus(olt, plan.slot, plan.pon);
        if (pons.usedIds.includes(plan.onuId)) {
            errors.push(`ONU id ${plan.onuId} is already used on PON ${plan.slot}/${plan.pon}`);
        }
        if (pons.raw) warnings.push('Could not read the ONU list of this port; the ONU id was not checked');

        const unc = await getUncfg(olt, plan.slot, plan.pon);
        if (unc.raw) {
            warnings.push('Could not read the unconfigured ONU list; the serial was not checked');
        } else if (!unc.onus.some(o => o.serial.toUpperCase() === plan.serial)) {
            warnings.push(`Serial ${plan.serial} is not in the unconfigured list of PON ${plan.slot}/${plan.pon} (already registered, or not plugged in yet)`);
        }
    }

    return { errors, warnings };
}

async function restoreToExecMode(exec) {
    for (let i = 0; i < 6; i++) {
        const { prompt } = await exec('');
        if (!prompt || !prompt.includes('(')) return true;
        await exec('exit');
    }
    return false;
}

async function runSteps(exec, steps, log) {
    for (let i = 0; i < steps.length; i++) {
        const st = steps[i];
        let res;

        try {
            res = await exec(st.command, st.command === 'write' ? 60000 : 20000);
        } catch (err) {
            log.push({ command: zteConfig.mask(st.command), ok: false, output: err.message });
            return { completed: i, failure: { step: i, error: err.message, connection: true } };
        }

        const ok = res.result.kind !== 'error';
        log.push({ command: zteConfig.mask(st.command), ok, output: zteConfig.mask(res.output).slice(0, 500) });

        if (!ok) {
            return { completed: i, failure: { step: i, error: `${res.result.message || 'error'} (${res.result.code})` } };
        }
    }
    return { completed: steps.length, failure: null };
}

// Runs a plan as one uninterrupted transaction. On failure it restores the OLT
// as far as it can (removes a half-registered ONU / reverts edited lines).
async function executePlan(olt, plan, { actor = null } = {}) {
    const session = sessionFor(olt);
    const startedAt = new Date();
    const log = [];

    const outcome = await session.transaction(async ({ exec }) => {
        const main = await runSteps(exec, plan.steps, log);

        if (!main.failure) {
            return { status: 'success', saved: plan.steps.some(s => s.command === 'write') };
        }

        const failedCommand = plan.steps[main.failure.step].command;

        // Config applied, only saving to flash failed.
        if (failedCommand === 'write' && !main.failure.connection) {
            await restoreToExecMode(exec).catch(() => {});
            return { status: 'applied_unsaved', saved: false, failure: main.failure };
        }

        let rollbackSteps = [];
        if (plan.kind === 'register' && main.completed > plan.createdAfterStep && plan.createdAfterStep >= 0) {
            rollbackSteps = plan.rollback;
        } else if (plan.kind === 'edit') {
            rollbackSteps = zteConfig.buildUndoSteps(plan, main.completed);
        }

        try {
            await restoreToExecMode(exec);
        } catch { /* connection lost: handled below */ }

        if (rollbackSteps.length === 0) {
            return { status: 'failed', saved: false, failure: main.failure };
        }

        log.push({ command: '-- rolling back --', ok: true, output: '' });
        const rb = await runSteps(exec, rollbackSteps, log);
        await restoreToExecMode(exec).catch(() => {});

        return {
            status: rb.failure ? 'rollback_failed' : 'rolled_back',
            saved: false,
            failure: main.failure
        };
    });

    await configStore.recordJob({
        oltId: olt.id, oltName: olt.name, onuIndex: plan.onuIndex, kind: plan.kind,
        requestedBy: actor, status: outcome.status, commands: log,
        failedStep: outcome.failure?.step ?? null, error: outcome.failure?.error ?? null,
        saved: outcome.saved, startedAt
    });

    if (outcome.status === 'success' || outcome.status === 'applied_unsaved') {
        if (plan.kind === 'remove') await configStore.deletePppoe(olt.id, plan.onuIndex);
        else if (plan.pppoeUsername) await configStore.upsertPppoe(olt.id, plan.onuIndex, { username: plan.pppoeUsername });
    }

    return { ...outcome, log };
}

async function registerOnu(olt, input, { dryRun = true, actor = null } = {}) {
    let plan;
    try {
        plan = zteConfig.buildRegisterPlan(input);
    } catch (err) {
        return planErrorResult(err);
    }

    const preflight = await preflightRegister(olt, plan);
    const base = { ok: true, onuIndex: plan.onuIndex, preview: plan.preview, preflight };

    if (dryRun) return base;
    if (preflight.errors.length) return { ...base, ok: false, applied: false };

    const result = await executePlan(olt, plan, { actor });
    return { ...base, applied: true, result };
}

async function editOnu(olt, { onuIndex, changes, save = true }, { dryRun = true, actor = null } = {}) {
    const cli = cliFor(olt);
    const { slot, pon, onuId } = cli.parseOnuIndex(onuIndex);
    const { text } = await readOnuConfigRaw(olt, slot, pon, onuId);

    if (!text.trim()) {
        return { ok: false, validation: { field: null, message: 'ONU has no configuration on the OLT' } };
    }

    let plan;
    try {
        plan = zteConfig.buildEditPlan({ slot, pon, onuId, changes, currentText: text, save });
    } catch (err) {
        return planErrorResult(err);
    }

    const base = { ok: true, onuIndex: plan.onuIndex, preview: plan.preview, preflight: { errors: [], warnings: [] } };
    if (dryRun) return base;

    const result = await executePlan(olt, plan, { actor });
    return { ...base, applied: true, result };
}

async function removeOnu(olt, { onuIndex, save = true }, { dryRun = true, actor = null } = {}) {
    const cli = cliFor(olt);
    const { slot, pon, onuId } = cli.parseOnuIndex(onuIndex);
    const plan = zteConfig.buildRemovePlan({ slot, pon, onuId, save });
    const base = { ok: true, onuIndex: plan.onuIndex, preview: plan.preview, preflight: { errors: [], warnings: [] } };

    if (dryRun) return base;

    const result = await executePlan(olt, plan, { actor });
    return { ...base, applied: true, result };
}

module.exports = {
    testConnection, getCards, getUncfg, getPonOnus, getOnuConfig, getOnuPppoe,
    registerOnu, editOnu, removeOnu, readOnuConfigRaw, sessionFor, isBusy, closeOlt, closeAll, OltCliError };
