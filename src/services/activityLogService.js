const { pool } = require('../db/pool.js');

function buildWhereClause(filters = {}) {
    const conditions = [];
    const values = [];

    const add = (sql, value) => {
        values.push(value);
        conditions.push(sql.replace('?', `$${values.length}`));
    };

    conditions.push(`action NOT ILIKE '%HISTORY%'`);

    if (filters.category) {
        add('category = ?', filters.category);
    }

    if (filters.status) {
        add('status = ?', filters.status);
    }

    if (filters.actor) {
        add('actor_username ILIKE ?', `%${filters.actor}%`);
    }

    if (filters.search) {
        const term = `%${filters.search}%`;
        conditions.push(`(
            actor_username ILIKE $${values.length + 1}
            OR action ILIKE $${values.length + 1}
            OR category ILIKE $${values.length + 1}
            OR target_type ILIKE $${values.length + 1}
            OR target_id ILIKE $${values.length + 1}
            OR status ILIKE $${values.length + 1}
        )`);
        values.push(term);
    }

    if (filters.targetId) {
        add('target_id = ?', filters.targetId);
    }

    if (filters.from) {
        add('created_at >= ?', filters.from);
    }

    if (filters.to) {
        add('created_at <= ?', filters.to);
    }

    return {
        where: conditions.length
            ? `WHERE ${conditions.join(' AND ')}`
            : '',
        values
    };
}

async function countActivityLogs(filters = {}) {
    const { where, values } = buildWhereClause(filters);

    const result = await pool.query(
        `
        SELECT COUNT(*)::int AS total
        FROM activity_log
        ${where}
        `,
        values
    );

    return result.rows[0].total;
}

async function getActivityLogs(filters = {}) {
    const page = Math.max(Number(filters.page) || 1, 1);
    const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 500);
    const offset = (page - 1) * limit;

    const { where, values } = buildWhereClause(filters);

    values.push(limit);
    const limitIndex = values.length;

    values.push(offset);
    const offsetIndex = values.length;

    const result = await pool.query(
        `
        SELECT
            id,
            created_at,
            category,
            action,
            status,

            actor_id,
            actor_username,
            actor_role,

            target_type,
            target_id,

            detail,
            ip_address

        FROM activity_log

        ${where}

        ORDER BY created_at DESC

        LIMIT $${limitIndex}
        OFFSET $${offsetIndex}
        `,
        values
    );

    return result.rows;
}

module.exports = {
    getActivityLogs,
    countActivityLogs
};