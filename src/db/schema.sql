CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    role VARCHAR(16) NOT NULL DEFAULT 'admin'
);

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS role VARCHAR(32) NOT NULL DEFAULT 'admin';

ALTER TABLE users
    ALTER COLUMN role TYPE VARCHAR(32);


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

CREATE TABLE IF NOT EXISTS areas (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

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

ALTER TABLE interface_metrics
    ALTER COLUMN rx_speed TYPE REAL;

ALTER TABLE interface_metrics
    ALTER COLUMN tx_speed TYPE REAL;

CREATE INDEX IF NOT EXISTS idx_interface_metrics_lookup
    ON interface_metrics (router_id, interface_name, recorded_at);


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

ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS device_type TEXT;
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS device_id TEXT;
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS device_name TEXT;
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS category TEXT;

ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS area TEXT;

UPDATE system_alerts
SET device_type = 'router', device_id = router_id
WHERE device_type IS NULL AND router_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_system_alerts_device
    ON system_alerts (device_type, device_id, created_at);

CREATE INDEX IF NOT EXISTS idx_system_alerts_area
    ON system_alerts (area, created_at);


ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ;
ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS downtime_ms BIGINT;


ALTER TABLE system_alerts ADD COLUMN IF NOT EXISTS occurred_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_system_alerts_unresolved
    ON system_alerts (device_type, device_id, category) WHERE resolved_at IS NULL;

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

CREATE TABLE IF NOT EXISTS push_subscriptions (
    id SERIAL PRIMARY KEY,
    endpoint TEXT UNIQUE NOT NULL,
    keys JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;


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

CREATE TABLE IF NOT EXISTS olt_router_links (
    olt_id TEXT NOT NULL,
    router_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (olt_id, router_id)
);

CREATE INDEX IF NOT EXISTS idx_olt_router_links_router
    ON olt_router_links (router_id);


ALTER TABLE onus
    ADD COLUMN IF NOT EXISTS pppoe_router_id TEXT;

ALTER TABLE onus
    ADD COLUMN IF NOT EXISTS pppoe_username TEXT;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'onus' AND column_name = 'mac_source'
    ) THEN
        ALTER TABLE onus RENAME COLUMN mac_source TO pppoe_mac_source;
        ALTER TABLE onus RENAME COLUMN mac_confidence TO pppoe_mac_confidence;
        ALTER TABLE onus RENAME COLUMN mac_updated_at TO pppoe_mac_updated_at;
    END IF;
END $$;

ALTER TABLE onus ADD COLUMN IF NOT EXISTS pppoe_mac_source TEXT;
ALTER TABLE onus ADD COLUMN IF NOT EXISTS pppoe_mac_confidence TEXT;
ALTER TABLE onus ADD COLUMN IF NOT EXISTS pppoe_mac_updated_at TIMESTAMPTZ;

ALTER TABLE onus ADD COLUMN IF NOT EXISTS arp_router_id TEXT;
ALTER TABLE onus ADD COLUMN IF NOT EXISTS arp_ip TEXT;
ALTER TABLE onus ADD COLUMN IF NOT EXISTS arp_mac_source TEXT;
ALTER TABLE onus ADD COLUMN IF NOT EXISTS arp_mac_confidence TEXT;
ALTER TABLE onus ADD COLUMN IF NOT EXISTS arp_updated_at TIMESTAMPTZ;


ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS vendor TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS display_serial TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS mac TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS model TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS hardware_version TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS last_online TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS last_offline_reason TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS status_code INTEGER;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS software_version TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS tx_power_dbm REAL;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS bias_current_ma REAL;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS voltage_v REAL;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS temperature_c REAL;

ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS pon_id INTEGER;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS onu_number INTEGER;

CREATE INDEX IF NOT EXISTS idx_olt_onu_metrics_pon
    ON olt_onu_metrics (olt_id, pon_id, onu_number);


CREATE TABLE IF NOT EXISTS pppoe_sessions (
    id BIGSERIAL PRIMARY KEY,
    router_id TEXT NOT NULL,
    username TEXT,
    mac TEXT,
    ip_address TEXT,
    uptime TEXT,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pppoe_sessions_router_recorded
    ON pppoe_sessions (router_id, recorded_at);

CREATE INDEX IF NOT EXISTS idx_pppoe_sessions_mac
    ON pppoe_sessions (mac);

CREATE INDEX IF NOT EXISTS idx_pppoe_sessions_username
    ON pppoe_sessions (router_id, username, recorded_at);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'pppoe_sessions_router_username_key'
    ) THEN
        DELETE FROM pppoe_sessions
        WHERE username IS NOT NULL
          AND id NOT IN (
              SELECT DISTINCT ON (router_id, username) id
              FROM pppoe_sessions
              WHERE username IS NOT NULL
              ORDER BY router_id, username, recorded_at DESC, id DESC
          );

        ALTER TABLE pppoe_sessions
            ADD CONSTRAINT pppoe_sessions_router_username_key UNIQUE (router_id, username);
    END IF;
END $$;


CREATE TABLE IF NOT EXISTS arp_entries (
    id BIGSERIAL PRIMARY KEY,
    router_id TEXT NOT NULL,
    ip_address TEXT,
    mac TEXT,
    interface_name TEXT,
    is_dynamic BOOLEAN,
    is_complete BOOLEAN,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_arp_entries_router_recorded
    ON arp_entries (router_id, recorded_at);

CREATE INDEX IF NOT EXISTS idx_arp_entries_mac
    ON arp_entries (mac);

CREATE INDEX IF NOT EXISTS idx_arp_entries_static
    ON arp_entries (router_id, mac) WHERE is_dynamic = FALSE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'arp_entries_router_ip_key'
    ) THEN
        DELETE FROM arp_entries
        WHERE ip_address IS NOT NULL
          AND id NOT IN (
              SELECT DISTINCT ON (router_id, ip_address) id
              FROM arp_entries
              WHERE ip_address IS NOT NULL
              ORDER BY router_id, ip_address, recorded_at DESC, id DESC
          );

        ALTER TABLE arp_entries
            ADD CONSTRAINT arp_entries_router_ip_key UNIQUE (router_id, ip_address);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_olt_onu_metrics_mac
    ON olt_onu_metrics (mac);


CREATE TABLE IF NOT EXISTS olt_onu_macs (
    id BIGSERIAL PRIMARY KEY,
    olt_id TEXT NOT NULL,
    onu_index TEXT NOT NULL,
    mac TEXT NOT NULL,
    vlan INTEGER NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (olt_id, onu_index, mac, vlan)
);

CREATE INDEX IF NOT EXISTS idx_olt_onu_macs_lookup
    ON olt_onu_macs (olt_id, onu_index);

CREATE INDEX IF NOT EXISTS idx_olt_onu_macs_mac
    ON olt_onu_macs (mac);


-- ZTE extra ONU fields (description, IP, last offline time)
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS ip_address TEXT;
ALTER TABLE olt_onu_metrics ADD COLUMN IF NOT EXISTS last_offline TEXT;

-- History of OLT configuration changes made through the NMS (never stores passwords)
CREATE TABLE IF NOT EXISTS olt_config_jobs (
    id BIGSERIAL PRIMARY KEY,
    olt_id TEXT NOT NULL,
    olt_name TEXT,
    onu_index TEXT,
    kind TEXT NOT NULL,
    requested_by TEXT,
    status TEXT NOT NULL,
    commands JSONB,
    failed_step INTEGER,
    error TEXT,
    saved BOOLEAN,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_olt_config_jobs_olt_started
    ON olt_config_jobs (olt_id, started_at DESC);

-- PPPoE usernames read from OLT configs over SSH (used to match ONUs to router sessions)
CREATE TABLE IF NOT EXISTS olt_onu_pppoe (
    olt_id TEXT NOT NULL,
    onu_index TEXT NOT NULL,
    username TEXT,
    vlan_profile TEXT,
    read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (olt_id, onu_index)
);


CREATE TABLE olt_unsaved_changes (
    id SERIAL PRIMARY KEY,
    olt_id VARCHAR(255) NOT NULL,
    target_type VARCHAR(50) NOT NULL, -- e.g., 'onu', 'tcont', 'vlan'
    target_id VARCHAR(255) NOT NULL,  -- e.g., '1/1/1:2', 'UP-100M', '200'
    operation VARCHAR(50) NOT NULL,   -- e.g., 'register', 'edit', 'remove', 'add-profile'
    payload JSONB,                    -- The raw JSON form data needed to recreate the command
    created_at TIMESTAMP DEFAULT now()
);

-- Index to quickly look up dirty state per OLT
CREATE INDEX idx_olt_unsaved_olt_id ON olt_unsaved_changes(olt_id);