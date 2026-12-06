const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const DATA_DIR = path.resolve(__dirname, '../../data');
const DB_PATH = path.join(DATA_DIR, 'smart_energy.db');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

let dbInstance = null;

/**
 * Opens the SQLite database, executes schema.sql, and seeds default demo tariff plan if none exist.
 */
function initDatabase() {
    return new Promise((resolve, reject) => {
        if (!fs.existsSync(DATA_DIR)) {
            fs.mkdirSync(DATA_DIR, { recursive: true });
        }

        dbInstance = new sqlite3.Database(DB_PATH, (err) => {
            if (err) {
                console.error('[Database] Failed to connect to SQLite:', err.message);
                return reject(err);
            }

            dbInstance.run('PRAGMA journal_mode = WAL;');
            dbInstance.run('PRAGMA foreign_keys = ON;');

            const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
            dbInstance.exec(schemaSql, async (schemaErr) => {
                if (schemaErr) {
                    console.error('[Database] Failed to initialize schema:', schemaErr.message);
                    return reject(schemaErr);
                }
                try {
                    await seedDefaultTariffIfEmpty();
                    console.log(`[Database] SQLite ready at ${DB_PATH}`);
                    resolve(dbInstance);
                } catch (seedErr) {
                    reject(seedErr);
                }
            });
        });
    });
}

async function seedDefaultTariffIfEmpty() {
    const row = await get('SELECT COUNT(*) AS count FROM tariff_plans');
    if (row && row.count === 0) {
        const today = new Date().toISOString().slice(0, 10);
        const res = await run(
            `INSERT INTO tariff_plans (name, description, fixed_charge, tax_percent, discount_percent, effective_date, is_default)
             VALUES (?, ?, ?, ?, ?, ?, 1)`,
            ['Standard Residential Tariff (Demo)', 'Demonstration slab tariff: ₹3 (0-100), ₹5 (101-200), ₹7 (200+)', 50, 0, 0, today]
        );
        const planId = res.lastID;
        await run('INSERT INTO tariff_slabs (plan_id, min_units, max_units, rate_per_unit, slab_order) VALUES (?, ?, ?, ?, ?)', [planId, 0, 100, 3, 1]);
        await run('INSERT INTO tariff_slabs (plan_id, min_units, max_units, rate_per_unit, slab_order) VALUES (?, ?, ?, ?, ?)', [planId, 100, 200, 5, 2]);
        await run('INSERT INTO tariff_slabs (plan_id, min_units, max_units, rate_per_unit, slab_order) VALUES (?, ?, NULL, ?, ?)', [planId, 200, 7, 3]);
        console.log('[Database] Seeded default demonstration tariff plan.');
    }
}

function getDb() {
    if (!dbInstance) {
        throw new Error('Database not initialized. Call initDatabase() first.');
    }
    return dbInstance;
}

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        getDb().run(sql, params, function (err) {
            if (err) return reject(err);
            resolve({ lastID: this.lastID, changes: this.changes });
        });
    });
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        getDb().get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row);
        });
    });
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        getDb().all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows);
        });
    });
}

/**
 * Runs an async callback inside an explicit SQLite transaction.
 */
async function transaction(fn) {
    await run('BEGIN TRANSACTION');
    try {
        const result = await fn();
        await run('COMMIT');
        return result;
    } catch (err) {
        await run('ROLLBACK');
        throw err;
    }
}

module.exports = {
    initDatabase,
    getDb,
    run,
    get,
    all,
    transaction,
    DB_PATH
};
