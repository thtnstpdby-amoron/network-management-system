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

// `onu <id> type <T> sn <S>` lives in the PON interface block. null when it
// cannot be read (command rejected or line missing).
async function readOnuIdentity(olt, slot, pon, onuId) {
    const cli = cliFor(olt);
    try {
        const { output } = await read(olt, cli.commands.oltInterfaceConfig(slot, pon), { timeoutMs: 30000 });
        return cli.parseOnuIdentity(output, onuId);
    } catch (err) {
        if (err.invalidCommand) return null;
        throw err;
    }
}

// Can VLAN / profile / type / serial / template be changed (re-provision)?
function structuralCheck(text, form, identity) {
    if (!identity) {
        return { possible: false, reason: 'The ONU type and serial could not be read from the OLT.' };
    }
    const missing = ['tcontProfile', 'vlan', 'style'].filter(k => form[k] === null || form[k] === undefined);
    if (missing.length) {
        return { possible: false, reason: `The current config has no ${missing.join(', ')} the tool can rebuild.` };
    }
    const unknown = zteConfig.findUnknownLines(text, form);
    if (unknown.error) {
        return { possible: false, reason: `Current values cannot be re-created safely: ${unknown.error}` };
    }
    if (unknown.lines.length) {
        return {
            possible: false,
            reason: `This ONU has extra config lines that would be lost: ${unknown.lines.slice(0, 3).join(' | ')}${unknown.lines.length > 3 ? ' …' : ''}`
        };
    }
    return { possible: true, reason: null };
}

