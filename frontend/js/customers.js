// Customer Management Module

window.loadCustomers = async function () {
    try {
        const search = (document.getElementById('customer-search').value || '').trim();
        const url = search ? `/api/customers?search=${encodeURIComponent(search)}` : '/api/customers';
        const data = await apiFetch(url);
        App.customers = data.customers;
        renderCustomersTable();
        populateCustomerDropdowns();
    } catch (err) {
        console.error('Failed to load customers:', err);
    }
};

function renderCustomersTable() {
    const tbody = document.getElementById('customers-table-body');
    if (!App.customers.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="muted">No customers registered yet. Use the form above to add your first customer.</td></tr>';
        return;
    }

    tbody.innerHTML = App.customers.map((c) => `
        <tr>
            <td><strong>${c.customer_id}</strong></td>
            <td>${c.name}</td>
            <td>${c.phone}</td>
            <td>House ${c.house_number}</td>
            <td><span class="tag ${c.connection_type === 'Commercial' ? 'tag-orange' : 'tag-blue'}">${c.connection_type}</span></td>
            <td>${c.meter_count || 0}</td>
            <td>${c.registration_date}</td>
            <td>
                <button class="btn btn-outline btn-sm" onclick="viewCustomerProfile('${c.customer_id}')">View</button>
                <button class="btn btn-outline btn-sm" onclick="editCustomer('${c.customer_id}')">Edit</button>
                <button class="btn btn-danger btn-sm" onclick="deleteCustomer('${c.customer_id}', '${c.name.replace(/'/g, "\\'")}')">Delete</button>
            </td>
        </tr>
    `).join('');
}

function populateCustomerDropdowns() {
    const opts = App.customers.map((c) => `<option value="${c.customer_id}">${c.name} (${c.customer_id} • House ${c.house_number})</option>`).join('');

    const meterCustSel = document.getElementById('reg-meter-customer');
    const prevMeterCust = meterCustSel.value;
    meterCustSel.innerHTML = '<option value="">-- Unassigned --</option>' + opts;
    meterCustSel.value = prevMeterCust;

    const manCustSel = document.getElementById('man-customer');
    const prevManCust = manCustSel.value;
    manCustSel.innerHTML = '<option value="">-- All / Select Customer --</option>' + opts;
    manCustSel.value = prevManCust;

    const billCustSel = document.getElementById('bill-customer');
    const prevBillCust = billCustSel.value;
    billCustSel.innerHTML = App.customers.length
        ? '<option value="">-- Select Customer --</option>' + opts
        : '<option value="">No customers registered yet</option>';
    if (prevBillCust) billCustSel.value = prevBillCust;

    const analyticsCustSel = document.getElementById('analytics-customer-filter');
    const prevAna = analyticsCustSel.value;
    analyticsCustSel.innerHTML = '<option value="">All Customers</option>' + opts;
    analyticsCustSel.value = prevAna;
}

window.editCustomer = function (customerId) {
    const c = App.customers.find((x) => x.customer_id === customerId);
    if (!c) return;
    document.getElementById('cust-edit-id').value = c.customer_id;
    document.getElementById('cust-id-display').value = c.customer_id;
    document.getElementById('cust-name').value = c.name;
    document.getElementById('cust-phone').value = c.phone;
    document.getElementById('cust-email').value = c.email || '';
    document.getElementById('cust-house').value = c.house_number;
    document.getElementById('cust-type').value = c.connection_type;
    document.getElementById('cust-tariff').value = c.tariff_plan_id || '';
    document.getElementById('cust-reg-date').value = c.registration_date;
    document.getElementById('cust-address').value = c.address;

    document.getElementById('customer-form-title').textContent = `Edit Customer (${c.customer_id})`;
    document.getElementById('btn-save-customer').textContent = 'Save Changes';
    document.getElementById('btn-cancel-customer').classList.remove('hidden');
};

function resetCustomerForm() {
    document.getElementById('customer-form').reset();
    document.getElementById('cust-edit-id').value = '';
    document.getElementById('cust-id-display').value = 'Auto-generated (e.g. CUST1001)';
    document.getElementById('cust-reg-date').value = new Date().toISOString().slice(0, 10);
    document.getElementById('customer-form-title').textContent = 'Add New Customer';
    document.getElementById('btn-save-customer').textContent = '+ Add Customer';
    document.getElementById('btn-cancel-customer').classList.add('hidden');
}

window.viewCustomerProfile = async function (customerId) {
    try {
        const data = await apiFetch(`/api/customers/${customerId}`);
        const c = data.customer;
        document.getElementById('customer-profile-card').classList.remove('hidden');
        document.getElementById('cust-profile-title').textContent = `${c.name} (${c.customer_id})`;
        document.getElementById('cust-profile-details').innerHTML = `
            <div><span class="muted">Phone:</span> <strong>${c.phone}</strong></div>
            <div><span class="muted">Email:</span> <strong>${c.email || '—'}</strong></div>
            <div><span class="muted">House No:</span> <strong>${c.house_number}</strong></div>
            <div><span class="muted">Connection:</span> <strong>${c.connection_type}</strong></div>
            <div><span class="muted">Address:</span> <strong>${c.address}</strong></div>
            <div><span class="muted">Assigned Meters:</span> <strong>${data.meters.map((m) => m.meter_id).join(', ') || 'None'}</strong></div>
            <div><span class="muted">Total Bills:</span> <strong>${data.bills.length}</strong></div>
        `;
    } catch (err) {
        showToast(err.message, 'error');
    }
};

window.deleteCustomer = async function (customerId, name) {
    if (!confirm(`Delete customer "${name}" (${customerId})?`)) return;
    try {
        await apiFetch(`/api/customers/${customerId}`, { method: 'DELETE' });
        showToast(`Customer ${customerId} deleted`);
        await refreshAllData();
    } catch (err) {
        showToast(err.message, 'error');
    }
};

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('cust-reg-date').value = new Date().toISOString().slice(0, 10);
    document.getElementById('customer-search').addEventListener('input', window.loadCustomers);
    document.getElementById('btn-cancel-customer').addEventListener('click', resetCustomerForm);
    document.getElementById('btn-close-cust-profile').addEventListener('click', () => {
        document.getElementById('customer-profile-card').classList.add('hidden');
    });

    document.getElementById('customer-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const editId = document.getElementById('cust-edit-id').value;
        const payload = {
            name: document.getElementById('cust-name').value,
            phone: document.getElementById('cust-phone').value,
            email: document.getElementById('cust-email').value,
            houseNumber: document.getElementById('cust-house').value,
            address: document.getElementById('cust-address').value,
            connectionType: document.getElementById('cust-type').value,
            tariffPlanId: document.getElementById('cust-tariff').value || null,
            registrationDate: document.getElementById('cust-reg-date').value
        };

        try {
            if (editId) {
                await apiFetch(`/api/customers/${editId}`, { method: 'PUT', body: JSON.stringify(payload) });
                showToast(`Customer ${editId} updated`);
            } else {
                const res = await apiFetch('/api/customers', { method: 'POST', body: JSON.stringify(payload) });
                showToast(`Customer ${res.customer.customer_id} added`);
            }
            resetCustomerForm();
            await refreshAllData();
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
});
