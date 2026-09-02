const express = require('express');
const { requireApiAuth } = require('../authMiddleware.js');
const {
    getActivityLogs,
    countActivityLogs
} = require('../../services/activityLogService.js');

const router = express.Router();

router.get('/', requireApiAuth, async (req, res) => {
    try {
        const filters = {
            page: req.query.page,
            limit: req.query.limit,

            category: req.query.category,
            status: req.query.status,
            actor: req.query.actor,
            targetId: req.query.targetId,
            search: req.query.search,

            from: req.query.from,
            to: req.query.to
        };

        const [logs, total] = await Promise.all([
            getActivityLogs(filters),
            countActivityLogs(filters)
        ]);

        const page = Math.max(Number(filters.page) || 1, 1);
        const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 500);

        res.json({
            page,
            limit,
            total,
            pages: Math.ceil(total / limit),
            logs
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({
            error: 'Failed to load activity log.'
        });
    }
});

module.exports = router;