async function getOnuConfig(olt, slot, pon, onuId) {
    const cli = cliFor(olt);
    const { text, warnings } = await readOnuConfigRaw(olt, slot, pon, onuId);

    if (!text.trim()) {
        return { exists: false, summary: null, sections: null, warnings };
    }

    const parsed = zteConfig.parseOnuForm(text);
    const identity = await readOnuIdentity(olt, slot, pon, onuId);

    // The password is never sent to the browser; an empty field later means "keep".
    const { pppoePassword, userVlan, ...form } = parsed;

    return {
        exists: true,
        location: { slot, pon, onuId },
        summary: cli.summarizeOnuConfig(text),
        sections: cli.parseOnuConfig(text),
        form: { ...form, onuType: identity?.onuType ?? null, serial: identity?.serial ?? null, pppoePasswordSet: !!pppoePassword },
        structural: structuralCheck(text, parsed, identity),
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

async function getRegistrationProfiles(olt) {
    const cli = cliFor(olt);
    
    // We can use Promise.all to keep the code clean. 
    // Under the hood, your OltSshSession's `this._enqueue` and `this.pending++` 
    // will safely serialize these into the terminal stream so they don't collide.
    const [vlans, tconts, traffic, vlanProfiles, onuTypes] = await Promise.all([
        read(olt, cli.commands.vlanSummary()),
        read(olt, cli.commands.tcontProfiles()),
        read(olt, cli.commands.trafficProfiles()),
        read(olt, cli.commands.vlanProfiles()),
        read(olt, cli.commands.onuTypes())
    ]);

    return {
        vlans: cli.parseVlanSummary(vlans.output),
        tconts: cli.parseTcontProfiles(tconts.output),
        traffic: cli.parseTrafficProfiles(traffic.output),
        vlanProfiles: cli.parseVlanProfiles(vlanProfiles.output),
        onuTypes: cli.parseOnuTypes(onuTypes.output)
    };
}

async function addProfile(olt, { target, data }, { dryRun = false, actor = null } = {}) {
    let plan;
    try { plan = zteConfig.buildProfilePlan(target, data); } 
    catch (err) { return planErrorResult(err); }

    const base = { ok: true, preview: plan.preview };
    if (dryRun) return base;

    const result = await executePlan(olt, plan, { actor });
    
    if (result.status === 'success' || result.status === 'applied_unsaved') {
        await configStore.recordUnsavedChange(olt.id, target, data.name || data.id, 'add-profile', data);
    }
    
    return { ...base, applied: true, result };
}

async function removeProfile(olt, { target, nameOrId }, { dryRun = false, actor = null } = {}) {
    let plan;
    try { plan = zteConfig.buildRemoveProfilePlan(target, nameOrId); } 
    catch (err) { return planErrorResult(err); }

    const base = { ok: true, preview: plan.preview };
    if (dryRun) return base;

    const result = await executePlan(olt, plan, { actor });
    
    if (result.status === 'success' || result.status === 'applied_unsaved') {
        await configStore.recordUnsavedChange(olt.id, target, nameOrId, 'remove-profile', { nameOrId });
    }
    
    return { ...base, applied: true, result };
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
        } else if (plan.kind === 'reprovision') {
            // Before the old ONU was removed nothing changed; after that the old
            // config has to be put back (after cleaning up a half-created new one).
            // The ONU is never removed here; lines are overwritten in place. Step 0 is
            // only 'configure terminal', so nothing needs undoing until a later step ran.
            if (main.completed > 1) rollbackSteps = plan.rollbackIfCreated;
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
        else if (plan.kind === 'reprovision' && !plan.pppoeUsername) await configStore.deletePppoe(olt.id, plan.onuIndex);
        else if (plan.pppoeUsername) await configStore.upsertPppoe(olt.id, plan.onuIndex, { username: plan.pppoeUsername });
    }

    return { ...outcome, log };
}

async function registerOnu(olt, input, { dryRun = true, actor = null } = {}) {
    let plan;
    try { plan = zteConfig.buildRegisterPlan(input); } 
    catch (err) { return planErrorResult(err); }

    const preflight = await preflightRegister(olt, plan);
    const base = { ok: true, onuIndex: plan.onuIndex, preview: plan.preview, preflight };

    if (dryRun) return base;
    if (preflight.errors.length) return { ...base, ok: false, applied: false };

    const result = await executePlan(olt, plan, { actor });
    
    if (result.status === 'success' || result.status === 'applied_unsaved') {
        await configStore.recordUnsavedChange(olt.id, 'onu', plan.onuIndex, 'register', input);
    }
    
    return { ...base, applied: true, result };
}

const IN_PLACE_FIELDS = new Set(['name', 'description', 'pppoeUsername', 'pppoePassword']);

// `form` is the complete register-style form. Name, description and PPPoE
// credentials are changed in place; anything else re-provisions the ONU.
async function editOnu(olt, { onuIndex, form = {}, save = true }, { dryRun = false, actor = null } = {}) {
    const cli = cliFor(olt);
    const { slot, pon, onuId } = cli.parseOnuIndex(onuIndex);
    const { text } = await readOnuConfigRaw(olt, slot, pon, onuId);

    if (!text.trim()) {
        return { ok: false, validation: { field: null, message: 'ONU has no configuration on the OLT' } };
    }

    const old = zteConfig.parseOnuForm(text);
    const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

    // what the admin asked for, field by field
    const wanted = {
        name: str(form.name), description: str(form.description),
        tcontName: str(form.tcontName), tcontProfile: str(form.tcontProfile), downProfile: str(form.downProfile),
        vlan: str(form.vlan), style: str(form.style) || old.style,
        vlanProfile: str(form.vlanProfile),
        securityMgmt: form.securityMgmt === undefined ? old.securityMgmt : !!form.securityMgmt,
        pppoeUsername: str(form.pppoeUsername),
        pppoePassword: form.pppoePassword ? String(form.pppoePassword) : '',
        onuType: str(form.onuType), serial: str(form.serial).toUpperCase()
    };

    const same = {
        name: wanted.name === str(old.name),
        description: wanted.description === str(old.description),
        tcontName: wanted.tcontName === str(old.tcontName),
        tcontProfile: wanted.tcontProfile === str(old.tcontProfile),
        downProfile: wanted.downProfile === str(old.downProfile),
        vlan: wanted.vlan === str(old.vlan),
        style: wanted.style === old.style,
        vlanProfile: wanted.style === 'flow' || wanted.vlanProfile === str(old.vlanProfile),
        securityMgmt: wanted.style !== 'flow' || wanted.securityMgmt === old.securityMgmt,
        pppoeUsername: wanted.pppoeUsername === str(old.pppoeUsername),
        pppoePassword: !wanted.pppoePassword || wanted.pppoePassword === old.pppoePassword
    };

    // type / serial are only compared once we know the current ones
    let identity = null;
    const identityNeeded = wanted.onuType || wanted.serial;
    if (identityNeeded) identity = await readOnuIdentity(olt, slot, pon, onuId);
    if (identity) {
        same.onuType = !wanted.onuType || wanted.onuType === identity.onuType;
        same.serial = !wanted.serial || wanted.serial === identity.serial;
    }

    const changed = Object.keys(same).filter(k => !same[k]);
    if (changed.length === 0) {
        return { ok: false, validation: { field: null, message: 'Nothing to change' } };
    }

    // PPPoE can only be edited in place when the ONU already has a login and keeps one
    const pppoeAddedOrRemoved = (!old.pppoeUsername) !== (!wanted.pppoeUsername);
    const inPlace = changed.every(k => IN_PLACE_FIELDS.has(k)) && !pppoeAddedOrRemoved;

    let plan;
    try {
        if (inPlace) {
            const changes = {};
            if (!same.name) changes.name = wanted.name;
            if (!same.description) changes.description = wanted.description;
            if (!same.pppoeUsername) changes.pppoeUsername = wanted.pppoeUsername;
            if (!same.pppoePassword) changes.pppoePassword = wanted.pppoePassword;
            plan = zteConfig.buildEditPlan({ slot, pon, onuId, changes, currentText: text, save });
        } else {
            const ident = identity ?? await readOnuIdentity(olt, slot, pon, onuId);
            
            // We must have the hardware identity to rebuild the base lines
            if (!ident) {
                return { ok: false, validation: { field: null, message: 'The ONU type and serial could not be read from the OLT.' } };
            }

            // We no longer block edits based on structural checks because in-place 
            // overwrites safely preserve custom CLI lines instead of wiping them!
            // const check = structuralCheck(text, old, ident);
            // if (!check.possible) {
            //     return { ok: false, validation: { field: null, message: `This change needs a re-provision, which is not possible here: ${check.reason}` } };
            // }

            const oldForm = {
                ...old, slot, pon, onuId, onuType: ident.onuType, serial: ident.serial,
                name: old.name ?? 'ONU', downProfile: old.downProfile, save: false
            };
            const newForm = {
                slot, pon, onuId,
                onuType: wanted.onuType || ident.onuType, serial: wanted.serial || ident.serial,
                name: wanted.name, description: wanted.description,
                tcontName: wanted.tcontName, tcontProfile: wanted.tcontProfile, downProfile: wanted.downProfile, vlan: wanted.vlan,
                style: wanted.style, vlanProfile: wanted.vlanProfile, securityMgmt: wanted.securityMgmt,
                pppoeUsername: wanted.pppoeUsername,
                pppoePassword: wanted.pppoePassword || old.pppoePassword || '',
                save
            };
            plan = zteConfig.buildReprovisionPlan({ oldForm, newForm });
        }
    } catch (err) {
        return planErrorResult(err);
    }

    const base = {
        ok: true, onuIndex: plan.onuIndex, preview: plan.preview,
        reprovision: plan.kind === 'reprovision', changed,
        preflight: { errors: [], warnings: [] }
    };
    if (dryRun) return base;

    const result = await executePlan(olt, plan, { actor });
    
    if (result.status === 'success' || result.status === 'applied_unsaved') {
        await configStore.recordUnsavedChange(olt.id, 'onu', plan.onuIndex, 'edit', form);
    }
    
    return { ...base, applied: true, result };
}

async function removeOnu(olt, { onuIndex, save = true }, { dryRun = true, actor = null } = {}) {
    const cli = cliFor(olt);
    const { slot, pon, onuId } = cli.parseOnuIndex(onuIndex);
    const plan = zteConfig.buildRemovePlan({ slot, pon, onuId, save });
    const base = { ok: true, onuIndex: plan.onuIndex, preview: plan.preview, preflight: { errors: [], warnings: [] } };

    if (dryRun) return base;

    const result = await executePlan(olt, plan, { actor });
    
    if (result.status === 'success' || result.status === 'applied_unsaved') {
        await configStore.recordUnsavedChange(olt.id, 'onu', plan.onuIndex, 'remove', { onuIndex });
    }
    
    return { ...base, applied: true, result };
}

async function writeToFlash(olt, { actor = null } = {}) {
    const session = sessionFor(olt);
    const startedAt = new Date();
    const log = [];

    const outcome = await session.transaction(async ({ exec }) => {
        try {
            const res = await exec('write', 60000);
            const ok = res.result.kind !== 'error';
            log.push({ command: 'write', ok, output: zteConfig.mask(res.output).slice(0, 500) });
            
            if (!ok) {
                return { status: 'failed', saved: false, failure: { step: 0, error: res.result.message } };
            }
            return { status: 'success', saved: true, failure: null };
        } catch (err) {
            log.push({ command: 'write', ok: false, output: err.message });
            return { status: 'failed', saved: false, failure: { step: 0, error: err.message } };
        }
    });

    // On success, clear the unsaved ledger for this OLT
    if (outcome.status === 'success') {
        await configStore.clearUnsavedChanges(olt.id);
    }

    await configStore.recordJob({
        oltId: olt.id, oltName: olt.name, kind: 'write-flash',
        requestedBy: actor, status: outcome.status, commands: log,
        saved: outcome.saved, startedAt
    });

    return outcome;
}

module.exports = {
    testConnection, getCards, getUncfg, getPonOnus, getOnuConfig, getOnuPppoe,
    registerOnu, editOnu, removeOnu, readOnuConfigRaw, sessionFor, isBusy, closeOlt, closeAll, OltCliError, getRegistrationProfiles, addProfile, removeProfile, writeToFlash,
    'olt-recover-unsaved': (cmd, ctx) =>
        run('recover-unsaved', cmd, ctx, async (olt) => {
            const changes = await configStore.getUnsavedChanges(olt.id);
            if (!changes || changes.length === 0) return { recovered: 0 };
            
            // Clear the old queue first, because running the commands below 
            // will automatically re-populate the queue with fresh entries
            await configStore.clearUnsavedChanges(olt.id);
            
            let successCount = 0;
            const actor = actorOf(ctx);

            for (const change of changes) {
                try {
                    if (change.operation === 'add-profile') {
                        await oltSsh.addProfile(olt, { target: change.target_type, data: change.payload }, { actor });
                    } else if (change.operation === 'remove-profile') {
                        await oltSsh.removeProfile(olt, { target: change.target_type, nameOrId: change.payload.nameOrId }, { actor });
                    } else if (change.operation === 'register') {
                        await oltSsh.registerOnu(olt, change.payload, { dryRun: false, actor });
                    } else if (change.operation === 'edit') {
                        await oltSsh.editOnu(olt, { onuIndex: change.target_id, form: change.payload, save: false }, { dryRun: false, actor });
                    } else if (change.operation === 'remove') {
                        await oltSsh.removeOnu(olt, { onuIndex: change.target_id, save: false }, { dryRun: false, actor });
                    }
                    successCount++;
                } catch (err) {
                    logger.warn('OLT-RECOVERY', `Failed to recover ${change.operation} on ${change.target_id}: ${err.message}`);
                }
            }

            return { recovered: successCount, total: changes.length };
        })
};