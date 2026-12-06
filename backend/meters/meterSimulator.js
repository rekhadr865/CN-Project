const db = require('../database/db');
const mqttClient = require('../mqtt/mqttClient');

// Single-phase residential power factor assumption (0.95)
const DEFAULT_POWER_FACTOR = 0.95;

// 10 distinct residential house profiles for realistic simulation
const DEFAULT_HOUSE_PROFILES = [
    { houseId: '101', meterId: 'MTR101', location: 'Oak Street - House 101 (1BHK)', baseCurrent: 2.2, variance: 0.8, spikeChance: 0.05, spikeAdd: 4.5, initialKwh: 120.5 },
    { houseId: '102', meterId: 'MTR102', location: 'Oak Street - House 102 (2BHK)', baseCurrent: 4.1, variance: 1.2, spikeChance: 0.08, spikeAdd: 6.0, initialKwh: 215.8 },
    { houseId: '103', meterId: 'MTR103', location: 'Oak Street - House 103 (3BHK)', baseCurrent: 6.5, variance: 1.8, spikeChance: 0.10, spikeAdd: 8.5, initialKwh: 342.1 },
    { houseId: '104', meterId: 'MTR104', location: 'Maple Avenue - House 104 (Studio)', baseCurrent: 1.6, variance: 0.5, spikeChance: 0.04, spikeAdd: 3.5, initialKwh: 88.4 },
    { houseId: '105', meterId: 'MTR105', location: 'Maple Avenue - House 105 (Family Villa)', baseCurrent: 8.2, variance: 2.2, spikeChance: 0.12, spikeAdd: 10.0, initialKwh: 495.0 },
    { houseId: '106', meterId: 'MTR106', location: 'Maple Avenue - House 106 (EV Home)', baseCurrent: 9.5, variance: 2.5, spikeChance: 0.15, spikeAdd: 12.0, initialKwh: 612.3 },
    { houseId: '107', meterId: 'MTR107', location: 'Pine Lane - House 107 (2BHK)', baseCurrent: 3.8, variance: 1.0, spikeChance: 0.07, spikeAdd: 5.5, initialKwh: 184.7 },
    { houseId: '108', meterId: 'MTR108', location: 'Pine Lane - House 108 (3BHK + AC)', baseCurrent: 7.4, variance: 2.0, spikeChance: 0.12, spikeAdd: 9.0, initialKwh: 410.9 },
    { houseId: '109', meterId: 'MTR109', location: 'Pine Lane - House 109 (Solar Assisted)', baseCurrent: 1.9, variance: 0.7, spikeChance: 0.05, spikeAdd: 4.0, initialKwh: 96.2 },
    { houseId: '110', meterId: 'MTR110', location: 'Cedar Court - House 110 (Duplex)', baseCurrent: 5.6, variance: 1.5, spikeChance: 0.09, spikeAdd: 7.5, initialKwh: 278.6 }
];

class MeterSimulator {
    constructor() {
        this.meters = new Map();
        this.status = 'stopped'; // 'running' | 'paused' | 'stopped'
        this.intervalMs = 5000;  // Default 5 seconds
        this.timer = null;
        this.highPowerThresholdW = 3500; // Configurable threshold for warning status
        this.onMeterUpdateCallback = null;
    }

    /**
     * Initializes virtual meters in memory and ensures they exist in SQLite.
     */
    async init() {
        for (const profile of DEFAULT_HOUSE_PROFILES) {
            // Check if meter already has historical readings in SQLite to resume cumulative energy
            const lastReading = await db.get(
                'SELECT energy_kwh, timestamp FROM readings WHERE meter_id = ? ORDER BY id DESC LIMIT 1',
                [profile.meterId]
            );

            const energyKwh = lastReading ? Number(lastReading.energy_kwh) : profile.initialKwh;

            this.meters.set(profile.meterId, {
                ...profile,
                powerFactor: DEFAULT_POWER_FACTOR,
                voltage: 230.0,
                current: profile.baseCurrent,
                power: Number((230.0 * profile.baseCurrent * DEFAULT_POWER_FACTOR).toFixed(2)),
                energyKwh,
                status: 'offline',
                enabled: true, // Can be toggled offline to test communication loss
                isSimulated: true,
                sequence: 0,
                lastGeneratedAt: null,
                lastCommunicationTime: lastReading ? lastReading.timestamp : null,
                lastReading: null
            });

            await db.run(
                `INSERT INTO meters (meter_id, house_id, location, meter_type, initial_reading, status, is_active, last_seen)
                 VALUES (?, ?, ?, 'Virtual Smart Meter', ?, 'offline', 1, ?)
                 ON CONFLICT(meter_id) DO UPDATE SET
                   house_id = excluded.house_id,
                   location = excluded.location`,
                [profile.meterId, profile.houseId, profile.location, profile.initialKwh, lastReading ? lastReading.timestamp : null]
            );
        }

        console.log(`[Simulator] Initialized ${this.meters.size} virtual residential smart meters.`);
    }

