const {
  getVariantsByProductId,
  createVariant,
} = require("../controllers/productVariantController");
const express = require("express");
const router = express.Router();

const {
  getProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
} = require("../controllers/productController");

router.get("/", getProducts);
router.get("/:productId/variants", getVariantsByProductId);
router.post("/:productId/variants", createVariant);
router.get("/:id", getProductById);
router.post("/", createProduct);
router.put("/:id", updateProduct);
router.delete("/:id", deleteProduct);

module.exports = router;
