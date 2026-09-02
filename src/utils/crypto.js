

const crypto = require('crypto');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const ENC_PREFIX = 'enc:';

function getKey() {
    const keyHex = process.env.CREDENTIAL_ENCRYPTION_KEY;
    if (!keyHex) {
        throw new Error(
            'CREDENTIAL_ENCRYPTION_KEY is not set. Generate one with: ' +
            `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" ` +
            'and put it in your .env file.'
        );
    }
    const key = Buffer.from(keyHex, 'hex');
    if (key.length !== 32) {
        throw new Error('CREDENTIAL_ENCRYPTION_KEY must be a 64-character hex string (32 bytes).');
    }
    return key;
}

function encrypt(plaintext) {
    if (plaintext === undefined || plaintext === null || plaintext === '') return plaintext;

    const key = getKey();
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const payload = Buffer.concat([iv, authTag, encrypted]).toString('base64');
    return ENC_PREFIX + payload;
}

function decrypt(value) {
    if (value === undefined || value === null || value === '') return value;

    if (!isEncrypted(value)) {
        return value;
    }

    const key = getKey();
    const raw = Buffer.from(value.slice(ENC_PREFIX.length), 'base64');

    const iv = raw.subarray(0, IV_LENGTH);
    const authTag = raw.subarray(IV_LENGTH, IV_LENGTH + 16);
    const ciphertext = raw.subarray(IV_LENGTH + 16);

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
}

function isEncrypted(value) {
    return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

module.exports = { encrypt, decrypt, isEncrypted };
