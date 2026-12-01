const test = require("node:test");
const assert = require("node:assert/strict");

const pool = require("../db");
const Order = require("../src/models/Order");
const AdminOrder = require("../src/models/AdminOrder");
const Vendor = require("../src/models/Vendor");
const orderController = require("../src/controllers/orderController");
const adminOrderController = require("../src/controllers/adminOrderController");
const shiprocketService = require("../src/services/shiprocketService");
const membershipCheckoutService = require("../src/services/membershipCheckoutService");
const {
  getLatestOrderTrackingStatus,
  getLatestOrderTrackingStatusForOrder,
  recordOrderStatusTransition,
} = require("../src/models/orderStatusTracking");

class FakeClient {
  constructor(
    initialOrder,
    {
      failTrackingInsert = false,
      trackingStatuses = [],
    } = {},
  ) {
    this.order = { ...initialOrder };
    this.initialOrder = { ...initialOrder };
    this.failTrackingInsert = failTrackingInsert;
    this.queries = [];
    this.trackingRows = trackingStatuses.map((new_status, index) => ({
      id: index + 1,
      order_id: initialOrder.order_id,
      new_status,
      created_at: `2026-12-01T10:${String(index).padStart(2, "0")}:00Z`,
    }));
    this.initialTrackingRows = [...this.trackingRows];
  }

  async query(sql, values = []) {
    const normalizedSql = sql.replace(/\s+/g, " ").trim().toUpperCase();
    this.queries.push({ sql: normalizedSql, values });

    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(normalizedSql)) {
      if (normalizedSql === "ROLLBACK") {
        this.order = { ...this.initialOrder };
        this.trackingRows = [...this.initialTrackingRows];
      }
      return { rows: [] };
    }

    if (normalizedSql.startsWith("SELECT") && normalizedSql.includes("FROM PUBLIC.ORDERS")) {
      return { rows: [{ ...this.order }] };
    }

    if (
      normalizedSql.startsWith("SELECT") &&
      normalizedSql.includes("FROM PUBLIC.ORDER_TRACKING")
    ) {
      const latestRow = [...this.trackingRows].sort((left, right) => {
        const timeDifference =
          Date.parse(right.created_at) - Date.parse(left.created_at);
        return timeDifference || Number(right.id) - Number(left.id);
      })[0];
      return { rows: latestRow ? [{ new_status: latestRow.new_status }] : [] };
    }

    if (normalizedSql.startsWith("UPDATE PUBLIC.ORDERS")) {
      if (normalizedSql.includes("TRACKING_NUMBER = $2")) {
        this.order.tracking_number = values[1];
        this.order.courier_name = values[2];
      } else if (normalizedSql.includes("PAYMENT_STATUS = COALESCE($1")) {
        this.order.payment_status = values[0] ?? this.order.payment_status;
        this.order.warehouse_id = values[1] ?? this.order.warehouse_id;
        this.order.tracking_number = values[2] ?? this.order.tracking_number;
        this.order.courier_name = values[3] ?? this.order.courier_name;
      } else if (normalizedSql.includes("ADMIN_VERIFIED = TRUE")) {
        this.order.admin_verified = true;
        this.order.admin_accepted = true;
        this.order.delivery_method = values[0];
      }
      return { rows: [{ ...this.order }] };
    }

    if (normalizedSql.startsWith("INSERT INTO PUBLIC.ORDER_TRACKING")) {
      if (this.failTrackingInsert) {
        throw new Error("tracking insert failed");
      }
      this.trackingRows.push({
        id: this.trackingRows.length + 1,
        order_id: values[0],
        previous_status: values[1],
        new_status: values[2],
        source: values[3],
        changed_by: values[4],
        created_at: `2026-12-01T12:${String(this.trackingRows.length).padStart(2, "0")}:00Z`,
      });
      return { rows: [{ new_status: values[2] }] };
    }

    throw new Error(`Unexpected SQL in test: ${normalizedSql}`);
  }

  release() {}
}

class AdminOrderCreationClient {
  constructor() {
    this.queries = [];
    this.order = null;
    this.trackingRows = [];
  }

