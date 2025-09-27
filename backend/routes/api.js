// Add this to your api.js file

const priceWorker = require("../services/priceWorker");
const priceService = require("../services/priceService");

// Add this route to monitor your app's health
router.get("/status", async (req, res) => {
  try {
    const workerStatus = priceWorker.getStatus();
    const rateLimitStatus = priceService.getRateLimitStatus();

    // Test Redis connection
    let redisStatus = "connected";
    try {
      const redis = require("../services/redisClient");
      await redis.ping();
    } catch (e) {
      redisStatus = "error: " + e.message;
    }

    // Test MongoDB connection
    const mongoose = require("mongoose");
    const mongoStatus =
      mongoose.connection.readyState === 1 ? "connected" : "disconnected";

    const status = {
      timestamp: new Date().toISOString(),
      services: {
        mongodb: mongoStatus,
        redis: redisStatus,
        priceWorker: workerStatus,
        rateLimit: rateLimitStatus,
      },
      healthy:
        workerStatus.healthy &&
        redisStatus === "connected" &&
        mongoStatus === "connected",
    };

    res.json(status);
  } catch (error) {
    res.status(500).json({
      error: error.message,
      healthy: false,
    });
  }
});

// Clear cache endpoint (useful for debugging)
router.delete("/cache", async (req, res) => {
  try {
    const redis = require("../services/redisClient");
    const keys = await redis.keys("price:*");

    if (keys.length > 0) {
      const deleted = await redis.del(...keys);
      res.json({
        success: true,
        message: `Cleared ${deleted} cache entries`,
        keys: keys,
      });
    } else {
      res.json({
        success: true,
        message: "No cache entries to clear",
      });
    }
  } catch (error) {
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});
