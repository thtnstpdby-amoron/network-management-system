// ZTE C300 / C320 (V2.1.0) GPON OLT profile.
//
// OIDs were taken from the snmp-olt-zte v3.3.4 source (config/oid_generator.go,
// internal/usecase/onu.go, internal/trap/listener.go). Unlike the other vendors,
// ZTE spreads one ONU over several tables and two different index spaces:
//
//   ONU-ID space  (enterprise 3902.1082)  row index = <ifIdx>.<onuId>
//       ifIdx = 0x11010000 + slot*0x100 + pon           (285278208 + slot*256 + pon)
//   TYPE space    (enterprise 3902.1012)  row index = <typeIdx>.<onuId>
//       typeIdx = 0x10000000 + slot*0x10000 + pon*0x100 (268435456 + slot*65536 + pon*256)
//
// The NMS row index is the ONU-ID space one, e.g. "285278465.1" = slot 1, pon 1, onu 1.
// Tables that live in the TYPE space are declared under ONU.EXTRA and translated
// with mapIndex().

const ONU_ID_IFINDEX_BASE = 285278208;   // 0x11010000
const ONU_ID_SLOT_STRIDE = 256;          // 0x100
const TYPE_IFINDEX_BASE = 268435456;     // 0x10000000
const TYPE_SLOT_STRIDE = 65536;          // 0x10000
const TYPE_PON_STRIDE = 256;             // 0x100

const MAX_SLOT = 30;
const MAX_PON = 16;

function decodeIndex(index) {
    const parts = String(index).split('.');
    const ifIdx = Number(parts[0]);
    const onuId = Number(parts[1]);
    const n = ifIdx - ONU_ID_IFINDEX_BASE;
    const slot = Math.floor(n / ONU_ID_SLOT_STRIDE);
    const pon = n % ONU_ID_SLOT_STRIDE;

    if (!Number.isInteger(ifIdx) || !Number.isInteger(onuId) ||
        n < 1 || slot < 1 || slot > MAX_SLOT || pon < 1 || pon > MAX_PON) {
        return null;
    }
    return { slot, pon, onuId };
}

// ONU-ID space index -> TYPE space index (same ONU, different table family).
function toTypeIndex(index) {
    const d = decodeIndex(index);
    if (!d) return null;
    const typeIdx = TYPE_IFINDEX_BASE + d.slot * TYPE_SLOT_STRIDE + d.pon * TYPE_PON_STRIDE;
    return `${typeIdx}.${d.onuId}`;
}

function text(value) {
    if (value === undefined || value === null) return null;
    const s = Buffer.isBuffer(value) ? value.toString('latin1') : String(value);
    const clean = s.replace(/\u0000/g, '').trim();
    return clean === '' ? null : clean;
}

// Serial comes as "ZTEGC1234567" or, on some firmware, "1,ZTEGC1234567".
function decodeSerial(value) {
    const s = text(value);
    if (!s) return null;
    return s.startsWith('1,') ? s.slice(2) : s;
}

// ZTE optical power: raw * 0.002 - 30 (dBm). 65535 / absurd values = "no signal".
function decodeOpticalPower(raw) {
    if (raw === null || raw === undefined) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n >= 65535) return null;
    const dbm = n * 0.002 - 30;
    return dbm > 10 || dbm < -60 ? null : Math.round(dbm * 100) / 100;
}

// 8-byte DateAndTime: year(2,BE) month day hour min sec (reserved).
function decodeDateTime(value) {
    if (!Buffer.isBuffer(value) || value.length < 7) return null;
    const year = value.readUInt16BE(0);
    const [month, day, hour, min, sec] = [value[2], value[3], value[4], value[5], value[6]];
    if (year < 1970 || month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || min > 59 || sec > 59) {
        return null;
    }
    const p = (n) => String(n).padStart(2, '0');
    return `${year}-${p(month)}-${p(day)} ${p(hour)}:${p(min)}:${p(sec)}`;
}

const OFFLINE_REASON = {
    1: 'Unknown', 2: 'LOS', 3: 'LOSi', 4: 'LOFi', 5: 'SFi', 6: 'LOAi', 7: 'LOAMi',
    8: 'AuthFail', 9: 'PowerOff', 10: 'DeactiveSucc', 11: 'DeactiveFail', 12: 'Reboot', 13: 'Shutdown'
};

function decodeOfflineReason(value) {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? (OFFLINE_REASON[n] ?? 'Unknown') : null;
}

