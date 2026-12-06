// Electricity Billing, Tariff Management & Payment Management Module

window.loadTariffs = async function () {
    try {
        const data = await apiFetch('/api/tariffs');
        App.tariffs = data.tariffs;
        renderTariffsList();
        populateTariffDropdowns();
    } catch (err) {
        console.error('Failed to load tariffs:', err);
    }
};

function populateTariffDropdowns() {
    const opts = App.tariffs.map((t) => `<option value="${t.id}">${t.name}${t.is_default ? ' (Default)' : ''}</option>`).join('');
    document.getElementById('bill-tariff').innerHTML = opts;
    document.getElementById('cust-tariff').innerHTML = '<option value="">-- Use Default Tariff --</option>' + opts;
}

function renderTariffsList() {
    const el = document.getElementById('tariffs-list');
    if (!App.tariffs.length) {
        el.innerHTML = '<p class="muted">No tariff plans configured.</p>';
        return;
    }
    el.innerHTML = App.tariffs.map((t) => {
        const slabText = t.slabs.map((s) => `${s.min_units}–${s.max_units ?? '∞'}: ₹${s.rate_per_unit}`).join(' | ');
        return `
            <div class="simple-list-item">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <strong>${t.name} ${t.is_default ? '<span class="tag tag-green">Default</span>' : ''}</strong>
                    <button class="btn btn-outline btn-sm" onclick="editTariff(${t.id})">Edit</button>
                </div>
                <div class="muted">Slabs: ${slabText}</div>
                <div class="muted">Fixed: ₹${t.fixed_charge} • Tax: ${t.tax_percent}% • Discount: ${t.discount_percent}% • Effective: ${t.effective_date}</div>
            </div>
        `;
    }).join('');
}

window.editTariff = function (planId) {
    const t = App.tariffs.find((x) => x.id === planId);
    if (!t) return;
    document.getElementById('tariff-edit-id').value = t.id;
    document.getElementById('tariff-name').value = t.name;
    document.getElementById('tariff-fixed').value = t.fixed_charge;
    document.getElementById('tariff-tax').value = t.tax_percent;
    document.getElementById('tariff-discount').value = t.discount_percent;
    if (t.slabs[0]) {
        document.getElementById('slab1-max').value = t.slabs[0].max_units ?? 100;
        document.getElementById('slab1-rate').value = t.slabs[0].rate_per_unit;
    }
    if (t.slabs[1]) {
        document.getElementById('slab2-max').value = t.slabs[1].max_units ?? 200;
        document.getElementById('slab2-rate').value = t.slabs[1].rate_per_unit;
    }
    if (t.slabs[2]) {
        document.getElementById('slab3-rate').value = t.slabs[2].rate_per_unit;
    }
    document.getElementById('btn-save-tariff').textContent = 'Update Tariff Plan';
    document.getElementById('btn-cancel-tariff').classList.remove('hidden');
};

function resetTariffForm() {
    document.getElementById('tariff-form').reset();
    document.getElementById('tariff-edit-id').value = '';
    document.getElementById('btn-save-tariff').textContent = '+ Save Tariff Plan';
    document.getElementById('btn-cancel-tariff').classList.add('hidden');
}

window.loadBills = async function () {
    try {
        const search = (document.getElementById('bill-search').value || '').trim();
        const status = document.getElementById('bill-status-filter').value;
        const params = new URLSearchParams();
        if (search) params.set('search', search);
        if (status && status !== 'all') params.set('status', status);

        const data = await apiFetch(`/api/bills?${params.toString()}`);
        App.bills = data.bills;
        renderBillsTable();
    } catch (err) {
        console.error('Failed to load bills:', err);
    }
};