    onUpdate(cb) {
        this.onMeterUpdateCallback = cb;
    }

    setHighPowerThreshold(watts) {
        if (typeof watts === 'number' && watts > 0) {
            this.highPowerThresholdW = watts;
        }
    }

    /**
     * Computes a physically consistent electrical reading for a single virtual meter.
     * Power (W) = Voltage (V) * Current (A) * PowerFactor
     * Energy (kWh) += (Power / 1000) * (elapsedSeconds / 3600)
     */
    computeNextReading(meter) {
        const now = new Date();
        const nowIso = now.toISOString();

        // Elapsed time since last generation (default to configured interval on first tick)
        const elapsedSeconds = meter.lastGeneratedAt
            ? Math.max(0.5, (now.getTime() - new Date(meter.lastGeneratedAt).getTime()) / 1000)
            : this.intervalMs / 1000;

        // Grid voltage fluctuates slightly around 230V (226V - 234V)
        const voltageDelta = (Math.random() - 0.5) * 2.4;
        const voltage = Number(Math.min(235, Math.max(225, 230 + voltageDelta)).toFixed(2));

        // Current follows house profile with smooth random walk + occasional appliance spike
        const walk = (Math.random() - 0.5) * meter.variance;
        let current = meter.baseCurrent + walk;
        if (Math.random() < meter.spikeChance) {
            current += meter.spikeAdd * (0.6 + Math.random() * 0.4);
        }
        current = Number(Math.max(0.3, current).toFixed(2));

        // Real power calculation for single-phase AC
        const power = Number((voltage * current * meter.powerFactor).toFixed(2));

        // Cumulative energy consumption in kWh
        const deltaKwh = (power / 1000) * (elapsedSeconds / 3600);
        const energyKwh = Number((meter.energyKwh + deltaKwh).toFixed(4));

        meter.sequence += 1;
        const messageId = `${meter.meterId}-${Date.now()}-${meter.sequence}`;
        const status = power >= this.highPowerThresholdW ? 'warning' : 'online';

        meter.voltage = voltage;
        meter.current = current;
        meter.power = power;
        meter.energyKwh = energyKwh;
        meter.status = status;
        meter.lastGeneratedAt = nowIso;

        const payload = {
            messageId,
            sequence: meter.sequence,
            meterId: meter.meterId,
            houseId: meter.houseId,
            voltage,
            current,
            power,
            energyKwh,
            timestamp: nowIso,
            status
        };

        meter.lastReading = payload;
        return payload;
    }

    /**
     * Generates and publishes a reading for a single virtual meter via real MQTT.
     */
    async generateSingleReading(meterId) {
        const meter = this.meters.get(meterId);
        if (!meter) {
            throw new Error(`Virtual meter ${meterId} not found`);
        }

        if (!meter.enabled) {
            meter.status = 'offline';
            return { skipped: true, meterId, reason: 'Meter is disabled (simulated offline)' };
        }

        const payload = this.computeNextReading(meter);
        const topic = `smartmeter/house${meter.houseId}/readings`;

        try {
            await mqttClient.publish(topic, payload, { qos: 1 });
            meter.lastCommunicationTime = payload.timestamp;
            return { published: true, topic, payload };
        } catch (err) {
            // Honest failure when broker is disconnected
            return { published: false, topic, payload, error: err.message };
        }
    }

