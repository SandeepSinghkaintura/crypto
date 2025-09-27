const servicesRegistry = require("./servicesRegistry");
const priceService = require("./priceService");
const Alert = require("../models/alert");

const POLL_MS = parseInt(process.env.POLL_INTERVAL_MS || "15000");
const MAX_RETRIES = 3;

let timer = null;
let consecutiveErrors = 0;
let lastSuccessfulFetch = Date.now();

async function fetchAndEmit() {
  try {
    // Check rate limit status before proceeding
    const rateLimitStatus = priceService.getRateLimitStatus();
    if (!rateLimitStatus.canMakeRequest) {
      console.log("Skipping fetch due to rate limit");
      return;
    }

    const alerts = await Alert.find({ active: true }).lean();
    const coinsSet = new Set(alerts.map((a) => a.coinId));
    const watchlist = (process.env.WATCHLIST || "bitcoin,ethereum")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    watchlist.forEach((c) => coinsSet.add(c));

    const coinIds = Array.from(coinsSet);
    if (!coinIds.length) {
      console.log("No coins to fetch");
      return;
    }

    const vs = process.env.DEFAULT_VS || "usd";
    console.log(`Fetching prices for: ${coinIds.join(", ")}`);

    const prices = await priceService.getPrices(coinIds, vs);

    // Check if we got valid data
    const validPrices = Object.entries(prices).filter(
      ([_, data]) => data.price !== null && typeof data.price === "number"
    );

    if (validPrices.length === 0) {
      console.warn("No valid prices received, skipping emit");
      consecutiveErrors++;
      return;
    }

    // Reset error counter on successful fetch
    consecutiveErrors = 0;
    lastSuccessfulFetch = Date.now();

    const io = servicesRegistry.getIo();
    if (io) {
      for (const coinId of coinIds) {
        const priceData = prices[coinId];
        if (priceData && priceData.price !== null) {
          const payload = {
            coinId,
            vs,
            price: priceData.price,
            ts: priceData.ts,
          };
          // Emit to ALL connected clients
          io.emit("price:update", payload);
          console.log(
            `Emitted price update for ${coinId}: $${priceData.price}`
          );
        }
      }
    } else {
      console.warn("Socket.io not available");
    }
  } catch (err) {
    consecutiveErrors++;
    console.error(
      `priceWorker error (${consecutiveErrors}/${MAX_RETRIES}):`,
      err.message || err
    );

    // If we've had too many consecutive errors, increase polling interval temporarily
    if (consecutiveErrors >= MAX_RETRIES) {
      console.warn(
        `Too many consecutive errors, temporarily increasing poll interval`
      );
      // Double the polling interval for the next few attempts
      if (timer) {
        clearInterval(timer);
        timer = setInterval(fetchAndEmit, POLL_MS * 2);

        // Reset to normal interval after 5 minutes
        setTimeout(() => {
          if (timer) {
            clearInterval(timer);
            timer = setInterval(fetchAndEmit, POLL_MS);
            console.log("Restored normal polling interval");
          }
        }, 5 * 60 * 1000);
      }
    }
  }
}

// Health check function
function getWorkerStatus() {
  const now = Date.now();
  const timeSinceLastSuccess = now - lastSuccessfulFetch;

  return {
    isRunning: !!timer,
    consecutiveErrors,
    lastSuccessfulFetch: new Date(lastSuccessfulFetch),
    timeSinceLastSuccess: Math.floor(timeSinceLastSuccess / 1000) + "s",
    healthy:
      consecutiveErrors < MAX_RETRIES && timeSinceLastSuccess < POLL_MS * 3,
  };
}

module.exports = {
  start: () => {
    if (timer) {
      console.log("Price worker already running");
      return;
    }

    console.log(`Starting price worker with ${POLL_MS}ms interval`);
    fetchAndEmit(); // Initial fetch
    timer = setInterval(fetchAndEmit, POLL_MS);
  },

  stop: () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
      console.log("Price worker stopped");
    }
  },

  getStatus: getWorkerStatus,
};
