const express = require('express');
const router = express.Router();
const db = require('../database/db');

// GET /api/tariffs - List all tariff plans with their slabs
router.get('/', async (req, res) => {
    try {
        const plans = await db.all('SELECT * FROM tariff_plans ORDER BY is_default DESC, id ASC');
        const slabs = await db.all('SELECT * FROM tariff_slabs ORDER BY plan_id ASC, slab_order ASC');
        const slabsByPlan = new Map();
        for (const s of slabs) {
            if (!slabsByPlan.has(s.plan_id)) slabsByPlan.set(s.plan_id, []);
            slabsByPlan.get(s.plan_id).push(s);
        }
        const enriched = plans.map((p) => ({
            ...p,
            slabs: slabsByPlan.get(p.id) || []
        }));
        res.json({ success: true, tariffs: enriched });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /api/tariffs - Create a new tariff plan with slabs
router.post('/', async (req, res) => {
    try {
        const { name, description, fixedCharge, taxPercent, discountPercent, effectiveDate, isDefault, slabs } = req.body;
        if (!name || !Array.isArray(slabs) || slabs.length === 0) {
            return res.status(400).json({ success: false, error: 'Tariff name and at least one slab are required.' });
        }

        const planId = await db.transaction(async () => {
            if (isDefault) {
                await db.run('UPDATE tariff_plans SET is_default = 0');
            }
            const resPlan = await db.run(
                `INSERT INTO tariff_plans (name, description, fixed_charge, tax_percent, discount_percent, effective_date, is_default)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    name.trim(),
                    description || '',
                    Number(fixedCharge || 0),
                    Number(taxPercent || 0),
                    Number(discountPercent || 0),
                    effectiveDate || new Date().toISOString().slice(0, 10),
                    isDefault ? 1 : 0
                ]
            );
            const newId = resPlan.lastID;
            for (let i = 0; i < slabs.length; i++) {
                const s = slabs[i];
                await db.run(
                    'INSERT INTO tariff_slabs (plan_id, min_units, max_units, rate_per_unit, slab_order) VALUES (?, ?, ?, ?, ?)',
                    [newId, Number(s.minUnits), s.maxUnits !== null && s.maxUnits !== '' && s.maxUnits !== undefined ? Number(s.maxUnits) : null, Number(s.ratePerUnit), i + 1]
                );
            }
            return newId;
        });

        res.status(201).json({ success: true, id: planId });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

// PUT /api/tariffs/:id - Update a tariff plan and its slabs (does not alter previously generated bills)
router.put('/:id', async (req, res) => {
    try {
        const planId = parseInt(req.params.id, 10);
        const { name, description, fixedCharge, taxPercent, discountPercent, effectiveDate, isDefault, slabs } = req.body;
        if (!name || !Array.isArray(slabs) || slabs.length === 0) {
            return res.status(400).json({ success: false, error: 'Tariff name and slabs are required.' });
        }

        await db.transaction(async () => {
            if (isDefault) {
                await db.run('UPDATE tariff_plans SET is_default = 0');
            }
            const upd = await db.run(
                `UPDATE tariff_plans
                 SET name = ?, description = ?, fixed_charge = ?, tax_percent = ?, discount_percent = ?, effective_date = ?, is_default = ?
                 WHERE id = ?`,
                [
                    name.trim(),
                    description || '',
                    Number(fixedCharge || 0),
                    Number(taxPercent || 0),
                    Number(discountPercent || 0),
                    effectiveDate || new Date().toISOString().slice(0, 10),
                    isDefault ? 1 : 0,
                    planId
                ]
            );
            if (upd.changes === 0) {
                throw new Error('Tariff plan not found');
            }
            await db.run('DELETE FROM tariff_slabs WHERE plan_id = ?', [planId]);
            for (let i = 0; i < slabs.length; i++) {
                const s = slabs[i];
                await db.run(
                    'INSERT INTO tariff_slabs (plan_id, min_units, max_units, rate_per_unit, slab_order) VALUES (?, ?, ?, ?, ?)',
                    [planId, Number(s.minUnits), s.maxUnits !== null && s.maxUnits !== '' && s.maxUnits !== undefined ? Number(s.maxUnits) : null, Number(s.ratePerUnit), i + 1]
                );
            }
        });

        res.json({ success: true });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

module.exports = router;