  async query(sql, values = []) {
    const normalizedSql = sql.replace(/\s+/g, " ").trim().toUpperCase();
    this.queries.push({ sql: normalizedSql, values });

    if (["BEGIN", "COMMIT", "ROLLBACK"].includes(normalizedSql)) {
      return { rows: [] };
    }

    if (normalizedSql.includes("FROM USER_LOGIN UL")) {
      return {
        rowCount: 1,
        rows: [{
          user_id: "customer-1",
          username: "customer",
          mobile_no: "5550000",
          first_name: "Test",
          last_name: "Customer",
          email: "customer@example.test",
          address: "Test address",
          city: "Test city",
          state: "Test state",
          pincode: "123456",
        }],
      };
    }

    if (normalizedSql.includes("FROM LKP_PUBLIC.LKP_PRODUCTS")) {
      return {
        rowCount: 1,
        rows: [{ id: 7, name: "Milk", price: "12", stock: 10 }],
      };
    }

    if (normalizedSql.includes("CURRENT_TIMESTAMP AT TIME ZONE")) {
      return { rows: [{ date_part: "261201" }] };
    }

    if (normalizedSql.startsWith("SELECT PG_ADVISORY_XACT_LOCK")) {
      return { rows: [] };
    }

    if (normalizedSql.includes("MAX(RIGHT(ORDER_ID, 2)")) {
      return { rows: [{ next_number: 4 }] };
    }

    if (normalizedSql.startsWith("INSERT INTO PUBLIC.ORDERS")) {
      assert.match(normalizedSql, /'PLACED', 'PENDING', 1/);
      this.order = {
        id: 300,
        user_id: "customer-1",
        order_id: "MGO26120104",
        status: "PLACED",
        payment_status: "PENDING",
      };
      return { rows: [{ ...this.order }] };
    }

    if (
      normalizedSql.startsWith("SELECT") &&
      normalizedSql.includes("FROM PUBLIC.ORDER_TRACKING")
    ) {
      return { rows: [] };
    }

    if (normalizedSql.startsWith("INSERT INTO PUBLIC.ORDER_TRACKING")) {
      this.trackingRows.push({
        order_id: values[0],
        previous_status: values[1],
        new_status: values[2],
        source: values[3],
        changed_by: values[4],
      });
      return { rows: [] };
    }

    if (normalizedSql.startsWith("UPDATE LKP_PRODUCTS")) {
      return { rows: [{ id: values[1] }] };
    }

    throw new Error(`Unexpected admin creation SQL: ${normalizedSql}`);
  }

  release() {}
}

const initialOrder = (status = "PLACED") => ({
  id: 229,
  order_id: "MGO26120104",
  status,
  delivery_method: "MANAGANUGA",
  tracking_number: null,
  courier_name: null,
});

for (const { source, changedBy } of [
  { source: "ORDER", changedBy: "customer-1" },
  { source: "ADMIN", changedBy: "admin-3" },
]) {
  test(`${source} creation records one initial PLACED event`, async () => {
    const client = new FakeClient(initialOrder());

    const transition = await withFakeClient(client, async () => {
      await client.query("BEGIN");
      const result = await recordOrderStatusTransition(
        client,
        initialOrder(),
        "PLACED",
        source,
        changedBy,
      );
      await client.query("COMMIT");
      return result;
    });

    assert.equal(transition.previousStatus, null);
    assert.equal(transition.currentStatus, "PLACED");
    assert.deepEqual(client.trackingRows, [
      {
        id: 1,
        order_id: "MGO26120104",
        previous_status: null,
        new_status: "PLACED",
        source,
        changed_by: changedBy,
        created_at: "2026-12-01T12:00:00Z",
      },
    ]);
    assert.ok(
      client.queries.findIndex(({ sql }) => sql === "BEGIN") <
        client.queries.findIndex(({ sql }) =>
          sql.startsWith("INSERT INTO PUBLIC.ORDER_TRACKING"),
        ),
    );
    assert.ok(
      client.queries.findIndex(({ sql }) =>
        sql.startsWith("INSERT INTO PUBLIC.ORDER_TRACKING"),
      ) <
        client.queries.findIndex(({ sql }) => sql === "COMMIT"),
    );
    assert.ok(
      !client.queries.some(({ sql }) =>
        /UPDATE PUBLIC\.ORDERS SET STATUS\b/.test(sql),
      ),
    );
  });
}

