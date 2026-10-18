const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger.js');
const { encrypt, decrypt, isEncrypted } = require('../utils/crypto.js');
const { DEFAULT_SNMP_PORT, DEFAULT_SNMP_VERSION } = require('./oltConstants.js');
const areaService = require('../services/areaService.js');
const DB_FILE = path.join(__dirname, '../data/oltlist.json');
const ENCRYPTED_FIELDS = ['ip', 'port', 'community', 'snmpVersion', 'sshUsername', 'sshPassword', 'enablePassword', 'sshPort'];

function ensureStoreExists() {
    if (!fs.existsSync(DB_FILE)) {
        fs.writeFileSync(DB_FILE, JSON.stringify([]));
    }
}
ensureStoreExists();

function withDecryptedFields(olt) {
    if (!olt) return olt;

    try {
        const result = { ...olt };
        for (const field of ENCRYPTED_FIELDS) {
            if (result[field] === undefined) continue;
            result[field] = decrypt(result[field]);
        }
        if (result.port !== undefined && result.port !== null) {
            result.port = Number(result.port);
        }
        if (result.sshPort !== undefined && result.sshPort !== null && result.sshPort !== '') {
            result.sshPort = Number(result.sshPort);
        }
        return result;
    } catch (err) {
        logger.error('OLT-STORE', `Failed to decrypt OLT "${olt.name}" (${olt.id}): ${err.message}`);
        return { ...olt, ip: null, port: null, community: null, snmpVersion: null, _decryptionFailed: true };
    }
}

function withEncryptedFields(olt) {
    if (!olt) return olt;

    const result = { ...olt };
    for (const field of ENCRYPTED_FIELDS) {
        if (result[field] === undefined) continue;
        if (isEncrypted(result[field])) continue;
        result[field] = encrypt(result[field]);
    }
    return result;
}

function getOlts() {
    try {
        const raw = fs.readFileSync(DB_FILE, 'utf8');
        if (!raw || raw.trim() === '') return [];
        const olts = JSON.parse(raw);
        return olts.map(withDecryptedFields);
    } catch (err) {
        logger.error('OLT-STORE', 'Error reading oltlist.json, resetting to empty list.', err.message);
        return [];
    }
}

function saveOlts(olts) {
    const encrypted = olts.map(withEncryptedFields);
    fs.writeFileSync(DB_FILE, JSON.stringify(encrypted, null, 2));
}

// Repoints every OLT tagged with `oldName` over to `newName` (pass '' to
// clear the field, e.g. when the area itself was deleted). Returns how
// many OLTs were touched, for a confirmation message. Devices reference
// an area by name rather than id (see schema.sql), so this is how that
// cross-storage reference is kept in sync with the areas table.
function renameArea(oldName, newName) {
    const olts = getOlts();
    let changed = 0;
    const next = olts.map(o => {
        if (o.area !== oldName) return o;
        changed++;
        return { ...o, area: newName };
    });
    if (changed) saveOlts(next);
    return changed;
}

async function addOlt(olt) {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const olts = raw && raw.trim() ? JSON.parse(raw) : [];

    if (olt.area) await areaService.ensureArea(olt.area);

    const newOlt = withEncryptedFields({
        port: DEFAULT_SNMP_PORT,
        snmpVersion: DEFAULT_SNMP_VERSION,
        ...olt,
        id: Date.now().toString(),
    });
    olts.push(newOlt);
    fs.writeFileSync(DB_FILE, JSON.stringify(olts, null, 2));

    return withDecryptedFields(newOlt);
}

function deleteOlt(id) {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const olts = raw && raw.trim() ? JSON.parse(raw) : [];
    const next = olts.filter(o => o.id !== id);
    fs.writeFileSync(DB_FILE, JSON.stringify(next, null, 2));
}

async function updateOlt(id, updates) {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const olts = raw && raw.trim() ? JSON.parse(raw) : [];

    const index = olts.findIndex(o => o.id === id);
    if (index === -1) return null;

    if (updates.area) await areaService.ensureArea(updates.area);

    const decrypted = withDecryptedFields(olts[index]);
    const merged = withEncryptedFields({ ...decrypted, ...updates, id });

    olts[index] = merged;
    fs.writeFileSync(DB_FILE, JSON.stringify(olts, null, 2));

    return withDecryptedFields(merged);
}

function findOlt(id) {
    return getOlts().find(o => o.id === id);
}

module.exports = { getOlts, saveOlts, addOlt, deleteOlt, updateOlt, findOlt, renameArea };
