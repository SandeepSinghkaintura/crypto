const axios = require("axios");
const redis = require("./redisClient");

const COINGECKO_BASE = "https://api.coingecko.com/api/v3";

// Rate limiting
const rateLimiter = {
  lastCall: 0,
  minInterval: 1200, // 1.2 seconds between calls
  isRateLimited: false,
  rateLimitUntil: 0,
};

function cacheKey(coinId, vs) {
  return `price:${coinId}:${vs}`;
}

function isValidPrice(data) {
  // Check if the API response is valid
  return data && typeof data === "object" && !data.error;
}

async function fetchFromApi(coinIds, vs = "usd") {
  // Check if we're currently rate limited
  if (rateLimiter.isRateLimited && Date.now() < rateLimiter.rateLimitUntil) {
    console.log(`Rate limited until ${new Date(rateLimiter.rateLimitUntil)}`);
    throw new Error("Rate limited");
  }

  // Rate limiting between calls
  const now = Date.now();
  const timeSinceLastCall = now - rateLimiter.lastCall;
  if (timeSinceLastCall < rateLimiter.minInterval) {
    const waitTime = rateLimiter.minInterval - timeSinceLastCall;
    console.log(`Rate limiting: waiting ${waitTime}ms`);
    await new Promise((resolve) => setTimeout(resolve, waitTime));
  }

  const ids = coinIds.join(",");
  const url = `${COINGECKO_BASE}/simple/price`;

  const params = {
    ids,
    vs_currencies: vs,
    x_cg_demo_api_key: process.env.COINGECKO_API_KEY,
  };

  console.log(`Fetching from API: ${ids} in ${vs}`);

  try {
    rateLimiter.lastCall = Date.now();
    const resp = await axios.get(url, {
      params,
      timeout: 10000,
    });

    // Reset rate limit status on successful call
    rateLimiter.isRateLimited = false;
    rateLimiter.rateLimitUntil = 0;

    // Validate the response
    if (!isValidPrice(resp.data)) {
      throw new Error("Invalid API response format");
    }

    return resp.data;
  } catch (error) {
    console.error("API fetch error:", error.message);

    // Handle different types of errors
    if (error.response) {
      const status = error.response.status;

      if (status === 429) {
        // Rate limited - set backoff period
        rateLimiter.isRateLimited = true;
        rateLimiter.rateLimitUntil = Date.now() + 60 * 1000; // 1 minute backoff
        console.log("Rate limited by CoinGecko, backing off for 1 minute");
      } else if (status >= 500) {
        console.log("CoinGecko server error, will retry later");
      }
    }

    throw error;
  }
}

async function getPrices(coinIds, vs = "usd") {
  const results = {};
  const toFetch = [];
  const CACHE_TTL = parseInt(process.env.CACHE_TTL || "60", 10);

  try {
    // Try to get from cache first
    const keys = coinIds.map((id) => cacheKey(id, vs));
    const cached = await redis.mget(...keys);

    for (let i = 0; i < coinIds.length; i++) {
      const cachedData = cached[i];
      if (cachedData) {
        try {
          const parsed = JSON.parse(cachedData);

          // Validate cached data - don't use if it's an error or null price
          if (
            parsed.price !== null &&
            parsed.price !== undefined &&
            typeof parsed.price === "number"
          ) {
            results[coinIds[i]] = parsed;
            console.log(`Cache hit for ${coinIds[i]} (${vs}):`, parsed.price);
          } else {
            console.log(`Invalid cached data for ${coinIds[i]}, will refetch`);
            toFetch.push(coinIds[i]);
          }
        } catch (e) {
          console.log(`Cache parse error for ${coinIds[i]}, refetching`);
          toFetch.push(coinIds[i]);
        }
      } else {
        console.log(`Cache miss for ${coinIds[i]} (${vs})`);
        toFetch.push(coinIds[i]);
      }
    }
  } catch (redisError) {
    console.warn("Redis error, skipping cache:", redisError.message);
    // If Redis fails, fetch all from API
    toFetch.push(...coinIds);
  }

  // Fetch missing data from API
  if (toFetch.length > 0) {
    try {
      const apiData = await fetchFromApi(toFetch, vs);

      for (const id of toFetch) {
        const priceValue =
          apiData[id] && apiData[id][vs] !== undefined ? apiData[id][vs] : null;

        // Only cache and return valid prices
        if (priceValue !== null && typeof priceValue === "number") {
          results[id] = { price: priceValue, ts: Date.now() };

          // Cache the valid data
          try {
            await redis.setex(
              cacheKey(id, vs),
              CACHE_TTL,
              JSON.stringify(results[id])
            );
            console.log(`Cached valid price for ${id}:`, priceValue);
          } catch (cacheError) {
            console.warn(`Failed to cache ${id}:`, cacheError.message);
          }
        } else {
          console.warn(`No valid price data for ${id}, skipping cache`);
          // Don't cache invalid data, but still return what we have
          results[id] = { price: null, ts: Date.now() };
        }
      }
    } catch (apiError) {
      console.error("Failed to fetch from API:", apiError.message);

      // For coins we couldn't fetch, return null but don't cache
      for (const id of toFetch) {
        if (!results[id]) {
          results[id] = { price: null, ts: Date.now() };
        }
      }
    }
  }

  return results;
}

// Utility function to check rate limit status
function getRateLimitStatus() {
  return {
    isRateLimited: rateLimiter.isRateLimited,
    rateLimitUntil: rateLimiter.rateLimitUntil,
    canMakeRequest:
      !rateLimiter.isRateLimited || Date.now() >= rateLimiter.rateLimitUntil,
  };
}

module.exports = {
  getPrices,
  cacheKey,
  getRateLimitStatus,
};
