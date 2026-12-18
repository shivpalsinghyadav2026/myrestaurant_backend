
const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");

const connectDB = require("./config/db");

dotenv.config();

const app = express();
const restaurantRoutes = require("./routes/restaurantRoutes");
// Middleware
app.use(cors());
app.use(express.json());
app.use('/api/superadmin', require('./routes/superAdminRoutes'));
app.use(express.urlencoded({ extended: true }));
app.use('/api/auth', require('./routes/authRoutes'));
app.use("/api/restaurants", restaurantRoutes);
app.use("/api/plans", require("./routes/planRoutes"));
app.use("/api/menu", require("./routes/menuRoutes"));
app.use('/api/tables', require('./routes/tableRoutes'));
app.use('/api/orders', require('./routes/orderRoutes'));
app.use('/api/kots', require('./routes/kitchenTicketRoutes'));
app.use('/api/inventory', require('./routes/inventoryRoutes'));
app.use('/api/staff', require('./routes/staffRoutes'));
app.use('/api/expenses', require('./routes/expensesRoutes'));
app.use('/api/ledger', require('./routes/ledgerRoutes'));
app.use('/api/reports', require('./routes/reportsRoutes'));
app.use('/api/dashboard', require('./routes/dashboardRoutes'));
app.use('/api/events', require('./routes/eventRoutes'));


// Test Route
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "My Restaurant Backend API is Running Successfully"
  });
});
app.use(require('./middleware/error'));

// Start Server
const PORT = process.env.PORT || 5000;

const startServer = async () => {
  await connectDB();

  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
};

startServer();
