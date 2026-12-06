// Meter Management Module

window.loadMeters = async function () {
    try {
        const data = await apiFetch('/api/meters');
        App.meters = data.meters;
        renderMetersTable();
        populateMeterDropdowns();
        if (window.renderLiveMetersGrid) window.renderLiveMetersGrid();
    } catch (err) {
        console.error('Failed to load meters:', err);
    }
};

function renderMetersTable() {
    const tbody = document.getElementById('meters-table-body');
    const search = (document.getElementById('meter-search').value || '').trim().toLowerCase();
    const statusFilter = document.getElementById('meter-status-filter').value;

    const filtered = App.meters.filter((m) => {
        const matchesStatus = statusFilter === 'all' || m.status === statusFilter;
        const matchesSearch = !search ||
            m.meterId.toLowerCase().includes(search) ||
            String(m.houseId).toLowerCase().includes(search) ||
            (m.customerName || '').toLowerCase().includes(search);
        return matchesStatus && matchesSearch;
    });

    if (!filtered.length) {
        tbody.innerHTML = '<tr><td colspan="9" class="muted">No matching meters found.</td></tr>';
        return;
    }

    tbody.innerHTML = filtered.map((m) => `
        <tr>
            <td><strong>${m.meterId}</strong></td>
            <td>${m.customerName}</td>
            <td>House ${m.houseId}</td>
            <td><span class="tag ${m.meterType === 'Virtual Smart Meter' ? 'tag-blue' : 'tag-gray'}">${m.meterType}</span></td>
            <td>${Number(m.power || 0).toFixed(1)}</td>
            <td>${Number(m.energyKwh || 0).toFixed(2)}</td>
            <td>${statusTag(m.status)}</td>
            <td>${formatTime(m.lastSeen)}</td>
            <td>
                <button class="btn btn-outline btn-sm" onclick="editMeter('${m.meterId}')">Edit</button>
                <button class="btn btn-outline btn-sm" onclick="openMeterDetails('${m.meterId}')">Details</button>
                <button class="btn btn-outline btn-sm" onclick="toggleMeterEnabled('${m.meterId}', ${!m.enabled})">
                    ${m.enabled ? 'Deactivate' : 'Activate'}
                </button>
            </td>
        </tr>
    `).join('');
}

function populateMeterDropdowns() {
    const opts = App.meters.map((m) => `<option value="${m.meterId}">${m.meterId} — House ${m.houseId} (${m.customerName})</option>`).join('');
    const manSel = document.getElementById('man-meter');
    const prevMan = manSel.value;
    manSel.innerHTML = opts || '<option value="">No meters registered</option>';
    if (prevMan && App.meters.some((m) => m.meterId === prevMan)) manSel.value = prevMan;

    const billSel = document.getElementById('bill-meter');
    const prevBill = billSel.value;
    billSel.innerHTML = opts || '<option value="">No meters registered</option>';
    if (prevBill && App.meters.some((m) => m.meterId === prevBill)) billSel.value = prevBill;
}

window.editMeter = function (meterId) {
    const m = App.meters.find((x) => x.meterId === meterId);
    if (!m) return;
    document.getElementById('meter-edit-mode').value = 'edit';
    document.getElementById('reg-meter-id').value = m.meterId;
    document.getElementById('reg-meter-id').disabled = true;
    document.getElementById('reg-meter-customer').value = m.customerId || '';
    document.getElementById('reg-meter-house').value = m.houseId;
    document.getElementById('reg-meter-type').value = m.meterType;
    document.getElementById('reg-meter-date').value = m.installationDate || '';
    document.getElementById('reg-meter-initial').value = m.initialReading || 0;

    document.getElementById('meter-form-title').textContent = `Edit Meter (${m.meterId})`;
    document.getElementById('btn-save-meter').textContent = 'Save Changes';
    document.getElementById('btn-cancel-meter').classList.remove('hidden');
};