function decodeNumber(value) {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

module.exports = {

    // SSH/CLI driver used by the configuration module (src/olt/ssh).
    cli: require('../ssh/zteCli.js'),

    ONU: {
        IDENTITY: {
            BASE: '1.3.6.1.4.1.3902.1082.500.10.2.3.3.1',
            INDEX_SUFFIX: '',
            COLUMNS: {
                NAME: '2',
                SERIAL: '18'
            },
            DECODE: {
                SERIAL: decodeSerial
            }
        },

        STATUS: {
            BASE: '1.3.6.1.4.1.3902.1082.500.10.2.3.8.1',
            INDEX_SUFFIX: '',
            COLUMNS: {
                ONLINE_STATUS: '4'
            }
        },

        OPTICAL: {
            BASE: '1.3.6.1.4.1.3902.1082.500.20.2.2.2.1',
            INDEX_SUFFIX: '.1',
            COLUMNS: {
                RX_POWER: '10'
            }
        },

        // Extra tables that do not fit IDENTITY/STATUS/OPTICAL (other base, other
        // index space, or need a custom decoder). Polled with the slow loop.
        EXTRA: [
            {
                BASE: '1.3.6.1.4.1.3902.1082.500.10.2.3.3.1',
                INDEX_SUFFIX: '',
                FIELDS: {
                    description: { COLUMN: '3', decode: text }
                }
            },
            {
                BASE: '1.3.6.1.4.1.3902.1082.500.10.2.3.8.1',
                INDEX_SUFFIX: '',
                FIELDS: {
                    lastOnline: { COLUMN: '5', decode: decodeDateTime },
                    lastOffline: { COLUMN: '6', decode: decodeDateTime },
                    lastOfflineReason: { COLUMN: '7', decode: decodeOfflineReason }
                }
            },
            {
                BASE: '1.3.6.1.4.1.3902.1082.500.10.2.3.10.1',
                INDEX_SUFFIX: '',
                FIELDS: {
                    distanceMeters: { COLUMN: '2', decode: decodeNumber }
                }
            },
            {
                BASE: '1.3.6.1.4.1.3902.1012.3.50.11.2.1',
                INDEX_SUFFIX: '',
                mapIndex: toTypeIndex,
                FIELDS: {
                    model: { COLUMN: '17', decode: text }
                }
            },
            {
                BASE: '1.3.6.1.4.1.3902.1012.3.50.12.1.1',
                INDEX_SUFFIX: '.1',
                mapIndex: toTypeIndex,
                FIELDS: {
                    txPowerDbm: { COLUMN: '14', decode: decodeOpticalPower }
                }
            },
            {
                BASE: '1.3.6.1.4.1.3902.1012.3.50.16.1.1',
                INDEX_SUFFIX: '.1',
                mapIndex: toTypeIndex,
                FIELDS: {
                    ipAddress: { COLUMN: '10', decode: text }
                }
            }
        ]
    },

    // 1=Logging 2=LOS 3=Synchronization 4=Online 5=Dying Gasp 6=Auth Failed 7=Offline
    // The NMS treats everything except 'online' as not-online.
    ONU_STATUS: {
        1: 'logging',
        2: 'los',
        3: 'syncing',
        4: 'online',
        5: 'dying_gasp',
        6: 'auth_failed',
        7: 'offline'
    },

    // ZTE C300 Specific Hardware OIDs
    HARDWARE: {
        CPU: '1.3.6.1.4.1.3902.1082.10.1.2.4.1.9.1.1.10',
        RAM: '1.3.6.1.4.1.3902.1082.10.1.2.4.1.11.1.1.10'
    },

    // OPTICAL values use ZTE's own scaling instead of the default raw/100.
    convertOptical(field, raw) {
        if (field === 'RX_POWER' || field === 'TX_POWER') return decodeOpticalPower(raw);
        return null;
    },

    // pon_id is an INTEGER column and C300 has the same PON number on several
    // slots, so ponId = slot*100 + pon (slot 3 / pon 5 -> 305).
    getPonId(index) {
        const d = decodeIndex(index);
        return d ? d.slot * 100 + d.pon : null;
    },

    getOnuId(index) {
        const d = decodeIndex(index);
        return d ? d.onuId : null;
    },

    getPonLabel(index) {
        const d = decodeIndex(index);
        return d ? `${d.slot}/${d.pon}` : null;
    },

    // Serial is "ZTEG" + 8 hex; the first 4 chars are the GPON vendor id.
    finalizeIdentity(row) {
        if (row.serial) {
            row.vendor = row.serial.slice(0, 4);
            row.displaySerial = row.serial;
        }
        return row;
    },

    getDisplaySerial(vendor, serial) {
        return serial || null;
    },

    // Exposed for tests / the future config module.
    _internal: { decodeIndex, toTypeIndex, decodeSerial, decodeOpticalPower, decodeDateTime }
};
