const express = require('express');
const router = express.Router();
const db = require('../database/db');

// GET /api/payments - Payment history
router.get('/', async (req, res) => {
    try {
        const payments = await db.all('SELECT * FROM payments ORDER BY id DESC LIMIT 200');
        res.json({ success: true, payments });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/payments - Record a simulated payment for a bill (prevents duplicate payment)
router.post('/', async (req, res) => {
    try {
        const { billId, paymentMethod, notes } = req.body;
        if (!billId) {
            return res.status(400).json({ success: false, error: 'Bill ID is required.' });
        }

        const bill = await db.get('SELECT * FROM bills WHERE id = ?', [billId]);
        if (!bill) {
            return res.status(404).json({ success: false, error: 'Bill not found.' });
        }
        if (bill.payment_status === 'Paid') {
            return res.status(409).json({ success: false, error: `Bill ${bill.bill_number} is already marked as Paid.` });
        }

        const existingPayment = await db.get('SELECT * FROM payments WHERE bill_id = ?', [billId]);
        if (existingPayment) {
            return res.status(409).json({ success: false, error: `Duplicate payment prevented: Transaction ${existingPayment.transaction_ref} already recorded.` });
        }

        const paymentDate = new Date().toISOString().slice(0, 10);
        const transactionRef = `TXN-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

        await db.transaction(async () => {
            await db.run(
                `INSERT INTO payments (bill_id, bill_number, customer_id, customer_name, amount, payment_date, payment_method, transaction_ref, notes)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [bill.id, bill.bill_number, bill.customer_id, bill.customer_name, bill.total_amount, paymentDate, paymentMethod || 'Simulated Online', transactionRef, notes || null]
            );

            await db.run("UPDATE bills SET payment_status = 'Paid' WHERE id = ?", [bill.id]);

            await db.run(
                'INSERT INTO system_logs (event_type, description, timestamp) VALUES (?, ?, ?)',
                ['PAYMENT_RECORDED', `Recorded simulated payment ${transactionRef} for ${bill.bill_number} (₹${bill.total_amount})`, new Date().toISOString()]
            );
        });

        const payment = await db.get('SELECT * FROM payments WHERE bill_id = ?', [bill.id]);
        res.status(201).json({ success: true, payment });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

// PUT /api/payments/:billId/status - Update bill status (e.g. Unpaid / Overdue)
router.put('/:billId/status', async (req, res) => {
    try {
        const { status } = req.body;
        if (!['Unpaid', 'Overdue'].includes(status)) {
            return res.status(400).json({ success: false, error: 'Status can only be set to Unpaid or Overdue via this endpoint.' });
        }
        const bill = await db.get('SELECT payment_status FROM bills WHERE id = ?', [req.params.billId]);
        if (!bill) return res.status(404).json({ success: false, error: 'Bill not found' });
        if (bill.payment_status === 'Paid') {
            return res.status(400).json({ success: false, error: 'Cannot revert a Paid bill.' });
        }
        await db.run('UPDATE bills SET payment_status = ? WHERE id = ?', [status, req.params.billId]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
