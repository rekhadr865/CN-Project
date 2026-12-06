// Meter Readings Module (Mode A: Manual Entry + Mode B: Automatic MQTT Simulation)

function updateManualUnitsPreview() {
    const prev = Number(document.getElementById('man-prev').value || 0);
    const curr = Number(document.getElementById('man-curr').value || 0);
    const diff = curr - prev;
    const el = document.getElementById('man-units-preview');
    if (curr < prev) {
        el.textContent = 'Invalid (Current < Previous)';
        el.style.color = '#dc2626';
    } else {
        el.textContent = `${diff.toFixed(2)} kWh`;
        el.style.color = '#0f2744';
    }
}

window.loadReadingsHistory = async function () {
    try {
        const source = document.getElementById('reading-source-filter').value;
        const data = await apiFetch(`/api/readings/history?source=${encodeURIComponent(source)}&limit=80`);
        const tbody = document.getElementById('readings-history-body');

        if (!data.readings.length) {
            tbody.innerHTML = '<tr><td colspan="7" class="muted">No readings recorded yet. Enter a manual reading or start the MQTT simulation.</td></tr>';
            return;
        }

        tbody.innerHTML = data.readings.map((r) => `
            <tr>
                <td>${formatDateTime(r.timestamp)}</td>
                <td><span class="tag ${r.source === 'Manual' ? 'tag-blue' : 'tag-green'}">${r.source}</span></td>
                <td><strong>${r.meter_id}</strong></td>
                <td>${r.customer_name || 'Unassigned'}</td>
                <td>${r.previous_reading !== null ? `${r.previous_reading} → ${r.current_reading}` : `Cumulative: ${Number(r.energy_kwh).toFixed(2)}`}</td>
                <td><strong>${r.units_consumed !== null ? `${r.units_consumed} kWh` : `${Number(r.energy_kwh).toFixed(3)} kWh`}</strong></td>
                <td>${r.source === 'Automatic MQTT' ? `${Number(r.power).toFixed(1)} W` : '—'}</td>
            </tr>
        `).join('');
    } catch (err) {
        console.error('Failed to load readings history:', err);
    }
};

document.addEventListener('DOMContentLoaded', () => {
    const now = new Date();
    document.getElementById('man-month').value = now.toISOString().slice(0, 7);
    document.getElementById('man-date').value = now.toISOString().slice(0, 10);

    document.getElementById('man-prev').addEventListener('input', updateManualUnitsPreview);
    document.getElementById('man-curr').addEventListener('input', updateManualUnitsPreview);
    document.getElementById('reading-source-filter').addEventListener('change', window.loadReadingsHistory);
    document.getElementById('btn-reload-readings').addEventListener('click', window.loadReadingsHistory);

    // Filter meter dropdown when customer is chosen
    document.getElementById('man-customer').addEventListener('change', (e) => {
        const custId = e.target.value;
        const list = custId ? App.meters.filter((m) => m.customerId === custId) : App.meters;
        const sel = document.getElementById('man-meter');
        sel.innerHTML = list.map((m) => `<option value="${m.meterId}">${m.meterId} — House ${m.houseId} (${m.customerName})</option>`).join('');
        if (sel.value) sel.dispatchEvent(new Event('change'));
    });

    // Auto-fill previous reading when meter is selected
    document.getElementById('man-meter').addEventListener('change', async (e) => {
        const meterId = e.target.value;
        if (!meterId) return;
        try {
            const info = await apiFetch(`/api/bills/previous-reading/${meterId}`);
            document.getElementById('man-prev').value = info.previousReading;
            updateManualUnitsPreview();
        } catch {
            // ignore
        }
    });

    // Mode A Submit
    document.getElementById('manual-reading-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
            meterId: document.getElementById('man-meter').value,
            billingMonth: document.getElementById('man-month').value,
            readingDate: document.getElementById('man-date').value,
            previousReading: Number(document.getElementById('man-prev').value),
            currentReading: Number(document.getElementById('man-curr').value)
        };

        try {
            const res = await apiFetch('/api/readings/manual', { method: 'POST', body: JSON.stringify(payload) });
            showToast(`Manual reading saved: ${res.reading.unitsConsumed} kWh consumed`);
            document.getElementById('man-curr').value = '';
            updateManualUnitsPreview();
            await Promise.all([window.loadReadingsHistory(), refreshAllData()]);
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    // Mode B Simulation Controls
    document.getElementById('btn-sim-start').addEventListener('click', async () => {
        const intervalMs = Number(document.getElementById('sim-interval-select').value);
        await apiFetch('/api/simulation/start', { method: 'POST', body: JSON.stringify({ intervalMs }) });
        showToast('Automatic MQTT simulation started');
        if (window.loadSimulationAndMqttStatus) window.loadSimulationAndMqttStatus();
    });
    document.getElementById('btn-sim-pause').addEventListener('click', async () => {
        await apiFetch('/api/simulation/pause', { method: 'POST' });
        showToast('Simulation paused');
        if (window.loadSimulationAndMqttStatus) window.loadSimulationAndMqttStatus();
    });
    document.getElementById('btn-sim-resume').addEventListener('click', async () => {
        await apiFetch('/api/simulation/resume', { method: 'POST' });
        showToast('Simulation resumed');
        if (window.loadSimulationAndMqttStatus) window.loadSimulationAndMqttStatus();
    });
    document.getElementById('btn-sim-stop').addEventListener('click', async () => {
        await apiFetch('/api/simulation/stop', { method: 'POST' });
        showToast('Simulation stopped');
        await refreshAllData();
    });
    document.getElementById('btn-sim-reset').addEventListener('click', async () => {
        await apiFetch('/api/simulation/reset', { method: 'POST' });
        showToast('Simulation counters reset');
        await refreshAllData();
    });
    document.getElementById('btn-sim-trigger-all').addEventListener('click', async () => {
        await apiFetch('/api/simulation/trigger-all', { method: 'POST' });
        showToast('Triggered readings for all virtual meters');
        await refreshAllData();
    });
    document.getElementById('sim-interval-select').addEventListener('change', async (e) => {
        await apiFetch('/api/simulation/interval', {
            method: 'POST',
            body: JSON.stringify({ intervalMs: Number(e.target.value) })
        });
        showToast(`Reporting interval updated to ${Number(e.target.value) / 1000}s`);
    });
});
