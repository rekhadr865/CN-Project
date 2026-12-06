const path = require('path');
const express = require('express');
const cors = require('cors');

const { initDatabase } = require('./database/db');
const mqttClient = require('./mqtt/mqttClient');
const mqttSubscriber = require('./mqtt/mqttSubscriber');
const meterSimulator = require('./meters/meterSimulator');
const alertService = require('./services/alertService');
const performanceService = require('./services/performanceService');

const customerRoutes = require('./routes/customerRoutes');
const meterRoutes = require('./routes/meterRoutes');
const readingRoutes = require('./routes/readingRoutes');
const billingRoutes = require('./routes/billingRoutes');
const tariffRoutes = require('./routes/tariffRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const alertRoutes = require('./routes/alertRoutes');
const simulationRoutes = require('./routes/simulationRoutes');

const PORT = parseInt(process.env.PORT || '3000', 10);
const app = express();

app.use(cors());
app.use(express.json());

// Serve frontend static files and local Chart.js bundle
const FRONTEND_DIR = path.resolve(__dirname, '../frontend');
const CHART_JS_PATH = path.resolve(__dirname, 'node_modules/chart.js/dist/chart.umd.min.js');

app.get('/vendor/chart.umd.min.js', (req, res) => {
    res.sendFile(CHART_JS_PATH);
});
app.use(express.static(FRONTEND_DIR));

// Server-Sent Events (SSE) clients for real-time dashboard updates
const sseClients = new Set();

function broadcastSse(eventName, data) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
        res.write(payload);
    }
}

app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    // Send initial snapshot
    res.write(`event: connected\ndata: ${JSON.stringify({ timestamp: new Date().toISOString() })}\n\n`);
    sseClients.add(res);

    req.on('close', () => {
        sseClients.delete(res);
    });
});

// REST API routes
app.use('/api/customers', customerRoutes);
app.use('/api/meters', meterRoutes);
app.use('/api/readings', readingRoutes);
app.use('/api/bills', billingRoutes);
app.use('/api/tariffs', tariffRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/simulation', simulationRoutes);

// Health check
app.get('/api/health', (req, res) => {
    res.json({
        success: true,
        serverTime: new Date().toISOString(),
        mqttConnected: mqttClient.getStatus().connected,
        simulationStatus: meterSimulator.getState().status
    });
});

// Fallback to index.html
app.get('*', (req, res) => {
    res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

async function startServer() {
    try {
        await initDatabase();
        await meterSimulator.init();

        // Wire real-time SSE broadcasts to actual MQTT & alert events
        mqttSubscriber.init();
        mqttSubscriber.onReadingProcessed((event) => {
            broadcastSse('reading', event);
        });

        mqttClient.onStatusChange((status) => {
            if (status.disconnected) {
                performanceService.recordBrokerEvent({
                    type: 'DISCONNECTED',
                    message: `Broker disconnected at ${status.lastDisconnectedAt}`
                });
            } else if (status.reconnected) {
                performanceService.recordBrokerEvent({
                    type: 'RECONNECTED',
                    recoveryTimeMs: status.recoveryTimeMs,
                    message: `Broker reconnected after ${status.recoveryTimeMs} ms`
                });
            }
            broadcastSse('mqtt_status', status);
        });

        alertService.onAlert((alert) => {
            broadcastSse('alert', alert);
        });

        // Connect to Eclipse Mosquitto
        mqttClient.connect();

        // Periodically check for meter communication timeouts
        setInterval(() => {
            if (meterSimulator.getState().status === 'running') {
                alertService.checkCommunicationTimeouts().catch((err) => {
                    console.error('[Server] Timeout check error:', err.message);
                });
            }
        }, 5000);

        app.listen(PORT, () => {
            console.log(`=======================================================`);
            console.log(`  Smart Energy Metering & Billing Network (Stage 1 & 2)`);
            console.log(`  Dashboard: http://localhost:${PORT}`);
            console.log(`  MQTT Broker: mqtt://${mqttClient.getStatus().host}:${mqttClient.getStatus().port}`);
            console.log(`=======================================================`);
        });
    } catch (err) {
        console.error('[Server] Fatal startup error:', err);
        process.exit(1);
    }
}

startServer();
