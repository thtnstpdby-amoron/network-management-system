// ZTE C300 configuration plans. The browser only ever sends *values*; every
// command line is built here from validated fields, so a field can never
// smuggle an extra command into the OLT CLI.
//
// Two ONU management styles exist on the reference OLT (V2.1.0):
//   'service'  newer: service HSI gemport 1 vlan N + wan-ip 1 mode pppoe ...
//   'flow'     older: flow mode / flow 1 / pppoe 1 nat enable ...
// Command lines were taken from real running-configs of that OLT. They are
// shown to the admin as a preview before anything is applied.

const cli = require('./zteCli.js');

class PlanError extends Error {
    constructor(message, field) {
        super(message);
        this.name = 'PlanError';
        this.field = field;
    }
}

// ----------------------------------------------------------- validation

const RULES = {
    onuType:      { re: /^[A-Za-z0-9_.\-]{1,32}$/, msg: 'ONU type: letters, digits, _ . - (max 32)' },
    serial:       { re: /^[A-Za-z0-9]{8,16}$/, msg: 'Serial: 8-16 letters/digits' },
    name:         { re: /^[A-Za-z0-9_.\-@#]{1,32}$/, msg: 'Name: letters, digits and _ . - @ # only, no spaces (max 32)' },
    description:  { re: /^[A-Za-z0-9_.,\-@#:\/() ]{0,64}$/, msg: 'Description: letters, digits, spaces and _ . , - @ # : / ( ) (max 64)' },
    profile:      { re: /^[A-Za-z0-9_.\-]{1,32}$/, msg: 'Profile names: letters, digits, _ . - (max 32)' },
    pppoeUser:    { re: /^[A-Za-z0-9_.\-@]{1,64}$/, msg: 'PPPoE username: letters, digits and _ . - @ (max 64)' },
    pppoePass:    { re: /^[\x21\x23-\x26\x28-\x5B\x5D-\x7E]{1,64}$/, msg: 'PPPoE password: printable characters without spaces, quotes or backslash (max 64)' }
};

function check(rule, value, field) {
    if (typeof value !== 'string' || !RULES[rule].re.test(value)) {
        throw new PlanError(RULES[rule].msg, field);
    }
    return value;
}

function optional(rule, value, field) {
    return value === undefined || value === null || value === '' ? null : check(rule, String(value), field);
}

function vlan(value, field) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 4094) throw new PlanError('VLAN must be 1-4094', field);
    return n;
}

// ------------------------------------------------------------ masking

// Passwords never go to logs, the job history or the browser.
function mask(line) {
    return cli.redactSecrets(line);
}

// --------------------------------------------------------------- steps

// A step is { command, mode, undo?: [commands] }. `mode` is the CLI context the
// command runs in, used to build the rollback block.
function step(command, mode, undo) {
    return undo ? { command, mode, undo } : { command, mode };
}

// Lines from the reference ONU's running-config (web-management allow-list).
const SECURITY_MGMT_LINES = [
    'security-mgmt 1 state enable mode forward protocol web',
    'security-mgmt 1 start-src-ip 172.16.0.0 end-src-ip 172.16.254.254',
    'security-mgmt 2 state enable mode forward protocol web',
    'security-mgmt 2 start-src-ip 192.168.0.0 end-src-ip 192.168.254.254',
    'security-mgmt 3 state enable mode forward protocol web',
    'security-mgmt 3 start-src-ip 103.18.77.0 end-src-ip 103.18.77.254',
    'security-mgmt 4 state enable mode forward protocol web',
    'security-mgmt 4 start-src-ip 1.1.1.0 end-src-ip 1.1.1.254',
    'security-mgmt 998 state enable mode forward ingress-type lan',
    'security-mgmt 999 state enable ingress-type lan protocol ftp telnet ssh snmp tr069'
];

// ------------------------------------------------------------ register

function normalizeRegister(input) {
    const slot = Number(input.slot);
    const pon = Number(input.pon);
    const onuId = Number(input.onuId);

    // throws on out-of-range
    cli.onuIndexOf(slot, pon, onuId);

    const style = input.style === 'flow' ? 'flow' : 'service';
    const v = vlan(input.vlan, 'vlan');

    const pppoe = input.pppoeUsername
        ? {
            username: check('pppoeUser', String(input.pppoeUsername), 'pppoeUsername'),
            password: check('pppoePass', String(input.pppoePassword ?? ''), 'pppoePassword'),
            vlanProfile: style === 'service'
                ? check('profile', String(input.vlanProfile ?? ''), 'vlanProfile')
                : null
        }
        : null;

    return {
        slot, pon, onuId, style, vlan: v,
        onuType: check('onuType', String(input.onuType ?? ''), 'onuType'),
        serial: check('serial', String(input.serial ?? ''), 'serial').toUpperCase(),
        name: check('name', String(input.name ?? ''), 'name'),
        description: optional('description', input.description, 'description'),
        tcontName: optional('profile', input.tcontName, 'tcontName'),
        tcontProfile: check('profile', String(input.tcontProfile ?? ''), 'tcontProfile'),
        downProfile: optional('profile', input.downProfile, 'downProfile'),
        securityMgmt: style === 'flow' && input.securityMgmt !== false,
        pppoe,
        save: input.save !== false
    };
}

function buildRegisterPlan(input) {
    const p = normalizeRegister(input);
    const oltIf = cli.oltIfName(p.slot, p.pon);
    const onuIf = cli.onuIfName(p.slot, p.pon, p.onuId);
    const steps = [];

    steps.push(step('configure terminal', 'config'));

    steps.push(step(`interface ${oltIf}`, 'olt-if'));
    steps.push(step(`onu ${p.onuId} type ${p.onuType} sn ${p.serial}`, 'olt-if'));
    steps.push(step('exit', 'olt-if'));

    steps.push(step(`interface ${onuIf}`, 'onu-if'));
    steps.push(step(`name ${p.name}`, 'onu-if'));
    if (p.description) steps.push(step(`description ${p.description}`, 'onu-if'));
    steps.push(step(p.tcontName
        ? `tcont 1 name ${p.tcontName} profile ${p.tcontProfile}`
        : `tcont 1 profile ${p.tcontProfile}`, 'onu-if'));
    steps.push(step('gemport 1 tcont 1', 'onu-if'));
    if (p.downProfile) steps.push(step(`gemport 1 traffic-limit downstream ${p.downProfile}`, 'onu-if'));
    steps.push(step(`service-port 1 vport 1 user-vlan ${p.vlan} vlan ${p.vlan}`, 'onu-if'));
    steps.push(step('exit', 'onu-if'));

    steps.push(step(`pon-onu-mng ${onuIf}`, 'mng'));
    if (p.style === 'service') {
        steps.push(step(`service HSI gemport 1 vlan ${p.vlan}`, 'mng'));
        if (p.pppoe) {
            steps.push(step(
                `wan-ip 1 mode pppoe username ${p.pppoe.username} password ${p.pppoe.password} vlan-profile ${p.pppoe.vlanProfile} host 1`,
                'mng'
            ));
        }
        steps.push(step('vlan port veip_1 mode hybrid', 'mng'));
    } else {
        steps.push(step('flow mode 1 tag-filter vlan-filter untag-filter discard', 'mng'));
        steps.push(step(`flow 1 pri 0 vlan ${p.vlan}`, 'mng'));
        steps.push(step('gemport 1 flow 1', 'mng'));
        steps.push(step('switchport-bind switch_0/1 iphost 1', 'mng'));
        steps.push(step('switchport-bind switch_0/1 veip 1', 'mng'));
        if (p.pppoe) {
            steps.push(step(`pppoe 1 nat enable user ${p.pppoe.username} password ${p.pppoe.password}`, 'mng'));
        }
        steps.push(step('vlan-filter-mode iphost 1 tag-filter vlan-filter untag-filter discard', 'mng'));
        steps.push(step(`vlan-filter iphost 1 pri 0 vlan ${p.vlan}`, 'mng'));
        for (let i = 1; i <= 4; i++) {
            steps.push(step(`dhcp-ip ethuni eth_0/${i} from-onu`, 'mng'));
        }
        if (p.securityMgmt) {
            SECURITY_MGMT_LINES.forEach(l => steps.push(step(l, 'mng')));
        }
    }
    steps.push(step('exit', 'mng'));

    steps.push(step('exit', 'config'));          // leave configure terminal

    if (p.save) steps.push(step('write', 'exec'));

    return {
        kind: 'register',
        slot: p.slot, pon: p.pon, onuId: p.onuId,
        onuIndex: cli.onuIndexOf(p.slot, p.pon, p.onuId),
        serial: p.serial,
        pppoeUsername: p.pppoe?.username ?? null,
        steps,
        // Rollback: remove the half-registered ONU (this also removes its sub-config).
        rollback: [
            step('configure terminal', 'config'),
            step(`interface ${oltIf}`, 'olt-if'),
            step(`no onu ${p.onuId}`, 'olt-if'),
            step('exit', 'olt-if'),
            step('exit', 'config')
        ],
        // The ONU exists on the OLT once this step succeeded, so a later failure rolls back.
        createdAfterStep: steps.findIndex(s => s.command.startsWith('onu ')),
        preview: steps.map(s => mask(s.command))
    };
}

// ---------------------------------------------------------------- remove

function buildRemovePlan({ slot, pon, onuId, save = false }) {
    const oltIf = cli.oltIfName(slot, pon);
    const steps = [
        step('configure terminal', 'config'),
        step(`interface ${oltIf}`, 'olt-if'),
        step(`no onu ${Number(onuId)}`, 'olt-if'),
        step('exit', 'olt-if'),
        step('exit', 'config')
    ];
    if (save) steps.push(step('write', 'exec'));

    return {
        kind: 'remove',
        slot: Number(slot), pon: Number(pon), onuId: Number(onuId),
        onuIndex: cli.onuIndexOf(slot, pon, onuId),
        steps, rollback: [], createdAfterStep: -1,
        preview: steps.map(s => mask(s.command))
    };
}

// ------------------------------------------------------------------ edit

// `currentText` is the raw (unredacted) combined config of the ONU, read on the
// backend only. Editable: name, description, PPPoE username/password. Anything
// that changes service-port / VLAN / profiles needs a re-registration.
function buildEditPlan({ slot, pon, onuId, changes = {}, currentText, save = false }) {
    const onuIf = cli.onuIfName(slot, pon, onuId);
    const text = cli.unwrap(currentText);
    const pick = (re) => (re.exec(text) || [])[1] ?? null;

    const cur = {
        name: pick(/^\s*name\s+(\S.*?)\s*$/im),
        description: pick(/^\s*description\s+(\S.*?)\s*$/im)
    };

    const ifaceSteps = [];
    const mngSteps = [];

    if (changes.name !== undefined && changes.name !== cur.name) {
        const name = check('name', String(changes.name), 'name');
        ifaceSteps.push(step(`name ${name}`, 'onu-if', [cur.name ? `name ${cur.name}` : 'no name']));
    }

    if (changes.description !== undefined && (changes.description || null) !== cur.description) {
        const desc = optional('description', changes.description, 'description');
        ifaceSteps.push(step(
            desc ? `description ${desc}` : 'no description',
            'onu-if',
            [cur.description ? `description ${cur.description}` : 'no description']
        ));
    }

    const wantsPppoe = changes.pppoeUsername !== undefined || changes.pppoePassword;
    if (wantsPppoe) {
        const svc = /^(\s*wan-ip\s+\d+\s+mode\s+pppoe\s+username\s+)(\S+)(\s+password\s+)(\S+)(.*)$/im.exec(text);
        const flow = /^(\s*pppoe\s+\d+\s+nat\s+enable\s+user(?:name)?\s+)(\S+)(\s+password\s+)(\S+)(.*)$/im.exec(text);
        const m = svc || flow;

        if (!m) {
            throw new PlanError('This ONU has no PPPoE line in its config, so PPPoE cannot be edited here', 'pppoeUsername');
        }

        const user = changes.pppoeUsername !== undefined && changes.pppoeUsername !== ''
            ? check('pppoeUser', String(changes.pppoeUsername), 'pppoeUsername')
            : m[2];
        const pass = changes.pppoePassword
            ? check('pppoePass', String(changes.pppoePassword), 'pppoePassword')
            : m[4];

        if (user !== m[2] || pass !== m[4]) {
            const build = (u, pw) => `${m[1].trim()} ${u}${m[3]}${pw}${m[5]}`.replace(/\s+$/, '');
            mngSteps.push(step(build(user, pass), 'mng', [build(m[2], m[4])]));
        }
    }

    if (ifaceSteps.length === 0 && mngSteps.length === 0) {
        throw new PlanError('Nothing to change', null);
    }

    const steps = [step('configure terminal', 'config')];

    if (ifaceSteps.length) {
        steps.push(step(`interface ${onuIf}`, 'onu-if'), ...ifaceSteps, step('exit', 'onu-if'));
    }
    if (mngSteps.length) {
        steps.push(step(`pon-onu-mng ${onuIf}`, 'mng'), ...mngSteps, step('exit', 'mng'));
    }
    steps.push(step('exit', 'config'));
    if (save) steps.push(step('write', 'exec'));

    const pppoeStep = mngSteps[0]?.command ?? null;
    const pppoeUsername = pppoeStep ? (/(?:username|user)\s+(\S+)/.exec(pppoeStep) || [])[1] ?? null : null;

    return {
        kind: 'edit',
        slot: Number(slot), pon: Number(pon), onuId: Number(onuId),
        onuIndex: cli.onuIndexOf(slot, pon, onuId),
        pppoeUsername,
        onuIf,
        steps, rollback: null, createdAfterStep: -1,
        preview: steps.map(s => mask(s.command))
    };
}

// Builds the undo block for the successful config steps of an edit plan.
function buildUndoSteps(plan, completedCount) {
    const done = plan.steps.slice(0, completedCount).filter(s => s.undo);
    if (done.length === 0) return [];

    const out = [step('configure terminal', 'config')];
    const modes = [...new Set(done.map(s => s.mode))];

    for (const mode of modes) {
        out.push(step(
            mode === 'mng' ? `pon-onu-mng ${plan.onuIf}`
                : mode === 'olt-if' ? `interface ${plan.oltIf}`
                : `interface ${plan.onuIf}`,
            mode
        ));
        done.filter(s => s.mode === mode).reverse().forEach(s => s.undo.forEach(u => out.push(step(u, mode))));
        out.push(step('exit', mode));
    }

    out.push(step('exit', 'config'));
    return out;
}

// --------------------------------------------------- existing ONU -> form

// Reads a form-shaped object out of an ONU's raw config (backend only: it
// contains the PPPoE password). Fields that cannot be found are null.
function parseOnuForm(text) {
    const t = cli.unwrap(text);
    const pick = (re) => (re.exec(t) || [])[1] ?? null;

    const sp = /service-port\s+\d+\s+vport\s+\d+\s+user-vlan\s+(\d+)\s+vlan\s+(\d+)/i.exec(t);
    const svc = /wan-ip\s+\d+\s+mode\s+pppoe\s+username\s+(\S+)\s+password\s+(\S+)/i.exec(t);
    const flowPppoe = /pppoe\s+\d+\s+nat\s+enable\s+user(?:name)?\s+(\S+)\s+password\s+(\S+)/i.exec(t);
    const pp = svc || flowPppoe;

    let style = null;
    if (svc || /^\s*service\s+\S+\s+gemport\s+\d+\s+vlan\s+\d+/im.test(t)) style = 'service';
    else if (flowPppoe || /^\s*flow\s+mode\s+\d+/im.test(t)) style = 'flow';

    return {
        name: pick(/^\s*name\s+(\S.*?)\s*$/im),
        description: pick(/^\s*description\s+(\S.*?)\s*$/im),
        tcontName: pick(/^\s*tcont\s+\d+\s+name\s+(\S+)\s+profile\s+\S+/im),
        tcontProfile: pick(/^\s*tcont\s+\d+(?:\s+name\s+\S+)?\s+profile\s+(\S+)/im),
        downProfile: pick(/gemport\s+\d+\s+traffic-limit\s+downstream\s+(\S+)/i),
        vlan: sp ? Number(sp[2]) : null,
        userVlan: sp ? Number(sp[1]) : null,
        style,
        pppoeUsername: pp ? pp[1] : null,
        pppoePassword: pp ? pp[2] : null,
        vlanProfile: pick(/vlan-profile\s+(\S+)/i),
        // only "on" when every standard line is there; a partial set is left as unknown lines
        securityMgmt: SECURITY_MGMT_LINES.every(l => t.includes(l))
    };
}

const normalizeLine = (l) => cli.redactSecrets(l.trim().replace(/\s+/g, ' '));

// Lines in the ONU's config that the registration template would NOT recreate.
// A re-provision would lose them, so it is refused when there are any.
function findUnknownLines(text, form) {
    let rendered;
    try {
        rendered = buildRegisterPlan({
            ...form, slot: 1, pon: 1, onuId: 1, onuType: 'X', serial: 'AAAAAAAA',
            name: form.name ?? 'x', save: false
        }).steps.filter(s => s.mode === 'onu-if' || s.mode === 'mng').map(s => normalizeLine(s.command));
    } catch (err) {
        return { lines: null, error: err.message };
    }

    const known = new Set(rendered);
    const lines = cli.unwrap(text).split(/\r?\n/)
        .map(l => l.trim())
        .filter(l => l && l !== '!' && !/^(interface|pon-onu-mng)\s/i.test(l))
        .filter(l => !known.has(normalizeLine(l)));

    return { lines, error: null };
}

// ------------------------------------------------------------ reprovision

// Re-provision = "change only what changed". The old and the wanted form are
// compared field by field and a command is produced ONLY for a field that
// differs. Nothing is deleted, re-registered or re-created: an unchanged
// tcont / gemport / service-port / PPPoE line is never sent again (the OLT
// answers "The service is already existed" if it is). Every step carries the
// command that restores its old value, so a failure is undone precisely.
function buildReprovisionPlan({ oldForm, newForm }) {
    const slot = Number(newForm.slot), pon = Number(newForm.pon), onuId = Number(newForm.onuId);
    const onuIndex = cli.onuIndexOf(slot, pon, onuId);     // throws on out-of-range
    const oltIf = cli.oltIfName(slot, pon);
    const onuIf = cli.onuIfName(slot, pon, onuId);

    const s = (v) => (v === undefined || v === null ? '' : String(v).trim());
    const style = oldForm.style;

    if (s(newForm.style) && s(newForm.style) !== style) {
        throw new PlanError('The management style (service / flow) cannot be changed in place', 'style');
    }

    const oltSteps = [], ifSteps = [], mngSteps = [];

    // --- type / serial
    const newType = s(newForm.onuType) || s(oldForm.onuType);
    const newSn = (s(newForm.serial) || s(oldForm.serial)).toUpperCase();
    const oldType = s(oldForm.onuType);
    const oldSn = s(oldForm.serial).toUpperCase();
    if (newType !== oldType || newSn !== oldSn) {
        check('onuType', newType, 'onuType');
        check('serial', newSn, 'serial');
        oltSteps.push(step(`onu ${onuId} type ${newType} sn ${newSn}`, 'olt-if',
            oldType && oldSn ? [`onu ${onuId} type ${oldType} sn ${oldSn}`] : undefined));
    }

    // --- name / description
    if (s(newForm.name) !== s(oldForm.name)) {
        const name = check('name', s(newForm.name), 'name');
        ifSteps.push(step(`name ${name}`, 'onu-if', [oldForm.name ? `name ${s(oldForm.name)}` : 'no name']));
    }
    if (s(newForm.description) !== s(oldForm.description)) {
        const desc = optional('description', newForm.description, 'description');
        ifSteps.push(step(desc ? `description ${desc}` : 'no description', 'onu-if',
            [s(oldForm.description) ? `description ${s(oldForm.description)}` : 'no description']));
    }

    // --- T-CONT (profile and/or its name)
    if (s(newForm.tcontProfile) !== s(oldForm.tcontProfile) || s(newForm.tcontName) !== s(oldForm.tcontName)) {
        const tp = check('profile', s(newForm.tcontProfile), 'tcontProfile');
        const tn = optional('profile', newForm.tcontName, 'tcontName');
        const line = (n, p) => (n ? `tcont 1 name ${n} profile ${p}` : `tcont 1 profile ${p}`);
        ifSteps.push(step(line(tn, tp), 'onu-if',
            [s(oldForm.tcontProfile) ? line(s(oldForm.tcontName) || null, s(oldForm.tcontProfile)) : 'no tcont 1']));
    }

    // --- downstream limit
    if (s(newForm.downProfile) !== s(oldForm.downProfile)) {
        const dp = optional('profile', newForm.downProfile, 'downProfile');
        const on = (p) => `gemport 1 traffic-limit downstream ${p}`;
        const off = 'no gemport 1 traffic-limit downstream';
        ifSteps.push(step(dp ? on(dp) : off, 'onu-if', [s(oldForm.downProfile) ? on(s(oldForm.downProfile)) : off]));
    }

    // --- VLAN
    if (s(newForm.vlan) !== s(oldForm.vlan)) {
        const v = vlan(newForm.vlan, 'vlan');
        const ov = Number(oldForm.vlan);
        const oldSp = `service-port 1 vport 1 user-vlan ${Number(oldForm.userVlan ?? ov)} vlan ${ov}`;

        // the OLT does not overwrite a service-port with another VLAN: drop it, then add it again
        ifSteps.push(step('no service-port 1', 'onu-if', [oldSp]));
        ifSteps.push(step(`service-port 1 vport 1 user-vlan ${v} vlan ${v}`, 'onu-if', ['no service-port 1']));

        if (style === 'flow') {
            mngSteps.push(step(`flow 1 pri 0 vlan ${v}`, 'mng', [`flow 1 pri 0 vlan ${ov}`]));
            mngSteps.push(step(`vlan-filter iphost 1 pri 0 vlan ${v}`, 'mng', [`vlan-filter iphost 1 pri 0 vlan ${ov}`]));
        } else {
            mngSteps.push(step(`service HSI gemport 1 vlan ${v}`, 'mng', [`service HSI gemport 1 vlan ${ov}`]));
        }
    }

    // --- PPPoE
    const oldUser = s(oldForm.pppoeUsername);
    const newUser = s(newForm.pppoeUsername);
    const newPass = s(newForm.pppoePassword);
    const newVp = s(newForm.vlanProfile) || s(oldForm.vlanProfile);

    const pppoeLine = (u, p, vp) => style === 'flow'
        ? `pppoe 1 nat enable user ${u} password ${p}`
        : `wan-ip 1 mode pppoe username ${u} password ${p} vlan-profile ${vp} host 1`;
    const pppoeOff = style === 'flow' ? 'no pppoe 1' : 'no wan-ip 1';
    const oldPppoeLine = oldUser
        ? pppoeLine(oldUser, s(oldForm.pppoePassword), s(oldForm.vlanProfile))
        : pppoeOff;

    if (newUser) {
        const changed = newUser !== oldUser
            || (newPass && newPass !== s(oldForm.pppoePassword))
            || (style === 'service' && s(newForm.vlanProfile) && s(newForm.vlanProfile) !== s(oldForm.vlanProfile));
        if (changed) {
            const u = check('pppoeUser', newUser, 'pppoeUsername');
            const p = check('pppoePass', newPass || s(oldForm.pppoePassword), 'pppoePassword');
            const vp = style === 'service' ? check('profile', newVp, 'vlanProfile') : null;
            mngSteps.push(step(pppoeLine(u, p, vp), 'mng', [oldPppoeLine]));
        }
    } else if (oldUser) {
        mngSteps.push(step(pppoeOff, 'mng', [oldPppoeLine]));
    }

    // --- web-management allow list (flow style only)
    if (style === 'flow' && !!newForm.securityMgmt !== !!oldForm.securityMgmt) {
        const idOf = (l) => /^security-mgmt\s+(\d+)/.exec(l)[1];
        const ids = [...new Set(SECURITY_MGMT_LINES.map(idOf))];
        if (newForm.securityMgmt) {
            for (const l of SECURITY_MGMT_LINES) {
                const first = SECURITY_MGMT_LINES.find(x => idOf(x) === idOf(l)) === l;
                mngSteps.push(step(l, 'mng', first ? [`no security-mgmt ${idOf(l)}`] : undefined));
            }
        } else {
            for (const id of ids) {
                mngSteps.push(step(`no security-mgmt ${id}`, 'mng', SECURITY_MGMT_LINES.filter(l => idOf(l) === id)));
            }
        }
    }

    if (!oltSteps.length && !ifSteps.length && !mngSteps.length) {
        throw new PlanError('Nothing to change', null);
    }

    const steps = [step('configure terminal', 'config')];
    if (oltSteps.length) steps.push(step(`interface ${oltIf}`, 'olt-if'), ...oltSteps, step('exit', 'olt-if'));
    if (ifSteps.length) steps.push(step(`interface ${onuIf}`, 'onu-if'), ...ifSteps, step('exit', 'onu-if'));
    if (mngSteps.length) steps.push(step(`pon-onu-mng ${onuIf}`, 'mng'), ...mngSteps, step('exit', 'mng'));
    steps.push(step('exit', 'config'));
    if (newForm.save !== false) steps.push(step('write', 'exec'));

    return {
        kind: 'reprovision',
        slot, pon, onuId, onuIndex,
        serial: newSn,
        pppoeUsername: newUser || null,
        oltIf, onuIf,
        steps, rollback: null, createdAfterStep: -1,
        preview: steps.map(st => mask(st.command))
    };
}

function buildProfilePlan(target, data, { save = false } = {}) {
    const steps = [step('configure terminal', 'config')];

    switch (target) {
        case 'vlan':
            steps.push(step(`vlan ${data.id}`, 'vlan-mode'));
            steps.push(step('exit', 'vlan-mode'));
            break;
            
        case 'tcont':
            steps.push(step('gpon', 'gpon-mode'));
            
            // Build the dynamic T-CONT syntax based on type
            let tcontCmd = `profile tcont ${data.name} type ${data.type}`;
            if (data.type === 1) tcontCmd += ` fixed ${data.fixed}`;
            else if (data.type === 2) tcontCmd += ` assured ${data.assured}`;
            else if (data.type === 3) tcontCmd += ` assured ${data.assured} maximum ${data.maximum}`;
            else if (data.type === 4) tcontCmd += ` maximum ${data.maximum}`;
            else if (data.type === 5) tcontCmd += ` fixed ${data.fixed} assured ${data.assured} maximum ${data.maximum}`;
            else throw new PlanError(`Invalid T-CONT type: ${data.type}`, 'type');
            
            steps.push(step(tcontCmd, 'gpon-mode'));
            steps.push(step('exit', 'gpon-mode'));
            break;
            
        case 'traffic':
            steps.push(step('gpon', 'gpon-mode'));
            steps.push(step(`profile traffic ${data.name} sir ${data.sir} pir ${data.pir}`, 'gpon-mode'));
            steps.push(step('exit', 'gpon-mode'));
            break;
            
        case 'vlan-profile':
            steps.push(step('gpon', 'gpon-mode'));
            steps.push(step(`onu profile vlan ${data.name} tag-mode tag cvlan ${data.vlan}`, 'gpon-mode'));
            steps.push(step('exit', 'gpon-mode'));
            break;
            
        case 'onu-type':
            steps.push(step('pon', 'pon-mode'));
            steps.push(step(`onu-type ${data.name} gpon`, 'pon-mode'));
            if (data.description) steps.push(step(`onu-type ${data.name} gpon description ${data.description}`, 'pon-mode'));
            if (data.maxTcont !== undefined) steps.push(step(`onu-type ${data.name} gpon max-tcont ${data.maxTcont}`, 'pon-mode'));
            if (data.maxGemport !== undefined) steps.push(step(`onu-type ${data.name} gpon max-gemport ${data.maxGemport}`, 'pon-mode'));
            if (data.maxSwitch !== undefined) steps.push(step(`onu-type ${data.name} gpon max-switch-perslot ${data.maxSwitch}`, 'pon-mode'));
            if (data.maxFlow !== undefined) steps.push(step(`onu-type ${data.name} gpon max-flow-perswitch ${data.maxFlow}`, 'pon-mode'));
            if (data.maxIphost !== undefined) steps.push(step(`onu-type ${data.name} gpon max-iphost ${data.maxIphost}`, 'pon-mode'));
            steps.push(step('exit', 'pon-mode'));
            break;
            
        default:
            throw new PlanError(`Unknown profile target: ${target}`, 'target');
    }

    steps.push(step('exit', 'config'));
    if (save) steps.push(step('write', 'exec'));

    return {
        kind: `add-${target}`,
        steps,
        preview: steps.map(s => mask(s.command))
    };
}

function buildRemoveProfilePlan(target, nameOrId, { save = false } = {}) {
    const steps = [step('configure terminal', 'config')];

    switch (target) {
        case 'vlan':
            // 'no vlan' runs directly in config mode without entering a sub-mode
            steps.push(step(`no vlan ${nameOrId}`, 'config'));
            break;
            
        case 'tcont':
            steps.push(step('gpon', 'gpon-mode'));
            steps.push(step(`no profile tcont ${nameOrId}`, 'gpon-mode'));
            steps.push(step('exit', 'gpon-mode'));
            break;
            
        case 'traffic':
            steps.push(step('gpon', 'gpon-mode'));
            steps.push(step(`no profile traffic ${nameOrId}`, 'gpon-mode'));
            steps.push(step('exit', 'gpon-mode'));
            break;
            
        case 'vlan-profile':
            steps.push(step('gpon', 'gpon-mode'));
            steps.push(step(`no onu profile vlan ${nameOrId}`, 'gpon-mode'));
            steps.push(step('exit', 'gpon-mode'));
            break;
            
        case 'onu-type':
            steps.push(step('pon', 'pon-mode'));
            // Correct syntax inside pon mode omits 'gpon' at the end
            steps.push(step(`no onu-type ${nameOrId}`, 'pon-mode'));
            steps.push(step('exit', 'pon-mode'));
            break;
            
        default:
            throw new PlanError(`Unknown profile target: ${target}`, 'target');
    }

    // Outer exit: leaves config mode to return to exec mode (ZXAN#)
    steps.push(step('exit', 'config'));
    if (save) steps.push(step('write', 'exec'));

    return {
        kind: `remove-${target}`,
        steps,
        preview: steps.map(s => mask(s.command))
    };
}

module.exports = {
    PlanError,
    parseOnuForm,
    findUnknownLines,
    buildReprovisionPlan,
    buildRegisterPlan,
    buildRemovePlan,
    buildEditPlan,
    buildUndoSteps,
    mask,
    SECURITY_MGMT_LINES,
    buildProfilePlan,
    buildRemoveProfilePlan
};