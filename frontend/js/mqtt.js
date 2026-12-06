// Live Monitoring, Alerts & MQTT Monitoring Module

const liveFeed = [];
let liveMsgTotal = 0;

window.renderLiveMetersGrid = function () {
    const grid = document.getElementById('live-meters-grid');
    const virtualMeters = App.meters.filter((m) => m.meterType === 'Virtual Smart Meter');
    grid.innerHTML = virtualMeters.map((m) => `
        <div class="live-meter-tile">
            <div class="tile-top">
                <span>House ${m.houseId} (${m.meterId})</span>
                ${statusTag(m.status)}
            </div>
            <div class="tile-val">${Number(m.power || 0).toFixed(1)} W</div>
            <div class="muted">${Number(m.voltage || 0).toFixed(1)} V • ${Number(m.current || 0).toFixed(2)} A</div>
            <div class="muted">${Number(m.energyKwh || 0).toFixed(3)} kWh</div>
            <div class="muted">Last: ${formatTime(m.lastSeen)}</div>
        </div>
    `).join('');
};

window.appendLiveFeedItem = function (topic, reading) {
    liveMsgTotal += 1;
    document.getElementById('live-msg-counter').textContent = `${liveMsgTotal} messages`;
    liveFeed.unshift({ topic, reading });
    if (liveFeed.length > 30) liveFeed.pop();

    document.getElementById('live-messages-feed').innerHTML = liveFeed.map((item) => `
        <div class="feed-item">
            <div><strong>${item.reading.meterId}</strong> (House ${item.reading.houseId}) • <code>${item.topic}</code></div>
            <div>Power: <strong>${item.reading.power} W</strong> | Voltage: ${item.reading.voltage} V | Energy: ${item.reading.energyKwh} kWh | Delay: ${item.reading.delayMs} ms</div>
            <div class="muted">ID: ${item.reading.messageId} • ${formatTime(item.reading.receivedAt)}</div>
        </div>
    `).join('');
};

window.loadSimulationAndMqttStatus = async function () {
    try {
        const data = await apiFetch('/api/simulation/status');
        App.simulation = data.simulation;
        App.mqtt = data.mqtt;
        window.updateMqttStatusUI();
    } catch (err) {
        console.error('Status load failed:', err);
    }
};

window.updateMqttStatusUI = function () {
    if (App.simulation) {
        const s = App.simulation.status;
        document.getElementById('sidebar-sim-text').textContent = `Sim: ${s.charAt(0).toUpperCase() + s.slice(1)}`;
        document.getElementById('sidebar-sim-dot').className = `dot ${s === 'running' ? 'dot-green' : s === 'paused' ? 'dot-orange' : 'dot-gray'}`;
        document.getElementById('sim-interval-select').value = String(App.simulation.intervalMs);
    }

    if (App.mqtt) {
        const m = App.mqtt;
        const connected = Boolean(m.connected);
        document.getElementById('sidebar-broker-text').textContent = `Broker: ${connected ? 'Connected' : m.status}`;
        document.getElementById('sidebar-broker-dot').className = `dot ${connected ? 'dot-green' : m.status === 'reconnecting' ? 'dot-orange' : 'dot-red'}`;

        const banner = document.getElementById('broker-warning-banner');
        document.getElementById('banner-broker-url').textContent = `${m.host}:${m.port}`;
        banner.classList.toggle('hidden', connected);

        document.getElementById('mqtt-host-port').textContent = `${m.host}:${m.port}`;
        const connEl = document.getElementById('mqtt-conn-status');
        connEl.textContent = connected ? 'Connected' : m.status.toUpperCase();
        connEl.className = `kpi-value-sm ${connected ? 'text-green' : 'text-red'}`;
        document.getElementById('mqtt-conn-time').textContent = connected
            ? `Since ${formatTime(m.lastConnectedAt)}`
            : (m.lastError ? `Error: ${m.lastError}` : 'Waiting for Mosquitto');

        document.getElementById('mqtt-pub-recv').textContent = `${m.stats.publishedCount} / ${m.stats.receivedCount}`;
        document.getElementById('mqtt-failed-only').textContent = m.stats.failedCount;
        document.getElementById('mqtt-topics-list').innerHTML = m.activeTopics.map((t) => `<li>${t}</li>`).join('');
        document.getElementById('mqtt-last-message').textContent = m.stats.lastReceivedMessage
            ? JSON.stringify(m.stats.lastReceivedMessage, null, 2)
            : 'No message received yet.';
    }
};

