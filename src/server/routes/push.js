const express = require('express');
const { requireApiAuth } = require('../authMiddleware.js');
const pushService = require('../../services/pushService.js');

const router = express.Router();

router.get('/public-key', requireApiAuth, (req, res) => {
    const key = pushService.getPublicKey();

    if (!key) {
        return res.status(500).json({
            error: 'Push notifications are not configured.',
        });
    }

    res.json({
        publicKey: key,
    });
});

router.post('/subscribe', requireApiAuth, async (req, res) => {
    try {
        const subscription = req.body;

        if (
            !subscription ||
            !subscription.endpoint ||
            !subscription.keys ||
            !subscription.keys.p256dh ||
            !subscription.keys.auth
        ) {
            return res.status(400).json({
                error: 'Invalid Push Subscription.',
            });
        }

        await pushService.saveSubscription(subscription, req.session.id);

        res.json({
            ok: true,
        });
    } catch (err) {
        console.error(err);

        res.status(500).json({
            error: 'Failed to save Push Subscription.',
        });
    }
});

router.post('/unsubscribe', requireApiAuth, async (req, res) => {
    try {
        const { endpoint } = req.body;

        if (!endpoint) {
            return res.status(400).json({
                error: 'Missing endpoint.',
            });
        }

        await pushService.removeSubscription(endpoint);

        res.json({
            ok: true,
        });
    } catch (err) {
        console.error(err);

        res.status(500).json({
            error: 'Failed to remove Push Subscription.',
        });
    }
});

module.exports = router;