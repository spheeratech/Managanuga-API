const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const pool = require("../db");
const AdminUser = require("../src/models/AdminUser");
const AdminOrder = require("../src/models/AdminOrder");
const adminUserController = require("../src/controllers/adminUserController");
const adminOrderController = require("../src/controllers/adminOrderController");
const adminUserRoutes = require("../src/routes/adminUserRoutes");
const adminOrderRoutes = require("../src/routes/adminOrderRoutes");

const withPoolQuery = async (query, callback) => {
  const originalQuery = pool.query;
  pool.query = query;
  try {
    return await callback();
  } finally {
    pool.query = originalQuery;
  }
};

const response = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test("admin customers query filters active CUSTOMER and USER roles", async () => {
  let captured;
  const customers = [{ user_id: "MGU26092205", role_name: "USER" }];

  await withPoolQuery(async (sql, values) => {
    captured = { sql: sql.replace(/\s+/g, " ").trim(), values };
    return { rows: customers };
  }, async () => {
    assert.deepEqual(await AdminUser.getAdminCustomers(), customers);
  });

  assert.deepEqual(captured.values, [["CUSTOMER", "USER"]]);
  assert.match(captured.sql, /ul\.is_active = 1/);
  assert.match(captured.sql, /ur\.is_active = 1/);
  assert.match(captured.sql, /UPPER\(TRIM\(ur\.role_name\)\) = ANY\(\$1::text\[\]\)/);
  assert.match(captured.sql, /LEFT JOIN LATERAL/);
  assert.match(captured.sql, /ORDER BY id DESC LIMIT 1/);
});

test("admin orders query uses verified customer, address, product and tracking relations", async () => {
  let captured;
  await withPoolQuery(async (sql, values) => {
    captured = { sql: sql.replace(/\s+/g, " ").trim(), values };
    return { rows: [] };
  }, async () => {
    await AdminOrder.getAdminOrders();
  });

  assert.equal(captured.values, undefined);
  assert.match(captured.sql, /FROM public\.orders o/);
  assert.match(captured.sql, /ul\.user_id = o\.user_id/);
  assert.match(captured.sql, /delivery_address\.id = o\.address_id AND delivery_address\.user_id = o\.user_id/);
  assert.match(captured.sql, /WHERE ot\.order_id = o\.order_id ORDER BY ot\.created_at DESC, ot\.id DESC LIMIT 1/);
  assert.match(captured.sql, /fun_util_get_order_items\(o\.id::text\)/);
  assert.match(captured.sql, /COALESCE\(o\.payable_amount, o\.actual_amount, 0\) AS total_amount/);
  assert.doesNotMatch(captured.sql, /o\.entity_type|o\.entity_id/);
  assert.doesNotMatch(captured.sql, /o\.status/);
});

test("admin endpoint controllers return the agreed response shapes", async () => {
  const originalGetCustomers = AdminUser.getAdminCustomers;
  const originalGetOrders = AdminOrder.getAdminOrders;
  AdminUser.getAdminCustomers = async () => [
    {
      user_id: "MGU26092205",
      name: "Customer Name",
      mobile_no: "9876543210",
      status: "ACTIVE",
      role_name: "USER",
    },
  ];
  AdminOrder.getAdminOrders = async () => [
    {
      order_id: "MGO26120701",
      mobile_no: "9876543210",
      city: "Hyderabad",
      status: "PLACED",
      products: [
        {
          product_name: "Product Name",
          quantity: 2,
          price: "150",
          total_price: "300",
        },
      ],
      total_amount: "300",
    },
  ];

  try {
    const customerResponse = response();
    await adminUserController.getAdminCustomers(
      { authenticatedUser: { id: "MGUADMIN01" } },
      customerResponse,
    );
    assert.deepEqual(customerResponse.body, {
      success: true,
      data: [
        {
          user_id: "MGU26092205",
          name: "Customer Name",
          mobile_no: "9876543210",
          status: "ACTIVE",
          role_name: "USER",
        },
      ],
    });

    const ordersResponse = response();
    await adminOrderController.getAdminOrders(
      { authenticatedUser: { id: "MGUADMIN01" } },
      ordersResponse,
    );
    assert.deepEqual(ordersResponse.body, {
      success: true,
      data: [
        {
          order_id: "MGO26120701",
          mobile_no: "9876543210",
          city: "Hyderabad",
          status: "PLACED",
          products: [
            {
              product_name: "Product Name",
              quantity: 2,
              price: 150,
              total_price: 300,
            },
          ],
          total_amount: 300,
        },
      ],
    });
  } finally {
    AdminUser.getAdminCustomers = originalGetCustomers;
    AdminOrder.getAdminOrders = originalGetOrders;
  }
});

test("admin endpoint authorization rejects non-admin roles", async () => {
  const originalVerify = jwt.verify;
  const originalJwtSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "test-secret";
  jwt.verify = () => ({ id: "MGUUSER01" });
  const protectedRoutes = [
    {
      router: adminUserRoutes,
      path: "/customers",
      allowedRoles: ["SUPER_ADMIN", "ADMIN"],
    },
    {
      router: adminOrderRoutes,
      path: "/",
      allowedRoles: ["SUPER_ADMIN", "ADMIN"],
    },
  ];

  try {
    for (const route of protectedRoutes) {
      const layer = route.router.stack.find(
        (entry) => entry.route?.path === route.path,
      );
      assert.ok(layer, `route ${route.path} is registered`);
      assert.ok(Object.keys(layer.route.methods).includes("get"));

      const authorize = layer.route.stack[0].handle;
      for (const role_name of ["CUSTOMER", "VENDOR"]) {
        const res = response();
        let nextCalled = false;
        await withPoolQuery(
          async (_sql, values) => {
            assert.deepEqual(values, ["MGUUSER01", route.allowedRoles]);
            return {
              rows: route.allowedRoles.includes(role_name)
                ? [{ role_name }]
                : [],
            };
          },
          async () => {
            await authorize(
              {
                get: () => "Bearer test-token",
                query: {},
                body: {},
              },
              res,
              () => {
                nextCalled = true;
              },
            );
          },
        );
        assert.equal(res.statusCode, 403);
        assert.equal(res.body.success, false);
        assert.equal(nextCalled, false);
      }
    }
  } finally {
    jwt.verify = originalVerify;
    if (originalJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = originalJwtSecret;
    }
  }
});
