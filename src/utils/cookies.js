function parseCookies(req) {
    const header = req.headers && req.headers.cookie;
    const cookies = {};
    if (!header) return cookies;

    header.split(';').forEach(pair => {
        const idx = pair.indexOf('=');
        if (idx === -1) return;
        const key = pair.slice(0, idx).trim();
        const value = pair.slice(idx + 1).trim();
        if (!key) return;
        try {
            cookies[key] = decodeURIComponent(value);
        } catch (err) {
            cookies[key] = value;
        }
    });

    return cookies;
}

function serializeCookie(name, value, options = {}) {
    let str = `${name}=${encodeURIComponent(value)}`;

    if (options.maxAge != null) {
        str += `; Max-Age=${Math.floor(options.maxAge / 1000)}`;
    }
    str += `; Path=${options.path || '/'}`;
    if (options.httpOnly) str += '; HttpOnly';
    if (options.sameSite) str += `; SameSite=${options.sameSite}`;
    if (options.secure) str += '; Secure';

    return str;
}

module.exports = { parseCookies, serializeCookie };