function renderBillsTable() {
    const tbody = document.getElementById('bills-table-body');
    if (!App.bills.length) {
        tbody.innerHTML = '<tr><td colspan="9" class="muted">No electricity bills generated yet.</td></tr>';
        return;
    }
    tbody.innerHTML = App.bills.map((b) => `
        <tr>
            <td><strong>${b.bill_number}</strong></td>
            <td>${b.customer_name}</td>
            <td>${b.meter_id}</td>
            <td>${b.billing_month} ${b.billing_year}</td>
            <td>${b.units_consumed}</td>
            <td><strong>₹${Number(b.total_amount).toFixed(2)}</strong></td>
            <td>${b.due_date}</td>
            <td>${statusTag(b.payment_status)}</td>
            <td>
                <button class="btn btn-outline btn-sm" onclick="viewBillModal(${b.id})">View / Print</button>
            </td>
        </tr>
    `).join('');
}

window.viewBillModal = async function (billId) {
    try {
        const data = await apiFetch(`/api/bills/${billId}`);
        const b = data.bill;
        const snap = JSON.parse(b.tariff_snapshot_json || '{}');
        const slabRows = (snap.slabBreakdown || []).map((s) => `
            <tr>
                <td>${s.range} units</td>
                <td>${s.units}</td>
                <td>₹${s.ratePerUnit}</td>
                <td>₹${Number(s.amount).toFixed(2)}</td>
            </tr>
        `).join('');

        document.getElementById('printable-bill-area').innerHTML = `
            <div class="bill-header">
                <div>
                    <div class="bill-company">${App.companyName}</div>
                    <div class="muted">Official Electricity Utility Bill</div>
                </div>
                <div style="text-align:right;">
                    <div><strong>Bill No:</strong> ${b.bill_number}</div>
                    <div><strong>Date:</strong> ${b.generated_date}</div>
                    <div><strong>Due Date:</strong> ${b.due_date}</div>
                </div>
            </div>
            <div class="bill-grid">
                <div>
                    <div><strong>Customer Name:</strong> ${b.customer_name}</div>
                    <div><strong>Customer ID:</strong> ${b.customer_id}</div>
                    <div><strong>Address:</strong> ${b.customer_address}</div>
                </div>
                <div>
                    <div><strong>Meter ID:</strong> ${b.meter_id}</div>
                    <div><strong>Billing Period:</strong> ${b.billing_month} ${b.billing_year}</div>
                    <div><strong>Tariff Plan:</strong> ${b.tariff_plan_name}</div>
                    <div><strong>Payment Status:</strong> ${b.payment_status}</div>
                </div>
            </div>
            <table class="data-table" style="margin-bottom:14px;">
                <thead><tr><th>Previous Reading</th><th>Current Reading</th><th>Units Consumed</th></tr></thead>
                <tbody><tr><td>${b.previous_reading} kWh</td><td>${b.current_reading} kWh</td><td><strong>${b.units_consumed} kWh</strong></td></tr></tbody>
            </table>
            <table class="data-table">
                <thead><tr><th>Slab</th><th>Units</th><th>Rate</th><th>Amount</th></tr></thead>
                <tbody>
                    ${slabRows}
                    <tr><td colspan="3"><strong>Energy Charges</strong></td><td><strong>₹${Number(b.energy_charges).toFixed(2)}</strong></td></tr>
                    <tr><td colspan="3">Fixed Charges</td><td>₹${Number(b.fixed_charges).toFixed(2)}</td></tr>
                    <tr><td colspan="3">Taxes</td><td>₹${Number(b.tax_amount).toFixed(2)}</td></tr>
                    <tr><td colspan="3">Discount</td><td>- ₹${Number(b.discount_amount).toFixed(2)}</td></tr>
                </tbody>
            </table>
            <div class="bill-total-box">Total Payable: ₹${Number(b.total_amount).toFixed(2)}</div>
        `;
        document.getElementById('bill-modal').classList.remove('hidden');
    } catch (err) {
        showToast(err.message, 'error');
    }
};

