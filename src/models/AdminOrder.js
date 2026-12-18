const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");
const { generateMgoOrderId } = require("./Order");
const { recordOrderStatusTransition } = require("./orderStatusTracking");

/* --------------------------------
   GET ALL ADMIN ORDERS
-------------------------------- */
// const getAdminOrders = async () => {
//   const result = await pool.query(
//     `
//     SELECT
//       o.order_id,
//       o.created_at AS created_at,
//       COALESCE(
//         NULLIF(TRIM(customer.mobile_no), ''),
//         NULLIF(TRIM(customer_profile.mobile), '')
//       ) AS mobile_no,
//       delivery_address.city,
//       latest_status.new_status AS status,
//       COALESCE(order_products.products, '[]'::json) AS products,
//       COALESCE(o.payable_amount, o.actual_amount, 0) AS total_amount
//     FROM public.orders o
//     LEFT JOIN LATERAL (
//       SELECT ul.mobile_no
//       FROM public.user_login ul
//       WHERE ul.user_id = o.user_id
//       ORDER BY ul.id DESC
//       LIMIT 1
//     ) customer ON TRUE
//     LEFT JOIN LATERAL (
//       SELECT ui.mobile
//       FROM public.user_info ui
//       WHERE ui.user_id = o.user_id
//       ORDER BY ui.id DESC
//       LIMIT 1
//     ) customer_profile ON TRUE
//     LEFT JOIN public.user_address delivery_address
//       ON delivery_address.id = o.address_id
//      AND delivery_address.user_id = o.user_id
//     LEFT JOIN LATERAL (
//       SELECT ot.new_status
//       FROM public.order_tracking ot
//       WHERE ot.order_id = o.order_id
//       ORDER BY ot.created_at DESC, ot.id DESC
//       LIMIT 1
//     ) latest_status ON TRUE
//     LEFT JOIN LATERAL (
//       SELECT json_agg(
//         json_build_object(
//           'product_name', order_item.product_name,
//           'quantity', order_item.quantity,
//           'price', order_item.unit_price,
//           'total_price', order_item.total_price
//         )
//         ORDER BY order_item.id
//       ) AS products
//       FROM public.fun_util_get_order_items(o.id::text) order_item
//     ) order_products ON TRUE
//     WHERE o.is_active = 1
//     ORDER BY o.created_at DESC NULLS LAST, o.id DESC
//     `,
//   );

//   return result.rows;
// };

/* --------------------------------
   GET ALL ADMIN ORDERS
-------------------------------- */
const getAdminOrders = async (loggedInUserId) => {
  const result = await pool.query(
    `
    SELECT admin_order.*
    FROM public.fun_web_get_admin_orders($1::varchar) admin_order
    WHERE EXISTS (
      SELECT 1
      FROM public.orders o
      WHERE o.id = admin_order.id
        AND o.is_active = 1
    )
    ORDER BY admin_order.id DESC
    `,
    [loggedInUserId],
  );

  return result.rows;
};

/* --------------------------------
   GET ADMIN ORDER STATISTICS
-------------------------------- */
const getAdminOrderStatistics = async () => {
  const result = await pool.query(`
    SELECT
      COUNT(*) AS total_orders,

      COUNT(*) FILTER (
        WHERE UPPER(TRIM(latest_status.new_status)) = 'PLACED'
      ) AS placed_orders,

      COUNT(*) FILTER (
        WHERE UPPER(TRIM(latest_status.new_status)) = 'PROCESSING'
      ) AS accepted_orders,

      COUNT(*) FILTER (
        WHERE UPPER(TRIM(latest_status.new_status)) = 'DELIVERED'
      ) AS delivered_orders,

      COUNT(*) FILTER (
        WHERE UPPER(TRIM(latest_status.new_status)) = 'CANCELLED'
      ) AS cancelled_orders

    FROM public.orders o

    LEFT JOIN LATERAL (
      SELECT ot.new_status
      FROM public.order_tracking ot
      WHERE ot.order_id = o.order_id
      ORDER BY ot.created_at DESC, ot.id DESC
      LIMIT 1
    ) latest_status ON TRUE

    WHERE o.is_active = 1
  `);

  const row = result.rows[0];

  return {
    totalOrders: Number(row.total_orders),
    placedOrders: Number(row.placed_orders),
    acceptedOrders: Number(row.accepted_orders),
    deliveredOrders: Number(row.delivered_orders),
    cancelledOrders: Number(row.cancelled_orders),
  };
};

