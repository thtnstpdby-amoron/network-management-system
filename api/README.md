# NMS ONU API (V1 — read-only)

A small standalone Express service that exposes ONU data over HTTP for another
program to consume. It does **not** talk to the OLTs or ONUs itself — it only
reads what your main NMS app has already written to Postgres, plus the
`id`/`name` of each OLT from `oltlist.json`. It cannot edit or trigger anything.

## 1. Where to put this folder

Place it as a sibling of your NMS app, e.g.:

```
/your/nms/root/
├── src/                <- existing app
├── .env                <- existing shared .env
└── api-onu/             <- this folder
    ├── server.js
    ├── ...
```

`server.js` loads `../.env` relative to itself by default. If your layout is
different, set `ENV_PATH=/absolute/path/to/.env` as an environment variable
when starting the process instead.

## 2. Install

```bash
cd api-onu
npm install
```

## 3. Add these keys to your EXISTING shared `.env`

See `.env.example` in this folder for the full block to copy in. You need:

- `ONU_API_PORT` — port for this service (pick something unused, e.g. 4001)
- `INTERNAL_API_KEY` — a long random string; the other program must send it
  back as `Authorization: Bearer <value>`
- `ONU_LIST_JSON_PATH` — absolute path to `oltlist.json`

Everything else (`DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`) is
reused as-is from what's already in your `.env` — nothing new to add there.

**Double-check the JSON path** — during setup two different paths came up
(`/opt/nms/src/data/oltlist.json` vs `/home/user/opt/nms/src/data/oltlist.json`).
Set `ONU_LIST_JSON_PATH` to whichever is actually correct on your server.

## 4. Run

```bash
npm start
```

You should see log lines confirming the port, the `.env` path it loaded, and
the `oltlist.json` path it's using. If `oltlist.json` can't be found, the
`/api/onus` and `/api/olts` endpoints will return a 500 with a clear error
message rather than crashing silently.

## 5. Endpoints

All `/api/*` routes require the header:

```
Authorization: Bearer <INTERNAL_API_KEY>
```

| Method | Path              | Description                                      |
|--------|-------------------|---------------------------------------------------|
| GET    | `/health`         | Unauthenticated liveness check                    |
| GET    | `/api/olts`       | List of `{ id, name }` for every known OLT        |
| GET    | `/api/onus`       | List of all ONUs (see shape below)                |
| GET    | `/api/onus?olt_id=123` | ONUs filtered to one OLT                     |
| GET    | `/api/onus/:olt_id/:onu_index` | Single ONU by OLT id + its index on that OLT |

### Example response — `GET /api/onus`

```json
{
  "count": 2,
  "data": [
    {
      "olt_id": "1789027557864",
      "onu_index": "1010012",
      "onu_id": 14,
      "pppoe_router_id": null,
      "pppoe_username": null,
      "created_at": "2026-08-01T02:11:00.000Z",
      "updated_at": "2026-08-01T02:11:00.000Z",
      "odp_id": 3,
      "odp_name": "ODP-Jember-04",
      "latitude": -8.1723,
      "longitude": 113.7012,
      "splitter_ports": 8,
      "area_id": 2,
      "area_name": "Jember Kota",
      "serial": "CDAT1A2B3C4D",
      "status": "online",
      "rx_power_dbm": -18.4,
      "distance_meters": 1240,
      "onu_name": "ONU-Budi",
      "vendor": "CDATA",
      "display_serial": "CDAT-3C4D",
      "mac": null,
      "model": "FD511GW",
      "hardware_version": "1.0",
      "last_online": "2026-09-11T03:58:00.000Z",
      "last_offline_reason": "PowerOff",
      "status_code": 1,
      "software_version": "V2.3.1",
      "tx_power_dbm": 2.1,
      "bias_current_ma": 12.4,
      "voltage_v": 3.3,
      "temperature_c": 45.2,
      "metrics_recorded_at": "2026-09-11T04:00:00.000Z",
      "olt": {
        "id": "1789027557864",
        "name": "HSGQ_23"
      }
    }
  ]
}
```

This endpoint is now driven by `olt_onu_metrics`, not `onus` — every ONU
that's ever actually been polled will show up here, whether or not anyone
has opened it in the main app's UI yet. `onu_id`, `pppoe_*`, `odp_*`, and
`area_*` come from a `LEFT JOIN` against `onus`/`odps`/`olt_areas` and will
be `null` until that ONU has been registered/bound there — this is expected,
not an error, and just means "known to the poller, not yet bound in the app."

## 6. What this API deliberately does NOT do (V1 scope)

- No write/edit endpoints — pure read-only.
- No SNMP calls of its own — it only reads what's already in Postgres.
- No access to `port`, `ip`, `community`, `snmpVersion`, or the encrypted
  credential fields in `oltlist.json` — only `id` and `name` are ever parsed
  out of that file.
- No remote-proxy/webfig access — that's a separate feature discussed
  elsewhere, not part of this API.

## 7. Notes for whoever maintains this alongside the main NMS app

- `oltlist.json` is cached in memory and only re-read when its file
  modification time changes, so editing that file (e.g. renaming an OLT) is
  picked up automatically on the next request without needing a restart.
- If `INTERNAL_API_KEY` is missing from `.env`, the server intentionally
  refuses all `/api/*` requests with a 500 rather than running unauthenticated
  by accident.
- This process runs independently of the main NMS app (separate `npm start`,
  separate port) — restarting one does not affect the other.
