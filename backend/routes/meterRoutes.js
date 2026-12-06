const express = require('express');
const router = express.Router();
const db = require('../database/db');
const meterSimulator = require('../meters/meterSimulator');
const readingService = require('../services/readingService');

// GET /api/meters - Get all meters merged with customer name, latest DB reading, and simulated state
router.get('/', async (req, res) => {
    try {
        const dbMeters = await db.all(`
            SELECT m.*, c.name AS customer_name
            FROM meters m
            LEFT JOIN customers c ON m.customer_id = c.customer_id
            ORDER BY m.house_id ASC, m.meter_id ASC
        `);
        const latestReadings = await readingService.getLatestReadings();
        const latestMap = new Map(latestReadings.map((r) => [r.meter_id, r]));
        const simMetersMap = new Map(meterSimulator.getMeters().map((m) => [m.meterId, m]));

        const meters = dbMeters.map((m) => {
            const latest = latestMap.get(m.meter_id);
            const sim = simMetersMap.get(m.meter_id);
            return {
                meterId: m.meter_id,
                customerId: m.customer_id,
                customerName: m.customer_name || 'Unassigned',
                houseId: m.house_id,
                location: m.location,
                meterType: m.meter_type,
                installationDate: m.installation_date,
                initialReading: m.initial_reading,
                status: m.status,
                isActive: Boolean(m.is_active),
                lastSeen: m.last_seen,
                isSimulated: m.meter_type === 'Virtual Smart Meter',
                enabled: sim ? sim.enabled : Boolean(m.is_active),
                voltage: latest ? latest.voltage : (sim ? sim.voltage : 0),
                current: latest ? latest.current : (sim ? sim.current : 0),
                power: latest ? latest.power : (sim ? sim.power : 0),
                energyKwh: latest ? latest.energy_kwh : (sim ? sim.energyKwh : m.initial_reading),
                lastReadingSource: latest ? latest.source : null,
                lastReadingTimestamp: latest ? latest.timestamp : null
            };
        });

        res.json({ success: true, meters });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/meters - Register a new electricity meter
router.post('/', async (req, res) => {
    try {
        const { meterId, customerId, houseNumber, meterType, installationDate, initialReading, status } = req.body;
        if (!meterId || !houseNumber || !meterType) {
            return res.status(400).json({ success: false, error: 'Meter ID, House Number, and Meter Type are required.' });
        }

        const cleanMeterId = meterId.trim().toUpperCase();
        const dup = await db.get('SELECT 1 FROM meters WHERE meter_id = ?', [cleanMeterId]);
        if (dup) {
            return res.status(409).json({ success: false, error: `Meter ID "${cleanMeterId}" already exists.` });
        }

        if (customerId) {
            const cust = await db.get('SELECT 1 FROM customers WHERE customer_id = ?', [customerId]);
            if (!cust) {
                return res.status(404).json({ success: false, error: `Customer "${customerId}" not found.` });
            }
        }

        const initVal = Number(initialReading || 0);
        if (!Number.isFinite(initVal) || initVal < 0) {
            return res.status(400).json({ success: false, error: 'Initial reading must be a non-negative number.' });
        }

        const instDate = installationDate || new Date().toISOString().slice(0, 10);
        const meterStatus = status || (meterType === 'Manual Meter' ? 'active' : 'offline');

        await db.run(
            `INSERT INTO meters (meter_id, customer_id, house_id, location, meter_type, installation_date, initial_reading, status, is_active)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            [cleanMeterId, customerId || null, houseNumber.trim(), `House ${houseNumber.trim()}`, meterType, instDate, initVal, meterStatus]
        );

        const created = await db.get('SELECT * FROM meters WHERE meter_id = ?', [cleanMeterId]);
        res.status(201).json({ success: true, meter: created });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// PUT /api/meters/:meterId - Update meter assignment, house, type, or active status
router.put('/:meterId', async (req, res) => {
    try {
        const { meterId } = req.params;
        const { customerId, houseNumber, meterType, installationDate, isActive } = req.body;

        const existing = await db.get('SELECT * FROM meters WHERE meter_id = ?', [meterId]);
        if (!existing) {
            return res.status(404).json({ success: false, error: `Meter ${meterId} not found` });
        }

        const activeFlag = isActive !== undefined ? (isActive ? 1 : 0) : existing.is_active;
        const newStatus = activeFlag ? (existing.status === 'inactive' ? 'active' : existing.status) : 'inactive';

        await db.run(
            `UPDATE meters
             SET customer_id = ?, house_id = ?, location = ?, meter_type = ?, installation_date = ?, is_active = ?, status = ?
             WHERE meter_id = ?`,
            [
                customerId !== undefined ? (customerId || null) : existing.customer_id,
                houseNumber ? houseNumber.trim() : existing.house_id,
                houseNumber ? `House ${houseNumber.trim()}` : existing.location,
                meterType || existing.meter_type,
                installationDate || existing.installation_date,
                activeFlag,
                newStatus,
                meterId
            ]
        );

        const updated = await db.get('SELECT * FROM meters WHERE meter_id = ?', [meterId]);
        res.json({ success: true, meter: updated });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /api/meters/:meterId - Get individual meter details and recent readings
router.get('/:meterId', async (req, res) => {
    try {
        const { meterId } = req.params;
        const meter = await db.get(
            `SELECT m.*, c.name AS customer_name
             FROM meters m
             LEFT JOIN customers c ON m.customer_id = c.customer_id
             WHERE m.meter_id = ?`,
            [meterId]
        );
        if (!meter) {
            return res.status(404).json({ success: false, error: `Meter ${meterId} not found` });
        }

        const history = await readingService.getReadingsHistory({ meterId, limit: 30 });
        const sim = meterSimulator.getMeters().find((m) => m.meterId === meterId);

        res.json({
            success: true,
            meter: {
                meterId: meter.meter_id,
                customerId: meter.customer_id,
                customerName: meter.customer_name || 'Unassigned',
                houseId: meter.house_id,
                location: meter.location,
                meterType: meter.meter_type,
                installationDate: meter.installation_date,
                initialReading: meter.initial_reading,
                status: meter.status,
                isActive: Boolean(meter.is_active),
                lastSeen: meter.last_seen,
                createdAt: meter.created_at,
                isSimulated: meter.meter_type === 'Virtual Smart Meter',
                enabled: sim ? sim.enabled : Boolean(meter.is_active),
                latestReading: history[0] || null
            },
            history
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/meters/:meterId/toggle - Enable or disable a virtual meter
router.post('/:meterId/toggle', async (req, res) => {
    try {
        const { meterId } = req.params;
        const { enabled } = req.body;
        if (typeof enabled !== 'boolean') {
            return res.status(400).json({ success: false, error: 'enabled must be a boolean' });
        }
        const sim = meterSimulator.getMeters().find((m) => m.meterId === meterId);
        if (sim) {
            await meterSimulator.setMeterEnabled(meterId, enabled);
        }
        await db.run(
            'UPDATE meters SET is_active = ?, status = ? WHERE meter_id = ?',
            [enabled ? 1 : 0, enabled ? 'offline' : 'inactive', meterId]
        );
        res.json({ success: true, meterId, enabled });
    } catch (err) {
        res.status(404).json({ success: false, error: err.message });
    }
});

module.exports = router;