/* --------------------------------
   GET ADMIN ORDER BY ID
-------------------------------- */

const getAdminOrderById = async (id) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_web_get_admin_order_by_id($1::INTEGER)`,
    [Number(id)],
  );

  return result.rows[0] || null;
};
/* --------------------------------
   UPDATE ADMIN ORDER
-------------------------------- */

const updateAdminOrder = async (
  id,
  { status, payment_status, tracking_number, courier_name, changed_by },
) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_util_update_admin_order($1, $2, $3, $4, $5, $6)`,
    [
      Number(id),
      status == null ? null : String(status),
      payment_status ?? null,
      tracking_number ?? null,
      courier_name ?? null,
      changed_by == null ? null : String(changed_by),
    ],
  );

  return result.rows[0] || null;
};

/* --------------------------------
   VERIFY / ACCEPT ADMIN ORDER
-------------------------------- */

const verifyAdminOrder = async (
  id,
  {
    status = "PROCESSING",
    delivery_method,
    changed_by = null,
    tracking_number = null,
    courier_name = null,
    hubcode = null,
  },
) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_web_verify_admin_order($1, $2, $3, $4, $5, $6, $7)`,
    [
      Number(id),
      status == null ? null : String(status),
      delivery_method ?? null,
      changed_by == null ? null : String(changed_by),
      tracking_number,
      courier_name,
      hubcode,
    ],
  );

  return result.rows[0] || null;
};
/* --------------------------------
   UPDATE SHIPMENT DETAILS
-------------------------------- */

const updateShipmentDetails = async (id, { tracking_number, courier_name }) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_util_update_shipment_details($1, $2, $3)`,
    [Number(id), tracking_number ?? null, courier_name ?? null],
  );

  return result.rows[0];
};

/* --------------------------------
   SYNC SHIPROCKET CANCELLATION
-------------------------------- */

const updateShiprocketCancellation = async (id) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_util_update_shiprocket_cancellation($1)`,
    [Number(id)],
  );

  return result.rows[0] || null;
};

/* --------------------------------
   SYNC SHIPROCKET DELIVERY
-------------------------------- */

const updateShiprocketDelivered = async (orderId) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_util_update_shiprocket_delivered($1)`,
    [Number(orderId)],
  );

  return result.rows[0] || null;
};
/* --------------------------------
   SYNC ACTUAL SHIPROCKET STATUS
-------------------------------- */

const updateShiprocketOrderStatus = async (
  id,
  awb,
  shiprocketStatus,
  previousStatus,
) => {
  if (typeof shiprocketStatus !== "string") {
    return null;
  }

  const actualStatus = shiprocketStatus.trim();

  if (!actualStatus || !String(awb || "").trim()) {
    return null;
  }

  const result = await pool.query(
    `SELECT * FROM public.fun_util_update_shiprocket_order_status($1, $2, $3, $4)`,
    [Number(id), String(awb).trim(), actualStatus, previousStatus ?? null],
  );

  return result.rows[0] || null;
};

// =====================================================
// AUTOMATIC 3D OUTER BOX PACKING
// All dimensions are in centimetres.
// =====================================================

const getPackageOrientations = (length, breadth, height) => {
  const orientations = [
    [length, breadth, height],
    [length, height, breadth],
    [breadth, length, height],
    [breadth, height, length],
    [height, length, breadth],
    [height, breadth, length],
  ];

  // Remove duplicate orientations.
  return [
    ...new Map(
      orientations.map((dimensions) => [dimensions.join("x"), dimensions]),
    ).values(),
  ];
};

const boxesOverlap = (a, b) => {
  const epsilon = 0.000001;

  return (
    a.x < b.x + b.length - epsilon &&
    a.x + a.length > b.x + epsilon &&
    a.y < b.y + b.breadth - epsilon &&
    a.y + a.breadth > b.y + epsilon &&
    a.z < b.z + b.height - epsilon &&
    a.z + a.height > b.z + epsilon
  );
};

