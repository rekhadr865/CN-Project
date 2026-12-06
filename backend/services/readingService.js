const db = require('../database/db');
const alertService = require('./alertService');

class ReadingService {
    validateReading(payload) {
        if (!payload || typeof payload !== 'object') {
            return { valid: false, error: 'Payload must be a JSON object' };
        }

        const requiredFields = ['meterId', 'houseId', 'voltage', 'current', 'power', 'energyKwh', 'timestamp', 'status'];
        for (const field of requiredFields) {
            if (payload[field] === undefined || payload[field] === null || payload[field] === '') {
                return { valid: false, error: `Missing required field: ${field}` };
            }
        }

        const voltage = Number(payload.voltage);
        const current = Number(payload.current);
        const power = Number(payload.power);
        const energyKwh = Number(payload.energyKwh);

        if (!Number.isFinite(voltage) || voltage < 0 || voltage > 500) {
            return { valid: false, error: `Invalid voltage value: ${payload.voltage}` };
        }
        if (!Number.isFinite(current) || current < 0 || current > 200) {
            return { valid: false, error: `Invalid current value: ${payload.current}` };
        }
        if (!Number.isFinite(power) || power < 0 || power > 100000) {
            return { valid: false, error: `Invalid power value: ${payload.power}` };
        }
        if (!Number.isFinite(energyKwh) || energyKwh < 0) {
            return { valid: false, error: `Invalid energyKwh value: ${payload.energyKwh}` };
        }
        if (Number.isNaN(Date.parse(payload.timestamp))) {
            return { valid: false, error: `Invalid timestamp: ${payload.timestamp}` };
        }

        const messageId = payload.messageId || `${payload.meterId}-${payload.timestamp}`;

        return {
            valid: true,
            data: {
                messageId: String(messageId),
                meterId: String(payload.meterId),
                houseId: String(payload.houseId),
                voltage,
                current,
                power,
                energyKwh,
                timestamp: String(payload.timestamp),
                status: String(payload.status)
            }
        };
    }

    /**
     * Stores a validated Automatic MQTT reading in SQLite.
     */
    async processIncomingReading(data, receivedAtIso) {
        const sentMs = new Date(data.timestamp).getTime();
        const recvMs = new Date(receivedAtIso).getTime();
        const delayMs = Math.max(0, recvMs - sentMs);

        await db.run(
            `INSERT INTO meters (meter_id, house_id, location, meter_type, status, is_active, last_seen)
             VALUES (?, ?, ?, 'Virtual Smart Meter', ?, 1, ?)
             ON CONFLICT(meter_id) DO UPDATE SET
               status = excluded.status,
               last_seen = excluded.last_seen`,
            [data.meterId, data.houseId, `House ${data.houseId}`, data.status, receivedAtIso]
        );

        const insertResult = await db.run(
            `INSERT OR IGNORE INTO readings
             (message_id, meter_id, house_id, source, voltage, current, power, energy_kwh, timestamp, received_at, delay_ms)
             VALUES (?, ?, ?, 'Automatic MQTT', ?, ?, ?, ?, ?, ?, ?)`,
            [
                data.messageId,
                data.meterId,
                data.houseId,
                data.voltage,
                data.current,
                data.power,
                data.energyKwh,
                data.timestamp,
                receivedAtIso,
                delayMs
            ]
        );

        if (insertResult.changes === 0) {
            return { duplicate: true, messageId: data.messageId };
        }

        await alertService.evaluateReading(data);

        return {
            duplicate: false,
            readingId: insertResult.lastID,
            delayMs,
            reading: {
                ...data,
                source: 'Automatic MQTT',
                receivedAt: receivedAtIso,
                delayMs
            }
        };
    }

