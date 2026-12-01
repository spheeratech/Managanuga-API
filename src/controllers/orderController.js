const { logException } = require("../utils/exceptionLogger.js");
const Order = require("../models/Order");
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

    res.json({
      success: true,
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
    const order = await Order.updateOrder(req.params.id, req.body.status);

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

    const order = await Order.getOrderById(id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // if (!order.tracking_number) {
    //   return res.status(400).json({
    //     success: false,
    //     message: "Tracking number not available",
    //   });
    // }

    // // Fetch actual Shiprocket tracking information.
    // const tracking = await shiprocketService.trackShipment(
    //   order.tracking_number,
    //   order.id,
    // );

    // // --------------------------------
    // // SYNC ACTUAL SHIPROCKET STATUS
    // // --------------------------------

    // const deliveryMethod = String(order.delivery_method || "")
    //   .trim()
    //   .toUpperCase()
    //   .replace(/[\s-]+/g, "_");

    // const isManaGanuga = ["MANAGANUGA", "MANA_GANUGA"].includes(deliveryMethod);
    // --------------------------------
    // IDENTIFY ORDER DELIVERY METHOD
    // --------------------------------

    const deliveryMethod = String(order.delivery_method || "")
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, "_");

    const isManaGanuga = ["MANAGANUGA", "MANA_GANUGA"].includes(deliveryMethod);

    const isVendorDelivery = ["SELF", "VENDOR", "VENDOR_DELIVERY"].includes(
      deliveryMethod,
    );

    // --------------------------------
    // VENDOR DELIVERY - LOCAL TRACKING
    // --------------------------------

    if (isVendorDelivery) {
      return res.json({
        success: true,
        message: "Vendor delivery status fetched successfully",
        data: {
          order_id: order.id,
          order_number: order.order_id,
          hubcode: order.hubcode,
          delivery_method: deliveryMethod,
          status: order.status,
          tracking_number: null,
        },
      });
    }

    // --------------------------------
    // PENDING OR UNKNOWN DELIVERY METHOD
    // --------------------------------

    if (!isManaGanuga) {
      return res.status(400).json({
        success: false,
        message: "Shipment tracking is not available for this order.",
      });
    }

    // --------------------------------
    // MANAGANUGA - SHIPROCKET TRACKING
    // --------------------------------

    if (!String(order.tracking_number || "").trim()) {
      return res.status(400).json({
        success: false,
        message: "Tracking number not available",
      });
    }

    // Only MANAGANUGA orders reach this section.
    const tracking = await shiprocketService.trackShipment(
      order.tracking_number,
      order.id,
    );

    // --------------------------------
    // SYNC ACTUAL SHIPROCKET STATUS
    // --------------------------------
    if (isManaGanuga) {
      try {
        const shipmentStatus = shiprocketService.extractShiprocketStatus(
          tracking,
          order.tracking_number,
        );

        if (shipmentStatus && shipmentStatus.status !== order.status) {
          const updatedOrder = await AdminOrder.updateShiprocketOrderStatus(
            order.id,
            order.tracking_number,
            shipmentStatus.status,
            order.status,
          );

          if (updatedOrder) {
            await shiprocketService.saveShiprocketLog({
              order_id: String(order.id),
              operation: "ORDER_STATUS_SYNC",
              awb_code: String(order.tracking_number),

              response_payload: {
                source: "CUSTOMER_TRACKING",
                previous_status: order.status,
                updated_status: updatedOrder.status,
                shiprocket_status: shipmentStatus.status,
                shiprocket_status_code: shipmentStatus.status_code,
              },

              is_success: true,
            });

            console.log("SHIPROCKET ORDER STATUS UPDATED:", {
              order_id: order.id,
              previous_status: order.status,
              updated_status: updatedOrder.status,
            });
          }
        }
      } catch (syncError) {
        void logException(syncError);

        await shiprocketService.saveShiprocketLog({
          order_id: String(order.id),
          operation: "ORDER_STATUS_SYNC",
          awb_code: String(order.tracking_number),

          response_payload: {
            source: "CUSTOMER_TRACKING",
            previous_status: order.status,
          },

          is_success: false,
          error_message: "Shiprocket order status synchronization failed",
        });

        console.error("SHIPROCKET STATUS SYNC FAILED:", syncError.message);
      }
    }

    // Preserve existing mobile app response format.
    return res.json(tracking);
  } catch (err) {
    void logException(err);

    console.error("Tracking Error:", err.response?.data || err.message);

    return res.status(500).json({
      success: false,
      message: err.response?.data || err.message,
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