const calculateOuterBoxDimensions = (packages) => {
  if (!Array.isArray(packages) || packages.length === 0) {
    throw new Error("At least one package is required for 3D packing.");
  }

  const normalizedPackages = packages.map((pkg, index) => {
    const length = Number(pkg.length);
    const breadth = Number(pkg.breadth);
    const height = Number(pkg.height);

    if (
      !Number.isFinite(length) ||
      !Number.isFinite(breadth) ||
      !Number.isFinite(height) ||
      length <= 0 ||
      breadth <= 0 ||
      height <= 0
    ) {
      throw new Error(`Invalid dimensions for package ${index + 1}.`);
    }

    return {
      length,
      breadth,
      height,
      volume: length * breadth * height,
    };
  });

  // Try different package ordering strategies.
  const sortStrategies = [
    (a, b) => b.volume - a.volume,

    (a, b) =>
      Math.max(b.length, b.breadth, b.height) -
      Math.max(a.length, a.breadth, a.height),

    (a, b) => b.length * b.breadth - a.length * a.breadth,
  ];

  const arrangements = [];

  for (const sortPackages of sortStrategies) {
    const orderedPackages = [...normalizedPackages].sort(sortPackages);
    const placed = [];

    for (const pkg of orderedPackages) {
      const xPositions = new Set([0]);
      const yPositions = new Set([0]);
      const zPositions = new Set([0]);

      // Generate candidate positions from existing package edges.
      for (const box of placed) {
        xPositions.add(box.x + box.length);
        yPositions.add(box.y + box.breadth);
        zPositions.add(box.z + box.height);
      }

      let bestPlacement = null;

      for (const [length, breadth, height] of getPackageOrientations(
        pkg.length,
        pkg.breadth,
        pkg.height,
      )) {
        for (const x of xPositions) {
          for (const y of yPositions) {
            for (const z of zPositions) {
              const candidate = {
                x,
                y,
                z,
                length,
                breadth,
                height,
              };

              const hasCollision = placed.some((box) =>
                boxesOverlap(candidate, box),
              );

              if (hasCollision) continue;

              const outerLength = Math.max(
                0,
                ...placed.map((box) => box.x + box.length),
                x + length,
              );

              const outerBreadth = Math.max(
                0,
                ...placed.map((box) => box.y + box.breadth),
                y + breadth,
              );

              const outerHeight = Math.max(
                0,
                ...placed.map((box) => box.z + box.height),
                z + height,
              );

              const volume = outerLength * outerBreadth * outerHeight;

              const surfaceArea =
                2 *
                (outerLength * outerBreadth +
                  outerLength * outerHeight +
                  outerBreadth * outerHeight);

              const score = [
                volume,
                surfaceArea,
                Math.max(outerLength, outerBreadth, outerHeight),
              ];

              const isBetter =
                !bestPlacement ||
                score[0] < bestPlacement.score[0] ||
                (score[0] === bestPlacement.score[0] &&
                  score[1] < bestPlacement.score[1]) ||
                (score[0] === bestPlacement.score[0] &&
                  score[1] === bestPlacement.score[1] &&
                  score[2] < bestPlacement.score[2]);

              if (isBetter) {
                bestPlacement = {
                  box: candidate,
                  score,
                };
              }
            }
          }
        }
      }

      if (!bestPlacement) {
        throw new Error(
          "Unable to arrange all selected packages using the current 3D packing strategy.",
        );
      }

      placed.push(bestPlacement.box);
    }

    const outerLength = Math.max(...placed.map((box) => box.x + box.length));

    const outerBreadth = Math.max(...placed.map((box) => box.y + box.breadth));

    const outerHeight = Math.max(...placed.map((box) => box.z + box.height));

    arrangements.push({
      length: outerLength,
      breadth: outerBreadth,
      height: outerHeight,
      volume: outerLength * outerBreadth * outerHeight,
    });
  }

  // Choose the smallest calculated outer volume.
  arrangements.sort((a, b) => a.volume - b.volume);

  return {
    length: arrangements[0].length,
    breadth: arrangements[0].breadth,
    height: arrangements[0].height,
    volume: arrangements[0].volume,
  };
};

/* --------------------------------
   SAVE ORDER PACKAGES
-------------------------------- */

