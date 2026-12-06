# Smart Energy Metering and Interactive Billing Network

A complete, beginner-friendly **Smart Energy Metering and Interactive Billing Management System** combining:
- **Stage 1:** Virtual Smart Meter Simulation (10 residential houses, physically consistent V/I/P/kWh)
- **Stage 2:** Real MQTT Communication via **Eclipse Mosquitto** & **MQTT.js**
- **Interactive Utility Administration:** Customer Management, Meter Registration, Manual Meter Readings, Slab-wise Electricity Billing, Printable Bills, Payment Tracking, Energy Analytics, and Alerts.

---

## Folder Structure

```text
final cn/
├── frontend/
│   ├── index.html
│   ├── css/style.css
│   └── js/ (app.js, customers.js, meters.js, readings.js, billing.js, analytics.js, mqtt.js)
├── backend/
│   ├── server.js
│   ├── package.json
│   ├── database/ (db.js, schema.sql)
│   ├── mqtt/ (mqttClient.js, mqttSubscriber.js)
│   ├── meters/ (meterSimulator.js)
│   ├── routes/ (customerRoutes.js, meterRoutes.js, readingRoutes.js, billingRoutes.js, tariffRoutes.js, paymentRoutes.js, alertRoutes.js, simulationRoutes.js)
│   └── services/ (readingService.js, billingService.js, alertService.js, performanceService.js)
├── data/ (smart_energy.db created automatically)
└── README.md
```

---

## Windows Setup & Execution Guide (PowerShell)

### 1. Open the Project in VS Code
Open `c:\Users\Rekha D R\OneDrive\Desktop\final cn` in Visual Studio Code.

### 2. Prerequisites
- **Node.js (LTS):** Verify with `node -v` and `npm -v`.
- **Eclipse Mosquitto:** Install from [https://mosquitto.org/download/](https://mosquitto.org/download/) to `C:\Program Files\mosquitto\`.

### 3. Install Backend Dependencies
```powershell
cd "c:\Users\Rekha D R\OneDrive\Desktop\final cn\backend"
npm install
```

### 4. Start Eclipse Mosquitto (Terminal 1)
```powershell
& "C:\Program Files\mosquitto\mosquitto.exe" -v
```

### 5. Start the Node.js Backend Server (Terminal 2)
```powershell
cd "c:\Users\Rekha D R\OneDrive\Desktop\final cn\backend"
npm start
```

### 6. Open the Dashboard in Google Chrome
Navigate to:
```text
http://localhost:3000
```

---

## Step-by-Step Demonstration Workflow

1. **Add a Customer:** Go to **2. Customer Management**, fill in Customer Name, Phone, House Number, Address, and Connection Type, then click **+ Add Customer**. A unique ID (`CUST1001`) is generated automatically.
2. **Register a Meter:** Go to **3. Meter Management**, enter a Meter ID (e.g., `MTR201`), select the customer from the dropdown, choose `Manual Meter` or `Virtual Smart Meter`, and click **+ Register Meter**.
3. **Enter a Manual Reading (Mode A):** Go to **4. Meter Readings**, select the customer and meter, enter Previous and Current kWh readings, verify the auto-calculated units, and click **+ Save Manual Reading**.
4. **Run Automatic Virtual Meter Simulation (Mode B):** In **4. Meter Readings** (or on the **Dashboard**), click **Start Simulation**. Open **5. Live Monitoring** or **10. MQTT Monitoring** to watch live Mosquitto MQTT messages arriving.
5. **Generate & Print Electricity Bill:** Go to **6. Electricity Billing**, select the customer and meter (previous reading loads automatically), click **Calculate Bill** to inspect the slab-wise breakdown, then click **Generate Bill**. Use **Print / Download PDF** on the bill modal to print a clean utility bill.
6. **Manage Tariff Plans:** In **6. Electricity Billing**, edit or create slab-wise tariff plans. Previously generated bills keep their historical snapshot and are never altered.
7. **Record Payment:** Go to **7. Payment Management** and click **Mark as Paid** on an unpaid bill to record a simulated payment with a unique transaction reference.
8. **Verify Raw MQTT Traffic (Optional Terminal 3):**
   ```powershell
   & "C:\Program Files\mosquitto\mosquitto_sub.exe" -h localhost -p 1883 -t "smartmeter/+/readings" -v
   ```
