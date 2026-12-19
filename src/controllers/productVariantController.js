const { logException } = require("../utils/exceptionLogger.js");
const ProductVariant = require("../models/ProductVariant");

const getVariantsByProductId = async (req, res) => {
  try {
    const { productId } = req.params;

    const variants = await ProductVariant.getVariantsByProductId(productId);

    return res.status(200).json({
      success: true,
      data: variants,
    });
  } catch (error) {
    void logException(error);
    console.error("Error fetching product variants:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch product sizes",
    });
  }
};
// POST create new variant
const createVariant = async (req, res) => {
  try {
    const productId = Number(req.params.productId);

    const { size, price, stock, is_active = 1, userId } = req.body || {};

    const isNumericInput = (value) =>
      (typeof value === "number" || typeof value === "string") &&
      String(value).trim() !== "" &&
      Number.isFinite(Number(value));

    // Validate product ID
    if (
      !Number.isInteger(productId) ||
      productId <= 0 ||
      productId > 2147483647
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid product ID",
      });
    }

    // Validate packaging size
    if (typeof size !== "string" || !size.trim() || size.trim().length > 50) {
      return res.status(400).json({
        success: false,
        message: "Packaging size is required",
      });
    }

    // Validate price
    if (
      !isNumericInput(price) ||
      Number(price) < 0 ||
      Number(price) > 99999999.99
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid variant price",
      });
    }

    // Validate stock
    if (
      !isNumericInput(stock) ||
      !Number.isInteger(Number(stock)) ||
      Number(stock) < 0 ||
      Number(stock) > 2147483647
    ) {
      return res.status(400).json({
        success: false,
        message: "Stock must be a non-negative whole number",
      });
    }

    // Validate active status
    if (!isNumericInput(is_active) || ![0, 1].includes(Number(is_active))) {
      return res.status(400).json({
        success: false,
        message: "Invalid variant status",
      });
    }

    const variant = await ProductVariant.createVariant(productId, {
      size: size.trim(),
      price: Number(price),
      stock: Number(stock),
      is_active: Number(is_active),
      created_by: req.user?.user_id
        ? String(req.user.user_id)
        : userId
          ? String(userId)
          : null,
    });

    if (!variant) {
      return res.status(404).json({
        success: false,
        message: "Product not found",
      });
    }

    return res.status(201).json({
      success: true,
      message: "Variant created successfully",
      data: variant,
    });
  } catch (error) {
    void logException(error);

    console.error("Error creating product variant:", error);

    if (error.code === "23505") {
      return res.status(409).json({
        success: false,
        message: "This packaging variant already exists",
      });
    }

    if (["22023", "22003", "22P02", "22001"].includes(error.code)) {
      return res.status(400).json({
        success: false,
        message: "Invalid variant details",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Failed to create product variant",
    });
  }
};

module.exports = {
  getVariantsByProductId,
  createVariant,
};