// Payment Management
window.loadPaymentsPage = async function () {
    try {
        const [billsRes, payRes] = await Promise.all([
            apiFetch('/api/bills'),
            apiFetch('/api/payments')
        ]);

        const billsBody = document.getElementById('payments-bills-body');
        if (!billsRes.bills.length) {
            billsBody.innerHTML = '<tr><td colspan="7" class="muted">No bills available yet.</td></tr>';
        } else {
            billsBody.innerHTML = billsRes.bills.map((b) => `
                <tr>
                    <td><strong>${b.bill_number}</strong></td>
                    <td>${b.customer_name}</td>
                    <td>${b.billing_month} ${b.billing_year}</td>
                    <td><strong>₹${Number(b.total_amount).toFixed(2)}</strong></td>
                    <td>${b.due_date}</td>
                    <td>${statusTag(b.payment_status)}</td>
                    <td>
                        ${b.payment_status !== 'Paid'
                            ? `<button class="btn btn-success btn-sm" onclick="markBillPaid(${b.id}, '${b.bill_number}')">Mark as Paid</button>`
                            : '<span class="muted">Completed</span>'}
                    </td>
                </tr>
            `).join('');
        }

        const payBody = document.getElementById('payments-history-body');
        if (!payRes.payments.length) {
            payBody.innerHTML = '<tr><td colspan="6" class="muted">No payment transactions recorded yet.</td></tr>';
        } else {
            payBody.innerHTML = payRes.payments.map((p) => `
                <tr>
                    <td><code>${p.transaction_ref}</code></td>
                    <td>${p.bill_number}</td>
                    <td>${p.customer_name}</td>
                    <td><strong>₹${Number(p.amount).toFixed(2)}</strong></td>
                    <td>${p.payment_method}</td>
                    <td>${p.payment_date}</td>
                </tr>
            `).join('');
        }
    } catch (err) {
        console.error('Payments load failed:', err);
    }
};

window.markBillPaid = async function (billId, billNumber) {
    if (!confirm(`Record simulated payment for ${billNumber}?`)) return;
    try {
        const res = await apiFetch('/api/payments', {
            method: 'POST',
            body: JSON.stringify({ billId, paymentMethod: 'Simulated Online / Cash' })
        });
        showToast(`Payment recorded: ${res.payment.transaction_ref}`);
        await Promise.all([window.loadPaymentsPage(), window.loadBills(), loadOverview()]);
    } catch (err) {
        showToast(err.message, 'error');
    }
};