test("repeated initial PLACED recording does not duplicate history", async () => {
  const client = new FakeClient(initialOrder(), {
    trackingStatuses: ["PLACED"],
  });

  const transition = await withFakeClient(client, () =>
    recordOrderStatusTransition(
      client,
      initialOrder(),
      "PLACED",
      "ORDER",
      "customer-1",
    ),
  );

  assert.equal(transition.transitioned, false);
  assert.equal(client.trackingRows.length, 1);
  assert.equal(
    client.queries.filter(({ sql }) =>
      sql.startsWith("INSERT INTO PUBLIC.ORDER_TRACKING"),
    ).length,
    0,
  );
});

const withFakeClient = async (client, callback) => {
  const originalConnect = pool.connect;
  pool.connect = async () => client;
  try {
    return await callback();
  } finally {
    pool.connect = originalConnect;
  }
};

const withPoolQuery = async (query, callback) => {
  const originalQuery = pool.query;
  pool.query = query;
  try {
    return await callback();
  } finally {
    pool.query = originalQuery;
  }
};

test("admin-created order and initial tracking event both use PLACED", async () => {
  const client = new AdminOrderCreationClient();
  const originalConnect = pool.connect;
  pool.connect = async () => client;

  try {
    const order = await AdminOrder.createAdminOrder({
      user_id: "customer-1",
      productId: 7,
      changed_by: "admin-3",
    });

    assert.equal(order.status, "PLACED");
    assert.equal(order.payment_status, "PENDING");
    assert.deepEqual(client.trackingRows, [
      {
        order_id: "MGO26120104",
        previous_status: null,
        new_status: "PLACED",
        source: "ADMIN",
        changed_by: "admin-3",
      },
    ]);
    assert.ok(
      client.queries.findIndex(({ sql }) =>
        sql.startsWith("INSERT INTO PUBLIC.ORDER_TRACKING"),
      ) <
        client.queries.findIndex(({ sql }) => sql === "COMMIT"),
    );
    assert.ok(
      !client.queries.some(({ sql }) =>
        /UPDATE PUBLIC\.ORDERS SET STATUS\b/.test(sql),
      ),
    );
  } finally {
    pool.connect = originalConnect;
  }
});

const assertLatestStatusLateral = (sql) => {
  const normalizedSql = sql.replace(/\s+/g, " ");
  assert.match(normalizedSql, /LEFT JOIN LATERAL/);
  assert.match(
    normalizedSql,
    /WHERE ot\.order_id = (?:o|updated_order)\.order_id/,
  );
  assert.match(
    normalizedSql,
    /ORDER BY ot\.created_at DESC, ot\.id DESC LIMIT 1/,
  );
};

test("status history is queried by public ID in chronological order", async () => {
  const originalQuery = pool.query;
  let capturedQuery;
  pool.query = async (sql, values) => {
    capturedQuery = { sql: sql.replace(/\s+/g, " ").trim(), values };
    return {
      rows: [
        { id: 1, new_status: "PLACED", created_at: "2026-12-01T10:00:00Z" },
        { id: 2, new_status: "DISPATCHED", created_at: "2026-12-01T11:00:00Z" },
      ],
    };
  };

  try {
    const history = await Order.getOrderStatusHistory("MGO26120104");

    assert.deepEqual(capturedQuery.values, ["MGO26120104"]);
    assert.match(
      capturedQuery.sql,
      /WHERE order_id = \$1 ORDER BY created_at ASC, id ASC$/,
    );
    assert.equal(getLatestOrderTrackingStatus(history), "DISPATCHED");
  } finally {
    pool.query = originalQuery;
  }
});

