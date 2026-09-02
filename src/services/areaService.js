

const { pool } = require('../db/pool.js');

async function getAreas() {
    const result = await pool.query('SELECT id, name FROM areas ORDER BY name ASC');
    return result.rows;
}

async function ensureArea(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return null;

    const result = await pool.query(
        `
        INSERT INTO areas (name) VALUES ($1)
        ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
        RETURNING id, name
        `,
        [trimmed]
    );
    return result.rows[0];
}

async function getAreasForUser(userId) {
    const result = await pool.query(
        `
        SELECT a.name
        FROM user_areas ua
        JOIN areas a ON a.id = ua.area_id
        WHERE ua.user_id = $1
        ORDER BY a.name ASC
        `,
        [userId]
    );
    return result.rows.map(r => r.name);
}

async function setUserAreas(userId, areaNames = []) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('DELETE FROM user_areas WHERE user_id = $1', [userId]);

        for (const rawName of areaNames) {
            const trimmed = String(rawName || '').trim();
            if (!trimmed) continue;

            const areaResult = await client.query(
                `
                INSERT INTO areas (name) VALUES ($1)
                ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
                RETURNING id
                `,
                [trimmed]
            );
            const areaId = areaResult.rows[0].id;

            await client.query(
                `INSERT INTO user_areas (user_id, area_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                [userId, areaId]
            );
        }

        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK');
        throw err;
    } finally {
        client.release();
    }
}

async function setUserAreasScoped(userId, submittedAreas, actorAreas) {
    if (actorAreas === null) {
        await setUserAreas(userId, submittedAreas);
        return;
    }

    const actorSet = new Set((actorAreas || []).map(a => String(a).trim()).filter(Boolean));
    const existing = await getAreasForUser(userId);

    const outsideActorScope = existing.filter(a => !actorSet.has(a));
    const submittedWithinScope = (submittedAreas || [])
        .map(a => String(a || '').trim())
        .filter(a => actorSet.has(a));

    const merged = [...new Set([...outsideActorScope, ...submittedWithinScope])];
    await setUserAreas(userId, merged);
}

async function getAreaById(id) {
    const result = await pool.query('SELECT id, name FROM areas WHERE id = $1', [id]);
    return result.rows[0] || null;
}

async function renameAreaRecord(id, newName) {
    const trimmed = String(newName || '').trim();
    if (!trimmed) throw new Error('Area name cannot be empty.');

    try {
        const result = await pool.query(
            'UPDATE areas SET name = $1 WHERE id = $2 RETURNING id, name',
            [trimmed, id]
        );
        return result.rows[0] || null;
    } catch (err) {
        if (err.code === '23505') {
            const conflict = new Error(`An area named "${trimmed}" already exists.`);
            conflict.code = 'AREA_NAME_TAKEN';
            throw conflict;
        }
        throw err;
    }
}

async function deleteAreaRecord(id) {
    // user_areas rows for this area are removed automatically via its
    // ON DELETE CASCADE foreign key.
    const result = await pool.query('DELETE FROM areas WHERE id = $1 RETURNING id, name', [id]);
    return result.rows[0] || null;
}

async function countUsersInArea(name) {
    const result = await pool.query(
        `
        SELECT COUNT(*)::int AS count
        FROM user_areas ua
        JOIN areas a ON a.id = ua.area_id
        WHERE a.name = $1
        `,
        [name]
    );
    return result.rows[0]?.count || 0;
}

// Adds a single area to a user's existing coverage without disturbing
// the areas they already have.
async function addAreaForUser(userId, name) {
    const existing = await getAreasForUser(userId);
    if (existing.includes(name)) return;
    await setUserAreas(userId, [...existing, name]);
}

function areasOverlap(a = [], b = []) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || b.length === 0) return false;
    const setB = new Set(b);
    return a.some(area => setB.has(area));
}

module.exports = {
    getAreas,
    ensureArea,
    getAreasForUser,
    setUserAreas,
    setUserAreasScoped,
    areasOverlap,
    getAreaById,
    renameAreaRecord,
    deleteAreaRecord,
    countUsersInArea,
    addAreaForUser,
};
