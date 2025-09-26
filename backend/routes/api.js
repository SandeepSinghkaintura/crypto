const express = require("express");
const router = express.Router();
const priceService = require("../services/priceService");
const Alert = require("../models/alert");

// GET latest price (uses Redis cache)
router.get("/price", async (req, res) => {
  // ?ids=bitcoin,ethereum&vs=usd
  const ids = req.query.ids || "bitcoin";
  const vs = req.query.vs || "usd";
  try {
    const data = await priceService.getPrices(ids.split(","), vs);
    res.json({ success: true, prices: data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Create an alert rule
router.post("/alerts", async (req, res) => {
  // body: { userId, coinId, vs, type: 'above'|'below', value: number, singleUse: true }
  try {
    const alert = new Alert(req.body);
    await alert.save();
    res.json({ success: true, alert });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// List alerts
router.get("/alerts", async (req, res) => {
  const alerts = await Alert.find().lean();
  res.json({ success: true, alerts });
});

module.exports = router;
