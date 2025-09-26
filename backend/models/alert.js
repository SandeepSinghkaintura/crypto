const mongoose = require("mongoose");

const AlertSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  coinId: { type: String, required: true }, // e.g. 'bitcoin'
  vs: { type: String, default: "usd" },
  type: {
    type: String,
    enum: ["above", "below", "percent_drop", "percent_rise"],
    required: true,
  },
  value: { type: Number, required: true },
  singleUse: { type: Boolean, default: true },
  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
});
module.exports = mongoose.model("Alert", AlertSchema);
