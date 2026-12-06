const db = require('../database/db');

class BillingService {
    /**
     * Fetches a tariff plan with its ordered slabs.
     * Falls back to the default tariff plan if planId is not provided.
     */
    async getTariffPlanWithSlabs(planId) {
        let plan;
        if (planId) {
            plan = await db.get('SELECT * FROM tariff_plans WHERE id = ?', [planId]);
        }
        if (!plan) {
            plan = await db.get('SELECT * FROM tariff_plans WHERE is_default = 1 LIMIT 1');
        }
        if (!plan) {
            plan = await db.get('SELECT * FROM tariff_plans ORDER BY id ASC LIMIT 1');
        }
        if (!plan) {
            throw new Error('No tariff plan configured. Please create a tariff plan first.');
        }

        const slabs = await db.all(
            'SELECT * FROM tariff_slabs WHERE plan_id = ? ORDER BY slab_order ASC, min_units ASC',
            [plan.id]
        );

        return { plan, slabs };
    }

    /**
     * Accurate slab-wise electricity energy charge calculation.
     * Example: 250 units with [0-100 @ 3, 100-200 @ 5, 200+ @ 7]:
     *   100 * 3 = 300
     *   100 * 5 = 500
     *    50 * 7 = 350
     *   Total Energy Charges = 1150
     */
    calculateSlabBreakdown(unitsConsumed, slabs) {
        let remaining = Math.max(0, Number(unitsConsumed));
        let energyCharges = 0;
        const breakdown = [];

        const sorted = [...slabs].sort((a, b) => a.min_units - b.min_units);

        for (const slab of sorted) {
            if (remaining <= 0) break;

            const minU = Number(slab.min_units);
            const maxU = slab.max_units !== null && slab.max_units !== undefined ? Number(slab.max_units) : Infinity;
            const slabCapacity = maxU === Infinity ? Infinity : Math.max(0, maxU - minU);

            const unitsInSlab = Math.min(remaining, slabCapacity);
            if (unitsInSlab > 0) {
                const rate = Number(slab.rate_per_unit);
                const amount = Number((unitsInSlab * rate).toFixed(2));
                energyCharges += amount;
                breakdown.push({
                    range: maxU === Infinity ? `Above ${minU}` : `${minU + 1} - ${maxU}`,
                    units: Number(unitsInSlab.toFixed(2)),
                    ratePerUnit: rate,
                    amount
                });
                remaining -= unitsInSlab;
            }
        }

        return {
            energyCharges: Number(energyCharges.toFixed(2)),
            slabBreakdown: breakdown
        };
    }

    /**
     * Retrieves the most recent meter reading (from previous bill, latest reading, or meter initial reading).
     */
    async getPreviousReadingForMeter(meterId) {
        const lastBill = await db.get(
            'SELECT current_reading, billing_month, billing_year FROM bills WHERE meter_id = ? ORDER BY id DESC LIMIT 1',
            [meterId]
        );
        if (lastBill) {
            return {
                previousReading: Number(lastBill.current_reading),
                source: `Last Bill (${lastBill.billing_month} ${lastBill.billing_year})`
            };
        }

        const lastReading = await db.get(
            'SELECT energy_kwh, timestamp, source FROM readings WHERE meter_id = ? ORDER BY id DESC LIMIT 1',
            [meterId]
        );
        if (lastReading) {
            return {
                previousReading: Number(lastReading.energy_kwh),
                source: `Latest ${lastReading.source} Reading`
            };
        }

        const meter = await db.get('SELECT initial_reading FROM meters WHERE meter_id = ?', [meterId]);
        return {
            previousReading: meter ? Number(meter.initial_reading || 0) : 0,
            source: 'Meter Initial Reading'
        };
    }