test("order details reports missing history without falling back to stored status", async () => {
  const originalGetOrderById = Order.getOrderById;
  const originalGetOrderStatusHistory = Order.getOrderStatusHistory;
  let responseBody;
  Order.getOrderById = async () => ({
    id: 229,
    order_id: "MGO26120104",
    status: "DISPATCHED",
  });
  Order.getOrderStatusHistory = async () => [];

  try {
    await orderController.getOrderById(
      { params: { id: "229" } },
      {
        json(body) {
          responseBody = body;
        },
        status(code) {
          throw new Error(`Unexpected response status ${code}`);
        },
      },
    );

    assert.equal(responseBody.data.status, null);
    assert.equal(responseBody.data.current_status, null);
    assert.deepEqual(responseBody.data.status_history, []);
    assert.equal(responseBody.data.status_history_available, false);
  } finally {
    Order.getOrderById = originalGetOrderById;
    Order.getOrderStatusHistory = originalGetOrderStatusHistory;
  }
});

test("order details derives its status from the latest history row", async () => {
  const originalGetOrderById = Order.getOrderById;
  const originalGetOrderStatusHistory = Order.getOrderStatusHistory;
  let responseBody;
  Order.getOrderById = async () => ({
    id: 229,
    order_id: "MGO26120104",
    status: "PLACED",
  });
  Order.getOrderStatusHistory = async () => [
    { id: 1, new_status: "PLACED", created_at: "2026-12-01T10:00:00Z" },
    { id: 2, new_status: "DISPATCHED", created_at: "2026-12-01T11:00:00Z" },
  ];

  try {
    await orderController.getOrderById(
      { params: { id: "229" } },
      {
        json(body) {
          responseBody = body;
        },
        status(code) {
          throw new Error(`Unexpected response status ${code}`);
        },
      },
    );

    assert.equal(responseBody.data.status, "DISPATCHED");
    assert.equal(responseBody.data.current_status, "DISPATCHED");
    assert.equal(responseBody.data.status_history_available, true);
  } finally {
    Order.getOrderById = originalGetOrderById;
    Order.getOrderStatusHistory = originalGetOrderStatusHistory;
  }
});

test("tracking endpoint does not invent PLACED when history is empty", async () => {
  const originalGetOrderByIdForUser = Order.getOrderByIdForUser;
  const originalGetOrderStatusHistory = Order.getOrderStatusHistory;
  let responseBody;
  Order.getOrderByIdForUser = async () => ({
    id: 229,
    order_id: "MGO26120104",
    status: "DISPATCHED",
    delivery_method: null,
    created_at: "2026-12-01T10:00:00Z",
  });
  Order.getOrderStatusHistory = async () => [];

  try {
    await orderController.trackOrder(
      {
        params: { id: "229" },
        authenticatedUser: { id: "user-7" },
      },
      {
        json(body) {
          responseBody = body;
        },
        status(code) {
          throw new Error(`Unexpected response status ${code}`);
        },
      },
    );

    assert.equal(responseBody.order.status, null);
    assert.equal(responseBody.order.current_status, null);
    assert.deepEqual(responseBody.timeline, []);
    assert.deepEqual(responseBody.status_history, []);
    assert.equal(responseBody.order.status_history_available, false);
  } finally {
    Order.getOrderByIdForUser = originalGetOrderByIdForUser;
    Order.getOrderStatusHistory = originalGetOrderStatusHistory;
  }
});

test("latest-status lookup uses the newest tracking event for the public ID", async () => {
  await withPoolQuery(
    async (sql, values) => {
      assert.deepEqual(values, ["MGO26120104"]);
      assert.match(sql.replace(/\s+/g, " ").trim(), /ORDER BY created_at DESC, id DESC LIMIT 1$/);
      return { rows: [{ new_status: "DISPATCHED" }] };
    },
    async () => {
      assert.equal(
        await getLatestOrderTrackingStatusForOrder(pool, "MGO26120104"),
        "DISPATCHED",
      );
    },
  );
});

test("latest-status lookup explicitly returns null for missing tracking", async () => {
  await withPoolQuery(
    async () => ({ rows: [] }),
    async () => {
      assert.equal(
        await getLatestOrderTrackingStatusForOrder(pool, "MGO26120104"),
        null,
      );
    },
  );
});

