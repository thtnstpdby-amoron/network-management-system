const path = require('path');

const envPath = process.env.ENV_PATH || path.join(__dirname, '..', '.env.production');
require('dotenv').config({ path: envPath });

const express = require('express');
const { requireApiKey } = require('./middleware/auth');
const onusRouter = require('./routes/onus');
const oltsRouter = require('./routes/olts');

const app = express();
const PORT = process.env.ONU_API_PORT || 4001;


app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.use('/api', requireApiKey);
app.use('/api/onus', onusRouter);
app.use('/api/olts', oltsRouter);

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.listen(PORT, () => {
  console.log(`[api] listening on port ${PORT}`);
  console.log(`[api] reading env from: ${envPath}`);
  console.log(`[api] reading OLT list from: ${process.env.ONU_LIST_JSON_PATH || '(not set!)'}`);
});
