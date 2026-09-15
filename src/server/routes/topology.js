const express = require('express');
const { requireApiAuth } = require('../authMiddleware.js');
const oltStore = require('../../olt/oltStore.js');
const deviceStore = require('../../devices/deviceStore.js');
const topologyService = require('../../services/topologyService.js');
const { logActivity } = require('../../services/activityLogger.js');
const { canSeeDevice } = require('../../utils/areaAccess.js');

const router = express.Router();

const VALID_SPLITTER_PORTS = [2, 4, 8, 16, 32, 64];

function parseSplitterPorts(raw) {
    if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
    const n = Number(raw);
    if (!Number.isInteger(n) || !VALID_SPLITTER_PORTS.includes(n)) {
        return { ok: false, error: `Splitter ports must be one of: ${VALID_SPLITTER_PORTS.join(', ')}.` };
    }
    return { ok: true, value: n };
}

function canAccessOlt(session, olt) {
    if (!session || !olt) return false;
    if (session.role === 'SA(HAL)') return true;
    if (!olt.area) return false;
    return Array.isArray(session.areas) && session.areas.includes(olt.area);
}

function requireTopologyEditor(req, res, next) {
    const role = req.session?.role;
    if (role === 'admin' || role === 'SA(HAL)' || role === 'lead-technician') return next();
    res.status(403).json({ error: 'You do not have permission to edit topology.' });
}

// PPPoE accounts live on routers, not OLTs -- linking an ONU to one is a
// router-management action, not a topology-editing one, so it follows
// the same admin/SA(HAL)-only rule as the PPPoE Secrets page itself
// rather than requireTopologyEditor (which also lets lead-technicians
// in, since that role only ever covers OLT-side topology).
function requireAdminPrivileges(req, res, next) {
    const role = req.session?.role;
    if (role === 'admin' || role === 'SA(HAL)') return next();
    res.status(403).json({ error: 'Administrator permission is required.' });
}

function loadOlt(oltId, req, res) {
    const olt = oltStore.findOlt(oltId);
    if (!olt) {
        res.status(404).json({ error: 'OLT not found.' });
        return null;
    }
    if (!canAccessOlt(req.session, olt)) {
        res.status(403).json({ error: 'You do not have access to this OLT.' });
        return null;
    }
    return olt;
}

router.get('/olts/:oltId/routers', requireApiAuth, requireAdminPrivileges, async (req, res) => {
    const olt = loadOlt(req.params.oltId, req, res);
    if (!olt) return;
    try {
        const routerIds = await topologyService.listLinkedRouterIds(olt.id);
        res.json({ routerIds });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to load linked routers.' });
    }
});

router.put('/olts/:oltId/routers', requireApiAuth, requireAdminPrivileges, async (req, res) => {
    const olt = loadOlt(req.params.oltId, req, res);
    if (!olt) return;
    const routerIds = Array.isArray(req.body?.routerIds) ? [...new Set(req.body.routerIds.map(String))] : null;
    if (!routerIds) return res.status(400).json({ error: 'routerIds must be an array.' });

    for (const routerId of routerIds) {
        const target = deviceStore.findRouter(routerId);
        if (!target) return res.status(404).json({ error: `Router ${routerId} was not found.` });
        if (!canSeeDevice(req.session, 'router', target.area)) {
            return res.status(403).json({ error: 'You do not have access to one of the selected routers.' });
        }
    }

    try {
        const linkedRouterIds = await topologyService.setLinkedRouterIds(olt.id, routerIds);
        await logActivity({
            category: 'TOPOLOGY', action: 'SET_OLT_ROUTERS', status: 'SUCCESS',
            actorId: req.session.id, actorUsername: req.session.username, actorRole: req.session.role,
            targetType: 'olt', targetId: olt.id,
            detail: { oltId: olt.id, oltName: olt.name, routerIds: linkedRouterIds },
        });
        res.json({ routerIds: linkedRouterIds });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to save linked routers.' });
    }
});

router.get('/olts/:oltId/areas', requireApiAuth, async (req, res) => {
    if (!loadOlt(req.params.oltId, req, res)) return;
    try {
        const areas = await topologyService.listAreas(req.params.oltId);
        res.json({ areas });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to load areas.' });
    }
});