test("all-orders reader overrides the compatibility mirror with latest history", async () => {
  let capturedSql;
  await withPoolQuery(
    async (sql) => {
      capturedSql = sql;
      return {
        rows: [
          {
            id: 229,
            status: "STALE",
            current_status: null,
            status_history_available: false,
          },
        ],
      };
    },
    async () => {
      const [order] = await Order.getOrders();
      assertLatestStatusLateral(capturedSql);
      assert.equal(order.status, null);
      assert.equal(order.status_history_available, false);
    },
  );
});

test("customer order list reads latest history and marks missing history unavailable", async () => {
  let capturedSql;
  await withPoolQuery(
    async (sql) => {
      capturedSql = sql;
      return {
        rows: [
          {
            id: 229,
            status: null,
            current_status: null,
            status_history_available: false,
          },
        ],
      };
    },
    async () => {
      const [order] = await Order.getOrdersByUserId("customer-1");
      assertLatestStatusLateral(capturedSql);
      assert.equal(order.status, null);
      assert.equal(order.status_history_available, false);
    },
  );
});

test("customer order list exposes the latest history status through the API", async () => {
  const originalGetOrdersByUserId = Order.getOrdersByUserId;
  let responseBody;
  Order.getOrdersByUserId = async () => [
    {
      id: 229,
      status: "DISPATCHED",
      current_status: "DISPATCHED",
      status_history_available: true,
    },
  ];

  try {
    await orderController.getOrders(
      { query: { user_id: "customer-1" } },
      {
        json(body) {
          responseBody = body;
        },
      },
    );

    assert.equal(responseBody.data[0].status, "DISPATCHED");
    assert.equal(responseBody.data[0].status_history_available, true);
  } finally {
    Order.getOrdersByUserId = originalGetOrdersByUserId;
  }
});

test("vendor order list reads latest tracking status", async () => {
  let capturedSql;
  await withPoolQuery(
    async (sql) => {
      capturedSql = sql;
      return { rows: [{ id: 229, status: "PACKED" }] };
    },
    async () => {
      const [order] = await Vendor.getOrders("vendor-1");
      assertLatestStatusLateral(capturedSql);
      assert.equal(order.status, "PACKED");
    },
  );
});

test("admin order list reads latest tracking status", async () => {
  let capturedSql;
  await withPoolQuery(
    async (sql) => {
      capturedSql = sql;
      return {
        rows: [
          {
            id: 229,
            status: "DISPATCHED",
            current_status: "DISPATCHED",
            status_history_available: true,
          },
        ],
      };
    },
    async () => {
      const [order] = await AdminOrder.getAdminOrders();
      assertLatestStatusLateral(capturedSql);
      assert.equal(order.status, "DISPATCHED");
      assert.equal(order.status_history_available, true);
    },
  );
});

test("admin order detail returns latest tracked status over the compatibility mirror", async () => {
  const queries = [];
  await withPoolQuery(
    async (sql) => {
      queries.push(sql);
      if (queries.length === 1) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 229,
              status: "STALE",
              current_status: "DISPATCHED",
            },
          ],
        };
      }
      return { rows: [] };
    },
    async () => {
      const order = await AdminOrder.getAdminOrderById(229);
      assertLatestStatusLateral(queries[0]);
      assert.equal(order.status, "DISPATCHED");
      assert.equal(order.current_status, "DISPATCHED");
      assert.equal(order.status_history_available, true);
    },
  );
});

test("admin order detail overrides a stale mirror and marks missing history unavailable", async () => {
  const queries = [];
  await withPoolQuery(
    async (sql) => {
      queries.push(sql);
      if (queries.length === 1) {
        return {
          rowCount: 1,
          rows: [
            {
              id: 229,
              status: "STALE",
              current_status: null,
            },
          ],
        };
      }
      return { rows: [] };
    },
    async () => {
      const order = await AdminOrder.getAdminOrderById(229);
      assertLatestStatusLateral(queries[0]);
      assert.equal(order.status, null);
      assert.equal(order.current_status, null);
      assert.equal(order.status_history_available, false);
    },
  );
});

