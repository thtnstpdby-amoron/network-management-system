

require('dotenv').config({
    path: process.env.NODE_ENV === 'production' ? '.env.production' : '.env.development'
});

const fs = require('fs');
const path = require('path');
const { encrypt, isEncrypted } = require('../utils/crypto.js');

const DB_FILE = path.join(__dirname, '../data/devicelist.json');
const ENCRYPTED_FIELDS = ['ip', 'username', 'port', 'password'];

function main() {
    if (!fs.existsSync(DB_FILE)) {
        console.log('[MIGRATE] No devicelist.json found, nothing to do.');
        return;
    }

    const routers = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    let changedFieldCount = 0;
    let changedRouterCount = 0;

    const updated = routers.map(router => {
        const result = { ...router };
        let routerChanged = false;

        for (const field of ENCRYPTED_FIELDS) {
            if (result[field] === undefined || isEncrypted(result[field])) continue;
            result[field] = encrypt(result[field]);
            changedFieldCount++;
            routerChanged = true;
        }

        if (routerChanged) changedRouterCount++;
        return result;
    });

    if (changedFieldCount === 0) {
        console.log('[MIGRATE] All entries already fully encrypted, nothing to do.');
        return;
    }

    const backupPath = DB_FILE + `.pre-encrypt-backup-${Date.now()}`;
    fs.copyFileSync(DB_FILE, backupPath);

    fs.writeFileSync(DB_FILE, JSON.stringify(updated, null, 2));

    console.log(`[MIGRATE] Encrypted ${changedFieldCount} field(s) across ${changedRouterCount} router(s).`);
    console.log(`[MIGRATE] Backup of the old (plaintext) file saved to: ${backupPath}`);
    console.log('[MIGRATE] Delete that backup once you\'ve confirmed the app still logs into your routers correctly.');
}

main();
