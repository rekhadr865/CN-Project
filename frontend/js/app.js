// Global Application State, Navigation, Toast Notifications, SSE & Settings

window.App = {
    currentPage: 'dashboard',
    customers: [],
    meters: [],
    tariffs: [],
    bills: [],
    alerts: [],
    mqtt: null,
    simulation: null,
    companyName: localStorage.getItem('smartgrid_company_name') || 'SmartGrid Residential Power Utility',
    charts: {}
};

async function apiFetch(url, options = {}) {
    const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json' },
        ...options
    });
    const data = await res.json();
    if (!res.ok || data.success === false) {
        throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3500);
}

function formatTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString();
}

function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function statusTag(status) {
    const s = (status || 'offline').toLowerCase();
    if (s === 'online' || s === 'active' || s === 'paid') return `<span class="tag tag-green">${status}</span>`;
    if (s === 'warning' || s === 'unpaid') return `<span class="tag tag-orange">${status}</span>`;
    return `<span class="tag tag-red">${status}</span>`;
}

function severityTag(severity) {
    const s = (severity || 'Medium').toLowerCase();
    if (s === 'critical' || s === 'high') return `<span class="tag tag-red">${severity}</span>`;
    if (s === 'medium') return `<span class="tag tag-orange">${severity}</span>`;
    return `<span class="tag tag-blue">${severity}</span>`;
}

const PAGE_TITLES = {
    dashboard: ['Dashboard', 'Smart Energy Metering, Real MQTT Telemetry & Interactive Billing'],
    customers: ['Customer Management', 'Add, edit, search, and manage residential & commercial customers'],
    meters: ['Meter Management', 'Register electricity meters and link them to customers'],
    readings: ['Meter Readings', 'Enter Manual Readings (Mode A) or run Automatic Virtual Meters via MQTT (Mode B)'],
    live: ['Live Monitoring', 'Real-time MQTT reading stream pushed via Server-Sent Events (SSE)'],
    billing: ['Electricity Billing', 'Slab-wise bill calculation, generation, printing, and tariff plans'],
    payments: ['Payment Management', 'Track unpaid/paid/overdue bills and record simulated payments'],
    analytics: ['Energy Analytics', 'Interactive Chart.js reports backed by SQLite records'],
    alerts: ['Alerts', 'High consumption, communication loss, and Mosquitto disconnection alerts'],
    mqtt: ['MQTT Monitoring', 'Real Eclipse Mosquitto broker status, topics, logs, and scalability tests'],
    settings: ['Settings', 'Utility name, alert thresholds, and safe database management']
};

function switchPage(pageId) {
    App.currentPage = pageId;
    document.querySelectorAll('.nav-item').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.page === pageId);
    });
    document.querySelectorAll('.page').forEach((sec) => {
        sec.classList.toggle('active', sec.id === `page-${pageId}`);
    });
    const [title, sub] = PAGE_TITLES[pageId] || ['Dashboard', ''];
    document.getElementById('page-title').textContent = title;
    document.getElementById('page-subtitle').textContent = sub;

    if (pageId === 'analytics' && window.loadAnalyticsCharts) window.loadAnalyticsCharts();
    if (pageId === 'mqtt' && window.loadMqttPageData) window.loadMqttPageData();
    if (pageId === 'readings' && window.loadReadingsHistory) window.loadReadingsHistory();
    if (pageId === 'billing' && window.loadBills) { window.loadBills(); window.loadTariffs(); }
    if (pageId === 'payments' && window.loadPaymentsPage) window.loadPaymentsPage();
}

async function loadOverview() {
    try {
        const data = await apiFetch('/api/readings/overview');
        const o = data.overview;
        document.getElementById('kpi-total-customers').textContent = o.totalCustomers;
        document.getElementById('kpi-total-meters').textContent = o.totalMeters;
        document.getElementById('kpi-online-meters').textContent = o.onlineMeters;
        document.getElementById('kpi-offline-meters').textContent = o.offlineMeters;
        document.getElementById('kpi-total-energy').textContent = `${o.totalEnergyKwh.toFixed(2)} kWh`;
        document.getElementById('kpi-avg-power').textContent = `${o.averagePowerW.toFixed(2)} W`;
        document.getElementById('kpi-total-bills').textContent = o.totalBills;
        document.getElementById('kpi-unpaid-count').textContent = o.unpaidCount;
        document.getElementById('kpi-unpaid-amount').textContent = o.unpaidAmount.toFixed(2);
        document.getElementById('kpi-paid-amount').textContent = `₹${o.paidAmount.toFixed(2)}`;
        document.getElementById('kpi-active-alerts').textContent = o.activeAlerts;

        const badge = document.getElementById('nav-alert-badge');
        if (o.activeAlerts > 0) {
            badge.textContent = o.activeAlerts;
            badge.classList.remove('hidden');
        } else {
            badge.classList.add('hidden');
        }
    } catch (err) {
        console.error('Overview load failed:', err);
    }
}

