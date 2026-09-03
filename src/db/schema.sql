-- src/db/schema.sql
--
-- Run this once against your Postgres database to create the tables
-- the app needs. Safe to re-run (IF NOT EXISTS everywhere).
--
--   psql -h $DB_HOST -p $DB_PORT -U $DB_USER -d $DB_NAME -f src/db/schema.sql

CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    role VARCHAR(16) NOT NULL DEFAULT 'admin'
);

-- Existing databases won't get new columns automatically.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS role VARCHAR(32) NOT NULL DEFAULT 'admin';

-- Widen role in case it was created back when it was VARCHAR(16) --
-- 'SA(HAL)' fits in 16 too, but this leaves headroom for renaming later
-- without another migration.
ALTER TABLE users
    ALTER COLUMN role TYPE VARCHAR(32);

-- --- SA(HAL) migration (formerly: role='admin' + is_noc=TRUE flag) ---
--
-- The old model let "NOC" be a bolt-on flag on any admin account, which
-- meant more than one admin could be flagged NOC and an admin+NOC could
-- still be edited/deleted like any other admin. It's now its own role,
-- 'SA(HAL)' ("Super Admin (Highest Administrator Level)"), enforced
-- as a singleton at the application layer (see authService.js). This
-- block runs once: if the old is_noc column still exists, promote the
-- lowest-id admin that had it set to role='SA(HAL)', then drop the
-- column. If more than one admin had is_noc=TRUE, only the lowest id
-- is promoted automatically -- log in afterward and use the promote
-- endpoint to hand SA(HAL) to whichever account should actually hold
-- it, then double check no stray admin still needs attention.
DO $$
DECLARE
    promoted_id INTEGER;
    noc_count INTEGER;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'users' AND column_name = 'is_noc'
    ) THEN
        SELECT COUNT(*) INTO noc_count FROM users WHERE role = 'admin' AND is_noc = TRUE;

        IF noc_count > 0 THEN
            SELECT id INTO promoted_id
            FROM users WHERE role = 'admin' AND is_noc = TRUE
            ORDER BY id ASC LIMIT 1;

            UPDATE users SET role = 'SA(HAL)' WHERE id = promoted_id;

            IF noc_count > 1 THEN
                RAISE NOTICE 'SA(HAL) migration: % admins had is_noc=TRUE; only user id % was promoted to SA(HAL). Review the rest manually.', noc_count, promoted_id;
            ELSE
                RAISE NOTICE 'SA(HAL) migration: user id % promoted to SA(HAL).', promoted_id;
            END IF;
        ELSE
            RAISE NOTICE 'SA(HAL) migration: no is_noc admin found -- no automatic promotion. Create/promote a SA(HAL) account manually.';
        END IF;

        ALTER TABLE users DROP COLUMN is_noc;
    END IF;
END $$;

-- Areas are their own table (rather than a free-text column on users/
-- devices alone) so there's one canonical, browsable list -- routers and
-- OLTs reference an area by name (see devicelist.json/oltlist.json,
-- which live outside Postgres -- see src/services/areaService.js for how
-- that cross-storage reference is kept in sync), while users are
-- assigned areas through the join table below.
CREATE TABLE IF NOT EXISTS areas (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A user can cover more than one area (e.g. a technician responsible for
-- two neighborhoods), hence a join table rather than a single column.
CREATE TABLE IF NOT EXISTS user_areas (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    area_id INTEGER NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, area_id)
);

CREATE TABLE IF NOT EXISTS system_metrics (
    id BIGSERIAL PRIMARY KEY,
    router_id TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    cpu INTEGER,
    mem INTEGER
);

CREATE INDEX IF NOT EXISTS idx_system_metrics_lookup
    ON system_metrics (router_id, recorded_at);

CREATE TABLE IF NOT EXISTS interface_metrics (
    id BIGSERIAL PRIMARY KEY,
    router_id TEXT NOT NULL,
    interface_name TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    rx_speed REAL,
    tx_speed REAL
);

-- REAL (4 bytes) instead of DOUBLE PRECISION (8 bytes): these are
-- bandwidth readings, not values where 15 significant digits matter,
-- and this is the single highest-row-count table in the whole schema
-- (a row per interface per router every poll). Halves its footprint
-- for free. Safe to re-run on an existing install -- ALTER COLUMN
-- TYPE is a no-op cast if the column's already REAL.
ALTER TABLE interface_metrics
    ALTER COLUMN rx_speed TYPE REAL;

