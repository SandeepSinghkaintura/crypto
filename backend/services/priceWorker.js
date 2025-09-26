const servicesRegistry = require("./servicesRegistry");
const priceService = require("./priceService");
const Alert = require("../models/alert");

const POLL_MS = parseInt(process.env.POLL_INTERVAL_MS || "15000");

let timer = null;

async function fetchAndEmit() {
  try {
    const alerts = await Alert.find({ active: true }).lean();
    const coinsSet = new Set(alerts.map((a) => a.coinId));
    const watchlist = (process.env.WATCHLIST || "bitcoin,ethereum")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    watchlist.forEach((c) => coinsSet.add(c));

    const coinIds = Array.from(coinsSet);
    if (!coinIds.length) return;

    const vs = process.env.DEFAULT_VS || "usd";
    const prices = await priceService.getPrices(coinIds, vs);

    const io = servicesRegistry.getIo();
    if (io) {
      for (const coinId of coinIds) {
        const payload = {
          coinId,
          vs,
          price: prices[coinId]?.price ?? null,
          ts: prices[coinId]?.ts ?? Date.now(),
        };
        // Emit to ALL connected clients automatically
        io.emit("price:update", payload);
      }
    }
  } catch (err) {
    console.error("priceWorker error", err.message || err);
  }
}

module.exports = {
  start: () => {
    if (timer) return;
    fetchAndEmit();
    timer = setInterval(fetchAndEmit, POLL_MS);
  },
  stop: () => {
    if (timer) clearInterval(timer);
    timer = null;
  },
};
