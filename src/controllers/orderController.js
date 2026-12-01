const { logException } = require("../utils/exceptionLogger.js");
const Order = require("../models/Order");
const {
  getLatestOrderTrackingStatus,
} = require("../models/orderStatusTracking");
const Notification = require("../models/Notification");
const { sendOrderConfirmation } = require("../services/whatsappService");
const AdminOrder = require("../models/AdminOrder");
// const xpressbeesService = require("../services/xpressbeesService");
const shiprocketService = require("../services/shiprocketService");

/* --------------------------------
   CREATE ORDER
-------------------------------- */

const createOrder = async (req, res) => {
  console.log("ORDER BODY:", req.body);

  try {
    const {
      user_id,
      address_id,
      buyNow = false,
      productId = null,
      quantity = 1,
    } = req.body;

    if (!user_id) {
      return res.status(400).json({
        success: false,
        message: "User ID is required",
      });
    }
    const order = await Order.createOrder(
      user_id,
      address_id,
      buyNow,
      productId,
      quantity,
    );

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Cart is empty",
      });
    }

    // --------------------------------
    // NOTIFY SUPER_ADMIN ABOUT NEW ORDER
    // --------------------------------

    try {
      const notificationResult = await Notification.notifySuperAdmins({
        title: "New Order Received",
        message: `A new order ${order.order_id} has been placed.`,
        type: "ORDER_PLACED",
        referenceId: order.id,
      });

      console.log("SUPER_ADMIN ORDER NOTIFICATION RESULT:", notificationResult);
    } catch (notificationError) {
      void logException(notificationError);

      console.error("Order notification failed:", notificationError.message);
    }

    // --------------------------------
    // WHATSAPP ORDER CONFIRMATION
    // --------------------------------

    try {
      const orderDetails = await Order.getOrderById(order.id);

      const orderItems = await Order.getOrderItems(order.id);

      /* --------------------------------
         PRODUCT SUMMARY
      -------------------------------- */

      const productNames = orderItems
        .map((item) => `${item.product_name} x${item.quantity}`)
        .join(", ");

      /* --------------------------------
         TOTAL ITEMS
      -------------------------------- */

      const totalItems = orderItems.reduce(
        (sum, item) => sum + Number(item.quantity || 0),
        0,
      );

      const itemLabel = totalItems === 1 ? "Item" : "Items";

      /* --------------------------------
         EXISTING ORDER PRICE BREAKDOWN

         These values come from the same
         fields used by the Order Summary.
      -------------------------------- */

      const itemsCost = Number(orderDetails?.actual_amount ?? 0);

      const membershipDiscount = Number(orderDetails?.membership_discount || 0);

      const walletClaim = Number(orderDetails?.wallet_claim || 0);

      const deliveryCharge = Number(orderDetails?.delivery_charge || 0);

      const paymentStatus = orderDetails?.payment_status || "PAID";

      /* --------------------------------
         MEMBERSHIP ORDER

         Membership fields are shown only
         when membership discount or wallet
         claim exists.
      -------------------------------- */

      const isMembershipOrder = membershipDiscount > 0 || walletClaim > 0;

      let orderSummary;

      if (isMembershipOrder) {
        const deliveryText =
          deliveryCharge > 0 ? `₹${deliveryCharge.toFixed(2)}` : "FREE";

        const payableAmount = Number(
          orderDetails?.payable_amount ??
            itemsCost - membershipDiscount - walletClaim + deliveryCharge,
        );

        orderSummary =
          `Total Items: ${totalItems} ${itemLabel} | ` +
          `Items Cost: ₹${itemsCost.toFixed(2)} | ` +
          `Membership Discount: -₹${membershipDiscount.toFixed(2)} | ` +
          `Wallet Claim: -₹${walletClaim.toFixed(2)} | ` +
          `Delivery: ${deliveryText} | ` +
          `Payment Status: ${paymentStatus} | ` +
          `Payable Amount: ₹${payableAmount.toFixed(2)}`;
      } else {
        /* --------------------------------
           NORMAL / NON-MEMBERSHIP ORDER

           Do NOT show membership discount
           or wallet claim.
        -------------------------------- */

        const totalAmount = Number(
          orderDetails?.payable_amount ?? itemsCost + deliveryCharge,
        );

        orderSummary =
          `Total Items: ${totalItems} ${itemLabel} | ` +
          `Items Cost: ₹${itemsCost.toFixed(2)} | ` +
          `Delivery Charges: ₹${deliveryCharge.toFixed(2)} | ` +
          `Payment Status: ${paymentStatus} | ` +
          `Total Amount: ₹${totalAmount.toFixed(2)}`;
      }

      /* --------------------------------
         SEND WHATSAPP
      -------------------------------- */

      if (orderDetails?.phone) {
        await sendOrderConfirmation({
          mobile: orderDetails.phone,
          orderId: order.order_id,
          products: productNames,
          orderSummary,
        });

        console.log(
          "WHATSAPP ORDER CONFIRMATION SENT FOR ORDER:",
          order.order_id,
        );
      } else {
        console.log("WhatsApp skipped: customer mobile number not found.");
      }
    } catch (whatsappError) {
      void logException(whatsappError);
      /* --------------------------------
         WhatsApp failure must NOT fail
         the order itself.
      -------------------------------- */

      console.error(
        "WHATSAPP ORDER CONFIRMATION FAILED:",
        whatsappError.message,
      );
    }

    return res.status(201).json({
      success: true,
      message: "Order created successfully",
      data: order,
    });
  } catch (error) {
    void logException(error);
    console.error("CREATE ORDER ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};
/* --------------------------------
   GET ORDERS
-------------------------------- */

const getOrders = async (req, res) => {
  try {
    const { user_id } = req.query;

    if (user_id) {
      const orders = await Order.getOrdersByUserId(user_id);

      return res.json({
        success: true,
        count: orders.length,
        data: orders,
      });
    }

    const orders = await Order.getOrders();

    return res.json({
      success: true,
      count: orders.length,
      data: orders,
    });
  } catch (error) {
    void logException(error);
    console.error("GET ORDERS ERROR:", error);

    return res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* --------------------------------
   GET ORDER BY ID
-------------------------------- */

const getOrderById = async (req, res) => {
  try {
    const order = await Order.getOrderById(req.params.id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const statusHistory = await Order.getOrderStatusHistory(order.order_id);
    const currentStatus = getLatestOrderTrackingStatus(statusHistory);

    res.json({
      success: true,
      data: {
        ...order,
        status: currentStatus,
        current_status: currentStatus,
        status_history: statusHistory,
        status_history_available: statusHistory.length > 0,
      },
    });
  } catch (error) {
    void logException(error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* --------------------------------
   GET ORDER ITEMS
-------------------------------- */

const getOrderItems = async (req, res) => {
  try {
    const items = await Order.getOrderItems(req.params.id);

    res.json({
      success: true,
      count: items.length,
      data: items,
    });
  } catch (error) {
    void logException(error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* --------------------------------
   UPDATE ORDER
-------------------------------- */

const updateOrder = async (req, res) => {
  try {
    const order = await Order.updateOrder(
  req.params.id,
  req.body.status,
  req.authenticatedUser.id,
  "VENDOR"
);

    res.json({
      success: true,
      message: "Order updated successfully",
      data: order,
    });
  } catch (error) {
    void logException(error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* --------------------------------
   DELETE ORDER
-------------------------------- */

const deleteOrder = async (req, res) => {
  try {
    const order = await Order.deleteOrder(req.params.id);

    res.json({
      success: true,
      message: "Order deleted successfully",
      data: order,
    });
  } catch (error) {
    void logException(error);
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

/* --------------------------------
   TRACK ORDER
-------------------------------- */

// const trackOrder = async (req, res) => {
//   try {
//     const { id } = req.params;

//     const order = await Order.getOrderById(id);

//     if (!order) {
//       return res.status(404).json({
//         success: false,
//         message: "Order not found",
//       });
//     }

//     if (!order.tracking_number) {
//       return res.status(400).json({
//         success: false,
//         message: "Tracking number not available",
//       });
//     }
//     const tracking = await shiprocketService.trackShipment(
//       order.tracking_number,
//       order.id,
//     );

//     res.json(tracking);
//   } catch (err) {
//     void logException(err);
//     console.error("Tracking Error:", err.response?.data || err.message);

//     res.status(500).json({
//       success: false,
//       message: err.response?.data || err.message,
//     });
//   }
// };
/* --------------------------------
   TRACK ORDER
-------------------------------- */


const trackOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.authenticatedUser?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const order = await Order.getOrderByIdForUser(id, userId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const deliveryMethod = String(order.delivery_method || "")
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, "_");

    const statusHistory = await Order.getOrderStatusHistory(order.order_id);
    const currentStatus = getLatestOrderTrackingStatus(statusHistory);

    const orderInfo = {
      id: order.id,
      order_id: order.order_id,
      status: currentStatus,
      current_status: currentStatus,
      status_history_available: statusHistory.length > 0,
      delivery_method: order.delivery_method || null,
      tracking_number: order.tracking_number || null,
      courier_name: order.courier_name || null,
      created_at: order.created_at,
    };

    // --------------------------------
    // MANAGANUGA / SHIPROCKET DELIVERY
    // --------------------------------

    if (["MANAGANUGA", "MANA_GANUGA"].includes(deliveryMethod)) {

      // Admin assigned ManaGanuga, but AWB is not assigned yet.
      if (!order.tracking_number) {
        return res.json({
          success: true,
          tracking_method: "SHIPROCKET",
          tracking_available: false,
          message: "Shipment tracking will be available once the AWB is assigned",
          order: orderInfo,
          timeline: statusHistory,
          status_history: statusHistory,
          tracking: null,
        });
      }

      const tracking = await shiprocketService.trackShipment(
        order.tracking_number,
        order.id
      );

      return res.json({
        success: true,
        tracking_method: "SHIPROCKET",
        tracking_available: true,
        order: orderInfo,
        timeline: statusHistory,
        status_history: statusHistory,
        tracking,
      });
    }

    // --------------------------------
    // VENDOR DELIVERY
    // --------------------------------

    if (["SELF", "VENDOR", "VENDOR_DELIVERY"].includes(deliveryMethod)) {
      return res.json({
        success: true,
        tracking_method: "VENDOR",
        tracking_available: true,
        order: orderInfo,
        timeline: statusHistory,
        status_history: statusHistory,
        message: "Order status is managed by the vendor",
      });
    }

    // --------------------------------
    // NOT YET VERIFIED / NOT ASSIGNED
    // --------------------------------

    return res.json({
      success: true,
      tracking_method: "PENDING",
      tracking_available: false,
      message: "Order is awaiting verification and delivery assignment",
      order: orderInfo,
      timeline: statusHistory,
      status_history: statusHistory,
      tracking: null,
    });

  } catch (err) {
    void logException(err);

    console.error("Tracking Error:", err.response?.data || err.message);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve order tracking",
    });
  }
};



module.exports = {
  createOrder,
  getOrders,
  getOrderById,
  getOrderItems,
  updateOrder,
  deleteOrder,
  trackOrder,
};
