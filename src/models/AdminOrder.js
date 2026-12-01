
const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");
const { generateMgoOrderId } = require("./Order");
const { recordOrderStatusTransition } = require("./orderStatusTracking");

/* --------------------------------
   CREATE ADMIN ORDER
-------------------------------- */

const createAdminOrder = async ({
  user_id,
  productId,
  quantity = 1,
  warehouse_id = null,
  changed_by = null,
}) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // --------------------------------
    // GET CUSTOMER
    // --------------------------------

    const userResult = await client.query(
      `
      SELECT
        ul.user_id,
        ul.username,
        ul.mobile_no,
        ui.first_name,
        ui.last_name,
        ui.email,
        ui.address,
        ui.city,
        ui.state,
        ui.pincode
      FROM user_login ul
      LEFT JOIN user_info ui
        ON ul.user_id = ui.user_id
      WHERE ul.user_id = $1::varchar
      `,
      [String(user_id)],
    );

    if (userResult.rowCount === 0) {
      throw new Error("Customer not found");
    }

    const customer = userResult.rows[0];

    // --------------------------------
    // GET PRODUCT
    // --------------------------------

    const productResult = await client.query(
      `
      SELECT
        id,
        name,
        price,
        stock
      FROM lkp_public.lkp_products
      WHERE id = $1::integer
        AND is_active = 1
      FOR UPDATE
      `,
      [Number(productId)],
    );

    if (productResult.rowCount === 0) {
      throw new Error("Product not found");
    }

    const product = productResult.rows[0];

    // --------------------------------
    // VALIDATE QUANTITY
    // --------------------------------

    const orderQuantity = Number(quantity);

    if (!Number.isInteger(orderQuantity) || orderQuantity <= 0) {
      throw new Error("Quantity must be a positive number");
    }

    // --------------------------------
    // STOCK CHECK
    // --------------------------------

    if (Number(product.stock) < orderQuantity) {
      throw new Error(
        `Insufficient stock. Available stock: ${product.stock}`,
      );
    }

    // --------------------------------
    // CALCULATE TOTAL
    // --------------------------------

    const totalAmount = Number(product.price) * orderQuantity;

    // --------------------------------
    // GENERATE MGO ORDER ID
    // Must execute inside the transaction.
    // --------------------------------

    const mgoOrderId = await generateMgoOrderId(client);

    // --------------------------------
    // CREATE ORDER
    // --------------------------------

    const orderResult = await client.query(
      `
      INSERT INTO public.orders
      (
        user_id,
        order_id,
        actual_amount,
        membership_discount,
        wallet_claim,
        delivery_charge,
        item_id,
        quantity,
        unit_price,
        payable_amount,
        warehouse_id,
        status,
        payment_status,
        is_active
      )
      VALUES
      (
        $1::varchar,
        $2::varchar,
        $3::numeric,
        0,
        0,
        0,
        $4::integer[],
        $5::integer[],
        $6::numeric[],
        $3::numeric,
        $7::integer,
        'PLACED',
        'PENDING',
        1
      )
      RETURNING *
      `,
      [
        String(user_id),
        mgoOrderId,
        totalAmount,
        [Number(product.id)],
        [orderQuantity],
        [Number(product.price)],
        warehouse_id === null ? null : Number(warehouse_id),
      ],
    );

    const order = orderResult.rows[0];

    // --------------------------------
    // CREATE INITIAL TRACKING
    // Use the public MGO order ID.
    // --------------------------------

    const initialTransition = await recordOrderStatusTransition(
      client,
      order,
      "PLACED",
      "ADMIN",
      changed_by,
    );
    order.status = initialTransition.currentStatus;

    // --------------------------------
    // DEDUCT STOCK
    // --------------------------------

    const stockUpdate = await client.query(
      `
      UPDATE lkp_products
      SET stock = stock - $1::integer
      WHERE id = $2::integer
        AND is_active = 1
        AND stock >= $1::integer
      RETURNING id
      `,
      [orderQuantity, Number(product.id)],
    );

    if (!stockUpdate.rows[0]) {
      throw new Error(
        "Product stock changed; admin order was not created",
      );
    }

    // --------------------------------
    // COMMIT
    // --------------------------------

    await client.query("COMMIT");

    // --------------------------------
    // RETURN CREATED ORDER
    // --------------------------------

    return {
      ...order,

      customer: {
        user_id: customer.user_id,

        name:
          `${customer.first_name || ""} ${customer.last_name || ""}`.trim() ||
          customer.username,

        mobile_no: customer.mobile_no,
        email: customer.email,
        address: customer.address,
        city: customer.city,
        state: customer.state,
        pincode: customer.pincode,
      },

      items: [
        {
          product_id: product.id,
          product_name: product.name,
          quantity: orderQuantity,
          price: product.price,
          subtotal: totalAmount,
        },
      ],
    };
  } catch (error) {
    void logException(error);

    await client.query("ROLLBACK");

    throw error;
  } finally {
    client.release();
  }
};