router.post('/olts/:oltId/areas', requireApiAuth, requireTopologyEditor, async (req, res) => {
    const olt = loadOlt(req.params.oltId, req, res);
    if (!olt) return;

    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Area name is required.' });

    try {
        const area = await topologyService.createArea({
            oltId: req.params.oltId,
            name,
            description: req.body?.description ?? null,
        });

        await logActivity({
            category: 'TOPOLOGY', action: 'CREATE_AREA', status: 'SUCCESS',
            actorId: req.session.id, actorUsername: req.session.username, actorRole: req.session.role,
            targetType: 'olt_area', targetId: String(area.id),
            detail: { oltId: req.params.oltId, oltName: olt.name, name },
        });

        res.status(201).json({ area });
    } catch (err) {
        console.error(err);
        if (err.code === '23505') return res.status(409).json({ error: 'An area with that name already exists for this OLT.' });
        res.status(500).json({ error: 'Failed to create area.' });
    }
});

router.patch('/areas/:id', requireApiAuth, requireTopologyEditor, async (req, res) => {
    try {
        const existing = await topologyService.getArea(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Area not found.' });
        if (!loadOlt(existing.olt_id, req, res)) return;

        const area = await topologyService.updateArea(req.params.id, {
            name: req.body?.name !== undefined ? String(req.body.name).trim() : undefined,
            description: req.body?.description,
        });

        await logActivity({
            category: 'TOPOLOGY', action: 'EDIT_AREA', status: 'SUCCESS',
            actorId: req.session.id, actorUsername: req.session.username, actorRole: req.session.role,
            targetType: 'olt_area', targetId: String(area.id),
            detail: { oltId: existing.olt_id, name: area.name },
        });

        res.json({ area });
    } catch (err) {
        console.error(err);
        if (err.code === '23505') return res.status(409).json({ error: 'An area with that name already exists for this OLT.' });
        res.status(500).json({ error: 'Failed to update area.' });
    }
});

router.delete('/areas/:id', requireApiAuth, requireTopologyEditor, async (req, res) => {
    try {
        const existing = await topologyService.getArea(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Area not found.' });
        if (!loadOlt(existing.olt_id, req, res)) return;

        await topologyService.deleteArea(req.params.id);

        await logActivity({
            category: 'TOPOLOGY', action: 'DELETE_AREA', status: 'SUCCESS',
            actorId: req.session.id, actorUsername: req.session.username, actorRole: req.session.role,
            targetType: 'olt_area', targetId: String(req.params.id),
            detail: { oltId: existing.olt_id, name: existing.name },
        });

        res.status(204).end();
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete area.' });
    }
});

router.get('/areas/:areaId/odps', requireApiAuth, async (req, res) => {
    try {
        const area = await topologyService.getArea(req.params.areaId);
        if (!area) return res.status(404).json({ error: 'Area not found.' });
        if (!loadOlt(area.olt_id, req, res)) return;

        const odps = await topologyService.listOdps(req.params.areaId);
        res.json({ odps });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to load ODPs.' });
    }
});

router.post('/areas/:areaId/odps', requireApiAuth, requireTopologyEditor, async (req, res) => {
    try {
        const area = await topologyService.getArea(req.params.areaId);
        if (!area) return res.status(404).json({ error: 'Area not found.' });
        const olt = loadOlt(area.olt_id, req, res);
        if (!olt) return;

        const name = String(req.body?.name || '').trim();
        if (!name) return res.status(400).json({ error: 'ODP name is required.' });

        const splitterResult = parseSplitterPorts(req.body?.splitterPorts);
        if (!splitterResult.ok) return res.status(400).json({ error: splitterResult.error });

        const odp = await topologyService.createOdp({
            areaId: req.params.areaId,
            name,
            description: req.body?.description ?? null,
            latitude: req.body?.latitude ?? null,
            longitude: req.body?.longitude ?? null,
            splitterPorts: splitterResult.value,
        });

        await logActivity({
            category: 'TOPOLOGY', action: 'CREATE_ODP', status: 'SUCCESS',
            actorId: req.session.id, actorUsername: req.session.username, actorRole: req.session.role,
            targetType: 'odp', targetId: String(odp.id),
            detail: { oltId: area.olt_id, oltName: olt.name, areaId: area.id, areaName: area.name, name, splitterPorts: splitterResult.value },
        });

        res.status(201).json({ odp });
    } catch (err) {
        console.error(err);
        if (err.code === '23505') return res.status(409).json({ error: 'An ODP with that name already exists in this area.' });
        res.status(500).json({ error: 'Failed to create ODP.' });
    }
});

router.patch('/odps/:id', requireApiAuth, requireTopologyEditor, async (req, res) => {
    try {
        const existing = await topologyService.getOdp(req.params.id);
        if (!existing) return res.status(404).json({ error: 'ODP not found.' });
        const area = await topologyService.getArea(existing.area_id);
        if (!loadOlt(area.olt_id, req, res)) return;

        const splitterResult = parseSplitterPorts(req.body?.splitterPorts);
        if (req.body?.splitterPorts !== undefined) {
            if (!splitterResult.ok) return res.status(400).json({ error: splitterResult.error });

            if (splitterResult.value !== null) {
                const currentOnus = await topologyService.listOnusForOdp(req.params.id);
                if (currentOnus.length > splitterResult.value) {
                    return res.status(409).json({
                        error: `Can't set splitter to ${splitterResult.value} ports -- this ODP already has ${currentOnus.length} ONUs assigned. Reassign some first.`,
                    });
                }
            }
        }

        const odp = await topologyService.updateOdp(req.params.id, {
            name: req.body?.name !== undefined ? String(req.body.name).trim() : undefined,
            description: req.body?.description,
            latitude: req.body?.latitude,
            longitude: req.body?.longitude,
            splitterPorts: req.body?.splitterPorts !== undefined ? splitterResult.value : undefined,
        });

        await logActivity({
            category: 'TOPOLOGY', action: 'EDIT_ODP', status: 'SUCCESS',
            actorId: req.session.id, actorUsername: req.session.username, actorRole: req.session.role,
            targetType: 'odp', targetId: String(odp.id),
            detail: { oltId: area.olt_id, name: odp.name, splitterPorts: odp.splitter_ports },
        });

        res.json({ odp });
    } catch (err) {
        console.error(err);
        if (err.code === '23505') return res.status(409).json({ error: 'An ODP with that name already exists in this area.' });
        res.status(500).json({ error: 'Failed to update ODP.' });
    }
});

router.delete('/odps/:id', requireApiAuth, requireTopologyEditor, async (req, res) => {
    try {
        const existing = await topologyService.getOdp(req.params.id);
        if (!existing) return res.status(404).json({ error: 'ODP not found.' });
        const area = await topologyService.getArea(existing.area_id);
        if (!loadOlt(area.olt_id, req, res)) return;

        await topologyService.deleteOdp(req.params.id);

        await logActivity({
            category: 'TOPOLOGY', action: 'DELETE_ODP', status: 'SUCCESS',
            actorId: req.session.id, actorUsername: req.session.username, actorRole: req.session.role,
            targetType: 'odp', targetId: String(req.params.id),
            detail: { oltId: area.olt_id, name: existing.name },
        });

        res.status(204).end();
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete ODP.' });
    }
});

router.get('/olts/:oltId/onus', requireApiAuth, async (req, res) => {
    if (!loadOlt(req.params.oltId, req, res)) return;
    try {
        const onus = await topologyService.listOnusForOlt(req.params.oltId);
        res.json({ onus });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to load ONUs.' });
    }
});

router.get('/odps/:odpId/onus', requireApiAuth, async (req, res) => {
    try {
        const odp = await topologyService.getOdp(req.params.odpId);
        if (!odp) return res.status(404).json({ error: 'ODP not found.' });
        const area = await topologyService.getArea(odp.area_id);
        if (!loadOlt(area.olt_id, req, res)) return;

        const onus = await topologyService.listOnusForOdp(req.params.odpId);
        res.json({ onus });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to load ONUs for ODP.' });
    }
});

router.patch('/olts/:oltId/onus/:onuIndex', requireApiAuth, requireTopologyEditor, async (req, res) => {
    const olt = loadOlt(req.params.oltId, req, res);
    if (!olt) return;

    try {
        let odpId = req.body?.odpId ?? null;

        if (odpId !== null) {
            const odp = await topologyService.getOdp(odpId);
            if (!odp) return res.status(400).json({ error: 'ODP not found.' });
            const area = await topologyService.getArea(odp.area_id);
            if (!area || area.olt_id !== req.params.oltId) {
                return res.status(400).json({ error: 'That ODP does not belong to this OLT.' });
            }

            if (odp.splitter_ports != null) {
                const currentOnus = await topologyService.listOnusForOdp(odpId);
                const alreadyThere = currentOnus.some(o => o.onu_index === req.params.onuIndex);
                if (!alreadyThere && currentOnus.length >= odp.splitter_ports) {
                    return res.status(409).json({
                        error: `This ODP's splitter is full (${odp.splitter_ports} of ${odp.splitter_ports} ports in use).`,
                    });
                }
            }
        }

        const onu = await topologyService.assignOnuToOdp(req.params.oltId, req.params.onuIndex, odpId);

        await logActivity({
            category: 'TOPOLOGY', action: 'ASSIGN_ONU_ODP', status: 'SUCCESS',
            actorId: req.session.id, actorUsername: req.session.username, actorRole: req.session.role,
            targetType: 'onu', targetId: req.params.onuIndex,
            detail: { oltId: req.params.oltId, oltName: olt.name, onuIndex: req.params.onuIndex, odpId },
        });

        res.json({ onu });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to assign ONU.' });
    }
});

router.post('/olts/:oltId/onus/bulk-assign', requireApiAuth, requireTopologyEditor, async (req, res) => {
    const olt = loadOlt(req.params.oltId, req, res);
    if (!olt) return;

    const onuIndexes = Array.isArray(req.body?.onuIndexes)
        ? req.body.onuIndexes.map(String).filter(Boolean)
        : [];
    if (onuIndexes.length === 0) {
        return res.status(400).json({ error: 'onuIndexes must be a non-empty array.' });
    }

    try {
        let odpId = req.body?.odpId ?? null;

        if (odpId !== null) {
            const odp = await topologyService.getOdp(odpId);
            if (!odp) return res.status(400).json({ error: 'ODP not found.' });
            const area = await topologyService.getArea(odp.area_id);
            if (!area || area.olt_id !== req.params.oltId) {
                return res.status(400).json({ error: 'That ODP does not belong to this OLT.' });
            }

            if (odp.splitter_ports != null) {
                const currentOnus = await topologyService.listOnusForOdp(odpId);
                const currentIndexes = new Set(currentOnus.map(o => o.onu_index));
                const newAdditions = onuIndexes.filter(idx => !currentIndexes.has(idx)).length;
                const projectedTotal = currentOnus.length + newAdditions;

                if (projectedTotal > odp.splitter_ports) {
                    const freeSlots = Math.max(0, odp.splitter_ports - currentOnus.length);
                    return res.status(409).json({
                        error: `This ODP's splitter only has ${freeSlots} free port(s) (out of ${odp.splitter_ports}) -- you're trying to add ${newAdditions}.`,
                    });
                }
            }
        }

        const onus = await topologyService.bulkAssignOnusToOdp(req.params.oltId, onuIndexes, odpId);

        await logActivity({
            category: 'TOPOLOGY', action: 'BULK_ASSIGN_ONU_ODP', status: 'SUCCESS',
            actorId: req.session.id, actorUsername: req.session.username, actorRole: req.session.role,
            targetType: 'onu', targetId: onuIndexes.join(','),
            detail: { oltId: req.params.oltId, oltName: olt.name, onuIndexes, count: onuIndexes.length, odpId },
        });

        res.json({ onus });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to bulk-assign ONUs.' });
    }
});

// Links an ONU manually to a PPPoE secret or a static ARP entry. Manual
// links are protected from the automatic MAC matching job.
router.put('/olts/:oltId/onus/:onuIndex/pppoe', requireApiAuth, requireAdminPrivileges, async (req, res) => {
    const olt = loadOlt(req.params.oltId, req, res);
    if (!olt) return;

    const routerId = req.body?.routerId ? String(req.body.routerId) : null;
    const username = req.body?.username ? String(req.body.username).trim() : null;
    const arpIp = req.body?.arpIp ? String(req.body.arpIp).trim() : null;

    if (username && arpIp) {
        return res.status(400).json({ error: 'Choose either a PPPoE account or an ARP IP address.' });
    }
    if (routerId && !username && !arpIp) {
        return res.status(400).json({ error: 'Choose a PPPoE username or an ARP IP address when linking a router.' });
    }

    if (routerId) {
        const targetRouter = deviceStore.findRouter(routerId);
        if (!targetRouter) return res.status(404).json({ error: 'Router not found.' });
        if (!canSeeDevice(req.session, 'router', targetRouter.area)) {
            return res.status(403).json({ error: 'You do not have access to that router.' });
        }
    }

    try {
        const onu = arpIp
            ? await topologyService.setOnuArpLink(req.params.oltId, req.params.onuIndex, { routerId, ip: arpIp })
            : await topologyService.setOnuPppoeLink(req.params.oltId, req.params.onuIndex, { routerId, username });

        await logActivity({
            category: 'TOPOLOGY', action: arpIp ? 'LINK_ONU_ARP' : (routerId ? 'LINK_ONU_PPPOE' : 'UNLINK_ONU_PPPOE'), status: 'SUCCESS',
            actorId: req.session.id, actorUsername: req.session.username, actorRole: req.session.role,
            targetType: 'onu', targetId: req.params.onuIndex,
            detail: { oltId: req.params.oltId, oltName: olt.name, onuIndex: req.params.onuIndex, routerId, username, arpIp },
        });

        res.json({ onu });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update the PPPoE link.' });
    }
});

module.exports = router;