test("shipment detail response uses tracking status and marks missing history unavailable", async () => {
  let capturedSql;
  await withPoolQuery(
    async (sql) => {
      capturedSql = sql;
      return {
        rows: [
          {
            id: 229,
            status: "STALE",
            current_status: null,
            status_history_available: false,
          },
        ],
      };
    },
    async () => {
      const order = await AdminOrder.updateShipmentDetails(229, {
        tracking_number: "AWB-7",
        courier_name: "Shiprocket",
      });

      assertLatestStatusLateral(capturedSql);
      assert.equal(order.status, null);
      assert.equal(order.status_history_available, false);
    },
  );
});

test("Shiprocket tracking response uses its tracking-backed order status", async () => {
  const originalGetAdminOrderById = AdminOrder.getAdminOrderById;
  const originalTrackShipment = shiprocketService.trackShipment;
  let responseBody;
  let responseStatus;

  AdminOrder.getAdminOrderById = async () => ({
    id: 229,
    order_id: "MGO26120104",
    status: "DISPATCHED",
    delivery_method: "MANAGANUGA",
    tracking_number: "AWB-7",
    courier_name: "Shiprocket",
  });
  shiprocketService.trackShipment = async () => ({
    tracking_data: {
      shipment_track: [{ current_status: "IN TRANSIT" }],
      shipment_track_activities: [],
    },
  });

  try {
    await withPoolQuery(
      async () => ({ rows: [] }),
      async () => {
        await adminOrderController.getShiprocketTracking(
          { params: { id: "229" } },
          {
            status(code) {
              responseStatus = code;
              return this;
            },
            json(body) {
              responseBody = body;
              return this;
            },
          },
        );
      },
    );

    assert.equal(responseStatus, 200);
    assert.equal(responseBody.data.order_status, "DISPATCHED");
  } finally {
    AdminOrder.getAdminOrderById = originalGetAdminOrderById;
    shiprocketService.trackShipment = originalTrackShipment;
  }
});

test("membership previous-order litre filter uses latest tracking status", async () => {
  let capturedSql;
  await withPoolQuery(
    async (sql, values) => {
      capturedSql = sql;
      assert.deepEqual(values, ["customer-1", "2026-12-01"]);
      return { rows: [{ previous_order_litres: "12.5" }] };
    },
    async () => {
      assert.equal(
        await membershipCheckoutService.getPreviousOrderLitres(
          "customer-1",
          "2026-12-01",
        ),
        12.5,
      );
      assertLatestStatusLateral(capturedSql);
      assert.match(capturedSql, /latest_status\.new_status IN/);
      assert.doesNotMatch(capturedSql, /o\.status\s+IN/);
    },
  );
});

const transitionPaths = [
  {
    name: "vendor status update",
    expectedStatus: "PACKED",
    expectedSource: "VENDOR",
    expectedActor: "vendor-7",
    run: () => Order.updateOrder(229, "PACKED", "vendor-7", "VENDOR"),
  },
  {
    name: "admin status update",
    expectedStatus: "DISPATCHED",
    expectedSource: "ADMIN",
    expectedActor: "admin-3",
    run: () =>
      AdminOrder.updateAdminOrder(229, {
        status: "DISPATCHED",
        changed_by: "admin-3",
      }),
  },
  {
    name: "admin verification",
    expectedStatus: "PROCESSING",
    expectedSource: "ADMIN",
    expectedActor: "admin-3",
    run: () =>
      AdminOrder.verifyAdminOrder(229, {
        status: "PROCESSING",
        delivery_method: "MANAGANUGA",
        changed_by: "admin-3",
      }),
  },
  {
    name: "shipment processing update",
    expectedStatus: "PROCESSING",
    expectedSource: "SYSTEM",
    expectedActor: null,
    run: () => Order.shipOrder(229, "AWB-7", "Shiprocket"),
  },
  {
    name: "Shiprocket cancellation",
    expectedStatus: "CANCELLED",
    expectedSource: "SHIPROCKET",
    expectedActor: null,
    run: () => AdminOrder.updateShiprocketCancellation(229),
  },
  {
    name: "Shiprocket delivery",
    expectedStatus: "DELIVERED",
    expectedSource: "SHIPROCKET",
    expectedActor: null,
    run: () => AdminOrder.updateShiprocketDelivered(229),
  },
];