window.loadAlerts = async function () {
    try {
        const status = document.getElementById('alert-status-filter').value;
        const severity = document.getElementById('alert-severity-filter').value;
        const data = await apiFetch(`/api/alerts?status=${status}&severity=${severity}`);
        App.alerts = data.alerts;

        if (data.thresholds) {
            document.getElementById('input-power-threshold').value = data.thresholds.highPowerThresholdW;
            document.getElementById('input-energy-threshold').value = data.thresholds.highEnergyThresholdKwh || 500;
            document.getElementById('input-timeout-sec').value = Math.round(data.thresholds.communicationTimeoutMs / 1000);
        }

        const tbody = document.getElementById('alerts-table-body');
        if (!App.alerts.length) {
            tbody.innerHTML = '<tr><td colspan="7" class="muted">No alerts match the selected filter.</td></tr>';
        } else {
            tbody.innerHTML = App.alerts.map((a) => `
                <tr>
                    <td>${severityTag(a.severity)}</td>
                    <td><code>${a.alert_type}</code></td>
                    <td>${a.meter_id} (House ${a.house_id})</td>
                    <td>${a.message}</td>
                    <td>${formatDateTime(a.timestamp)}</td>
                    <td>${a.status === 'active' ? '<span class="tag tag-orange">Active</span>' : '<span class="tag tag-gray">Acknowledged</span>'}</td>
                    <td>
                        ${a.status === 'active' ? `<button class="btn btn-outline btn-sm" onclick="ackAlert(${a.id})">Acknowledge</button>` : '—'}
                    </td>
                </tr>
            `).join('');
        }

        const activeOnly = App.alerts.filter((a) => a.status === 'active').slice(0, 5);
        const overviewAlerts = document.getElementById('overview-alerts-list');
        overviewAlerts.innerHTML = activeOnly.length
            ? activeOnly.map((a) => `<div class="simple-list-item">${severityTag(a.severity)} <strong>${a.meter_id}</strong> • ${a.message}</div>`).join('')
            : '<p class="muted">No active alerts.</p>';
    } catch (err) {
        console.error('Alerts load failed:', err);
    }
};

window.ackAlert = async function (id) {
    try {
        await apiFetch(`/api/alerts/${id}/acknowledge`, { method: 'POST' });
        await Promise.all([window.loadAlerts(), loadOverview()]);
    } catch (err) {
        showToast(err.message, 'error');
    }
};

window.loadMqttPageData = async function () {
    try {
        const [perfRes, logsRes] = await Promise.all([
            apiFetch('/api/simulation/performance'),
            apiFetch('/api/simulation/logs?limit=40')
        ]);

        document.getElementById('mqtt-avg-delay').textContent = `${perfRes.delay.avgDelayMs} ms`;
        document.getElementById('mqtt-min-delay').textContent = perfRes.delay.minDelayMs;
        document.getElementById('mqtt-max-delay').textContent = perfRes.delay.maxDelayMs;

        const tbody = document.getElementById('mqtt-logs-body');
        tbody.innerHTML = logsRes.logs.length
            ? logsRes.logs.map((l) => `<tr><td>${formatDateTime(l.timestamp)}</td><td><code>${l.event_type}</code></td><td>${l.description}</td></tr>`).join('')
            : '<tr><td colspan="3" class="muted">No communication logs yet.</td></tr>';
    } catch (err) {
        console.error('MQTT page load failed:', err);
    }
};

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('alert-status-filter').addEventListener('change', window.loadAlerts);
    document.getElementById('alert-severity-filter').addEventListener('change', window.loadAlerts);
    document.getElementById('btn-ack-all').addEventListener('click', async () => {
        await apiFetch('/api/alerts/acknowledge-all', { method: 'POST' });
        await Promise.all([window.loadAlerts(), loadOverview()]);
    });
    document.getElementById('btn-refresh-logs').addEventListener('click', window.loadMqttPageData);

    document.querySelectorAll('.scalability-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const count = Number(btn.dataset.count);
            document.getElementById('scalability-result-box').innerHTML = `<p class="muted">Running real MQTT scalability test for ${count} meters...</p>`;
            try {
                const res = await apiFetch('/api/simulation/performance/scalability', {
                    method: 'POST',
                    body: JSON.stringify({ meterCount: count })
                });
                const r = res.result;
                document.getElementById('scalability-result-box').innerHTML = `
                    <div><span class="muted">Meters Tested:</span> <strong>${r.meterCount}</strong></div>
                    <div><span class="muted">Published / Stored:</span> <strong>${r.published} / ${r.storedInDb}</strong></div>
                    <div><span class="muted">Missing:</span> <strong>${r.missingRecords}</strong></div>
                    <div><span class="muted">Total Time:</span> <strong>${r.totalProcessingTimeMs} ms</strong></div>
                    <div><span class="muted">Throughput:</span> <strong>${r.throughputMsgPerSec} msg/s</strong></div>
                    <div><span class="muted">Avg / Max Delay:</span> <strong>${r.avgDelayMs} ms / ${r.maxDelayMs} ms</strong></div>
                `;
                window.loadMqttPageData();
            } catch (err) {
                document.getElementById('scalability-result-box').innerHTML = `<p class="text-red">Test failed: ${err.message}</p>`;
            }
        });
    });
});
