const db = require('../database/db');

class AlertService {
    constructor() {
        this.highPowerThresholdW = 3500;
        this.highEnergyThresholdKwh = 500;
        this.communicationTimeoutMs = 20000;
        this.onAlertCallback = null;
    }

    onAlert(cb) {
        this.onAlertCallback = cb;
    }

    setThresholds({ highPowerThresholdW, highEnergyThresholdKwh, communicationTimeoutMs }) {
        if (highPowerThresholdW && Number(highPowerThresholdW) > 0) {
            this.highPowerThresholdW = Number(highPowerThresholdW);
        }
        if (highEnergyThresholdKwh && Number(highEnergyThresholdKwh) > 0) {
            this.highEnergyThresholdKwh = Number(highEnergyThresholdKwh);
        }
        if (communicationTimeoutMs && Number(communicationTimeoutMs) >= 5000) {
            this.communicationTimeoutMs = Number(communicationTimeoutMs);
        }
    }

    getThresholds() {
        return {
            highPowerThresholdW: this.highPowerThresholdW,
            highEnergyThresholdKwh: this.highEnergyThresholdKwh,
            communicationTimeoutMs: this.communicationTimeoutMs
        };
    }

    /**
     * Creates an alert only if an active alert of the same type for the same meter
     * does not already exist, preventing alert spam.
     * Severities: 'Low' | 'Medium' | 'High' | 'Critical'
     */
    async createAlertIfNotDuplicate({ meterId, houseId, alertType, message, severity = 'Medium' }) {
        const existing = await db.get(
            `SELECT id FROM alerts
             WHERE meter_id = ? AND alert_type = ? AND status = 'active'
             LIMIT 1`,
            [meterId, alertType]
        );

        if (existing) {
            return null;
        }

        const validSeverities = ['Low', 'Medium', 'High', 'Critical'];
        const normalizedSeverity = validSeverities.includes(severity) ? severity : 'Medium';
        const timestamp = new Date().toISOString();

        const result = await db.run(
            `INSERT INTO alerts (meter_id, house_id, alert_type, message, severity, timestamp, status)
             VALUES (?, ?, ?, ?, ?, ?, 'active')`,
            [meterId, houseId, alertType, message, normalizedSeverity, timestamp]
        );

        const alert = {
            id: result.lastID,
            meter_id: meterId,
            house_id: houseId,
            alert_type: alertType,
            message,
            severity: normalizedSeverity,
            timestamp,
            status: 'active'
        };

        if (this.onAlertCallback) {
            this.onAlertCallback(alert);
        }

        return alert;
    }

    async evaluateReading(reading) {
        if (reading.power >= this.highPowerThresholdW) {
            const isCritical = reading.power >= this.highPowerThresholdW * 1.4;
            await this.createAlertIfNotDuplicate({
                meterId: reading.meterId,
                houseId: reading.houseId,
                alertType: 'HIGH_POWER',
                severity: isCritical ? 'Critical' : 'High',
                message: `Unusually high power on House ${reading.houseId} (${reading.meterId}): ${reading.power} W exceeds threshold (${this.highPowerThresholdW} W).`
            });
        }

        if (reading.unitsConsumed !== undefined && reading.unitsConsumed >= this.highEnergyThresholdKwh) {
            await this.createAlertIfNotDuplicate({
                meterId: reading.meterId,
                houseId: reading.houseId,
                alertType: 'HIGH_CONSUMPTION',
                severity: 'High',
                message: `Abnormally high electricity consumption on ${reading.meterId}: ${reading.unitsConsumed} kWh exceeds ${this.highEnergyThresholdKwh} kWh.`
            });
        }
    }

    async getAlerts({ status, severity, limit = 100 } = {}) {
        const conditions = [];
        const params = [];

        if (status && status !== 'all') {
            conditions.push('status = ?');
            params.push(status);
        }
        if (severity && severity !== 'all') {
            conditions.push('severity = ?');
            params.push(severity);
        }

        const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        params.push(Number(limit));

        return db.all(
            `SELECT * FROM alerts ${whereClause} ORDER BY id DESC LIMIT ?`,
            params
        );
    }

    async getActiveAlertCount() {
        const row = await db.get("SELECT COUNT(*) AS count FROM alerts WHERE status = 'active'");
        return row ? row.count : 0;
    }

    async acknowledgeAlert(id) {
        const now = new Date().toISOString();
        const result = await db.run(
            "UPDATE alerts SET status = 'acknowledged', acknowledged_at = ? WHERE id = ?",
            [now, id]
        );
        return result.changes > 0;
    }

    async acknowledgeAll() {
        const now = new Date().toISOString();
        const result = await db.run(
            "UPDATE alerts SET status = 'acknowledged', acknowledged_at = ? WHERE status = 'active'",
            [now]
        );
        return result.changes;
    }

    async checkCommunicationTimeouts() {
        const meters = await db.all(
            "SELECT meter_id, house_id, status, last_seen FROM meters WHERE status IN ('online', 'warning') AND last_seen IS NOT NULL"
        );

        const nowMs = Date.now();
        for (const meter of meters) {
            const lastSeenMs = new Date(meter.last_seen).getTime();
            if (Number.isFinite(lastSeenMs) && nowMs - lastSeenMs > this.communicationTimeoutMs) {
                await db.run("UPDATE meters SET status = 'offline' WHERE meter_id = ?", [meter.meter_id]);
                await this.createAlertIfNotDuplicate({
                    meterId: meter.meter_id,
                    houseId: meter.house_id,
                    alertType: 'COMMUNICATION_LOSS',
                    severity: 'Critical',
                    message: `Meter ${meter.meter_id} (House ${meter.house_id}) stopped reporting for over ${Math.round(this.communicationTimeoutMs / 1000)}s.`
                });
            }
        }
    }
}

module.exports = new AlertService();
