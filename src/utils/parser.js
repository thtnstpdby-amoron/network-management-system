module.exports = {
    encodeLength: (len) => {
        if (len < 0x80) {
            return Buffer.from([len]);
        } else if (len < 0x4000) {
            return Buffer.from([(len >> 8) | 0x80, len & 0xFF]);
        } else if (len < 0x200000) {
            return Buffer.from([(len >> 16) | 0xC0, (len >> 8) & 0xFF, len & 0xFF]);
        } else if (len < 0x10000000) {
            return Buffer.from([(len >> 24) | 0xE0, (len >> 16) & 0xFF, (len >> 8) & 0xFF, len & 0xFF]);
        } else {
            return Buffer.from([0xF0, (len >> 24) & 0xFF, (len >> 16) & 0xFF, (len >> 8) & 0xFF, len & 0xFF]);
        }
    },

    decodeLength: (buffer) => {
        if (buffer.length < 1) return { len: 0, offset: 0 };
        const b = buffer[0];
        if ((b & 0x80) === 0x00) {
            return { len: b, offset: 1 };
        } else if ((b & 0xC0) === 0x80) {
            if (buffer.length < 2) return { len: 0, offset: 0 };
            return { len: ((b & ~0xC0) << 8) | buffer[1], offset: 2 };
        } else if ((b & 0xE0) === 0xC0) {
            if (buffer.length < 3) return { len: 0, offset: 0 };
            return { len: ((b & ~0xE0) << 16) | (buffer[1] << 8) | buffer[2], offset: 3 };
        } else if ((b & 0xF0) === 0xE0) {
            if (buffer.length < 4) return { len: 0, offset: 0 };
            return { len: ((b & ~0xF0) << 24) | (buffer[1] << 16) | (buffer[2] << 8) | buffer[3], offset: 4 };
        } else if (b === 0xF0) {
            if (buffer.length < 5) return { len: 0, offset: 0 };
            return { len: (buffer[1] << 24) | (buffer[2] << 16) | (buffer[3] << 8) | buffer[4], offset: 5 };
        }
        return { len: 0, offset: 0 };
    },

    buildCommandPayload: (words) => {
        let payload = Buffer.alloc(0);
        for (const word of words) {
            const wordBuffer = Buffer.from(word, 'utf8');
            payload = Buffer.concat([payload, module.exports.encodeLength(wordBuffer.length), wordBuffer]);
        }
        payload = Buffer.concat([payload, Buffer.from([0x00])]);
        return payload;
    },

    parseSentence: (sentenceWords) => {
        if (sentenceWords.length === 0) return null;
        const type = sentenceWords[0];

        let parsed = { status: '', data: {}, tag: null };

        if (type === '!re') parsed.status = 'data';
        else if (type === '!done') parsed.status = 'done';
        else if (type === '!trap' || type === '!fatal') parsed.status = 'error';

        for (let i = 1; i < sentenceWords.length; i++) {
            const word = sentenceWords[i];
            if (word.startsWith('.tag=')) {
                parsed.tag = word.substring(5);
            } else if (word.startsWith('=')) {
                const equalIndex = word.indexOf('=', 1);
                if (equalIndex > -1) {
                    const key = word.substring(1, equalIndex);
                    const value = word.substring(equalIndex + 1);
                    parsed.data[key] = value;
                }
            }
        }
        return parsed;
    }
};