const saveOrderPackages = async (orderId, packages) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // -----------------------------------------------
    // VALIDATE SELECTED PACKAGES
    // -----------------------------------------------

    if (!Array.isArray(packages) || packages.length === 0) {
      const error = new Error("At least one package is required.");
      error.statusCode = 400;
      throw error;
    }

    // -----------------------------------------------
    // GET AND LOCK ORDER
    // -----------------------------------------------

    const orderResult = await client.query(
      `SELECT * FROM public.fun_web_lock_order_for_packages($1)`,
      [Number(orderId)],
    );

    if (orderResult.rowCount === 0) {
      const error = new Error("Order not found.");
      error.statusCode = 404;
      throw error;
    }

    const actualOrderId = String(orderResult.rows[0].order_id);

    // -----------------------------------------------
    // VALIDATION HELPERS
    // -----------------------------------------------

    const optionalNumber = (value, fieldName) => {
      if (value === null || value === undefined || value === "") {
        return null;
      }

      const number = Number(value);

      if (!Number.isFinite(number) || number < 0) {
        const error = new Error(`Invalid ${fieldName}.`);
        error.statusCode = 400;
        throw error;
      }

      return number;
    };

    const requiredPositiveNumber = (value, fieldName) => {
      const number = optionalNumber(value, fieldName);

      if (number === null || number <= 0) {
        const error = new Error(`${fieldName} must be greater than zero.`);

        error.statusCode = 400;
        throw error;
      }

      return number;
    };

    const getPackageValue = (inputValue, masterValue) => {
      return inputValue !== undefined &&
        inputValue !== null &&
        inputValue !== ""
        ? inputValue
        : masterValue;
    };

    const roundTo = (value, decimals = 3) =>
      Number(Number(value).toFixed(decimals));

    // -----------------------------------------------
    // PACKAGE ARRAYS
    // -----------------------------------------------

    const packageIds = [];
    const packageNames = [];
    const packageTypes = [];

    const lengths = [];
    const breadths = [];
    const heights = [];

    const emptyWeights = [];
    const maxWeights = [];

    const capacities = [];
    const capacityUnits = [];

    const grossPackageWeights = [];

    // -----------------------------------------------
    // COMBINED ACTUAL WEIGHT
    // -----------------------------------------------

    let totalDeadWeight = 0;

    // -----------------------------------------------
    // PROCESS EACH SELECTED PACKAGE
    // -----------------------------------------------

    for (let index = 0; index < packages.length; index++) {
      const pkg = packages[index];

      const packageId = Number(pkg.pckgId);

      if (!Number.isInteger(packageId) || packageId <= 0) {
        const error = new Error(
          `Invalid package selection for Package ${index + 1}.`,
        );

        error.statusCode = 400;
        throw error;
      }

      // ---------------------------------------------
      // GET ACTIVE PACKAGE MASTER DETAILS
      // ---------------------------------------------

      const masterResult = await client.query(
        `SELECT * FROM public.fun_web_get_active_package_details($1)`,
        [packageId],
      );

      if (masterResult.rowCount === 0) {
        const error = new Error(
          `Selected package ${packageId} is unavailable.`,
        );

        error.statusCode = 400;
        throw error;
      }

      const master = masterResult.rows[0];

      // ---------------------------------------------
      // PACKAGE ID, NAME AND TYPE
      // ---------------------------------------------

      packageIds.push(packageId);

      packageNames.push(String(pkg.packageName ?? master.pckg_name ?? ""));

      packageTypes.push(String(pkg.packageType ?? master.pckg_type ?? ""));

      // ---------------------------------------------
      // CAPACITY
      // ---------------------------------------------

      const capacityValue = requiredPositiveNumber(
        master.capacity_value,
        `capacity for Package ${index + 1}`,
      );

      const capacityUnit = String(master.capacity_unit || "").trim();

      if (!capacityUnit) {
        const error = new Error(
          `Capacity unit is missing for Package ${index + 1}.`,
        );

        error.statusCode = 400;
        throw error;
      }

      capacities.push(roundTo(capacityValue));

      capacityUnits.push(capacityUnit);

      // ---------------------------------------------
      // GROSS PACKAGE WEIGHT
      // SINGLE SOURCE OF TRUTH: gross_pckg_wt
      // ---------------------------------------------

      const grossPckgWt = roundTo(
        requiredPositiveNumber(
          master.gross_pckg_wt,
          `gross package weight for Package ${index + 1}`,
        ),
      );

      grossPackageWeights.push(grossPckgWt);

      totalDeadWeight += grossPckgWt;

      // ---------------------------------------------
      // INDIVIDUAL OUTER DIMENSIONS
      // ---------------------------------------------

      const length = roundTo(
        requiredPositiveNumber(
          getPackageValue(pkg.length, master.pck_length),
          `outer length for Package ${index + 1}`,
        ),
        2,
      );

      const breadth = roundTo(
        requiredPositiveNumber(
          getPackageValue(pkg.breadth, master.pck_breadth),
          `outer breadth for Package ${index + 1}`,
        ),
        2,
      );

      const height = roundTo(
        requiredPositiveNumber(
          getPackageValue(pkg.height, master.pck_height),
          `outer height for Package ${index + 1}`,
        ),
        2,
      );

      lengths.push(length);
      breadths.push(breadth);
      heights.push(height);

      // ---------------------------------------------
      // EMPTY PACKAGE WEIGHT
      // ---------------------------------------------

      emptyWeights.push(
        optionalNumber(
          getPackageValue(pkg.emptyWeight, master.pck_weight),
          `empty package weight for Package ${index + 1}`,
        ),
      );

      // ---------------------------------------------
      // MAXIMUM PACKAGE WEIGHT
      // ---------------------------------------------

      maxWeights.push(
        optionalNumber(
          getPackageValue(pkg.maxWeight, master.max_weight),
          `maximum weight for Package ${index + 1}`,
        ),
      );
    }

    // -----------------------------------------------
    // CALCULATE ONE COMMON OUTER SHIPPING BOX
    // -----------------------------------------------

    const outerBox = calculateOuterBoxDimensions(
      lengths.map((length, index) => ({
        length,
        breadth: breadths[index],
        height: heights[index],
      })),
    );

    // -----------------------------------------------
    // COMBINED ACTUAL WEIGHT
    // -----------------------------------------------

    totalDeadWeight = roundTo(totalDeadWeight);

    // -----------------------------------------------
    // OUTER BOX VOLUMETRIC WEIGHT
    // Formula: L x B x H / 5000
    // -----------------------------------------------

    const totalVolumetricWeight = roundTo(
      (outerBox.length * outerBox.breadth * outerBox.height) / 5000,
    );

    // -----------------------------------------------
    // CHARGEABLE WEIGHT
    // -----------------------------------------------

    const totalChargeableWeight = roundTo(
      Math.max(totalDeadWeight, totalVolumetricWeight),
    );

    // -----------------------------------------------
    // SAVE CONFIRMED ORDER PACKAGES
    // -----------------------------------------------

    const insertResult = await client.query(
      `
      SELECT *
      FROM public.fun_web_save_order_packages(
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $8,
        $9,
        $10,
        $11,
        $12,
        $13,
        $14,
        $15
      )
      `,
      [
        actualOrderId,
        packageIds,
        totalDeadWeight,
        totalVolumetricWeight,
        totalChargeableWeight,
        lengths,
        breadths,
        heights,
        packageNames.join(", "),
        packageTypes.join(", "),
        emptyWeights,
        maxWeights,
        capacities,
        capacityUnits,
        grossPackageWeights,
      ],
    );

    // -----------------------------------------------
    // COMMIT TRANSACTION
    // -----------------------------------------------

    await client.query("COMMIT");

    return {
      order_id: actualOrderId,
      package_count: packages.length,
      database_rows: 1,

      dead_wt: totalDeadWeight,
      vol_wt: totalVolumetricWeight,
      chargeable_wt: totalChargeableWeight,

      outer_box: outerBox,

      packages: insertResult.rows,
    };
  } catch (error) {
    await client.query("ROLLBACK");

    void logException(error);

    throw error;
  } finally {
    client.release();
  }
};

/* --------------------------------
   EXPORTS
-------------------------------- */

module.exports = {
  getAdminOrders,
  getAdminOrderStatistics,
  getAdminOrderById,
  updateAdminOrder,
  verifyAdminOrder,
  updateShipmentDetails,
  updateShiprocketCancellation,
  updateShiprocketDelivered,
  saveOrderPackages,
  calculateOuterBoxDimensions,
  updateShiprocketOrderStatus,
};
