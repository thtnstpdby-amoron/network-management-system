function info(scope, message) {
    console.log(`[${scope}] ${message}`);
}

function warn(scope, message) {
    console.warn(`[${scope}] ${message}`);
}

function error(scope, message, detail) {
    if (detail !== undefined) {
        console.error(`[${scope}] ${message}`, detail);
    } else {
        console.error(`[${scope}] ${message}`);
    }
}

module.exports = { info, warn, error };
