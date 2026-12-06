const db = require('../database/db');
const mqttClient = require('../mqtt/mqttClient');

class PerformanceService {
    constructor() {
        this.lastScalabilityResult = null;
        this.brokerFailureEvents = [];
    }

    /**
     * Computes reporting delay statistics (avg, min, max) from stored readings.
     */
    async getDelayStats(limit = 200) {
        const stats = await db.get(
            `SELECT
                COUNT(*) AS sampleCount,
                ROUND(AVG(delay_ms), 2) AS avgDelayMs,
                MIN(delay_ms) AS minDelayMs,
                MAX(delay_ms) AS maxDelayMs
             FROM (SELECT delay_ms FROM readings ORDER BY id DESC LIMIT ?)`,
            [Number(limit)]
        );

        return {
            sampleCount: stats?.sampleCount || 0,
            avgDelayMs: stats?.avgDelayMs ?? 0,
            minDelayMs: stats?.minDelayMs ?? 0,
            maxDelayMs: stats?.maxDelayMs ?? 0,
            clockNote: 'Virtual meters and the Node.js server run on the same host clock (localhost), so delay reflects local MQTT publish-to-SQLite-insert latency without inter-device clock skew.'
        };
    }

    /**
     * Computes record consistency & application-level delivery loss metrics
     * by comparing MQTT publish/receive counters against unique SQLite records.
     */
    async getRecordConsistency() {
        const mqttStatus = mqttClient.getStatus();
        const dbCountRow = await db.get('SELECT COUNT(*) AS totalRecords, COUNT(DISTINCT message_id) AS uniqueMessageIds FROM readings');
        const totalRecords = dbCountRow?.totalRecords || 0;
        const uniqueMessageIds = dbCountRow?.uniqueMessageIds || 0;

        const published = mqttStatus.stats.publishedCount;
        const received = mqttStatus.stats.receivedCount;
        const failed = mqttStatus.stats.failedCount;
        const duplicates = mqttStatus.stats.duplicateCount;
        const invalid = mqttStatus.stats.invalidCount;

        const appLevelLoss = Math.max(0, published - received);
        const deliveryRatePercent = published > 0
            ? Number(((Math.min(received, published) / published) * 100).toFixed(2))
            : 100;

        return {
            publishedCount: published,
            receivedCount: received,
            failedPublishCount: failed,
            duplicateIgnoredCount: duplicates,
            invalidRejectedCount: invalid,
            totalDbRecords: totalRecords,
            uniqueDbRecords: uniqueMessageIds,
            estimatedAppLevelLoss: appLevelLoss,
            deliveryRatePercent,
            lossNote: 'Application-level message loss compares MQTT publish confirmations against subscriber receipts (distinct from TCP/IP network packet loss or DB insert failures).'
        };
    }

    /**
     * Runs a controlled scalability benchmark for N virtual meters (5, 10, 25, 50, or 100).
     * Publishes 1 reading per virtual meter over real MQTT QoS 1 and measures throughput and DB persistence.
     */
    async runScalabilityTest(meterCount) {
        const allowedCounts = [5, 10, 25, 50, 100];
        const count = Number(meterCount);
        if (!allowedCounts.includes(count)) {
            throw new Error(`meterCount must be one of: ${allowedCounts.join(', ')}`);
        }

        const mqttStatus = mqttClient.getStatus();
        if (!mqttStatus.connected) {
            throw new Error('Cannot run scalability test: Mosquitto MQTT broker is not connected.');
        }

        const testRunId = `TEST-${Date.now()}`;
        const startTime = Date.now();
        let published = 0;
        let failed = 0;

        const publishPromises = [];
        for (let i = 1; i <= count; i++) {
            const houseNum = 200 + i;
            const meterId = `SIM${houseNum}`;
            const houseId = String(houseNum);
            const voltage = Number((228 + Math.random() * 4).toFixed(2));
            const current = Number((2 + Math.random() * 8).toFixed(2));
            const power = Number((voltage * current * 0.95).toFixed(2));

            const payload = {
                messageId: `${testRunId}-${meterId}`,
                sequence: 1,
                meterId,
                houseId,
                voltage,
                current,
                power,
                energyKwh: Number((10 + i * 0.5).toFixed(4)),
                timestamp: new Date().toISOString(),
                status: 'online'
            };

            const topic = `smartmeter/house${houseId}/readings`;
            publishPromises.push(
                mqttClient.publish(topic, payload, { qos: 1 })
                    .then(() => { published += 1; })
                    .catch(() => { failed += 1; })
            );
        }

        await Promise.all(publishPromises);
        const publishDurationMs = Date.now() - startTime;

        // Wait briefly for subscriber + SQLite inserts to settle
        await new Promise((resolve) => setTimeout(resolve, Math.min(1500, 200 + count * 10)));

        const storedRow = await db.get(
            'SELECT COUNT(*) AS storedCount, ROUND(AVG(delay_ms), 2) AS avgDelayMs, MAX(delay_ms) AS maxDelayMs FROM readings WHERE message_id LIKE ?',
            [`${testRunId}-%`]
        );

        const totalTimeMs = Date.now() - startTime;
        const storedCount = storedRow?.storedCount || 0;
        const throughputMsgPerSec = totalTimeMs > 0
            ? Number(((storedCount / totalTimeMs) * 1000).toFixed(2))
            : 0;

        // Clean up temporary SIM2xx meters from meters/readings if desired?
        // Keep them or clean up SIM2xx meters from `meters` table so main 10 residential meters stay clean!
        await db.run("DELETE FROM readings WHERE message_id LIKE ?", [`${testRunId}-%`]);
        await db.run("DELETE FROM meters WHERE meter_id LIKE 'SIM%'");

        const result = {
            testRunId,
            meterCount: count,
            published,
            failed,
            storedInDb: storedCount,
            missingRecords: Math.max(0, published - storedCount),
            publishDurationMs,
            totalProcessingTimeMs: totalTimeMs,
            avgDelayMs: storedRow?.avgDelayMs ?? 0,
            maxDelayMs: storedRow?.maxDelayMs ?? 0,
            throughputMsgPerSec,
            timestamp: new Date().toISOString()
        };

        this.lastScalabilityResult = result;
        await mqttClient.logSystemEvent(
            'PERFORMANCE_TEST',
            `Scalability test (${count} meters): ${storedCount}/${published} stored in ${totalTimeMs}ms (${throughputMsgPerSec} msg/s)`
        );

        return result;
    }

    recordBrokerEvent(event) {
        this.brokerFailureEvents.unshift({
            ...event,
            recordedAt: new Date().toISOString()
        });
        if (this.brokerFailureEvents.length > 20) {
            this.brokerFailureEvents.pop();
        }
    }

    getBrokerFailureEvents() {
        return this.brokerFailureEvents;
    }
}

module.exports = new PerformanceService();