    /**
     * Calculates bill preview without saving to database.
     */
    async calculateBill({ previousReading, currentReading, tariffPlanId }) {
        const prev = Number(previousReading);
        const curr = Number(currentReading);

        if (!Number.isFinite(prev) || !Number.isFinite(curr) || prev < 0 || curr < 0) {
            throw new Error('Readings must be valid non-negative numbers.');
        }
        if (curr < prev) {
            throw new Error('Current reading cannot be smaller than previous reading.');
        }

        const unitsConsumed = Number((curr - prev).toFixed(2));
        const { plan, slabs } = await this.getTariffPlanWithSlabs(tariffPlanId);
        const { energyCharges, slabBreakdown } = this.calculateSlabBreakdown(unitsConsumed, slabs);

        const fixedCharges = Number(plan.fixed_charge || 0);
        const subtotal = energyCharges + fixedCharges;
        const taxAmount = Number(((subtotal * Number(plan.tax_percent || 0)) / 100).toFixed(2));
        const discountAmount = Number(((subtotal * Number(plan.discount_percent || 0)) / 100).toFixed(2));
        const totalAmount = Number(Math.max(0, subtotal + taxAmount - discountAmount).toFixed(2));

        return {
            previousReading: prev,
            currentReading: curr,
            unitsConsumed,
            tariffPlan: plan,
            slabBreakdown,
            energyCharges,
            fixedCharges,
            taxAmount,
            discountAmount,
            totalAmount
        };
    }

    /**
     * Generates and persists an immutable historical electricity bill in SQLite.
     */
    async generateBill({ customerId, meterId, billingMonth, billingYear, previousReading, currentReading, tariffPlanId, auditNote }) {
        if (!customerId || !meterId || !billingMonth || !billingYear) {
            throw new Error('Customer, Meter ID, Billing Month, and Billing Year are required.');
        }

        const customer = await db.get('SELECT * FROM customers WHERE customer_id = ?', [customerId]);
        if (!customer) {
            throw new Error(`Customer ${customerId} not found.`);
        }

        const meter = await db.get('SELECT * FROM meters WHERE meter_id = ?', [meterId]);
        if (!meter) {
            throw new Error(`Meter ${meterId} not found.`);
        }

        // Prevent duplicate bill for the same meter + billing month + year
        const dupBill = await db.get(
            'SELECT bill_number FROM bills WHERE meter_id = ? AND billing_month = ? AND billing_year = ?',
            [meterId, billingMonth, Number(billingYear)]
        );
        if (dupBill) {
            throw new Error(`Bill ${dupBill.bill_number} already exists for ${meterId} (${billingMonth} ${billingYear}).`);
        }

        const calc = await this.calculateBill({
            previousReading,
            currentReading,
            tariffPlanId: tariffPlanId || customer.tariff_plan_id
        });

        const generatedDate = new Date().toISOString().slice(0, 10);
        const due = new Date();
        due.setDate(due.getDate() + 15);
        const dueDate = due.toISOString().slice(0, 10);

        const countRow = await db.get('SELECT COUNT(*) AS count FROM bills');
        const nextSeq = String((countRow?.count || 0) + 1).padStart(4, '0');
        const billNumber = `BILL-${billingYear}-${nextSeq}-${Date.now().toString().slice(-3)}`;

        const snapshotJson = JSON.stringify({
            planName: calc.tariffPlan.name,
            fixedCharge: calc.fixedCharges,
            taxPercent: calc.tariffPlan.tax_percent,
            discountPercent: calc.tariffPlan.discount_percent,
            slabBreakdown: calc.slabBreakdown
        });

        const billId = await db.transaction(async () => {
            const res = await db.run(
                `INSERT INTO bills (
                    bill_number, customer_id, customer_name, customer_phone, customer_address,
                    meter_id, billing_month, billing_year, previous_reading, current_reading,
                    units_consumed, tariff_plan_id, tariff_plan_name, tariff_snapshot_json,
                    energy_charges, fixed_charges, tax_amount, discount_amount, total_amount,
                    generated_date, due_date, payment_status, audit_note
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Unpaid', ?)`,
                [
                    billNumber, customer.customer_id, customer.name, customer.phone, customer.address,
                    meter.meter_id, billingMonth, Number(billingYear), calc.previousReading, calc.currentReading,
                    calc.unitsConsumed, calc.tariffPlan.id, calc.tariffPlan.name, snapshotJson,
                    calc.energyCharges, calc.fixedCharges, calc.taxAmount, calc.discountAmount, calc.totalAmount,
                    generatedDate, dueDate, auditNote || null
                ]
            );

            await db.run(
                'INSERT INTO system_logs (event_type, description, timestamp) VALUES (?, ?, ?)',
                ['BILL_GENERATED', `Generated ${billNumber} for ${customer.name} (${meter.meter_id}): ${calc.unitsConsumed} units, ₹${calc.totalAmount}`, new Date().toISOString()]
            );

            return res.lastID;
        });

        return db.get('SELECT * FROM bills WHERE id = ?', [billId]);
    }
}

module.exports = new BillingService();
