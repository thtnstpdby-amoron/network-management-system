const express = require('express');
const { getAllOlts } = require('../utils/oltList');

const router = express.Router();

router.get('/', (req, res) => {
  try {
    const map = getAllOlts();
    res.json({ count: map.size, data: Array.from(map.values()) });
  } catch (err) {
    console.error('[GET /olts]', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