    /**
     * Mode A: Manual Meter Reading entry with strict validation and duplicate billing-month check.
     * Note: Manual readings are saved directly to SQLite and never faked as MQTT messages.
     */
    async addManualReading({ meterId, billingMonth, previousReading, currentReading, readingDate }) {
        if (!meterId || !billingMonth || !readingDate) {
            throw new Error('Meter ID, Billing Month, and Reading Date are required.');
        }

        const meter = await db.get('SELECT * FROM meters WHERE meter_id = ?', [meterId]);
        if (!meter) {
            throw new Error(`Meter ID "${meterId}" is not registered.`);
        }

        const prev = Number(previousReading);
        const curr = Number(currentReading);

        if (!Number.isFinite(prev) || !Number.isFinite(curr) || prev < 0 || curr < 0) {
            throw new Error('Meter readings must be valid non-negative numbers.');
        }
        if (curr < prev) {
            throw new Error('Current meter reading cannot be smaller than previous meter reading.');
        }

        // Prevent duplicate manual reading for the same meter and billing month
        const existing = await db.get(
            `SELECT id FROM readings
             WHERE meter_id = ? AND billing_month = ? AND source = 'Manual'
             LIMIT 1`,
            [meterId, billingMonth]
        );
        if (existing) {
            throw new Error(`A manual reading for ${meterId} in billing period ${billingMonth} already exists.`);
        }

        const unitsConsumed = Number((curr - prev).toFixed(2));
        const isoDate = new Date(readingDate).toISOString();
        const messageId = `MANUAL-${meterId}-${billingMonth}-${Date.now()}`;

        const result = await db.transaction(async () => {
            const ins = await db.run(
                `INSERT INTO readings
                 (message_id, meter_id, house_id, source, billing_month, previous_reading, current_reading, units_consumed, voltage, current, power, energy_kwh, timestamp, received_at, delay_ms)
                 VALUES (?, ?, ?, 'Manual', ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, 0)`,
                [messageId, meterId, meter.house_id, billingMonth, prev, curr, unitsConsumed, curr, isoDate, new Date().toISOString()]
            );

            await db.run(
                `UPDATE meters SET last_seen = ? WHERE meter_id = ?`,
                [isoDate, meterId]
            );

            await db.run(
                `INSERT INTO system_logs (event_type, description, timestamp) VALUES (?, ?, ?)`,
                ['MANUAL_READING', `Manual reading recorded for ${meterId} (${billingMonth}): ${prev} -> ${curr} kWh (${unitsConsumed} units)`, new Date().toISOString()]
            );

            return ins.lastID;
        });

        await alertService.evaluateReading({
            meterId,
            houseId: meter.house_id,
            power: 0,
            unitsConsumed
        });

        return {
            id: result,
            messageId,
            meterId,
            houseId: meter.house_id,
            source: 'Manual',
            billingMonth,
            previousReading: prev,
            currentReading: curr,
            unitsConsumed,
            readingDate: isoDate
        };
    }

    async getLatestReadings() {
        return db.all(`
            SELECT r.*, m.customer_id, c.name AS customer_name
            FROM readings r
            INNER JOIN (
                SELECT meter_id, MAX(id) AS max_id
                FROM readings
                GROUP BY meter_id
            ) latest ON r.id = latest.max_id
            LEFT JOIN meters m ON r.meter_id = m.meter_id
            LEFT JOIN customers c ON m.customer_id = c.customer_id
            ORDER BY r.house_id ASC
        `);
    }

    async getReadingsHistory({ meterId, houseId, source, limit = 100 } = {}) {
        const conditions = [];
        const params = [];

        if (meterId) {
            conditions.push('r.meter_id = ?');
            params.push(meterId);
        }
        if (houseId) {
            conditions.push('r.house_id = ?');
            params.push(houseId);
        }
        if (source && source !== 'all') {
            conditions.push('r.source = ?');
            params.push(source);
        }

        const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        params.push(Number(limit));

        return db.all(
            `SELECT r.*, m.customer_id, c.name AS customer_name
             FROM readings r
             LEFT JOIN meters m ON r.meter_id = m.meter_id
             LEFT JOIN customers c ON m.customer_id = c.customer_id
             ${whereClause}
             ORDER BY r.id DESC
             LIMIT ?`,
            params
        );
    }

    async getOverviewStats() {
        const meters = await db.all('SELECT meter_id, house_id, location, status, is_active, last_seen FROM meters ORDER BY house_id ASC');
        const latestReadings = await this.getLatestReadings();
        const activeAlerts = await alertService.getActiveAlertCount();
        const customerRow = await db.get('SELECT COUNT(*) AS count FROM customers');
        const billStats = await db.get(`
            SELECT
                COUNT(*) AS totalBills,
                COALESCE(SUM(CASE WHEN payment_status = 'Paid' THEN total_amount ELSE 0 END), 0) AS paidAmount,
                COALESCE(SUM(CASE WHEN payment_status != 'Paid' THEN total_amount ELSE 0 END), 0) AS unpaidAmount,
                COALESCE(SUM(CASE WHEN payment_status != 'Paid' THEN 1 ELSE 0 END), 0) AS unpaidCount
            FROM bills
        `);

        let totalEnergyKwh = 0;
        let totalPowerW = 0;
        let powerCount = 0;

        for (const r of latestReadings) {
            totalEnergyKwh += Number(r.energy_kwh || 0);
            if (r.source === 'Automatic MQTT') {
                totalPowerW += Number(r.power || 0);
                powerCount += 1;
            }
        }

        const onlineMeters = meters.filter((m) => m.status === 'online' || m.status === 'warning').length;
        const offlineMeters = meters.filter((m) => m.status === 'offline').length;
        const avgPowerW = powerCount > 0 ? totalPowerW / powerCount : 0;

        return {
            totalCustomers: customerRow ? customerRow.count : 0,
            totalMeters: meters.length,
            onlineMeters,
            offlineMeters,
            totalEnergyKwh: Number(totalEnergyKwh.toFixed(2)),
            averagePowerW: Number(avgPowerW.toFixed(2)),
            activeAlerts,
            totalBills: billStats?.totalBills || 0,
            paidAmount: Number((billStats?.paidAmount || 0).toFixed(2)),
            unpaidAmount: Number((billStats?.unpaidAmount || 0).toFixed(2)),
            unpaidCount: billStats?.unpaidCount || 0
        };
    }
}

module.exports = new ReadingService();