ALTER TABLE interface_metrics
    ALTER COLUMN tx_speed TYPE REAL;

CREATE INDEX IF NOT EXISTS idx_interface_metrics_lookup
    ON interface_metrics (router_id, interface_name, recorded_at);

-- Pre-aggregated hourly rollup of interface_metrics, feeding the \"2 Weeks\"
-- history window. That window's query groups raw rows into 1-hour buckets
-- anyway (see HISTORY_WINDOWS in src/config/constants.js), so storing the
-- data pre-aggregated at that exact granularity lets a 2-week chart read
-- ~336 rows/interface instead of aggregating raw rows every time the
-- window is opened. See src/services/dataRetention.js, which populates
-- this table and prunes both this and the raw table on a schedule --
-- raw rows live 24h, this hourly rollup lives 90 days (3 months), after
-- which both are purged for good.
CREATE TABLE IF NOT EXISTS interface_metrics_hourly (
    id BIGSERIAL PRIMARY KEY,
    router_id TEXT NOT NULL,
    interface_name TEXT NOT NULL,
    bucket_at TIMESTAMPTZ NOT NULL,
    rx_speed REAL,
    tx_speed REAL,
    UNIQUE (router_id, interface_name, bucket_at)
);

CREATE INDEX IF NOT EXISTS idx_interface_metrics_hourly_lookup
    ON interface_metrics_hourly (router_id, interface_name, bucket_at);

-- Alerts history for the Notification Bell and Log
CREATE TABLE IF NOT EXISTS system_alerts (
    id BIGSERIAL PRIMARY KEY,
    router_id TEXT,
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    read BOOLEAN DEFAULT FALSE,
    device_type TEXT,
    device_id TEXT,
    device_name TEXT,
    category TEXT
);

-- Migrate any existing installs created before device_type/device_id/
-- device_name/category existed. `router_id` is left in place rather than
-- dropped -- existing rows only ever had a router_id (PPPoE alerts were
-- the only kind that existed before OLTs/ONU alerts), so it's backfilled
-- into the new device_type/device_id columns instead of being discarded.
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS device_type TEXT;
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS device_id TEXT;
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS device_name TEXT;
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS category TEXT;

