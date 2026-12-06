const express = require('express');
const router = express.Router();
const alertService = require('../services/alertService');
const meterSimulator = require('../meters/meterSimulator');

// GET /api/alerts
router.get('/', async (req, res) => {
    try {
        const { status = 'all', severity = 'all', limit = '100' } = req.query;
        const alerts = await alertService.getAlerts({ status, severity, limit: Number(limit) });
        const thresholds = alertService.getThresholds();
        res.json({ success: true, alerts, thresholds });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/alerts/:id/acknowledge
router.post('/:id/acknowledge', async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (!Number.isFinite(id)) {
            return res.status(400).json({ success: false, error: 'Invalid alert ID' });
        }
        const ok = await alertService.acknowledgeAlert(id);
        if (!ok) {
            return res.status(404).json({ success: false, error: 'Alert not found' });
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/alerts/acknowledge-all
router.post('/acknowledge-all', async (req, res) => {
    try {
        const count = await alertService.acknowledgeAll();
        res.json({ success: true, acknowledgedCount: count });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// PUT /api/alerts/thresholds
router.put('/thresholds', (req, res) => {
    try {
        const { highPowerThresholdW, communicationTimeoutMs } = req.body;
        alertService.setThresholds({ highPowerThresholdW, communicationTimeoutMs });
        if (highPowerThresholdW) {
            meterSimulator.setHighPowerThreshold(Number(highPowerThresholdW));
        }
        res.json({ success: true, thresholds: alertService.getThresholds() });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

module.exports = router;