function renderOverviewPowerChart() {
    const virtualMeters = App.meters.filter((m) => m.meterType === 'Virtual Smart Meter');
    const labels = virtualMeters.map((m) => `H${m.houseId}`);
    const values = virtualMeters.map((m) => Number(m.power || 0));

    const ctx = document.getElementById('overviewPowerChart').getContext('2d');
    if (App.charts.overviewPowerChart) {
        App.charts.overviewPowerChart.data.labels = labels;
        App.charts.overviewPowerChart.data.datasets[0].data = values;
        App.charts.overviewPowerChart.update('none');
    } else {
        App.charts.overviewPowerChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels,
                datasets: [{ label: 'Power (W)', data: values, backgroundColor: '#2563eb', borderRadius: 5 }]
            },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
        });
    }
}

async function refreshAllData() {
    await Promise.all([
        loadOverview(),
        window.loadCustomers ? window.loadCustomers() : Promise.resolve(),
        window.loadMeters ? window.loadMeters() : Promise.resolve(),
        window.loadTariffs ? window.loadTariffs() : Promise.resolve(),
        window.loadSimulationAndMqttStatus ? window.loadSimulationAndMqttStatus() : Promise.resolve(),
        window.loadAlerts ? window.loadAlerts() : Promise.resolve()
    ]);
    renderOverviewPowerChart();
}

function connectSse() {
    const sseDot = document.getElementById('sse-dot');
    const sseText = document.getElementById('sse-text');
    const es = new EventSource('/api/events');

    es.addEventListener('connected', () => {
        sseDot.className = 'dot dot-green';
        sseText.textContent = 'Live Stream: Connected';
    });

    es.addEventListener('reading', (event) => {
        const data = JSON.parse(event.data);
        if (window.appendLiveFeedItem) window.appendLiveFeedItem(data.topic, data.reading);
        loadOverview();
        if (window.loadMeters) window.loadMeters().then(renderOverviewPowerChart);
        if (App.currentPage === 'readings' && window.loadReadingsHistory) window.loadReadingsHistory();
    });

    es.addEventListener('mqtt_status', (event) => {
        App.mqtt = JSON.parse(event.data);
        if (window.updateMqttStatusUI) window.updateMqttStatusUI();
    });

    es.addEventListener('alert', () => {
        if (window.loadAlerts) window.loadAlerts();
        loadOverview();
    });

    es.onerror = () => {
        sseDot.className = 'dot dot-red';
        sseText.textContent = 'Live Stream: Reconnecting...';
    };
}

document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.nav-item').forEach((btn) => {
        btn.addEventListener('click', () => switchPage(btn.dataset.page));
    });
    document.querySelectorAll('[data-goto]').forEach((btn) => {
        btn.addEventListener('click', () => switchPage(btn.dataset.goto));
    });
    document.getElementById('btn-refresh-all').addEventListener('click', refreshAllData);

    document.getElementById('dash-btn-start-sim').addEventListener('click', async () => {
        try {
            await apiFetch('/api/simulation/start', { method: 'POST', body: JSON.stringify({ intervalMs: 5000 }) });
            showToast('Virtual meter simulation started');
            if (window.loadSimulationAndMqttStatus) window.loadSimulationAndMqttStatus();
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    // Settings
    document.getElementById('set-company-name').value = App.companyName;
    document.getElementById('settings-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        App.companyName = document.getElementById('set-company-name').value.trim() || 'SmartGrid Residential Power Utility';
        localStorage.setItem('smartgrid_company_name', App.companyName);
        try {
            await apiFetch('/api/alerts/thresholds', {
                method: 'PUT',
                body: JSON.stringify({
                    highPowerThresholdW: Number(document.getElementById('input-power-threshold').value),
                    highEnergyThresholdKwh: Number(document.getElementById('input-energy-threshold').value),
                    communicationTimeoutMs: Number(document.getElementById('input-timeout-sec').value) * 1000
                })
            });
            showToast('Settings saved successfully');
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    document.getElementById('btn-safe-reset-db').addEventListener('click', async () => {
        if (!confirm('Are you sure you want to delete all customers, readings, bills, and payments? This cannot be undone.')) return;
        try {
            await apiFetch('/api/simulation/settings/reset-demo', {
                method: 'POST',
                body: JSON.stringify({ confirm: true })
            });
            showToast('Database records safely reset');
            refreshAllData();
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    refreshAllData();
    connectSse();
});
