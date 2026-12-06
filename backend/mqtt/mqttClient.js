const mqtt = require('mqtt');
const db = require('../database/db');

const BROKER_HOST = process.env.MQTT_HOST || 'localhost';
const BROKER_PORT = parseInt(process.env.MQTT_PORT || '1883', 10);
const BROKER_URL = `mqtt://${BROKER_HOST}:${BROKER_PORT}`;

class MqttManager {
    constructor() {
        this.client = null;
        this.connected = false;
        this.status = 'disconnected'; // 'connected' | 'connecting' | 'reconnecting' | 'disconnected' | 'error'
        this.lastError = null;
        this.lastConnectedAt = null;
        this.lastDisconnectedAt = null;
        this.reconnectAttempts = 0;

        this.stats = {
            publishedCount: 0,
            receivedCount: 0,
            failedCount: 0,
            duplicateCount: 0,
            invalidCount: 0,
            lastReceivedMessage: null,
            lastPublishedAt: null,
            lastReceivedAt: null
        };

        this.activeTopics = new Set(['smartmeter/+/readings']);
        this.messageHandlers = [];
        this.statusListeners = [];
    }

    /**
     * Connects to the local Eclipse Mosquitto broker.
     * Automatic reconnection is enabled with reconnectPeriod: 3000ms.
     */
    connect() {
        if (this.client) {
            return this.client;
        }

        this.status = 'connecting';
        this.notifyStatusListeners();

        this.client = mqtt.connect(BROKER_URL, {
            clientId: `smart-energy-server-${Date.now()}`,
            clean: true,
            connectTimeout: 4000,
            reconnectPeriod: 3000,
            keepalive: 30
        });

        this.client.on('connect', () => {
            const wasDisconnected = this.lastDisconnectedAt !== null && !this.connected;
            const recoveryTimeMs = wasDisconnected
                ? Date.now() - new Date(this.lastDisconnectedAt).getTime()
                : null;

            this.connected = true;
            this.status = 'connected';
            this.lastError = null;
            this.lastConnectedAt = new Date().toISOString();
            this.reconnectAttempts = 0;

            console.log(`[MQTT] Connected to Mosquitto broker at ${BROKER_URL}`);
            this.logSystemEvent(
                'MQTT_CONNECTED',
                recoveryTimeMs !== null
                    ? `Reconnected to Mosquitto broker (${BROKER_URL}) after ${recoveryTimeMs} ms`
                    : `Connected to Mosquitto broker (${BROKER_URL})`
            );

            // Restore subscriptions after initial connect or reconnect
            this.subscribeToTopics();
            this.notifyStatusListeners({ reconnected: wasDisconnected, recoveryTimeMs });
        });

        this.client.on('reconnect', () => {
            this.connected = false;
            this.status = 'reconnecting';
            this.reconnectAttempts += 1;
            console.log(`[MQTT] Attempting to reconnect to ${BROKER_URL} (attempt ${this.reconnectAttempts})...`);
            this.notifyStatusListeners();
        });

        this.client.on('close', () => {
            if (this.connected) {
                this.lastDisconnectedAt = new Date().toISOString();
                this.logSystemEvent('MQTT_DISCONNECTED', `Lost connection to Mosquitto broker at ${BROKER_URL}`);
            }
            this.connected = false;
            if (this.status !== 'reconnecting') {
                this.status = 'disconnected';
            }
            this.notifyStatusListeners({ disconnected: true });
        });

        this.client.on('offline', () => {
            this.connected = false;
            this.status = 'disconnected';
            this.notifyStatusListeners();
        });

        this.client.on('error', (err) => {
            this.connected = false;
            this.status = 'error';
            this.lastError = err.message;
            console.error('[MQTT] Broker error:', err.message);
            this.notifyStatusListeners({ error: err.message });
        });

        this.client.on('message', (topic, payloadBuffer) => {
            this.stats.receivedCount += 1;
            this.stats.lastReceivedAt = new Date().toISOString();
            const rawPayload = payloadBuffer.toString('utf8');

            try {
                this.stats.lastReceivedMessage = {
                    topic,
                    payload: JSON.parse(rawPayload),
                    receivedAt: this.stats.lastReceivedAt
                };
            } catch {
                this.stats.lastReceivedMessage = {
                    topic,
                    payload: rawPayload,
                    receivedAt: this.stats.lastReceivedAt
                };
            }

            for (const handler of this.messageHandlers) {
                handler(topic, rawPayload, this.stats.lastReceivedAt);
            }
        });

        return this.client;
    }

    subscribeToTopics() {
        if (!this.client || !this.connected) return;

        for (const topic of this.activeTopics) {
            this.client.subscribe(topic, { qos: 1 }, (err) => {
                if (err) {
                    console.error(`[MQTT] Failed to subscribe to ${topic}:`, err.message);
                    this.logSystemEvent('MQTT_SUBSCRIBE_ERROR', `Failed to subscribe to ${topic}: ${err.message}`);
                } else {
                    console.log(`[MQTT] Subscribed to topic: ${topic} (QoS 1)`);
                }
            });
        }
    }

    /**
     * Publishes a JSON payload to the given MQTT topic using QoS 1.
     * Rejects honestly if the broker is not connected.
     */
    publish(topic, payloadObj, options = { qos: 1 }) {
        return new Promise((resolve, reject) => {
            if (!this.client || !this.connected) {
                this.stats.failedCount += 1;
                const err = new Error('Cannot publish: Mosquitto MQTT broker is not connected');
                return reject(err);
            }

            const messageString = JSON.stringify(payloadObj);
            this.activeTopics.add(topic);

            this.client.publish(topic, messageString, options, (err) => {
                if (err) {
                    this.stats.failedCount += 1;
                    return reject(err);
                }
                this.stats.publishedCount += 1;
                this.stats.lastPublishedAt = new Date().toISOString();
                resolve({ topic, messageId: payloadObj.messageId });
            });
        });
    }

    onMessage(handler) {
        this.messageHandlers.push(handler);
    }

    onStatusChange(listener) {
        this.statusListeners.push(listener);
    }

    notifyStatusListeners(extra = {}) {
        const snapshot = this.getStatus();
        for (const listener of this.statusListeners) {
            try {
                listener({ ...snapshot, ...extra });
            } catch (err) {
                console.error('[MQTT] Status listener error:', err.message);
            }
        }
    }

    getStatus() {
        return {
            host: BROKER_HOST,
            port: BROKER_PORT,
            protocol: 'mqtt',
            brokerUrl: BROKER_URL,
            connected: this.connected,
            status: this.status,
            lastError: this.lastError,
            lastConnectedAt: this.lastConnectedAt,
            lastDisconnectedAt: this.lastDisconnectedAt,
            reconnectAttempts: this.reconnectAttempts,
            activeTopics: Array.from(this.activeTopics),
            stats: { ...this.stats }
        };
    }

    resetStats() {
        this.stats.publishedCount = 0;
        this.stats.receivedCount = 0;
        this.stats.failedCount = 0;
        this.stats.duplicateCount = 0;
        this.stats.invalidCount = 0;
    }

    async logSystemEvent(eventType, description) {
        try {
            await db.run(
                'INSERT INTO system_logs (event_type, description, timestamp) VALUES (?, ?, ?)',
                [eventType, description, new Date().toISOString()]
            );
        } catch (err) {
            // Avoid crashing if DB is not ready yet
            console.error('[MQTT] Could not write system log:', err.message);
        }
    }
}

module.exports = new MqttManager();