/* --------------------------------
   GET ALL ADMIN ORDERS
-------------------------------- */

const getAdminOrders = async () => {
  const result = await pool.query(`
    SELECT
      o.id,
      o.order_id,
      o.user_id,
      o.address_id,

      o.actual_amount,
      o.actual_amount AS total_amount,
      COALESCE(o.membership_discount, 0) AS membership_discount,
      COALESCE(o.wallet_claim, 0) AS wallet_claim,
      COALESCE(o.coupon_discount, 0) AS coupon_discount,
      COALESCE(o.delivery_charge, 0) AS delivery_charge,

      COALESCE(
        o.payable_amount,
        o.actual_amount
          - COALESCE(o.membership_discount, 0)
          - COALESCE(o.wallet_claim, 0)
          + COALESCE(o.delivery_charge, 0)
      ) AS payable_amount,

      o.item_id,
      o.quantity,
      o.unit_price,

      COALESCE(items.items, '[]'::json) AS items,

      o.warehouse_id,
      o.hubcode,
      latest_status.new_status AS status,
      latest_status.new_status AS current_status,
      latest_status.new_status IS NOT NULL AS status_history_available,
      o.payment_status,
      o.tracking_number,
      o.courier_name,
      o.created_at,
      o.delivery_method,
      ul.username,

      COALESCE(
        NULLIF(TRIM(ua.phone), ''),
        NULLIF(TRIM(ul.mobile_no), '')
      ) AS customer_phone,

      ui.first_name,
      ui.last_name,
      ui.email AS customer_email,

      COALESCE(
        NULLIF(TRIM(ua.full_name), ''),
        NULLIF(TRIM(CONCAT_WS(' ', ui.first_name, ui.last_name)), ''),
        NULLIF(TRIM(ul.username), ''),
        CONCAT('Customer #', o.user_id)
      ) AS customer_name,

      COALESCE(
        NULLIF(TRIM(CONCAT_WS(
          ' ',
          NULLIF(TRIM(ua.address_line1), ''),
          NULLIF(TRIM(ua.address_line2), '')
        )), ''),
        NULLIF(TRIM(ui.address), '')
      ) AS customer_address,

      COALESCE(NULLIF(TRIM(ua.city), ''), NULLIF(TRIM(ui.city), ''))
        AS customer_city,

      COALESCE(NULLIF(TRIM(ua.state), ''), NULLIF(TRIM(ui.state), ''))
        AS customer_state,

      COALESCE(NULLIF(TRIM(ua.postal_code), ''), NULLIF(TRIM(ui.pincode), ''))
        AS customer_pincode,

      ua.country AS customer_country

    FROM public.orders o

    LEFT JOIN LATERAL (
      SELECT ot.new_status
      FROM public.order_tracking ot
      WHERE ot.order_id = o.order_id
      ORDER BY ot.created_at DESC, ot.id DESC
      LIMIT 1
    ) latest_status ON TRUE

    LEFT JOIN public.user_login ul
      ON CAST(o.user_id AS VARCHAR) = CAST(ul.user_id AS VARCHAR)

    LEFT JOIN public.user_info ui
      ON CAST(o.user_id AS VARCHAR) = CAST(ui.user_id AS VARCHAR)

    LEFT JOIN public.user_address ua
      ON ua.id = o.address_id
     AND CAST(ua.user_id AS VARCHAR) = CAST(o.user_id AS VARCHAR)

    LEFT JOIN LATERAL (
      SELECT json_agg(
        json_build_object(
          'product_id', oi.item_id,
          'product_name', p.name,
          'quantity', oi.quantity,
          'unit_price', oi.unit_price,
          'price', oi.unit_price,
          'subtotal', oi.quantity * oi.unit_price
        )
        ORDER BY oi.item_position
      ) AS items
      FROM unnest(o.item_id, o.quantity, o.unit_price)
        WITH ORDINALITY
        AS oi(item_id, quantity, unit_price, item_position)
      LEFT JOIN public.lkp_products p
        ON p.id = oi.item_id
    ) items ON TRUE

    ORDER BY o.id DESC
  `);

  return result.rows;
};