    /**
     * Generates and publishes readings for all enabled virtual meters.
     */
    async generateAllReadings() {
        const results = [];
        for (const meter of this.meters.values()) {
            const res = await this.generateSingleReading(meter.meterId);
            results.push(res);
        }
        if (this.onMeterUpdateCallback) {
            this.onMeterUpdateCallback(this.getState());
        }
        return results;
    }

    start(intervalMs) {
        if (intervalMs && Number(intervalMs) >= 1000) {
            this.intervalMs = Number(intervalMs);
        }

        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }

        this.status = 'running';
        console.log(`[Simulator] Started virtual meter simulation (interval: ${this.intervalMs} ms)`);
        mqttClient.logSystemEvent('SIMULATION_STARTED', `Virtual meter simulation started (interval ${this.intervalMs} ms)`);

        // Generate an immediate initial batch, then repeat on interval
        this.generateAllReadings();
        this.timer = setInterval(() => {
            if (this.status === 'running') {
                this.generateAllReadings();
            }
        }, this.intervalMs);

        return this.getState();
    }

    pause() {
        if (this.status !== 'running') {
            return this.getState();
        }
        this.status = 'paused';
        console.log('[Simulator] Paused virtual meter simulation');
        mqttClient.logSystemEvent('SIMULATION_PAUSED', 'Virtual meter simulation paused');
        return this.getState();
    }

    resume() {
        if (this.status === 'paused') {
            this.status = 'running';
            console.log('[Simulator] Resumed virtual meter simulation');
            mqttClient.logSystemEvent('SIMULATION_RESUMED', 'Virtual meter simulation resumed');
            this.generateAllReadings();
        } else if (this.status === 'stopped') {
            return this.start(this.intervalMs);
        }
        return this.getState();
    }

    async stop() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.status = 'stopped';

        for (const meter of this.meters.values()) {
            meter.status = 'offline';
        }
        await db.run("UPDATE meters SET status = 'offline'");

        console.log('[Simulator] Stopped virtual meter simulation');
        mqttClient.logSystemEvent('SIMULATION_STOPPED', 'Virtual meter simulation stopped');
        return this.getState();
    }

    async reset() {
        await this.stop();
        for (const profile of DEFAULT_HOUSE_PROFILES) {
            const meter = this.meters.get(profile.meterId);
            if (meter) {
                meter.energyKwh = profile.initialKwh;
                meter.current = profile.baseCurrent;
                meter.voltage = 230.0;
                meter.power = Number((230.0 * profile.baseCurrent * DEFAULT_POWER_FACTOR).toFixed(2));
                meter.status = 'offline';
                meter.enabled = true;
                meter.sequence = 0;
                meter.lastGeneratedAt = null;
                meter.lastReading = null;
            }
        }
        mqttClient.resetStats();
        mqttClient.logSystemEvent('SIMULATION_RESET', 'Virtual meter simulation counters and energy states reset');
        return this.getState();
    }

    setIntervalMs(intervalMs) {
        const parsed = Number(intervalMs);
        if (!Number.isFinite(parsed) || parsed < 1000 || parsed > 60000) {
            throw new Error('Reporting interval must be between 1000 ms and 60000 ms');
        }
        this.intervalMs = parsed;
        if (this.status === 'running') {
            this.start(this.intervalMs);
        }
        return this.getState();
    }

    async setMeterEnabled(meterId, enabled) {
        const meter = this.meters.get(meterId);
        if (!meter) {
            throw new Error(`Virtual meter ${meterId} not found`);
        }
        meter.enabled = Boolean(enabled);
        if (!meter.enabled) {
            meter.status = 'offline';
            await db.run("UPDATE meters SET status = 'offline' WHERE meter_id = ?", [meterId]);
        }
        return meter;
    }

    getMeters() {
        return Array.from(this.meters.values());
    }

    getState() {
        return {
            status: this.status,
            intervalMs: this.intervalMs,
            highPowerThresholdW: this.highPowerThresholdW,
            totalVirtualMeters: this.meters.size,
            isSimulated: true,
            meters: this.getMeters()
        };
    }
}

module.exports = new MeterSimulator();
