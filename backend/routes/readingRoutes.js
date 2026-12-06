const express = require('express');
const router = express.Router();
const readingService = require('../services/readingService');

// POST /api/readings/manual - Mode A: Enter manual meter reading
router.post('/manual', async (req, res) => {
    try {
        const { meterId, billingMonth, previousReading, currentReading, readingDate } = req.body;
        const result = await readingService.addManualReading({
            meterId,
            billingMonth,
            previousReading,
            currentReading,
            readingDate
        });
        res.status(201).json({ success: true, reading: result });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

// GET /api/readings - Alias for history with source filter
router.get('/', async (req, res) => {
    try {
        const { meterId, houseId, source, limit } = req.query;
        const parsedLimit = Math.min(500, Math.max(1, parseInt(limit || '100', 10)));
        const readings = await readingService.getReadingsHistory({ meterId, houseId, source, limit: parsedLimit });
        res.json({ success: true, readings });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /api/readings/latest
router.get('/latest', async (req, res) => {
    try {
        const readings = await readingService.getLatestReadings();
        res.json({ success: true, readings });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /api/readings/history
router.get('/history', async (req, res) => {
    try {
        const { meterId, houseId, source, limit } = req.query;
        const parsedLimit = Math.min(500, Math.max(1, parseInt(limit || '100', 10)));
        const readings = await readingService.getReadingsHistory({ meterId, houseId, source, limit: parsedLimit });
        res.json({ success: true, readings });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// GET /api/readings/overview
router.get('/overview', async (req, res) => {
    try {
        const overview = await readingService.getOverviewStats();
        res.json({ success: true, overview });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
