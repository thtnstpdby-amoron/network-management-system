const MAC_TABLE_BASE = '1.3.6.1.4.1.17409.2.3.2.4.2.1.4.6';

function decodeMacBinding(vb) {
    if (typeof vb.oid !== 'string' || !vb.oid.startsWith(MAC_TABLE_BASE + '.')) {
        return null;
    }

    const suffix = vb.oid.substring(MAC_TABLE_BASE.length + 1);
    const parts = suffix.split('.');

    if (parts.length !== 7) {
        return null;
    }

    const octets = parts.slice(0, 6).map(Number);
    const vlan = Number(parts[6]);

    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return null;
    }

    if (!Number.isInteger(vlan)) {
        return null;
    }

    const onuIndex = String(vb.value);

    if (!onuIndex || onuIndex === 'undefined') {
        return null;
    }

    const mac = octets
        .map((n) => n.toString(16).toUpperCase().padStart(2, '0'))
        .join(':');

    return { onuIndex, mac, vlan };
}

module.exports = {

    ONU: {
        IDENTITY: {
            BASE: '1.3.6.1.4.1.17409.2.8.4.1.1',
            INDEX_SUFFIX: '',
            COLUMNS: {
                NAME: '2',
                SERIAL: '3',
                VENDOR: '5',
                MODEL: '6',
                DISTANCE: '9',
                HARDWARE_VERSION: '14',
                LAST_ONLINE: '102',
                LAST_OFFLINE_REASON: '103'
            }
        },

        STATUS: {
            BASE: '1.3.6.1.4.1.17409.2.8.4.2.1',
            INDEX_SUFFIX: '',
            COLUMNS: {
                SOFTWARE_VERSION: '2',
                ONLINE_STATUS: '7'
            }
        },

        OPTICAL: {
            BASE: '1.3.6.1.4.1.17409.2.8.4.4.1',
            INDEX_SUFFIX: '.0.0',
            COLUMNS: {
                RX_POWER: '4',
                TX_POWER: '5',
                BIAS_CURRENT: '6',
                VOLTAGE: '7',
                TEMPERATURE: '8'
            }
        },

        MAC_TABLE: {
            BASE: MAC_TABLE_BASE
        }
    },

    decodeMacBinding,

    ONU_STATUS: {
        0: 'offline',
        1: 'online',
        2: 'unknown',
        3: 'testing'
    },

    getPonId(index) {
        return ((Number(index) >> 12) & 0xFF) - 127;
    },

    getOnuId(index) {
        return Number(index) & 0xFFF;
    },

    getDisplaySerial(vendor, serial) {
        if (!vendor || !serial) return null;
        return vendor + serial.slice(-8);
    }
};