-- Area the alert's device belonged to *at the time the alert fired*.
-- Stored on the row itself (like device_name already is) rather than
-- joined against the live router/OLT list at read time, because a
-- device can be deleted or reassigned to a different area later and
-- the alert history should still reflect where it actually was when
-- it happened. NULL means either a legacy row from before this column
-- existed, or a device that had no area assigned -- both are treated
-- as NOC-admin-only, consistent with how unassigned devices are
-- already hidden from non-NOC sessions everywhere else (see
-- server.js's filterDevicesForSession / src/utils/areaAccess.js).
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS area TEXT;

UPDATE system_alerts
SET device_type = 'router', device_id = router_id
WHERE device_type IS NULL AND router_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_system_alerts_device
    ON system_alerts (device_type, device_id, created_at);

CREATE INDEX IF NOT EXISTS idx_system_alerts_area
    ON system_alerts (area, created_at);

-- Without this, an "X went offline" alert has no way to reflect that X
-- came back -- it just sits there looking perpetually current until a
-- person manually swipes it away, even minutes after the thing it was
-- about already recovered. resolved_at being NULL means "still down as
-- far as we know"; once set, the alert is treated as historical rather
-- than active (see getRecentNotifications' unread-badge logic and the
-- bell UI, which stop counting/highlighting a resolved alert without
-- requiring the person to have manually read it first).
--
-- downtime_ms is populated at the same time as resolved_at -- how long
-- the thing was actually down for, computed from when it was first
-- missed (not from when the debounce grace period finished confirming
-- it), so a NOC/admin reviewing history gets the real duration rather
-- than "grace period or longer".
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS downtime_ms BIGINT;

-- created_at is (correctly) "when this row was inserted" -- that's the
-- debounce CONFIRMATION moment, up to DISCONNECT_GRACE_MS after the outage
-- actually started, not when it started. occurred_at is the real start
-- time (the debouncer's missingSince, first poll that noticed it gone),
-- used for display ("went offline at") and any future duration math. The
-- two are kept as separate columns rather than backdating created_at
-- itself, since created_at is also what recency sorting/pruning relies on
-- elsewhere and shouldn't be given a second meaning. NULL means either a
-- legacy row from before this column existed, or an alert category with
-- no real "started at" concept -- falls back to created_at for display.
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS occurred_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_system_alerts_unresolved
    ON system_alerts (device_type, device_id, category) WHERE resolved_at IS NULL;


-- Activity / Audit Log
CREATE TABLE IF NOT EXISTS activity_log (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    category TEXT NOT NULL,
    action TEXT NOT NULL,
    status TEXT NOT NULL,

    actor_id INTEGER,
    actor_username TEXT,
    actor_role TEXT,

    target_type TEXT,
    target_id TEXT,

    detail JSONB,

    ip_address TEXT
);

CREATE INDEX IF NOT EXISTS idx_activity_log_created_at
    ON activity_log (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_log_category
    ON activity_log (category);

CREATE INDEX IF NOT EXISTS idx_activity_log_action
    ON activity_log (action);

CREATE INDEX IF NOT EXISTS idx_activity_log_status
    ON activity_log (status);

CREATE INDEX IF NOT EXISTS idx_activity_log_actor
    ON activity_log (actor_id);

-- Android PWA Push Subscriptions
CREATE TABLE IF NOT EXISTS push_subscriptions (
    id SERIAL PRIMARY KEY,
    endpoint TEXT UNIQUE NOT NULL,
    keys JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Which user this subscription belongs to. Without this, sendNotification()
-- had no way to know who a given browser endpoint belonged to, so it sent
-- every push to every subscription unconditionally -- the area/role scoping
-- added for the live in-app bell (system_alerts.area, see
-- notificationService.js) never applied to actual OS-level push, since
-- that path doesn't go through a session at all.
--
-- ON DELETE CASCADE: a subscription with no owning user is meaningless
-- (nothing to check its area/role access against), so it's removed along
-- with the user rather than left as an orphaned, permanently-unscoped row.
--
-- Nullable, not backfillable: existing rows from before this column
-- existed have no way to know who they belonged to. They're simply
-- excluded from sends (see sendNotification's JOIN below) until the
-- browser re-subscribes, which happens automatically the next time that
-- user opens the app while logged in (see client/js/core/push.js, which
-- already unconditionally re-POSTs the subscription on every load).
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;


-- ============================================================
-- OLT / ONU metrics
--
-- Formerly a separate schema-olt.sql, merged in here so the whole
-- database is a single file to run: psql -d your_db -f src/db/schema.sql
--
-- Deliberately NOT reusing interface_metrics/system_metrics: those are
-- shaped around RouterOS's specific fields (interface_name,
-- rx_speed/tx_speed) and forcing GPON ONU data (optical RX power,
-- distance, per-PON-port ONU counts) into that shape would be a worse
-- fit than just having its own table.
-- ============================================================

CREATE TABLE IF NOT EXISTS olt_onu_metrics (
    id BIGSERIAL PRIMARY KEY,
    olt_id TEXT NOT NULL,
    onu_index TEXT NOT NULL,
    serial TEXT,
    status TEXT NOT NULL,
    rx_power_dbm REAL,
    distance_meters REAL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE olt_onu_metrics
    ALTER COLUMN rx_power_dbm TYPE REAL;

ALTER TABLE olt_onu_metrics
    ALTER COLUMN distance_meters TYPE REAL;

CREATE INDEX IF NOT EXISTS idx_olt_onu_metrics_olt_recorded
    ON olt_onu_metrics (olt_id, recorded_at);

CREATE INDEX IF NOT EXISTS idx_olt_onu_metrics_onu
    ON olt_onu_metrics (olt_id, onu_index, recorded_at);

-- Hourly rollup of optical RX power, same pattern as
-- interface_metrics_hourly above. olt_onu_metrics gets a row inserted
-- on every 30s flush per ONU (see oltMetricsWriter.js), which adds up
-- fast with no rollup -- this is what was missing before: the raw
-- table had no purge and no rollup at all, so it grew forever. Raw
-- rows now live 24h, this rollup lives 90 days (3 months).
--
-- status/serial/distance aren't carried into the rollup: status is a
-- point-in-time state (not something you average), and this table's
-- job is trend history for signal strength, which is what actually
-- matters to look back on.
CREATE TABLE IF NOT EXISTS olt_onu_metrics_hourly (
    id BIGSERIAL PRIMARY KEY,
    olt_id TEXT NOT NULL,
    onu_index TEXT NOT NULL,
    bucket_at TIMESTAMPTZ NOT NULL,
    rx_power_dbm REAL,
    UNIQUE (olt_id, onu_index, bucket_at)
);

CREATE INDEX IF NOT EXISTS idx_olt_onu_metrics_hourly_lookup
    ON olt_onu_metrics_hourly (olt_id, onu_index, bucket_at);


-- ============================================================
-- Network topology: OLT -> Area -> ODP -> ONU
--
-- Formerly a separate schema-topology.sql, merged in here for the same
-- single-file reason as the OLT metrics tables above.
--
-- Naming note: "olt_areas" is deliberately not called "areas" -- that
-- table already exists above and means something different: a flat,
-- global list of region names used to scope *user* permissions
-- (user_areas), referenced by routers/OLTs as a free-text field. The
-- table here is a per-OLT topology grouping (a coverage zone the OLT's
-- ODPs sit in), so it gets its own name to avoid two unrelated
-- concepts fighting over the same word.
--
-- olt_id is TEXT with no foreign key: OLTs themselves aren't a
-- Postgres table -- they live in src/data/oltlist.json (see
-- oltStore.js), same as routers.
-- ============================================================

CREATE TABLE IF NOT EXISTS olt_areas (
    id SERIAL PRIMARY KEY,
    olt_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (olt_id, name)
);

CREATE INDEX IF NOT EXISTS idx_olt_areas_olt_id
    ON olt_areas (olt_id);

-- ODP = Optical Distribution Point, the physical splitter box a group
-- of ONUs actually connects through. Child of an olt_area. Deleting
-- the parent area takes its ODPs with it.
--
-- splitter_ports is the physical splitter's port count (1:4, 1:8,
-- 1:16, etc). NULL means "not recorded / no cap". The CHECK list is
-- the standard PON splitter ratios, meant to catch typos, not to be
-- exhaustive -- widen it if a real one you use isn't in the list.
CREATE TABLE IF NOT EXISTS odps (
    id SERIAL PRIMARY KEY,
    area_id INTEGER NOT NULL REFERENCES olt_areas(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    splitter_ports INTEGER CHECK (splitter_ports IS NULL OR splitter_ports IN (2, 4, 8, 16, 32, 64)),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (area_id, name)
);

ALTER TABLE odps ADD COLUMN IF NOT EXISTS splitter_ports INTEGER
    CHECK (splitter_ports IS NULL OR splitter_ports IN (2, 4, 8, 16, 32, 64));

CREATE INDEX IF NOT EXISTS idx_odps_area_id
    ON odps (area_id);

-- ONUs, like OLTs, have no other Postgres row anywhere -- they're
-- rediscovered fresh from SNMP on every poll (see oltStatsProcessor.js)
-- and never persisted except as time-series rows in olt_onu_metrics.
-- That's fine for history, but an ODP assignment is a manual, sticky
-- fact ("this ONU physically hangs off that splitter") that has to
-- survive across polls. This table is that persistent identity: one
-- row per (olt_id, onu_index), created the first time an ONU is seen
-- and otherwise only touched when its odp_id assignment changes.
--
-- odp_id is nullable and ON DELETE SET NULL: an ONU an admin hasn't
-- assigned to an ODP yet (or whose ODP was deleted) is still a real,
-- polled ONU -- it just falls back to "unassigned" rather than being
-- deleted itself.
CREATE TABLE IF NOT EXISTS onus (
    id SERIAL PRIMARY KEY,
    olt_id TEXT NOT NULL,
    onu_index TEXT NOT NULL,
    odp_id INTEGER REFERENCES odps(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (olt_id, onu_index)
);

CREATE INDEX IF NOT EXISTS idx_onus_olt_id
    ON onus (olt_id);

CREATE INDEX IF NOT EXISTS idx_onus_odp_id
    ON onus (odp_id);

-- Which MikroTik PPPoE secret (if any) belongs to this ONU's customer.
-- Routers -- and therefore their PPPoE secrets -- live outside Postgres
-- entirely (see deviceStore.js), so this is a loose reference by id/name
-- rather than a foreign key: it's cleared (see routes/topology.js) when
-- a linked router or secret disappears, but nothing here enforces that
-- automatically the way odp_id's FK does.
ALTER TABLE onus
    ADD COLUMN IF NOT EXISTS pppoe_router_id TEXT;

ALTER TABLE onus
    ADD COLUMN IF NOT EXISTS pppoe_username TEXT;