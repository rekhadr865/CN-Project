const mqttClient = require('./mqttClient');
const readingService = require('../services/readingService');
const alertService = require('../services/alertService');

class MqttSubscriber {
    constructor() {
        this.onReadingProcessedCallback = null;
        this.initialized = false;
    }

    onReadingProcessed(cb) {
        this.onReadingProcessedCallback = cb;
    }

    init() {
        if (this.initialized) return;
        this.initialized = true;

        mqttClient.onMessage(async (topic, rawPayload, receivedAtIso) => {
            // Only process meter reading topics
            if (!topic.startsWith('smartmeter/') || !topic.endsWith('/readings')) {
                return;
            }

            let parsed;
            try {
                parsed = JSON.parse(rawPayload);
            } catch (err) {
                mqttClient.stats.invalidCount += 1;
                const desc = `Invalid JSON on topic ${topic}: ${err.message}`;
                console.warn(`[Subscriber] ${desc}`);
                await mqttClient.logSystemEvent('INVALID_JSON', desc);
                await alertService.createAlertIfNotDuplicate({
                    meterId: 'UNKNOWN',
                    houseId: 'UNKNOWN',
                    alertType: 'INVALID_READING',
                    severity: 'Medium',
                    message: desc
                });
                return;
            }

            const validation = readingService.validateReading(parsed);
            if (!validation.valid) {
                mqttClient.stats.invalidCount += 1;
                const meterId = parsed && parsed.meterId ? String(parsed.meterId) : 'UNKNOWN';
                const houseId = parsed && parsed.houseId ? String(parsed.houseId) : 'UNKNOWN';
                const desc = `Validation failed for ${meterId} (${topic}): ${validation.error}`;
                console.warn(`[Subscriber] ${desc}`);
                await mqttClient.logSystemEvent('INVALID_READING', desc);
                await alertService.createAlertIfNotDuplicate({
                    meterId,
                    houseId,
                    alertType: 'INVALID_READING',
                    severity: 'Medium',
                    message: desc
                });
                return;
            }

            try {
                const result = await readingService.processIncomingReading(validation.data, receivedAtIso);
                if (result.duplicate) {
                    mqttClient.stats.duplicateCount += 1;
                    console.log(`[Subscriber] Duplicate message ignored: ${result.messageId}`);
                    return;
                }

                if (this.onReadingProcessedCallback) {
                    this.onReadingProcessedCallback({
                        topic,
                        reading: result.reading
                    });
                }
            } catch (err) {
                console.error('[Subscriber] Failed to store reading:', err.message);
                await mqttClient.logSystemEvent('DB_INSERT_ERROR', `Failed to store reading for ${validation.data.meterId}: ${err.message}`);
            }
        });

        // Create alert when broker disconnects
        mqttClient.onStatusChange(async (statusEvent) => {
            if (statusEvent.disconnected) {
                await alertService.createAlertIfNotDuplicate({
                    meterId: 'BROKER',
                    houseId: 'SYSTEM',
                    alertType: 'BROKER_DISCONNECTED',
                    severity: 'Critical',
                    message: `Lost connection to Eclipse Mosquitto broker at ${statusEvent.brokerUrl}. Attempting automatic reconnection.`
                });
            }
        });
    }
}

module.exports = new MqttSubscriber();
