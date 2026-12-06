const express = require('express');
const router = express.Router();
const db = require('../database/db');

async function generateCustomerId() {
    const row = await db.get("SELECT customer_id FROM customers ORDER BY created_at DESC, customer_id DESC LIMIT 1");
    if (!row || !row.customer_id) return 'CUST1001';
    const match = row.customer_id.match(/(\d+)$/);
    const nextNum = match ? parseInt(match[1], 10) + 1 : 1001;
    let candidate = `CUST${nextNum}`;
    while (await db.get('SELECT 1 FROM customers WHERE customer_id = ?', [candidate])) {
        candidate = `CUST${parseInt(candidate.replace('CUST', ''), 10) + 1}`;
    }
    return candidate;
}

// GET /api/customers - List/search customers with their meter count
router.get('/', async (req, res) => {
    try {
        const search = (req.query.search || '').trim();
        let sql = `
            SELECT c.*, t.name AS tariff_plan_name,
                   (SELECT COUNT(*) FROM meters m WHERE m.customer_id = c.customer_id) AS meter_count
            FROM customers c
            LEFT JOIN tariff_plans t ON c.tariff_plan_id = t.id
        `;
        const params = [];
        if (search) {
            sql += ` WHERE c.customer_id LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR c.house_number LIKE ?`;
            const like = `%${search}%`;
            params.push(like, like, like, like);
        }
        sql += ' ORDER BY c.created_at DESC, c.customer_id DESC';
        const customers = await db.all(sql, params);
        res.json({ success: true, customers });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /api/customers/:customerId - Profile with assigned meters and bills
router.get('/:customerId', async (req, res) => {
    try {
        const { customerId } = req.params;
        const customer = await db.get(
            `SELECT c.*, t.name AS tariff_plan_name
             FROM customers c
             LEFT JOIN tariff_plans t ON c.tariff_plan_id = t.id
             WHERE c.customer_id = ?`,
            [customerId]
        );
        if (!customer) {
            return res.status(404).json({ success: false, error: 'Customer not found' });
        }
        const meters = await db.all('SELECT * FROM meters WHERE customer_id = ?', [customerId]);
        const bills = await db.all('SELECT * FROM bills WHERE customer_id = ? ORDER BY id DESC LIMIT 20', [customerId]);
        res.json({ success: true, customer, meters, bills });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/customers - Add new customer with auto-generated ID
router.post('/', async (req, res) => {
    try {
        const { name, phone, email, houseNumber, address, connectionType, tariffPlanId, registrationDate } = req.body;
        if (!name || !phone || !houseNumber || !address || !connectionType) {
            return res.status(400).json({ success: false, error: 'Name, Phone, House Number, Address, and Connection Type are required.' });
        }
        if (!['Residential', 'Commercial'].includes(connectionType)) {
            return res.status(400).json({ success: false, error: 'Connection Type must be Residential or Commercial.' });
        }

        const customerId = await generateCustomerId();
        const regDate = registrationDate || new Date().toISOString().slice(0, 10);

        await db.run(
            `INSERT INTO customers (customer_id, name, phone, email, house_number, address, connection_type, tariff_plan_id, registration_date)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [customerId, name.trim(), phone.trim(), email ? email.trim() : null, houseNumber.trim(), address.trim(), connectionType, tariffPlanId || null, regDate]
        );

        const created = await db.get('SELECT * FROM customers WHERE customer_id = ?', [customerId]);
        res.status(201).json({ success: true, customer: created });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// PUT /api/customers/:customerId - Update customer details
router.put('/:customerId', async (req, res) => {
    try {
        const { customerId } = req.params;
        const { name, phone, email, houseNumber, address, connectionType, tariffPlanId } = req.body;
        if (!name || !phone || !houseNumber || !address || !connectionType) {
            return res.status(400).json({ success: false, error: 'All required fields must be filled.' });
        }

        const result = await db.run(
            `UPDATE customers
             SET name = ?, phone = ?, email = ?, house_number = ?, address = ?, connection_type = ?, tariff_plan_id = ?
             WHERE customer_id = ?`,
            [name.trim(), phone.trim(), email ? email.trim() : null, houseNumber.trim(), address.trim(), connectionType, tariffPlanId || null, customerId]
        );
        if (result.changes === 0) {
            return res.status(404).json({ success: false, error: 'Customer not found' });
        }
        const updated = await db.get('SELECT * FROM customers WHERE customer_id = ?', [customerId]);
        res.json({ success: true, customer: updated });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// DELETE /api/customers/:customerId
router.delete('/:customerId', async (req, res) => {
    try {
        const { customerId } = req.params;
        const billCount = await db.get('SELECT COUNT(*) AS count FROM bills WHERE customer_id = ?', [customerId]);
        if (billCount && billCount.count > 0) {
            return res.status(400).json({
                success: false,
                error: 'Cannot delete customer with existing historical bills. Historical billing records must be preserved.'
            });
        }
        const result = await db.run('DELETE FROM customers WHERE customer_id = ?', [customerId]);
        if (result.changes === 0) {
            return res.status(404).json({ success: false, error: 'Customer not found' });
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
