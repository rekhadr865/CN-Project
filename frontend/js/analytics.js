// Energy & Billing Analytics Module (Chart.js backed by SQLite)

function upsertAnalyticsChart(canvasId, config) {
    const ctx = document.getElementById(canvasId).getContext('2d');
    if (App.charts[canvasId]) {
        App.charts[canvasId].data = config.data;
        App.charts[canvasId].update('none');
    } else {
        App.charts[canvasId] = new Chart(ctx, config);
    }
}

window.loadAnalyticsCharts = async function () {
    try {
        const params = new URLSearchParams();
        const custId = document.getElementById('analytics-customer-filter').value;
        const startDate = document.getElementById('analytics-start-date').value;
        const endDate = document.getElementById('analytics-end-date').value;
        if (custId) params.set('customerId', custId);
        if (startDate) params.set('startDate', startDate);
        if (endDate) params.set('endDate', endDate);

        const data = await apiFetch(`/api/simulation/analytics?${params.toString()}`);
        const a = data.analytics;

        upsertAnalyticsChart('chartDaily', {
            type: 'line',
            data: {
                labels: a.dailyConsumption.map((d) => d.day),
                datasets: [{
                    label: 'Peak Energy (kWh)',
                    data: a.dailyConsumption.map((d) => d.peak_kwh),
                    borderColor: '#2563eb',
                    backgroundColor: 'rgba(37, 99, 235, 0.1)',
                    fill: true,
                    tension: 0.25
                }]
            },
            options: { responsive: true, maintainAspectRatio: false }
        });

        upsertAnalyticsChart('chartMonthly', {
            type: 'bar',
            data: {
                labels: a.monthlyBilling.map((m) => m.period),
                datasets: [{
                    label: 'Billed Units (kWh)',
                    data: a.monthlyBilling.map((m) => m.total_units),
                    backgroundColor: '#16a34a',
                    borderRadius: 5
                }]
            },
            options: { responsive: true, maintainAspectRatio: false }
        });

        upsertAnalyticsChart('chartCustomer', {
            type: 'bar',
            data: {
                labels: a.customerConsumption.map((c) => c.customer_name),
                datasets: [{
                    label: 'Units Consumed (kWh)',
                    data: a.customerConsumption.map((c) => c.total_units),
                    backgroundColor: '#0f2744',
                    borderRadius: 5
                }]
            },
            options: { responsive: true, maintainAspectRatio: false }
        });

        upsertAnalyticsChart('chartHouse', {
            type: 'bar',
            data: {
                labels: a.houseComparison.map((h) => `House ${h.house_id}`),
                datasets: [{
                    label: 'Latest Energy (kWh)',
                    data: a.houseComparison.map((h) => h.latest_kwh),
                    backgroundColor: '#3b82f6',
                    borderRadius: 5
                }]
            },
            options: { responsive: true, maintainAspectRatio: false }
        });

        upsertAnalyticsChart('chartBillingAmount', {
            type: 'bar',
            data: {
                labels: a.customerConsumption.map((c) => c.customer_name),
                datasets: [{
                    label: 'Billed Amount (₹)',
                    data: a.customerConsumption.map((c) => c.total_amount),
                    backgroundColor: '#d97706',
                    borderRadius: 5
                }]
            },
            options: { responsive: true, maintainAspectRatio: false }
        });

        upsertAnalyticsChart('chartPaidUnpaid', {
            type: 'doughnut',
            data: {
                labels: a.paymentSplit.map((p) => `${p.payment_status} (${p.count})`),
                datasets: [{
                    data: a.paymentSplit.map((p) => p.amount),
                    backgroundColor: a.paymentSplit.map((p) => p.payment_status === 'Paid' ? '#16a34a' : p.payment_status === 'Overdue' ? '#dc2626' : '#d97706')
                }]
            },
            options: { responsive: true, maintainAspectRatio: false }
        });
    } catch (err) {
        console.error('Analytics load failed:', err);
    }
};

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btn-reload-analytics').addEventListener('click', window.loadAnalyticsCharts);
});