for (const path of transitionPaths) {
  test(`${path.name} records one public-ID transition in its transaction`, async () => {
    const client = new FakeClient(initialOrder(), {
      trackingStatuses: ["PLACED"],
    });

    const result = await withFakeClient(client, path.run);

    assert.equal(result.status, path.expectedStatus);
    assert.equal(client.order.status, "PLACED");
    assert.deepEqual(client.trackingRows.at(-1), {
      id: 2,
      order_id: "MGO26120104",
      previous_status: "PLACED",
      new_status: path.expectedStatus,
      source: path.expectedSource,
      changed_by: path.expectedActor,
      created_at: "2026-12-01T12:01:00Z",
    });
    assert.equal(client.trackingRows.length, 2);
    assert.ok(
      client.queries.findIndex(({ sql }) => sql === "BEGIN") <
        client.queries.findIndex(({ sql }) =>
          sql.includes("FROM PUBLIC.ORDERS") && sql.includes("FOR UPDATE"),
        ),
    );
    assert.ok(
      client.queries.findIndex(({ sql }) =>
        sql.includes("FROM PUBLIC.ORDER_TRACKING"),
      ) <
        client.queries.findIndex(({ sql }) =>
          sql.startsWith("INSERT INTO PUBLIC.ORDER_TRACKING"),
        ),
    );
    assert.ok(
      client.queries.findIndex(({ sql }) =>
        sql.startsWith("INSERT INTO PUBLIC.ORDER_TRACKING"),
      ) <
        client.queries.findIndex(({ sql }) =>
          sql === "COMMIT",
        ),
    );
    assert.ok(
      !client.queries.some(({ sql }) =>
        /UPDATE PUBLIC\.ORDERS SET STATUS\b/.test(sql),
      ),
    );
    assert.ok(
      client.queries.some(({ sql }) =>
        /ORDER BY CREATED_AT DESC, ID DESC LIMIT 1$/.test(sql),
      ),
    );
    const trackingInsert = client.queries.find(({ sql }) =>
      sql.startsWith("INSERT INTO PUBLIC.ORDER_TRACKING"),
    );
    assert.ok(
      trackingInsert.sql.includes(
        "ORDER_ID, PREVIOUS_STATUS, NEW_STATUS, SOURCE, CHANGED_BY",
      ),
    );
    assert.ok(!trackingInsert.sql.includes("CREATED_AT"));
  });

  test(`${path.name} does not duplicate an unchanged status`, async () => {
    const client = new FakeClient(initialOrder("STALE"), {
      trackingStatuses: [path.expectedStatus],
    });

    const result = await withFakeClient(client, path.run);

    assert.equal(result.status, path.expectedStatus);
    assert.equal(client.order.status, "STALE");
    assert.equal(client.trackingRows.length, 1);
    assert.ok(
      !client.queries.some(({ sql }) =>
        /UPDATE PUBLIC\.ORDERS SET STATUS\b/.test(sql),
      ),
    );
    assert.ok(client.queries.some(({ sql }) => sql === "COMMIT"));
  });

  test(`${path.name} rolls back when tracking insertion fails`, async () => {
    const client = new FakeClient(initialOrder(), {
      failTrackingInsert: true,
      trackingStatuses: ["PLACED"],
    });

    await assert.rejects(withFakeClient(client, path.run), /tracking insert failed/);

    assert.equal(client.order.status, "PLACED");
    assert.equal(client.trackingRows.length, 1);
    assert.ok(client.queries.some(({ sql }) => sql === "ROLLBACK"));
    assert.ok(!client.queries.some(({ sql }) => sql === "COMMIT"));
  });
}