document.addEventListener('DOMContentLoaded', () => {
    const now = new Date();
    const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    document.getElementById('bill-month').value = months[now.getMonth()];
    document.getElementById('bill-year').value = now.getFullYear();

    // Auto-select customer's meter and previous reading
    document.getElementById('bill-customer').addEventListener('change', (e) => {
        const custId = e.target.value;
        const cust = App.customers.find((c) => c.customer_id === custId);
        if (cust && cust.tariff_plan_id) {
            document.getElementById('bill-tariff').value = cust.tariff_plan_id;
        }
        const custMeters = custId ? App.meters.filter((m) => m.customerId === custId) : App.meters;
        const sel = document.getElementById('bill-meter');
        sel.innerHTML = (custMeters.length ? custMeters : App.meters)
            .map((m) => `<option value="${m.meterId}">${m.meterId} — House ${m.houseId}</option>`).join('');
        if (sel.value) sel.dispatchEvent(new Event('change'));
    });

    document.getElementById('bill-meter').addEventListener('change', async (e) => {
        const meterId = e.target.value;
        if (!meterId) return;
        try {
            const info = await apiFetch(`/api/bills/previous-reading/${meterId}`);
            document.getElementById('bill-prev').value = info.previousReading;
            document.getElementById('bill-prev-source').textContent = `Auto-loaded from: ${info.source}`;
        } catch {
            // ignore
        }
    });

    // Calculate Bill Preview
    document.getElementById('btn-calc-bill').addEventListener('click', async () => {
        try {
            const res = await apiFetch('/api/bills/calculate', {
                method: 'POST',
                body: JSON.stringify({
                    previousReading: Number(document.getElementById('bill-prev').value),
                    currentReading: Number(document.getElementById('bill-curr').value),
                    tariffPlanId: Number(document.getElementById('bill-tariff').value)
                })
            });
            const c = res.calculation;
            const previewEl = document.getElementById('bill-calc-preview');
            previewEl.classList.remove('hidden');
            previewEl.innerHTML = `
                <div><strong>Units Consumed:</strong> ${c.unitsConsumed} kWh</div>
                <div>${c.slabBreakdown.map((s) => `${s.range}: ${s.units} × ₹${s.ratePerUnit} = ₹${s.amount}`).join(' | ')}</div>
                <div>Energy: ₹${c.energyCharges} + Fixed: ₹${c.fixedCharges} + Tax: ₹${c.taxAmount} - Discount: ₹${c.discountAmount}</div>
                <div style="font-size:16px; margin-top:4px;"><strong>Total Bill: ₹${c.totalAmount.toFixed(2)}</strong></div>
            `;
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    // Generate Bill
    document.getElementById('billing-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
            const res = await apiFetch('/api/bills/generate', {
                method: 'POST',
                body: JSON.stringify({
                    customerId: document.getElementById('bill-customer').value,
                    meterId: document.getElementById('bill-meter').value,
                    billingMonth: document.getElementById('bill-month').value,
                    billingYear: Number(document.getElementById('bill-year').value),
                    previousReading: Number(document.getElementById('bill-prev').value),
                    currentReading: Number(document.getElementById('bill-curr').value),
                    tariffPlanId: Number(document.getElementById('bill-tariff').value),
                    auditNote: document.getElementById('bill-audit').value
                })
            });
            showToast(`Bill ${res.bill.bill_number} generated (₹${res.bill.total_amount})`);
            document.getElementById('bill-calc-preview').classList.add('hidden');
            await Promise.all([window.loadBills(), loadOverview()]);
            window.viewBillModal(res.bill.id);
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    // Tariff Form
    document.getElementById('btn-cancel-tariff').addEventListener('click', resetTariffForm);
    document.getElementById('tariff-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const editId = document.getElementById('tariff-edit-id').value;
        const s1Max = Number(document.getElementById('slab1-max').value);
        const s2Max = Number(document.getElementById('slab2-max').value);
        const payload = {
            name: document.getElementById('tariff-name').value,
            fixedCharge: Number(document.getElementById('tariff-fixed').value),
            taxPercent: Number(document.getElementById('tariff-tax').value),
            discountPercent: Number(document.getElementById('tariff-discount').value),
            isDefault: true,
            slabs: [
                { minUnits: 0, maxUnits: s1Max, ratePerUnit: Number(document.getElementById('slab1-rate').value) },
                { minUnits: s1Max, maxUnits: s2Max, ratePerUnit: Number(document.getElementById('slab2-rate').value) },
                { minUnits: s2Max, maxUnits: null, ratePerUnit: Number(document.getElementById('slab3-rate').value) }
            ]
        };

        try {
            if (editId) {
                await apiFetch(`/api/tariffs/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
                showToast('Tariff plan updated (existing bills remain unchanged)');
            } else {
                await apiFetch('/api/tariffs', { method: 'POST', body: JSON.stringify(payload) });
                showToast('Tariff plan created');
            }
            resetTariffForm();
            await window.loadTariffs();
        } catch (err) {
            showToast(err.message, 'error');
        }
    });

    // Bill Modal & Search
    document.getElementById('bill-search').addEventListener('input', window.loadBills);
    document.getElementById('bill-status-filter').addEventListener('change', window.loadBills);
    document.getElementById('btn-close-bill-modal').addEventListener('click', () => {
        document.getElementById('bill-modal').classList.add('hidden');
    });
    document.getElementById('btn-print-bill').addEventListener('click', () => window.print());
});
