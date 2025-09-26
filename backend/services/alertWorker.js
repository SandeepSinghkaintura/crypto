const Alert = require("../models/alert");
const priceService = require("./priceService");
const servicesRegistry = require("./servicesRegistry");
const redis = require("./redisClient");
const nodemailer = require("nodemailer");

const CHECK_MS = parseInt(process.env.ALERT_CHECK_INTERVAL_MS || "5000");

let timer = null;

async function checkAlerts() {
  try {
    const alerts = await Alert.find({ active: true }).lean();
    if (!alerts.length) return;

    // group by coin+vs so we fetch once
    const group = {};
    for (const a of alerts) {
      const key = `${a.coinId}::${a.vs || "usd"}`;
      if (!group[key])
        group[key] = { coinId: a.coinId, vs: a.vs || "usd", alerts: [] };
      group[key].alerts.push(a);
    }

    for (const key of Object.keys(group)) {
      const { coinId, vs, alerts: rules } = group[key];
      // get latest price from redis or API
      const prices = await priceService.getPrices([coinId], vs);
      const current = prices[coinId]?.price;
      if (current === null || current === undefined) continue;

      for (const rule of rules) {
        let triggered = false;
        if (rule.type === "above" && current > rule.value) triggered = true;
        if (rule.type === "below" && current < rule.value) triggered = true;
        // percent-based rules require more state (store baseline); simple example: percent_drop means current <= baseline * (1 - value/100)
        if (
          (rule.type === "percent_drop" || rule.type === "percent_rise") &&
          rule.meta &&
          rule.meta.basePrice
        ) {
          const base = rule.meta.basePrice;
          if (rule.type === "percent_drop") {
            if (current <= base * (1 - rule.value / 100)) triggered = true;
          } else {
            if (current >= base * (1 + rule.value / 100)) triggered = true;
          }
        }

        if (triggered) {
          // emit via socket.io (user-specific room could be used)
          const io = servicesRegistry.getIo();
          const payload = {
            alertId: rule._id,
            userId: rule.userId,
            coinId,
            vs,
            current,
            rule,
          };
          if (io) {
            // design: user-specific room name: user:{userId}
            io.to(`user:${rule.userId}`).emit("alert:trigger", payload);
          }
          // optional: send email
          await sendEmailIfConfigured(rule.userId, payload);

          // if singleUse, deactivate
          if (rule.singleUse) {
            await Alert.updateOne(
              { _id: rule._id },
              { $set: { active: false } }
            );
          }
        }
      }
    }
  } catch (err) {
    console.error("alertWorker error", err);
  }
}

async function sendEmailIfConfigured(userId, payload) {
  // In this demo we don't have a users collection with emails.
  // If SMTP env present, send to a test address (for real: look up user's email).
  if (!process.env.SMTP_HOST) return;
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || 587),
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
  await transporter.sendMail({
    from: process.env.EMAIL_FROM || "alerts@crypto-monitor.local",
    to: process.env.EMAIL_TO || "you@example.com", // replace with user's email in real app
    subject: `Alert triggered: ${payload.coinId} ${payload.rule.type} ${payload.rule.value}`,
    text: `Alert: ${JSON.stringify(payload, null, 2)}`,
  });
}

module.exports = {
  start: () => {
    if (timer) return;
    checkAlerts();
    timer = setInterval(checkAlerts, CHECK_MS);
  },
  stop: () => {
    if (timer) clearInterval(timer);
    timer = null;
  },
};