/* --------------------------------
   GET ADMIN ORDER BY ID
-------------------------------- */

const getAdminOrderById = async (id) => {
  const orderResult = await pool.query(
    `
    SELECT
      o.*,

      COALESCE(
        NULLIF(TRIM(ua.full_name), ''),
        NULLIF(
          TRIM(CONCAT_WS(' ', ui.first_name, ui.last_name)),
          ''
        ),
        NULLIF(TRIM(ul.username), ''),
        CONCAT('Customer #', o.user_id)
      ) AS customer_name,

      COALESCE(
        NULLIF(TRIM(ua.phone), ''),
        NULLIF(TRIM(ul.mobile_no), '')
      ) AS customer_phone,

      ui.email AS customer_email,

      COALESCE(
        NULLIF(
          TRIM(CONCAT_WS(
            ' ',
            NULLIF(TRIM(ua.address_line1), ''),
            NULLIF(TRIM(ua.address_line2), '')
          )),
          ''
        ),
        NULLIF(TRIM(ui.address), '')
      ) AS address,

      ua.address_line1,
      ua.address_line2,
      ua.full_name AS delivery_name,
      ua.phone AS delivery_phone,
      ua.address_type,
      ua.country,

      COALESCE(
        NULLIF(TRIM(ua.city), ''),
        NULLIF(TRIM(ui.city), '')
      ) AS city,

      COALESCE(
        NULLIF(TRIM(ua.state), ''),
        NULLIF(TRIM(ui.state), '')
      ) AS state,

      COALESCE(
        NULLIF(TRIM(ua.postal_code), ''),
        NULLIF(TRIM(ui.pincode), '')
      ) AS pincode

    FROM public.orders o

    LEFT JOIN public.user_login ul
      ON CAST(o.user_id AS VARCHAR) = CAST(ul.user_id AS VARCHAR)

    LEFT JOIN public.user_info ui
      ON CAST(o.user_id AS VARCHAR) = CAST(ui.user_id AS VARCHAR)

    LEFT JOIN public.user_address ua
      ON ua.id = o.address_id
     AND CAST(ua.user_id AS VARCHAR) = CAST(o.user_id AS VARCHAR)

    LEFT JOIN LATERAL (
    SELECT ot.new_status
    FROM public.order_tracking ot
    WHERE ot.order_id = o.order_id
    ORDER BY ot.created_at DESC, ot.id DESC
    LIMIT 1
    ) latest_status ON TRUE

    WHERE o.id = $1::integer
    `,
    [Number(id)],
  );

  if (orderResult.rowCount === 0) {
    return null;
  }

  const order = orderResult.rows[0];

  const itemsResult = await pool.query(
    `
    SELECT
      oi.item_position::integer AS id,
      oi.item_id AS product_id,
      p.name AS product_name,
      oi.quantity,
      oi.unit_price,
      (oi.quantity * oi.unit_price) AS subtotal

    FROM public.orders o

    CROSS JOIN LATERAL
      unnest(o.item_id, o.quantity, o.unit_price)
      WITH ORDINALITY AS oi(item_id, quantity, unit_price, item_position)

    JOIN public.lkp_products p
      ON p.id = oi.item_id

    WHERE o.id = $1::integer

    ORDER BY oi.item_position
    `,
    [Number(id)],
  );

  return {
    ...order,
    status: order.current_status ?? null,
    current_status: order.current_status ?? null,
    status_history_available: order.current_status != null,
    items: itemsResult.rows,
  };
};

