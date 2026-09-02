const parser = require('../utils/parser.js');
function attachSentenceParser(socket, onSentence) {
    let buffer = Buffer.alloc(0);
    let currentSentence = [];

    socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);

        while (buffer.length > 0) {
            const { len, offset } = parser.decodeLength(buffer);
            if (offset === 0 || buffer.length < offset + len) break;

            const word = buffer.slice(offset, offset + len).toString('utf8');
            buffer = buffer.slice(offset + len);

            if (word === '') {
                const sentence = parser.parseSentence(currentSentence);
                currentSentence = [];
                if (sentence) onSentence(sentence);
            } else {
                currentSentence.push(word);
            }
        }
    });
}

module.exports = { attachSentenceParser };
