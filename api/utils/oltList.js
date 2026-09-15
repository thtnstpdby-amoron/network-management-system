const fs = require('fs');

const JSON_PATH = process.env.ONU_LIST_JSON_PATH;

let cache = {
  mtimeMs: null,
  map: new Map(),
};

function loadIfChanged() {
  if (!JSON_PATH) {
    throw new Error(
      'ONU_LIST_JSON_PATH is not set in .env — cannot locate oltlist.json'
    );
  }

  let stat;
  try {
    stat = fs.statSync(JSON_PATH);
  } catch (err) {
    throw new Error(`Cannot read oltlist.json at "${JSON_PATH}": ${err.message}`);
  }

  if (cache.mtimeMs === stat.mtimeMs) {
    return;
  }

  const raw = fs.readFileSync(JSON_PATH, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`oltlist.json is not valid JSON: ${err.message}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error('oltlist.json is expected to be a top-level array');
  }

  const map = new Map();
  for (const entry of parsed) {
    if (entry && entry.id != null) {
      map.set(String(entry.id), {
        id: String(entry.id),
        name: entry.name != null ? String(entry.name) : null,
      });
    }
  }

  cache = { mtimeMs: stat.mtimeMs, map };
}

function getOltById(id) {
  loadIfChanged();
  return cache.map.get(String(id)) || null;
}

function getAllOlts() {
  loadIfChanged();
  return cache.map;
}

module.exports = { getOltById, getAllOlts };