function resetMeterForm() {
    document.getElementById('meter-form').reset();
    document.getElementById('meter-edit-mode').value = 'create';
    document.getElementById('reg-meter-id').disabled = false;
    document.getElementById('reg-meter-date').value = new Date().toISOString().slice(0, 10);
    document.getElementById('meter-form-title').textContent = 'Register Electricity Meter';
    document.getElementById('btn-save-meter').textContent = '+ Register Meter';
    document.getElementById('btn-cancel-meter').classList.add('hidden');
}

window.toggleMeterEnabled = async function (meterId, enabled) {
    try {
        await apiFetch(`/api/meters/${meterId}/toggle`, {
            method: 'POST',
            body: JSON.stringify({ enabled })
        });
        showToast(`Meter ${meterId} ${enabled ? 'activated' : 'deactivated'}`);
        await window.loadMeters();
    } catch (err) {
        showToast(err.message, 'error');
    }
};

window.openMeterDetails = async function (meterId) {
    try {
        const data = await apiFetch(`/api/meters/${meterId}`);
        const m = data.meter;
        document.getElementById('meter-detail-card').classList.remove('hidden');
        document.getElementById('meter-detail-title').textContent = `Meter ${m.meterId} — ${m.customerName}`;
        document.getElementById('meter-detail-meta').innerHTML = `
            <div><span class="muted">House:</span> <strong>${m.houseId}</strong></div>
            <div><span class="muted">Type:</span> <strong>${m.meterType}</strong></div>
            <div><span class="muted">Status:</span> ${statusTag(m.status)}</div>
            <div><span class="muted">Last Seen:</span> <strong>${formatDateTime(m.lastSeen)}</strong></div>
        `;
        const histBody = document.getElementById('meter-detail-history');
        if (!data.history.length) {
            histBody.innerHTML = '<tr><td colspan="5" class="muted">No readings stored yet.</td></tr>';
        } else {
            histBody.innerHTML = data.history.map((r) => `
                <tr>
                    <td>${formatDateTime(r.timestamp)}</td>
                    <td><span class="tag ${r.source === 'Manual' ? 'tag-blue' : 'tag-green'}">${r.source}</span></td>
                    <td>${Number(r.power || 0).toFixed(1)}</td>
                    <td>${Number(r.energy_kwh).toFixed(2)}</td>
                    <td>${r.units_consumed !== null ? r.units_consumed : '—'}</td>
                </tr>
            `).join('');
        }
    } catch (err) {
        showToast(err.message, 'error');
    }
};

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('reg-meter-date').value = new Date().toISOString().slice(0, 10);
    document.getElementById('meter-search').addEventListener('input', renderMetersTable);
    document.getElementById('meter-status-filter').addEventListener('change', renderMetersTable);
    document.getElementById('btn-cancel-meter').addEventListener('click', resetMeterForm);
    document.getElementById('btn-close-meter-detail').addEventListener('click', () => {
        document.getElementById('meter-detail-card').classList.add('hidden');
    });

    document.getElementById('meter-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const mode = document.getElementById('meter-edit-mode').value;
        const meterId = document.getElementById('reg-meter-id').value.trim();
        const payload = {
            meterId,
            customerId: document.getElementById('reg-meter-customer').value || null,
            houseNumber: document.getElementById('reg-meter-house').value,
            meterType: document.getElementById('reg-meter-type').value,
            installationDate: document.getElementById('reg-meter-date').value,
            initialReading: Number(document.getElementById('reg-meter-initial').value || 0)
        };

        try {
            if (mode === 'edit') {
                await apiFetch(`/api/meters/${meterId}`, { method: 'PUT', body: JSON.stringify(payload) });
                showToast(`Meter ${meterId} updated`);
            } else {
                await apiFetch('/api/meters', { method: 'POST', body: JSON.stringify(payload) });
                showToast(`Meter ${meterId.toUpperCase()} registered`);
            }
            resetMeterForm();
            await refreshAllData();
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
});
