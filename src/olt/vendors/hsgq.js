module.exports = {

    ONU: {
        IDENTITY: {
            BASE: '1.3.6.1.4.1.50224.3.3.2.1',
            INDEX_SUFFIX: '',
            COLUMNS: {
                NAME: '2',
                MAC: '7',
                VENDOR: '25',
                MODEL: '26',
                DISTANCE: '15'
            }
        },

        STATUS: {
            BASE: '1.3.6.1.4.1.50224.3.3.2.1',
            INDEX_SUFFIX: '',
            COLUMNS: {
                SOFTWARE_VERSION: '13',
                ONLINE_STATUS: '8'
            }
        },

        OPTICAL: {
            BASE: '1.3.6.1.4.1.50224.3.3.3.1',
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
        1: 'online',
        2: 'offline'
    },

    getPonId(index) {
        return Math.floor((Number(index) - 16777473) / 256) + 1;
    },

    getOnuId(index) {
        return ((Number(index) - 16777473) % 256) + 1;
    },

    getDisplaySerial(vendor, serial) {
        if (!vendor || !serial) return null;
        return vendor + serial.slice(-8);
    }
};