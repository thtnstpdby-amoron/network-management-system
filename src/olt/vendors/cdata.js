const PON_CODES = {
    18: 1,
    22: 2,
    26: 3,
    30: 4,
    34: 5,
    39: 6,
    43: 7,
    47: 8
};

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
        }
    },

    ONU_STATUS: {
        0: 'offline',
        1: 'online',
        2: 'unknown',
        3: 'testing'
    },

    getPonId(index) {
        const code = Number(String(index).substring(2, 4));

        return PON_CODES[code] ?? null;
    },

    getDisplaySerial(vendor, serial) {
        if (!vendor || !serial) return null;
        return vendor + serial.slice(-8);
    }
};