require("dotenv").config();
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const mongoose = require("mongoose");
const cors = require("cors");

const priceWorker = require("./services/priceWorker");
const alertWorker = require("./services/alertWorker");
const apiRoutes = require("./routes/api");

const app = express();
app.use(cors());
app.use(express.json());
app.use("/api", apiRoutes);

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" },
});

// attach io to services that need it
const services = require("./services/servicesRegistry");
services.setIo(io);

io.on("connection", (socket) => {
  console.log("socket connected", socket.id);
  socket.on("subscribe", (payload) => {
    if (payload.userId) {
      socket.join(`user:${payload.userId}`);
      console.log(`Socket ${socket.id} joined room user:${payload.userId}`);
    }
  });
  socket.on("unsubscribe", (payload) => {
    socket.leave(getRoomName(payload));
  });
});

function getRoomName({ coinId, vs = "usd" }) {
  if (Array.isArray(coinId)) coinId = coinId.join(",");
  return `price:${coinId}:${vs}`;
}

// connect MongoDB then start workers
const start = async () => {
  await mongoose.connect(
    process.env.MONGO_URI || "mongodb://localhost:27017/crypto",
    {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    }
  );
  console.log("Mongo connected");

  // start background workers
  priceWorker.start();
  alertWorker.start();

  const port = process.env.PORT || 3000;
  server.listen(port, () => console.log(`Server running on ${port}`));
};

start().catch((err) => {
  console.error("Startup error", err);
  process.exit(1);
});
