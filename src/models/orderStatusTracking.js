const normalizeStatus = (status) =>
  status == null ? null : String(status).trim().toUpperCase();

const getLatestOrderTrackingStatus = (history) => {
  if (!Array.isArray(history) || history.length === 0) {
    return null;
  }

  return history[history.length - 1]?.new_status ?? null;
};

const getLatestOrderTrackingStatusForOrder = async (client, publicOrderId) => {
  const result = await client.query(
    `
    SELECT new_status
    FROM public.order_tracking
    WHERE order_id = $1
    ORDER BY created_at DESC, id DESC
    LIMIT 1
    `,
    [String(publicOrderId)],
  );

  return result.rows[0]?.new_status ?? null;
};

const recordOrderStatusTransition = async (
  client,
  lockedOrder,
  requestedStatus,
  source,
  changedBy = null,
  shouldTransition = () => true,
) => {
  if (!lockedOrder?.id || !lockedOrder.order_id) {
    throw new Error("Locked order is missing its public order ID");
  }

  // Callers hold the orders row lock so concurrent status writers serialize here.
  const previousStatus = await getLatestOrderTrackingStatusForOrder(
    client,
    lockedOrder.order_id,
  );
  const allowed = shouldTransition(normalizeStatus(previousStatus));
  const normalizedRequestedStatus = normalizeStatus(requestedStatus);

  if (allowed && requestedStatus != null && !normalizedRequestedStatus) {
    throw new Error("Order status is required");
  }

  const nextStatus = allowed
    ? (normalizedRequestedStatus ?? previousStatus)
    : previousStatus;

  const transitioned =
    allowed &&
    normalizedRequestedStatus != null &&
    normalizeStatus(previousStatus) !== normalizedRequestedStatus;

  // if (transitioned) {
  //   await client.query(
  //     `
  //     INSERT INTO public.order_tracking
  //       (order_id, previous_status, new_status, source, changed_by)
  //     VALUES ($1, $2, $3, $4, $5)
  //     `,
  //     [
  //       lockedOrder.order_id,
  //       previousStatus,
  //       normalizedRequestedStatus,
  //       source,
  //       changedBy == null ? null : String(changedBy),
  //     ],
  //   );
  // }
  if (transitioned) {
    const isVendorDelivery =
      ["SELF", "VENDOR", "VENDOR_DELIVERY"].includes(
        normalizeStatus(lockedOrder.delivery_method),
      ) || normalizeStatus(source) === "VENDOR";

    if (isVendorDelivery) {
      // VENDOR DELIVERY - STORE IST
      await client.query(
        `
      INSERT INTO public.order_tracking
        (
          order_id,
          previous_status,
          new_status,
          source,
          changed_by,
          created_at
        )
      VALUES (
        $1, $2, $3, $4, $5,
        CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata'
      )
      `,
        [
          lockedOrder.order_id,
          previousStatus,
          normalizedRequestedStatus,
          source,
          changedBy == null ? null : String(changedBy),
        ],
      );
    } else {
      // EXISTING MANAGANUGA FLOW - UNCHANGED
      await client.query(
        `
      INSERT INTO public.order_tracking
        (order_id, previous_status, new_status, source, changed_by)
      VALUES ($1, $2, $3, $4, $5)
      `,
        [
          lockedOrder.order_id,
          previousStatus,
          normalizedRequestedStatus,
          source,
          changedBy == null ? null : String(changedBy),
        ],
      );
    }
  }

  const orderWithTrackingStatus = { ...lockedOrder, status: nextStatus };

  return {
    order: orderWithTrackingStatus,
    previousStatus,
    currentStatus: nextStatus,
    transitioned,
    allowed,
  };
};

module.exports = {
  getLatestOrderTrackingStatus,
  getLatestOrderTrackingStatusForOrder,
  recordOrderStatusTransition,
};
