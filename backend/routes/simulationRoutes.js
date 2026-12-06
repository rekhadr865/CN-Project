const express = require('express');
const router = express.Router();
const db = require('../database/db');
const meterSimulator = require('../meters/meterSimulator');
const mqttClient = require('../mqtt/mqttClient');
const performanceService = require('../services/performanceService');

// GET /api/simulation/status
router.get('/status', (req, res) => {
    res.json({
        success: true,
        simulation: meterSimulator.getState(),
        mqtt: mqttClient.getStatus()
    });
});

// POST /api/simulation/start
router.post('/start', (req, res) => {
    try {
        const { intervalMs } = req.body || {};
        const state = meterSimulator.start(intervalMs);
        res.json({ success: true, simulation: state });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

// POST /api/simulation/stop
router.post('/stop', async (req, res) => {
    try {
        const state = await meterSimulator.stop();
        res.json({ success: true, simulation: state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/simulation/pause
router.post('/pause', (req, res) => {
    const state = meterSimulator.pause();
    res.json({ success: true, simulation: state });
});

// POST /api/simulation/resume
router.post('/resume', (req, res) => {
    const state = meterSimulator.resume();
    res.json({ success: true, simulation: state });
});

// POST /api/simulation/reset
router.post('/reset', async (req, res) => {
    try {
        const state = await meterSimulator.reset();
        res.json({ success: true, simulation: state });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/simulation/interval
router.post('/interval', (req, res) => {
    try {
        const { intervalMs } = req.body;
        const state = meterSimulator.setIntervalMs(intervalMs);
        res.json({ success: true, simulation: state });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

// POST /api/simulation/trigger/:meterId - Generate an individual meter reading
router.post('/trigger/:meterId', async (req, res) => {
    try {
        const result = await meterSimulator.generateSingleReading(req.params.meterId);
        res.json({ success: true, result });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

// POST /api/simulation/trigger-all - Generate readings for all meters
router.post('/trigger-all', async (req, res) => {
    try {
        const results = await meterSimulator.generateAllReadings();
        res.json({ success: true, count: results.length, results });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /api/simulation/mqtt - Actual MQTT broker status & stats
router.get('/mqtt', (req, res) => {
    res.json({ success: true, mqtt: mqttClient.getStatus() });
});

// GET /api/simulation/logs - Communication and system logs
router.get('/logs', async (req, res) => {
    try {
        const limit = Math.min(200, Math.max(1, parseInt(req.query.limit || '50', 10)));
        const logs = await db.all('SELECT * FROM system_logs ORDER BY id DESC LIMIT ?', [limit]);
        res.json({ success: true, logs });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /api/simulation/performance - Reporting delay, record consistency, broker failure events
router.get('/performance', async (req, res) => {
    try {
        const [delay, consistency] = await Promise.all([
            performanceService.getDelayStats(),
            performanceService.getRecordConsistency()
        ]);
        res.json({
            success: true,
            delay,
            consistency,
            lastScalabilityResult: performanceService.lastScalabilityResult,
            brokerFailureEvents: performanceService.getBrokerFailureEvents()
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/simulation/performance/scalability - Run scalability test (5, 10, 25, 50, 100 meters)
router.post('/performance/scalability', async (req, res) => {
    try {
        const { meterCount } = req.body;
        const result = await performanceService.runScalabilityTest(meterCount);
        res.json({ success: true, result });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

// GET /api/simulation/analytics - Real SQLite aggregations for Energy & Billing Analytics
router.get('/analytics', async (req, res) => {
    try {
        const { customerId, startDate, endDate } = req.query;
        const rConds = [];
        const rParams = [];
        if (customerId) {
            rConds.push('m.customer_id = ?');
            rParams.push(customerId);
        }
        if (startDate) {
            rConds.push('substr(r.timestamp, 1, 10) >= ?');
            rParams.push(startDate);
        }
        if (endDate) {
            rConds.push('substr(r.timestamp, 1, 10) <= ?');
            rParams.push(endDate);
        }
        const rWhere = rConds.length ? `WHERE ${rConds.join(' AND ')}` : '';

        const dailyConsumption = await db.all(`
            SELECT substr(r.timestamp, 1, 10) AS day,
                   ROUND(SUM(COALESCE(r.units_consumed, 0)), 2) AS manual_units,
                   ROUND(MAX(r.energy_kwh), 2) AS peak_kwh,
                   ROUND(AVG(r.power), 2) AS avg_power_w
            FROM readings r
            LEFT JOIN meters m ON r.meter_id = m.meter_id
            ${rWhere}
            GROUP BY day
            ORDER BY day ASC
            LIMIT 30
        `, rParams);

        const houseComparison = await db.all(`
            SELECT r.house_id, r.meter_id, ROUND(MAX(r.energy_kwh), 2) AS latest_kwh, ROUND(AVG(r.power), 2) AS avg_power_w
            FROM readings r
            LEFT JOIN meters m ON r.meter_id = m.meter_id
            ${rWhere}
            GROUP BY r.meter_id
            ORDER BY r.house_id ASC
        `, rParams);

        const bConds = [];
        const bParams = [];
        if (customerId) {
            bConds.push('customer_id = ?');
            bParams.push(customerId);
        }
        const bWhere = bConds.length ? `WHERE ${bConds.join(' AND ')}` : '';

        const monthlyBilling = await db.all(`
            SELECT billing_month || ' ' || billing_year AS period,
                   ROUND(SUM(units_consumed), 2) AS total_units,
                   ROUND(SUM(total_amount), 2) AS total_billed
            FROM bills
            ${bWhere}
            GROUP BY billing_year, billing_month
            ORDER BY billing_year ASC, billing_month ASC
            LIMIT 12
        `, bParams);

        const customerConsumption = await db.all(`
            SELECT customer_name, customer_id,
                   ROUND(SUM(units_consumed), 2) AS total_units,
                   ROUND(SUM(total_amount), 2) AS total_amount
            FROM bills
            ${bWhere}
            GROUP BY customer_id
            ORDER BY total_units DESC
            LIMIT 15
        `, bParams);

        const paymentSplit = await db.all(`
            SELECT payment_status, COUNT(*) AS count, ROUND(SUM(total_amount), 2) AS amount
            FROM bills
            ${bWhere}
            GROUP BY payment_status
        `, bParams);

        res.json({
            success: true,
            analytics: {
                dailyConsumption,
                houseComparison,
                monthlyBilling,
                customerConsumption,
                paymentSplit
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/simulation/settings/reset-demo - Safe reset only when confirmed
router.post('/settings/reset-demo', async (req, res) => {
    try {
        if (!req.body || req.body.confirm !== true) {
            return res.status(400).json({ success: false, error: 'Confirmation required to reset database records.' });
        }
        await meterSimulator.stop();
        await db.transaction(async () => {
            await db.run('DELETE FROM payments');
            await db.run('DELETE FROM bills');
            await db.run('DELETE FROM readings');
            await db.run('DELETE FROM alerts');
            await db.run('DELETE FROM system_logs');
            await db.run('DELETE FROM meters');
            await db.run('DELETE FROM customers');
        });
        await meterSimulator.init();
        res.json({ success: true, message: 'All user records and readings have been safely reset.' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