test("transition previous_status comes from tracking when the mirror is stale", async () => {
  const client = new FakeClient(initialOrder("PLACED"), {
    trackingStatuses: ["PACKED"],
  });

  const updatedOrder = await withFakeClient(client, () =>
    Order.updateOrder(229, "DISPATCHED", "vendor-7", "VENDOR"),
  );

  assert.equal(updatedOrder.status, "DISPATCHED");
  assert.equal(client.order.status, "PLACED");
  assert.deepEqual(client.trackingRows.at(-1), {
    id: 2,
    order_id: "MGO26120104",
    previous_status: "PACKED",
    new_status: "DISPATCHED",
    source: "VENDOR",
    changed_by: "vendor-7",
    created_at: "2026-12-01T12:01:00Z",
  });
});

test("a requested transition with no history records an unknown previous status", async () => {
  const client = new FakeClient(initialOrder("DISPATCHED"));

  const updatedOrder = await withFakeClient(client, () =>
    Order.updateOrder(229, "PACKED", "vendor-7", "VENDOR"),
  );

  assert.equal(updatedOrder.status, "PACKED");
  assert.deepEqual(client.trackingRows, [
    {
      id: 1,
      order_id: "MGO26120104",
      previous_status: null,
      new_status: "PACKED",
      source: "VENDOR",
      changed_by: "vendor-7",
      created_at: "2026-12-01T12:00:00Z",
    },
  ]);
});

test("tracking insert failure rolls back the status transition", async () => {
  const client = new FakeClient(initialOrder(), {
    failTrackingInsert: true,
    trackingStatuses: ["PLACED"],
  });

  await assert.rejects(
    withFakeClient(client, () =>
      Order.updateOrder(229, "PACKED", "vendor-7", "VENDOR"),
    ),
    /tracking insert failed/,
  );

  assert.equal(client.order.status, "PLACED");
  assert.equal(client.trackingRows.length, 1);
  assert.equal(client.trackingRows[0].new_status, "PLACED");
  assert.ok(client.queries.some(({ sql }) => sql === "ROLLBACK"));
  assert.ok(!client.queries.some(({ sql }) => sql === "COMMIT"));
});

test("Shiprocket cancellation guard uses tracking status instead of a stale mirror", async () => {
  const client = new FakeClient(initialOrder("PLACED"), {
    trackingStatuses: ["DELIVERED"],
  });

  const result = await withFakeClient(client, () =>
    AdminOrder.updateShiprocketCancellation(229),
  );

  assert.equal(result.status, "DELIVERED");
  assert.equal(client.order.status, "PLACED");
  assert.equal(client.trackingRows.length, 1);
});

test("Shiprocket delivery guard uses tracking status instead of a stale mirror", async () => {
  const client = new FakeClient(initialOrder("PLACED"), {
    trackingStatuses: ["CANCELLED"],
  });

  const result = await withFakeClient(client, () =>
    AdminOrder.updateShiprocketDelivered(229),
  );

  assert.equal(result.status, "CANCELLED");
  assert.equal(client.order.status, "PLACED");
  assert.equal(client.trackingRows.length, 1);
});

test("admin non-status update reports status from tracking without writing the mirror", async () => {
  const client = new FakeClient(initialOrder("PLACED"), {
    trackingStatuses: ["DISPATCHED"],
  });

  const result = await withFakeClient(client, () =>
    AdminOrder.updateAdminOrder(229, {
      payment_status: "PAID",
    }),
  );

  assert.equal(result.status, "DISPATCHED");
  assert.equal(client.order.status, "PLACED");
  assert.ok(
    !client.queries.some(({ sql }) =>
      /UPDATE PUBLIC\.ORDERS SET STATUS\b/.test(sql),
    ),
  );
  assert.equal(client.trackingRows.length, 1);
});

test("admin non-status update does not expose a stale status when history is absent", async () => {
  const client = new FakeClient(initialOrder("DISPATCHED"));

  const result = await withFakeClient(client, () =>
    AdminOrder.updateAdminOrder(229, {
      payment_status: "PAID",
    }),
  );

  assert.equal(result.status, null);
  assert.equal(result.current_status, null);
  assert.equal(result.status_history_available, false);
  assert.equal(client.trackingRows.length, 0);
});
