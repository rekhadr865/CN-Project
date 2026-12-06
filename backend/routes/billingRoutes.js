const express = require('express');
const router = express.Router();
const db = require('../database/db');
const billingService = require('../services/billingService');

// GET /api/bills/previous-reading/:meterId
router.get('/previous-reading/:meterId', async (req, res) => {
    try {
        const info = await billingService.getPreviousReadingForMeter(req.params.meterId);
        res.json({ success: true, ...info });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/bills/calculate - Preview slab-wise bill calculation
router.post('/calculate', async (req, res) => {
    try {
        const { previousReading, currentReading, tariffPlanId } = req.body;
        const calculation = await billingService.calculateBill({ previousReading, currentReading, tariffPlanId });
        res.json({ success: true, calculation });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

// POST /api/bills/generate - Generate and persist immutable electricity bill
router.post('/generate', async (req, res) => {
    try {
        const bill = await billingService.generateBill(req.body);
        res.status(201).json({ success: true, bill });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

// GET /api/bills - Search and filter bills
router.get('/', async (req, res) => {
    try {
        const { customerId, month, status, search } = req.query;
        const conditions = [];
        const params = [];

        if (customerId) {
            conditions.push('customer_id = ?');
            params.push(customerId);
        }
        if (month) {
            conditions.push('billing_month = ?');
            params.push(month);
        }
        if (status && status !== 'all') {
            conditions.push('payment_status = ?');
            params.push(status);
        }
        if (search && search.trim()) {
            conditions.push('(bill_number LIKE ? OR customer_name LIKE ? OR meter_id LIKE ?)');
            const like = `%${search.trim()}%`;
            params.push(like, like, like);
        }

        const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
        const bills = await db.all(`SELECT * FROM bills ${where} ORDER BY id DESC LIMIT 200`, params);
        res.json({ success: true, bills });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /api/bills/customer/:customerId
router.get('/customer/:customerId', async (req, res) => {
    try {
        const bills = await db.all('SELECT * FROM bills WHERE customer_id = ? ORDER BY id DESC', [req.params.customerId]);
        res.json({ success: true, bills });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /api/bills/:id
router.get('/:id', async (req, res) => {
    try {
        const bill = await db.get('SELECT * FROM bills WHERE id = ?', [req.params.id]);
        if (!bill) {
            return res.status(404).json({ success: false, error: 'Bill not found' });
        }
        res.json({ success: true, bill });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
