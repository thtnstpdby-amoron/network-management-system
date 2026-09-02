const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger.js');
const { encrypt, decrypt, isEncrypted } = require('../utils/crypto.js');
const areaService = require('../services/areaService.js');

const DB_FILE = path.join(__dirname, '../data/devicelist.json');

const ENCRYPTED_FIELDS = ['ip', 'username', 'port', 'password'];

function ensureStoreExists() {
    if (!fs.existsSync(DB_FILE)) {
        fs.writeFileSync(DB_FILE, JSON.stringify([]));
    }
}
ensureStoreExists();

function withDecryptedFields(router) {
    if (!router) return router;

    try {
        const result = { ...router };
        for (const field of ENCRYPTED_FIELDS) {
            if (result[field] === undefined) continue;
            result[field] = decrypt(result[field]);
        }

        if (result.port !== undefined && result.port !== null) {
            result.port = Number(result.port);
        }
        return result;
    } catch (err) {
        logger.error('DEVICE-STORE', `Failed to decrypt router "${router.name}" (${router.id}): ${err.message}`);
        return { ...router, ip: null, username: null, port: null, password: null, _decryptionFailed: true };
    }
}

function withEncryptedFields(router) {
    if (!router) return router;

    const result = { ...router };
    for (const field of ENCRYPTED_FIELDS) {
        if (result[field] === undefined) continue;
        if (isEncrypted(result[field])) continue;
        result[field] = encrypt(result[field]);
    }
    return result;
}

function getRouters() {
    try {
        const raw = fs.readFileSync(DB_FILE, 'utf8');
        if (!raw || raw.trim() === '') return [];
        const routers = JSON.parse(raw);
        return routers.map(withDecryptedFields);
    } catch (err) {
        logger.error('DEVICE-STORE', 'Error reading devicelist.json, resetting to empty list.', err.message);
        return [];
    }
}

function saveRouters(routers) {
    const encrypted = routers.map(withEncryptedFields);
    fs.writeFileSync(DB_FILE, JSON.stringify(encrypted, null, 2));
}

// See oltStore.renameArea -- same idea, for routers.
function renameArea(oldName, newName) {
    const routers = getRouters();
    let changed = 0;
    const next = routers.map(r => {
        if (r.area !== oldName) return r;
        changed++;
        return { ...r, area: newName };
    });
    if (changed) saveRouters(next);
    return changed;
}

async function addRouter(router) {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const routers = raw && raw.trim() ? JSON.parse(raw) : [];

    if (router.area) await areaService.ensureArea(router.area);

    const newRouter = withEncryptedFields({ ...router, id: Date.now().toString() });
    routers.push(newRouter);
    fs.writeFileSync(DB_FILE, JSON.stringify(routers, null, 2));

    return withDecryptedFields(newRouter);
}

function deleteRouter(id) {

    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const routers = raw && raw.trim() ? JSON.parse(raw) : [];
    const next = routers.filter(r => r.id !== id);
    fs.writeFileSync(DB_FILE, JSON.stringify(next, null, 2));
}

async function updateRouter(id, updates) {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const routers = raw && raw.trim() ? JSON.parse(raw) : [];

    const index = routers.findIndex(r => r.id === id);
    if (index === -1) return null;

    if (updates.area) await areaService.ensureArea(updates.area);

    const decrypted = withDecryptedFields(routers[index]);
    const merged = withEncryptedFields({ ...decrypted, ...updates, id });

    routers[index] = merged;
    fs.writeFileSync(DB_FILE, JSON.stringify(routers, null, 2));

    return withDecryptedFields(merged);
}

function findRouter(id) {
    return getRouters().find(r => r.id === id);
}

module.exports = { getRouters, saveRouters, addRouter, deleteRouter, updateRouter, findRouter, renameArea };
