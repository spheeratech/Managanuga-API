const express = require("express");
const cors = require("cors");
const path = require("path");
// const { uploadDir } = require("./middleware/eventPosterUpload");
require("dotenv").config();
const { requestLogger, errorHandler } = require("./middleware/requestLogger");

const authRoutes = require("./routes/authRoutes");
const adminOrderRoutes = require("./routes/adminOrderRoutes");
const categoryRoutes = require("./routes/categoryRoutes");
const adminUserRoutes = require("./routes/adminUserRoutes");
const hubRoutes = require("./routes/hubRoutes");
const vendorRoutes = require("./routes/vendorRoutes");
const resellerRoutes = require("./routes/resellerRoutes");
const walletRoutes = require("./routes/walletRoutes");
const productRoutes = require("./routes/productRoutes");
const productReviewRoutes = require("./routes/productReviewRoutes");
const cartRoutes = require("./routes/cartRoutes");
const wishlistRoutes = require("./routes/wishlistRoutes");
const addressRoutes = require("./routes/addressRoutes");
const orderRoutes = require("./routes/orderRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const paymentController = require("./controllers/paymentController");
const subscriptionRoutes = require("./routes/subscriptionRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const legalContentRoutes = require("./routes/legalContentRoutes");
const userDocumentRoutes = require("./routes/userDocumentRoutes");
const eventPosterRoutes = require("./routes/eventPosterRoutes");
const appImageRoutes = require("./routes/appImageRoutes");
const couponRoutes = require("./routes/couponRoutes");
const faqRoutes = require("./routes/faqRoutes");
const locationRoutes = require("./routes/locationRoutes");
const combinedAPIRoutes = require("./routes/combinedAPIRoutes");
const appUpdateRoutes = require("./routes/appUpdateRoutes");
const packageRoutes = require("./routes/packageRoutes");
const installationRoutes = require("./routes/installationRoutes");
const notificationCampaignRoutes = require(
  "./routes/notificationCampaignRoutes",
);

const app = express();

app.use(requestLogger);

// mobile App APIS
app.use(cors());

// Razorpay webhook must receive the raw request body for signature verification.
app.use(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
);


app.use(express.json());
app.post(
  "/api/payments/webhook",
  paymentController.razorpayWebhook,
);

// app.use("/images", express.static(uploadDir));
app.use("/api/categories", categoryRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/event-posters", eventPosterRoutes);
app.use("/api/products", productReviewRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/wishlist", wishlistRoutes);
app.use("/api/address", addressRoutes);
app.use("/api/user-documents", userDocumentRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/vendor", vendorRoutes);
app.use("/api/reseller", resellerRoutes);
app.use("/api/legal", legalContentRoutes);
app.use("/api/faqs", faqRoutes);
app.use("/api/coupons", couponRoutes);
app.use("/api/locations", locationRoutes);
app.use("/api/combined", combinedAPIRoutes);
// Web APP APIs
app.use("/api/hubs", hubRoutes);
app.use("/api/admin/users", adminUserRoutes);
app.use("/api/admin/orders", adminOrderRoutes);
app.use("/api/packages", packageRoutes);
app.use("/api/installations", installationRoutes);

//Common APIs
app.use("/api/subscriptions", subscriptionRoutes);

// App-managed images: logo, banners, login background
app.use("/api/app-images", appImageRoutes);
app.use("/api/app-update", appUpdateRoutes);
app.get("/join", (req, res) => {
  const userAgent = req.get("user-agent") || "";

  const isAndroid = /Android/i.test(userAgent);

  if (isAndroid) {
    return res.redirect(
      302,
      "https://play.google.com/store/apps/details?id=com.apfdcllp.managanuga",
    );
  }

  return res.redirect(
    302,
    "https://apps.apple.com/in/app/mana-ganuga/id6796354317",
  );
});

app.get("/test", (req, res) => {
  res.json({
    message: "Main app working",
  });
});

app.use(
  "/api/admin/notification-campaigns",
  notificationCampaignRoutes,
);

app.use(errorHandler);

module.exports = app;
