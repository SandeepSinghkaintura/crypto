const axios = require("axios");
const redis = require("./redisClient");

const COINGECKO_BASE = "https://api.coingecko.com/api/v3";

function cacheKey(coinId, vs) {
  return `price:${coinId}:${vs}`;
}

async function fetchFromApi(coinIds, vs = "usd") {
  const ids = coinIds.join(",");
  const url = `${COINGECKO_BASE}/simple/price`;

  const params = {
    ids,
    vs_currencies: vs,
    x_cg_demo_api_key: process.env.COINGECKO_API_KEY, // demo key here
  };

  console.log(`Fetching from API: ${ids} in ${vs}`);
  const resp = await axios.get(url, {
    params,
    timeout: 10000,
  });

  return resp.data; // e.g. { bitcoin: { usd: 60000 }, ethereum: { usd: 2000 } }
}

async function getPrices(coinIds, vs = "usd") {
  const results = {};
  const toFetch = [];

  const keys = coinIds.map((id) => cacheKey(id, vs));
  const cached = await redis.mget(...keys);

  for (let i = 0; i < coinIds.length; i++) {
    const c = cached[i];
    if (c) {
      try {
        results[coinIds[i]] = JSON.parse(c);
        console.log(
          `Cache hit for ${coinIds[i]} (${vs}):`,
          results[coinIds[i]]
        );
      } catch (e) {
        console.log(`Cache parse error for ${coinIds[i]}, refetching.`);
        toFetch.push(coinIds[i]);
      }
    } else {
      console.log(
        `Cache miss for ${coinIds[i]} (${vs}), adding to fetch list.`
      );
      toFetch.push(coinIds[i]);
    }
  }

  if (toFetch.length) {
    const apiData = await fetchFromApi(toFetch, vs);

    const ttl = parseInt(process.env.CACHE_TTL || "60", 10);
    console.log("CACHE TTL:", ttl);

    for (const id of toFetch) {
      const value =
        apiData[id] && apiData[id][vs] !== undefined ? apiData[id][vs] : null;
      results[id] = { price: value, ts: Date.now() };

      console.log(`Saving ${id} to cache:`, results[id]);
      await redis.setex(
        cacheKey(id, vs),
        parseInt(process.env.CACHE_TTL, 10),
        JSON.stringify(results[id])
      );
    }
  }

  return results;
}

module.exports = { getPrices, cacheKey };