/* --------------------------------
   UPDATE ADMIN ORDER
-------------------------------- */

const updateAdminOrder = async (
  id,
  {
    status,
    payment_status,
    warehouse_id,
    tracking_number,
    courier_name,
    changed_by,
  },
) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existingResult = await client.query(
      `
      SELECT id, order_id
      FROM public.orders
      WHERE id = $1::integer
      FOR UPDATE
      `,
      [Number(id)],
    );

    const existingOrder = existingResult.rows[0];

    if (!existingOrder) {
      await client.query("ROLLBACK");
      return null;
    }

    const statusTransition = await recordOrderStatusTransition(
      client,
      existingOrder,
      status ?? null,
      "ADMIN",
      changed_by,
    );

    const result = await client.query(
      `
      UPDATE public.orders
      SET
        payment_status = COALESCE($1, payment_status),
        warehouse_id = COALESCE($2, warehouse_id),
        tracking_number = COALESCE($3, tracking_number),
        courier_name = COALESCE($4, courier_name)
      WHERE id = $5::integer
      RETURNING *
      `,
      [
        payment_status ?? null,
        warehouse_id == null ? null : Number(warehouse_id),
        tracking_number ?? null,
        courier_name ?? null,
        Number(id),
      ],
    );

    const updatedOrder = result.rows[0];

    if (!updatedOrder) {
      throw new Error(`Could not update order ${id}`);
    }

    await client.query("COMMIT");

    return {
      ...updatedOrder,
      status: statusTransition.currentStatus,
      current_status: statusTransition.currentStatus,
      status_history_available: statusTransition.currentStatus != null,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

/* --------------------------------
   DELETE ADMIN ORDER
-------------------------------- */

const deleteAdminOrder = async (id) => {
  void id;

  throw new Error(
    "Admin order deletion is unavailable because orders do not record whether inventory was deducted",
  );
};

/* --------------------------------
   DELETE ALL ADMIN ORDERS
-------------------------------- */

const deleteAllAdminOrders = async () => {
  throw new Error(
    "Bulk admin order deletion is unavailable because orders do not record whether inventory was deducted",
  );
};

/* --------------------------------
   VERIFY / ACCEPT ADMIN ORDER
-------------------------------- */

const verifyAdminOrder = async (
  id,
  { status = "PROCESSING", delivery_method, changed_by = null },
) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existingResult = await client.query(
      `
      SELECT id, order_id, admin_verified, tracking_number
      FROM public.orders
      WHERE id = $1::integer
      FOR UPDATE
      `,
      [Number(id)],
    );

    const existingOrder = existingResult.rows[0];

    if (!existingOrder) {
      await client.query("ROLLBACK");
      return null;
    }

    if (
      existingOrder.admin_verified === true ||
      existingOrder.tracking_number != null
    ) {
      await client.query("ROLLBACK");
      return null;
    }

    const transition = await recordOrderStatusTransition(
      client,
      existingOrder,
      status,
      "ADMIN",
      changed_by,
    );

    const result = await client.query(
      `
      UPDATE public.orders
      SET
        admin_verified = TRUE,
        admin_accepted = TRUE,
        delivery_method = $1
      WHERE id = $2::integer
        AND COALESCE(admin_verified, FALSE) = FALSE
        AND tracking_number IS NULL
      RETURNING *
      `,
      [delivery_method, Number(id)],
    );

    const updatedOrder = result.rows[0];

    if (!updatedOrder) {
      await client.query("ROLLBACK");
      return null;
    }

    await client.query("COMMIT");

    return {
      ...updatedOrder,
      status: transition.currentStatus,
      current_status: transition.currentStatus,
      status_history_available: transition.currentStatus != null,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

/* --------------------------------
   UPDATE SHIPMENT DETAILS
-------------------------------- */

const updateShipmentDetails = async (
  id,
  { tracking_number, courier_name },
) => {
  const result = await pool.query(
    `
    WITH updated_order AS (
      UPDATE public.orders
      SET
        tracking_number = $1,
        courier_name = $2
      WHERE id = $3
      RETURNING *
    )
    SELECT
      updated_order.*,
      latest_status.new_status AS current_status,
      latest_status.new_status IS NOT NULL AS status_history_available
    FROM updated_order
    LEFT JOIN LATERAL (
      SELECT ot.new_status
      FROM public.order_tracking ot
      WHERE ot.order_id = updated_order.order_id
      ORDER BY ot.created_at DESC, ot.id DESC
      LIMIT 1
    ) latest_status ON TRUE
    `,
    [tracking_number ?? null, courier_name ?? null, Number(id)],
  );

  const updatedOrder = result.rows[0];
  if (!updatedOrder) {
    return undefined;
  }

  return {
    ...updatedOrder,
    status: updatedOrder.current_status ?? null,
  };
};

/* --------------------------------
   SYNC SHIPROCKET CANCELLATION
-------------------------------- */

const updateShiprocketCancellation = async (id) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existingResult = await client.query(
      `
      SELECT *
      FROM public.orders
      WHERE id = $1::integer
        AND UPPER(
          REPLACE(
            REPLACE(TRIM(COALESCE(delivery_method, '')), ' ', '_'),
            '-',
            '_'
          )
        ) IN ('MANAGANUGA', 'MANA_GANUGA')
      FOR UPDATE
      `,
      [Number(id)],
    );

    const existingOrder = existingResult.rows[0];

    if (!existingOrder) {
      await client.query("ROLLBACK");
      return null;
    }

    const transition = await recordOrderStatusTransition(
      client,
      existingOrder,
      "CANCELLED",
      "SHIPROCKET",
      null,
      (currentStatus) =>
        !["DELIVERED", "RETURNED", "REFUNDED", "CANCELLED"].includes(
          currentStatus,
        ),
    );

    await client.query("COMMIT");
    return transition.order;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

/* --------------------------------
   SYNC SHIPROCKET DELIVERY
-------------------------------- */

const updateShiprocketDelivered = async (orderId) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const orderResult = await client.query(
      `
      SELECT *
      FROM public.orders
      WHERE id = $1
      FOR UPDATE
      `,
      [Number(orderId)],
    );

    if (!orderResult.rows.length) {
      await client.query("ROLLBACK");
      return null;
    }

    const order = orderResult.rows[0];

    const deliveryMethod = String(order.delivery_method || "")
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, "_");

    if (!["MANAGANUGA", "MANA_GANUGA"].includes(deliveryMethod)) {
      await client.query("ROLLBACK");
      return null;
    }

    const transition = await recordOrderStatusTransition(
      client,
      order,
      "DELIVERED",
      "SHIPROCKET",
      null,
      (currentStatus) =>
        ![
          "CANCELLED",
          "CANCELED",
          "RETURNED",
          "REFUNDED",
          "DELIVERED",
        ].includes(currentStatus),
    );

    await client.query("COMMIT");
    return transition.order;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

/* --------------------------------
   EXPORTS
-------------------------------- */

module.exports = {
  createAdminOrder,
  getAdminOrders,
  getAdminOrderById,
  updateAdminOrder,
  deleteAdminOrder,
  deleteAllAdminOrders,
  verifyAdminOrder,
  updateShipmentDetails,
  updateShiprocketCancellation,
  updateShiprocketDelivered,
};
