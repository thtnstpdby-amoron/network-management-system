const { parseCookies } = require('../utils/cookies.js');
const authService = require('../services/authService.js');

function attachSession(req, res, next) {
    const cookies = parseCookies(req);
    const token = cookies[authService.COOKIE_NAME];
    req.sessionToken = token;
    req.session = authService.getSession(token);
    next();
}

function requirePageAuth(req, res, next) {
    if (req.session) return next();
    res.redirect('/login.html');
}

function requireApiAuth(req, res, next) {
    if (req.session) return next();
    res.status(401).json({ error: 'Not authenticated.' });
}

module.exports = { attachSession, requirePageAuth, requireApiAuth };
