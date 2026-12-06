-- Smart Energy Metering and Interactive Billing Management System
-- Complete SQLite Database Schema (9 Tables)

PRAGMA foreign_keys = ON;

-- 1. Customers Table
CREATE TABLE IF NOT EXISTS customers (
    customer_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    house_number TEXT NOT NULL,
    address TEXT NOT NULL,
    connection_type TEXT NOT NULL CHECK(connection_type IN ('Residential', 'Commercial')),
    tariff_plan_id INTEGER,
    registration_date TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2. Meters Table
CREATE TABLE IF NOT EXISTS meters (
    meter_id TEXT PRIMARY KEY,
    customer_id TEXT,
    house_id TEXT NOT NULL,
    location TEXT NOT NULL,
    meter_type TEXT NOT NULL DEFAULT 'Virtual Smart Meter' CHECK(meter_type IN ('Virtual Smart Meter', 'Manual Meter')),
    installation_date TEXT,
    initial_reading REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'offline',
    is_active INTEGER NOT NULL DEFAULT 1,
    last_seen TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (customer_id) REFERENCES customers(customer_id) ON DELETE SET NULL
);

-- 3. Readings Table (Supports both Manual and Automatic MQTT readings)
CREATE TABLE IF NOT EXISTS readings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT NOT NULL UNIQUE,
    meter_id TEXT NOT NULL,
    house_id TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'Automatic MQTT' CHECK(source IN ('Manual', 'Automatic MQTT')),
    billing_month TEXT,
    previous_reading REAL,
    current_reading REAL,
    units_consumed REAL,
    voltage REAL DEFAULT 0,
    current REAL DEFAULT 0,
    power REAL DEFAULT 0,
    energy_kwh REAL NOT NULL,
    timestamp TEXT NOT NULL,
    received_at TEXT NOT NULL,
    delay_ms INTEGER DEFAULT 0,
    FOREIGN KEY (meter_id) REFERENCES meters(meter_id) ON DELETE CASCADE
);

-- 4. Tariff Plans Table
CREATE TABLE IF NOT EXISTS tariff_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    fixed_charge REAL NOT NULL DEFAULT 50,
    tax_percent REAL NOT NULL DEFAULT 0,
    discount_percent REAL NOT NULL DEFAULT 0,
    effective_date TEXT NOT NULL,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 5. Tariff Slabs Table
CREATE TABLE IF NOT EXISTS tariff_slabs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id INTEGER NOT NULL,
    min_units REAL NOT NULL,
    max_units REAL, -- NULL means no upper limit
    rate_per_unit REAL NOT NULL,
    slab_order INTEGER NOT NULL,
    FOREIGN KEY (plan_id) REFERENCES tariff_plans(id) ON DELETE CASCADE
);

-- 6. Bills Table (Immutable historical snapshot once generated)
CREATE TABLE IF NOT EXISTS bills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bill_number TEXT NOT NULL UNIQUE,
    customer_id TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    customer_phone TEXT,
    customer_address TEXT NOT NULL,
    meter_id TEXT NOT NULL,
    billing_month TEXT NOT NULL,
    billing_year INTEGER NOT NULL,
    previous_reading REAL NOT NULL,
    current_reading REAL NOT NULL,
    units_consumed REAL NOT NULL,
    tariff_plan_id INTEGER,
    tariff_plan_name TEXT NOT NULL,
    tariff_snapshot_json TEXT NOT NULL,
    energy_charges REAL NOT NULL,
    fixed_charges REAL NOT NULL,
    tax_amount REAL NOT NULL DEFAULT 0,
    discount_amount REAL NOT NULL DEFAULT 0,
    total_amount REAL NOT NULL,
    generated_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    payment_status TEXT NOT NULL DEFAULT 'Unpaid' CHECK(payment_status IN ('Unpaid', 'Paid', 'Overdue')),
    audit_note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (customer_id) REFERENCES customers(customer_id),
    FOREIGN KEY (meter_id) REFERENCES meters(meter_id)
);

-- 7. Payments Table (bill_id UNIQUE prevents duplicate payments)
CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bill_id INTEGER NOT NULL UNIQUE,
    bill_number TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    amount REAL NOT NULL,
    payment_date TEXT NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'Simulated Online / Cash',
    transaction_ref TEXT NOT NULL UNIQUE,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (bill_id) REFERENCES bills(id) ON DELETE CASCADE
);

-- 8. Alerts Table
CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meter_id TEXT NOT NULL,
    house_id TEXT NOT NULL,
    alert_type TEXT NOT NULL,
    message TEXT NOT NULL,
    severity TEXT NOT NULL CHECK(severity IN ('Low', 'Medium', 'High', 'Critical')),
    timestamp TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'acknowledged')),
    acknowledged_at TEXT
);

-- 9. System Logs Table
CREATE TABLE IF NOT EXISTS system_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    description TEXT NOT NULL,
    timestamp TEXT NOT NULL
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_meters_customer ON meters(customer_id);
CREATE INDEX IF NOT EXISTS idx_readings_meter_time ON readings(meter_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_readings_source ON readings(source, meter_id, billing_month);
CREATE INDEX IF NOT EXISTS idx_bills_customer ON bills(customer_id, billing_year DESC, billing_month DESC);
CREATE INDEX IF NOT EXISTS idx_bills_status ON bills(payment_status);
CREATE INDEX IF NOT EXISTS idx_alerts_status_time ON alerts(status, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_system_logs_time ON system_logs(timestamp DESC);
