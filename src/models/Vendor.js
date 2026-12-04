const pool = require("../../db");

const Vendor = {
  // =====================================================
  // GET VENDOR CUSTOMERS
  // =====================================================
  getCustomers: async (vendorId) => {
    const cleanVendorId = String(vendorId || "").trim();

    const result = await pool.query(
      `SELECT *
       FROM public.fun_mob_vendor_get_customers($1)`,
      [cleanVendorId]
    );

    return result.rows;
  },

  // =====================================================
  // GET VENDOR ORDERS
  // =====================================================
  getOrders: async (vendorId) => {
    const cleanVendorId = String(vendorId || "").trim();

    const result = await pool.query(
      `SELECT *
       FROM public.fun_mob_vendor_get_orders($1)`,
      [cleanVendorId]
    );

    return result.rows;
  },

  // =====================================================
  // GET VENDOR BENEFITS
  // =====================================================
  getBenefits: async (vendorId) => {
    const cleanVendorId = String(vendorId || "").trim();

    if (!cleanVendorId) {
      return [];
    }

    const result = await pool.query(
      `SELECT *
       FROM public.fun_mob_vendor_get_benefits($1)`,
      [cleanVendorId]
    );

    return result.rows;
  },

  // =====================================================
  // GET VENDOR PROFILE
  // =====================================================
  getProfile: async (userId) => {
    const cleanUserId = String(userId || "").trim();

    const result = await pool.query(
      `SELECT *
       FROM public.fun_mob_vendor_get_profile($1)`,
      [cleanUserId]
    );

    return result.rows[0] || null;
  },
};

module.exports = Vendor;