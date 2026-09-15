function requireApiKey(req, res, next) {
  const expected = process.env.INTERNAL_API_KEY;

  if (!expected) {
    console.error('[auth] INTERNAL_API_KEY is not set in .env — refusing all requests');
    return res.status(500).json({ error: 'Server misconfigured' });
  }

  const header = req.headers['authorization'] || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || token !== expected) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  next();
}

module.exports = { requireApiKey };
