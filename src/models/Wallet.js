const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");
const Membership = require("./Membership");

const CUSTOMER_ROLES = ["CUSTOMER", "USER"];
const BUSINESS_ROLES = ["VENDOR", "RESELLER"];

const normalizeAmount = (value) => {
  const amount = Number(value);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Wallet amount must be a valid positive number");
  }

  return Math.round(amount * 100) / 100;
};

const parseWalletReference = (description) => {
  const marker = String(description || "").match(
    /\[wallet-reference:(\[[^\]]*\])\]/
  );

  if (marker) {
    try {
      const [referenceType, referenceId] = JSON.parse(marker[1]);

      if (typeof referenceType === "string" && referenceId != null) {
        return {
          referenceType,
          referenceId: String(referenceId),
        };
      }
    } catch (error) {
      void logException(error);
      return null;
    }
  }

  const legacyOrderMarker = String(description || "").match(
    /\[ORDER:([^\]]+)\]/
  );

  return legacyOrderMarker
    ? { referenceType: "ORDER", referenceId: legacyOrderMarker[1] }
    : null;
};

const isOrderWalletReference = (referenceType) =>
  referenceType === "ORDER" ||
  referenceType === "ORDER_REFERRAL_REDEMPTION";

const parseReferralAmount = (description) => {
  const marker = String(description || "").match(
    /\[referral-amount:([0-9]+(?:\.[0-9]{1,2})?)\]/
  );

  if (!marker) return null;

  const amount = Number(marker[1]);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
};

// =====================================================
// CUSTOMER WALLET HELPERS
// =====================================================

const ensureCustomerWallet = async (
  client,
  userId,
  benefitType = "MEMBERSHIP"
) => {
  const result = await client.query(
    `
    SELECT *
    FROM fun_mob_wallet_ensure_customer_wallet(
      $1::varchar,
      $2::text[],
      $3::varchar
    )
    `,
    [String(userId).trim(), CUSTOMER_ROLES, benefitType]
  );

  const wallet = result.rows[0];

  if (!wallet) {
    throw new Error(`${benefitType} wallet not found`);
  }

  return wallet;
};

const findCustomerTransaction = async (
  client,
  {
    userId,
    walletId,
    transactionType,
    benefitType,
    referenceMarker,
    legacyReferenceMarker,
  }
) => {
  const result = await client.query(
    `
    SELECT *
    FROM fun_mob_wallet_find_customer_transaction(
      $1::varchar,
      $2::bigint,
      $3::varchar,
      $4::varchar,
      $5::text,
      $6::text
    )
    `,
    [
      userId,
      walletId,
      transactionType,
      benefitType,
      referenceMarker,
      legacyReferenceMarker,
    ]
  );

  return result.rows[0] || null;
};

const applyCustomerWalletTransaction = async (
  client,
  wallet,
  {
    userId,
    amount,
    transactionType,
    description,
    benefitType,
    benefitedBy = null,
    benefitPercentage = 0,
  }
) => {
  const cleanAmount = normalizeAmount(amount);
  const currentBalance = Number(wallet.current_balance);

  if (!Number.isFinite(currentBalance) || currentBalance < 0) {
    throw new Error("Invalid customer wallet balance");
  }

  if (transactionType === "DEBIT" && cleanAmount > currentBalance) {
    throw new Error("Insufficient wallet balance");
  }

  const nextBalance =
    Math.round(
      (
        currentBalance +
        (transactionType === "CREDIT" ? cleanAmount : -cleanAmount)
      ) * 100
    ) / 100;

  const balanceResult = await client.query(
    `
    SELECT *
    FROM fun_mob_wallet_update_customer_balance(
      $1::numeric,
      $2::varchar,
      $3::bigint
    )
    `,
    [nextBalance, userId, wallet.wallet_id]
  );

  if (!balanceResult.rows[0]) {
    throw new Error("Customer wallet update failed");
  }

  const transactionResult = await client.query(
    `
    SELECT *
    FROM fun_mob_wallet_insert_customer_transaction(
      $1::varchar,
      $2::text,
      $3::varchar,
      $4::bigint,
      $5::numeric,
      $6::numeric,
      $7::varchar,
      $8::varchar,
      $9::numeric
    )
    `,
    [
      transactionType,
      description,
      userId,
      wallet.wallet_id,
      transactionType === "DEBIT" ? 0 : benefitPercentage,
      transactionType === "DEBIT" ? 0 : cleanAmount,
      benefitedBy,
      benefitType,
      nextBalance,
    ]
  );

  return {
    wallet: balanceResult.rows[0],
    transaction: transactionResult.rows[0],
  };
};

// =====================================================
// CREATE CUSTOMER WALLET TRANSACTION
// =====================================================

const createCustomerWalletTransaction = async (
  {
    userId,
    amount,
    transactionType,
    referenceType,
    referenceId,
    description,
    benefitType,
    benefitedBy = null,
    benefitPercentage = 0,
  },
  suppliedClient = null
) => {
  const cleanUserId = String(userId || "").trim();
  const cleanReferenceType = String(referenceType || "").trim();
  const cleanReferenceId = String(referenceId || "").trim();
  const cleanDescription = String(description || "").trim();
  const cleanBenefitType = String(benefitType || "").trim();

  if (!cleanUserId) {
    throw new Error("User ID is required");
  }

  if (!cleanReferenceType || !cleanReferenceId) {
    throw new Error("Wallet transaction reference is required");
  }

  if (!cleanDescription || !cleanBenefitType) {
    throw new Error("Wallet transaction description and type are required");
  }

  if (!["CREDIT", "DEBIT"].includes(transactionType)) {
    throw new Error("Invalid wallet transaction type");
  }

  const referenceMarker =
    ` [wallet-reference:${JSON.stringify([
      cleanReferenceType,
      cleanReferenceId,
    ])}]`;

  const legacyReferenceMarker =
    cleanReferenceType.includes(":") || cleanReferenceId.includes(":")
      ? null
      : ` [${cleanReferenceType}:${cleanReferenceId}]`;

  const transactionDescription =
    `${cleanDescription}${referenceMarker}`;

  const ownsClient = !suppliedClient;
  const client = suppliedClient || await pool.connect();

  try {
    if (ownsClient) {
      await client.query("BEGIN");
    }

    const idempotencyKey = JSON.stringify([
      cleanUserId,
      transactionType,
      cleanBenefitType,
      cleanReferenceType,
      cleanReferenceId,
    ]);

    await client.query(
      `
      SELECT fun_mob_wallet_advisory_lock($1::text)
      `,
      [`CUSTOMER_WALLET_TRANSACTION:${idempotencyKey}`]
    );

    const walletBenefitType =
      cleanBenefitType === "CUSTOMER_REFERRAL"
        ? "CUSTOMER_REFERRAL"
        : "MEMBERSHIP";

    const wallet = await ensureCustomerWallet(
      client,
      cleanUserId,
      walletBenefitType
    );

    const existingTransaction = await findCustomerTransaction(client, {
      userId: cleanUserId,
      walletId: wallet.wallet_id,
      transactionType,
      benefitType: cleanBenefitType,
      referenceMarker,
      legacyReferenceMarker,
    });

    if (existingTransaction) {
      if (ownsClient) {
        await client.query("COMMIT");
      }

      return {
        wallet,
        transaction: existingTransaction,
        duplicate: true,
      };
    }

    const result = await applyCustomerWalletTransaction(client, wallet, {
      userId: cleanUserId,
      amount,
      transactionType,
      description: transactionDescription,
      benefitType: cleanBenefitType,
      benefitedBy,
      benefitPercentage,
    });

    if (ownsClient) {
      await client.query("COMMIT");
    }

    return {
      ...result,
      duplicate: false,
    };
  } catch (error) {
    void logException(error);

    if (ownsClient) {
      await client.query("ROLLBACK");
    }

    throw error;
  } finally {
    if (ownsClient) {
      client.release();
    }
  }
};

// =====================================================
// WALLET MODEL
// =====================================================

const Wallet = {
  // ---------------------------------------------------
  // GET WALLET BY USER ID
  // ---------------------------------------------------

  async getByUserId(userId) {
    const walletUserId = String(userId || "").trim();

    if (!walletUserId) {
      return null;
    }

    const userResult = await pool.query(
      `
      SELECT *
      FROM fun_mob_wallet_get_user_role($1::varchar)
      `,
      [walletUserId]
    );

    const user = userResult.rows[0];

    if (!user) {
      return null;
    }

    if (CUSTOMER_ROLES.includes(user.role_name)) {
      const client = await pool.connect();

      try {
        await client.query("BEGIN");

        const wallet = await ensureCustomerWallet(
          client,
          walletUserId,
          "MEMBERSHIP"
        );

        await client.query("COMMIT");

        return {
          id: wallet.wallet_id,
          user_id: wallet.user_id,
          wallet_type: user.role_name,
          balance: wallet.current_balance,
          wallet_amount: wallet.wallet_amount,
          prev_balance: wallet.prev_balance,
          current_balance: wallet.current_balance,
          created_at: wallet.created_at,
          updated_at: wallet.updated_at,
        };
      } catch (error) {
        void logException(error);
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    if (!BUSINESS_ROLES.includes(user.role_name)) {
      return null;
    }

    const result = await pool.query(
      `
      SELECT *
      FROM fun_mob_wallet_get_vendor_reseller(
        $1::varchar,
        $2::varchar
      )
      `,
      [walletUserId, user.role_name]
    );

    return result.rows[0] || null;
  },

  // ---------------------------------------------------
  // GET CUSTOMER REFERRAL WALLET
  // ---------------------------------------------------

  async getCustomerReferralWallet(userId) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const wallet = await ensureCustomerWallet(
        client,
        String(userId || "").trim(),
        "CUSTOMER_REFERRAL"
      );

      await client.query("COMMIT");

      return {
        id: wallet.wallet_id,
        user_id: wallet.user_id,
        wallet_type: "CUSTOMER_REFERRAL",
        balance: wallet.current_balance,
        wallet_amount: wallet.wallet_amount,
        prev_balance: wallet.prev_balance,
        current_balance: wallet.current_balance,
        created_at: wallet.created_at,
        updated_at: wallet.updated_at,
      };
    } catch (error) {
      void logException(error);
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },

  // ---------------------------------------------------
  // GET CUSTOMER REFERRAL TRANSACTIONS
  // ---------------------------------------------------

  async getCustomerReferralTransactions(userId) {
    const cleanUserId = String(userId || "").trim();

    if (!cleanUserId) {
      throw new Error("User ID is required");
    }

    const result = await pool.query(
      `
      SELECT *
      FROM fun_mob_wallet_get_referral_transactions($1::varchar)
      `,
      [cleanUserId]
    );

    const transactions = result.rows.map((transaction) => {
      const reference = parseWalletReference(transaction.description);

      return {
        ...transaction,
        reference_type: reference?.referenceType || null,
        reference_id: reference?.referenceId || null,
        order_id:
          transaction.transaction_type === "DEBIT" &&
          reference &&
          isOrderWalletReference(reference.referenceType)
            ? reference.referenceId
            : null,
        transaction_id: transaction.id,
        amount:
          transaction.transaction_type === "DEBIT"
            ? parseReferralAmount(transaction.description) ??
              Number(transaction.benefit_amount || 0)
            : transaction.benefit_amount,
        transaction_date: transaction.created_at,
        wallet_type: transaction.benefit_type,
      };
    });

    const referencedOrderIds = [
      ...new Set(
        transactions
          .filter((transaction) => transaction.order_id)
          .map((transaction) => transaction.order_id)
      ),
    ];

    if (referencedOrderIds.length === 0) {
      return transactions.map((transaction) => ({
        ...transaction,
        order_id: null,
      }));
    }

    const ordersResult = await pool.query(
      `
      SELECT *
      FROM fun_mob_wallet_get_valid_referral_orders(
        $1::varchar,
        $2::text[]
      )
      `,
      [cleanUserId, referencedOrderIds]
    );

    const validOrderIds = new Set(
      ordersResult.rows.map((order) => order.order_id)
    );

    return transactions.map((transaction) => ({
      ...transaction,
      order_id:
        transaction.order_id && validOrderIds.has(transaction.order_id)
          ? transaction.order_id
          : null,
    }));
  },

  // ---------------------------------------------------
  // GET CUSTOMER REFERRAL ORDER PAYMENT BREAKDOWN
  // ---------------------------------------------------

  async getCustomerReferralOrderPaymentBreakdown(userId, orderId) {
    const cleanUserId = String(userId || "").trim();
    const cleanOrderId = String(orderId || "").trim();

    if (!cleanUserId || !cleanOrderId) {
      throw new Error("User ID and order ID are required");
    }

    const orderResult = await pool.query(
      `
      SELECT *
      FROM fun_mob_wallet_get_referral_order(
        $1::varchar,
        $2::varchar
      )
      `,
      [cleanOrderId, cleanUserId]
    );

    const order = orderResult.rows[0];

    if (!order) {
      return null;
    }

    const paymentsResult = await pool.query(
      `
      SELECT
        id,
        payment_gateway,
        method,
        payment_type,
        payable_amount,
        created_at
      FROM fun_mob_wallet_get_paid_order_payments(
        $1::varchar,
        $2::varchar
      )
      `,
      [order.order_id, cleanUserId]
    );

    const referralTransactions =
      await Wallet.getCustomerReferralTransactions(cleanUserId);

    const transactionsByReference = new Map();

    for (const transaction of referralTransactions) {
      if (
        transaction.transaction_type !== "DEBIT" ||
        transaction.status !== "COMPLETED" ||
        Number(transaction.is_active ?? 1) !== 1 ||
        transaction.order_id !== order.order_id
      ) {
        continue;
      }

      const key =
        `${transaction.reference_type}:${transaction.reference_id}`;

      if (!transactionsByReference.has(key)) {
        transactionsByReference.set(key, transaction);
      }
    }

    const referralWalletTransactions = [
      ...transactionsByReference.values(),
    ];

    const referralWalletAmountCents =
      referralWalletTransactions.reduce(
        (total, transaction) =>
          total + Math.round(Number(transaction.amount || 0) * 100),
        0
      );

    const otherPayments = paymentsResult.rows.map((payment) => ({
      payment_id: payment.id,
      payment_gateway: payment.payment_gateway,
      method: payment.method,
      payment_type: payment.payment_type,
      amount: Number(payment.payable_amount || 0),
      transaction_date: payment.created_at,
    }));

    const otherPaymentTotalCents = otherPayments.reduce(
      (total, payment) =>
        total + Math.round(payment.amount * 100),
      0
    );

    const orderTotalCents =
      Math.round(Number(order.payable_amount || 0) * 100) +
      Math.round(Number(order.referral_bonus || 0) * 100);

    const totalAmountPaidCents =
      referralWalletAmountCents + otherPaymentTotalCents;

    return {
      order_id: order.order_id,
      payment_status: order.payment_status,
      order_total: orderTotalCents / 100,
      referral_wallet_amount_paid:
        referralWalletAmountCents / 100,
      other_payments: otherPayments,
      other_payment_amount: otherPaymentTotalCents / 100,
      total_amount_paid: totalAmountPaidCents / 100,
      remaining_balance:
        Math.max(0, orderTotalCents - totalAmountPaidCents) / 100,
    };
  },

  // ---------------------------------------------------
  // GET CUSTOMER TRANSACTIONS
  // ---------------------------------------------------

  async getCustomerTransactions(userId, benefitType = null) {
    const result = await pool.query(
      `
      SELECT *
      FROM fun_mob_wallet_get_customer_transactions(
        $1::varchar,
        $2::text
      )
      `,
      [userId, benefitType]
    );

    return result.rows;
  },

  // ---------------------------------------------------
  // CREDIT CUSTOMER WALLET
  // ---------------------------------------------------

  async creditCustomerWallet(details) {
    return createCustomerWalletTransaction({
      ...details,
      transactionType: "CREDIT",
    });
  },

  // ---------------------------------------------------
  // CREDIT CUSTOMER WALLET WITH EXISTING CLIENT
  // ---------------------------------------------------

  async creditCustomerWalletWithClient(client, details) {
    if (!client) {
      throw new Error("Database transaction client is required");
    }

    const {
      userId,
      amount,
      referenceType,
      referenceId,
      description,
      benefitType,
      benefitedBy = null,
      benefitPercentage = 0,
    } = details;

    const cleanUserId = String(userId || "").trim();
    const cleanReferenceType = String(referenceType || "").trim();
    const cleanReferenceId = String(referenceId || "").trim();
    const cleanBenefitType = String(benefitType || "").trim();

    if (!cleanUserId || !cleanReferenceType || !cleanReferenceId) {
      throw new Error("Wallet transaction reference is required");
    }

    const referenceMarker =
      ` [wallet-reference:${JSON.stringify([
        cleanReferenceType,
        cleanReferenceId,
      ])}]`;

    const legacyReferenceMarker =
      cleanReferenceType.includes(":") ||
      cleanReferenceId.includes(":")
        ? null
        : ` [${cleanReferenceType}:${cleanReferenceId}]`;

    const idempotencyKey = JSON.stringify([
      cleanUserId,
      "CREDIT",
      cleanBenefitType,
      cleanReferenceType,
      cleanReferenceId,
    ]);

    await client.query(
      `
      SELECT fun_mob_wallet_advisory_lock($1::text)
      `,
      [`CUSTOMER_WALLET_TRANSACTION:${idempotencyKey}`]
    );

    const walletBenefitType =
      cleanBenefitType === "CUSTOMER_REFERRAL"
        ? "CUSTOMER_REFERRAL"
        : "MEMBERSHIP";

    const wallet = await ensureCustomerWallet(
      client,
      cleanUserId,
      walletBenefitType
    );

    const existingTransaction = await findCustomerTransaction(client, {
      userId: cleanUserId,
      walletId: wallet.wallet_id,
      transactionType: "CREDIT",
      benefitType: cleanBenefitType,
      referenceMarker,
      legacyReferenceMarker,
    });

    if (existingTransaction) {
      return {
        wallet,
        transaction: existingTransaction,
        duplicate: true,
      };
    }

    const result = await applyCustomerWalletTransaction(client, wallet, {
      userId: cleanUserId,
      amount,
      transactionType: "CREDIT",
      description:
        `${String(description || "").trim()}${referenceMarker}`,
      benefitType: cleanBenefitType,
      benefitedBy,
      benefitPercentage,
    });

    return {
      ...result,
      duplicate: false,
    };
  },

  // ---------------------------------------------------
  // DEBIT CUSTOMER WALLET
  // ---------------------------------------------------

  async debitCustomerWallet(details) {
    return createCustomerWalletTransaction({
      ...details,
      transactionType: "DEBIT",
    });
  },

  // ---------------------------------------------------
  // DEBIT CUSTOMER REFERRAL WALLET WITH EXISTING CLIENT
  // ---------------------------------------------------

  async debitCustomerReferralWalletWithClient(
    client,
    {
      userId,
      amount,
      referenceType,
      referenceId,
      description,
    }
  ) {
    const cleanUserId = String(userId || "").trim();
    const cleanReferenceType = String(referenceType || "").trim();
    const cleanReferenceId = String(referenceId || "").trim();

    if (!cleanUserId) {
      throw new Error("User ID is required");
    }

    if (!cleanReferenceType || !cleanReferenceId) {
      throw new Error("Referral wallet transaction reference is required");
    }

    const cleanAmount = normalizeAmount(amount);

    const referenceMarker =
      ` [wallet-reference:${JSON.stringify([
        cleanReferenceType,
        cleanReferenceId,
      ])}]`;

    const amountMarker =
      ` [referral-amount:${cleanAmount.toFixed(2)}]`;

    const transactionDescription =
      `${String(description || "Referral wallet redemption").trim()}` +
      `${amountMarker}${referenceMarker}`;

    const wallet = await ensureCustomerWallet(
      client,
      cleanUserId,
      "CUSTOMER_REFERRAL"
    );

    const existingTransaction = await findCustomerTransaction(client, {
      userId: cleanUserId,
      walletId: wallet.wallet_id,
      transactionType: "DEBIT",
      benefitType: "CUSTOMER_REFERRAL",
      referenceMarker,
      legacyReferenceMarker: null,
    });

    if (existingTransaction) {
      const existingAmountMatch =
        existingTransaction.description?.match(
          /\[referral-amount:([0-9]+(?:\.[0-9]{1,2})?)\]/
        );

      const existingAmount = existingAmountMatch
        ? Number(existingAmountMatch[1])
        : null;

      if (
        existingAmount === null ||
        existingAmount !== cleanAmount
      ) {
        throw new Error(
          "Referral wallet redemption amount mismatch"
        );
      }

      return {
        wallet,
        transaction: existingTransaction,
        duplicate: true,
      };
    }

    const result = await applyCustomerWalletTransaction(
      client,
      wallet,
      {
        userId: cleanUserId,
        amount: cleanAmount,
        transactionType: "DEBIT",
        description: transactionDescription,
        benefitType: "CUSTOMER_REFERRAL",
      }
    );

    return {
      ...result,
      duplicate: false,
    };
  },

  // ---------------------------------------------------
  // PAY ORDER WITH CUSTOMER WALLET
  // ---------------------------------------------------

  async payOrderWithCustomerWallet(userId, orderIdentifier) {
    const cleanUserId = String(userId || "").trim();
    const cleanOrderIdentifier = String(orderIdentifier || "").trim();

    if (!cleanUserId || !cleanOrderIdentifier) {
      throw new Error("User ID and order ID are required");
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const orderResult = await client.query(
        `
        SELECT *
        FROM fun_mob_wallet_lock_customer_order(
          $1::varchar,
          $2::varchar,
          $3::text[]
        )
        `,
        [
          cleanOrderIdentifier,
          cleanUserId,
          CUSTOMER_ROLES,
        ]
      );

      const order = orderResult.rows[0];

      if (!order) {
        throw new Error("Customer order not found");
      }

      const amount = normalizeAmount(order.payable_amount);

      const orderDescription =
        `Wallet payment for order ${order.order_id} ` +
        `[wallet-amount:${amount.toFixed(2)}]`;

      const orderReferenceMarker =
        ` [wallet-reference:${JSON.stringify([
          "ORDER",
          order.order_id,
        ])}]`;

      const legacyOrderReferenceMarker =
        String(order.order_id).includes(":")
          ? null
          : ` [ORDER:${order.order_id}]`;

      const transactionDescription =
        `${orderDescription}${orderReferenceMarker}`;

      const wallet = await ensureCustomerWallet(
        client,
        cleanUserId,
        "MEMBERSHIP"
      );

      const existingTransaction = await findCustomerTransaction(
        client,
        {
          userId: cleanUserId,
          walletId: wallet.wallet_id,
          transactionType: "DEBIT",
          benefitType: "ORDER_PAYMENT",
          referenceMarker: orderReferenceMarker,
          legacyReferenceMarker: legacyOrderReferenceMarker,
        }
      );

      if (String(order.payment_status || "").toUpperCase() === "PAID") {
        if (!existingTransaction) {
          throw new Error("Order has already been paid");
        }

        const paymentResult = await client.query(
          `
          SELECT *
          FROM fun_mob_wallet_get_existing_order_payment(
            $1::varchar
          )
          `,
          [order.order_id]
        );

        const walletPayment = paymentResult.rows[0];
        const orderPayableAmount = Number(order.payable_amount);

        if (
          !walletPayment ||
          !existingTransaction.description ||
          Number(
            existingTransaction.description.match(
              /\[wallet-amount:([0-9]+(?:\.[0-9]{1,2})?)\]/
            )?.[1]
          ) !== amount ||
          !Number.isFinite(orderPayableAmount) ||
          Number(walletPayment.payable_amount) !== orderPayableAmount ||
          Number(walletPayment.actual_amount) !==
            Number(order.actual_amount) ||
          Number(walletPayment.membership_id || 0) !==
            Number(order.membership_id || 0)
        ) {
          throw new Error("Order has already been paid");
        }

        await client.query("COMMIT");

        return {
          order,
          wallet,
          transaction: existingTransaction,
          payment: walletPayment,
          duplicate: true,
        };
      }

      const membershipId =
        order.membership_id == null
          ? null
          : Number(order.membership_id);

      if (
        membershipId === null &&
        (
          Number(order.membership_discount || 0) > 0 ||
          Number(order.wallet_claim || 0) > 0
        )
      ) {
        throw new Error(
          "Membership-benefit order is missing its persisted membership association"
        );
      }

      if (existingTransaction) {
        throw new Error("Order has already been paid");
      }

      const paidPaymentResult = await client.query(
        `
        SELECT *
        FROM fun_mob_wallet_lock_paid_order_payment(
          $1::varchar
        )
        `,
        [order.order_id]
      );

      if (paidPaymentResult.rows[0]) {
        throw new Error("Order has already been paid");
      }

      const result = await applyCustomerWalletTransaction(
        client,
        wallet,
        {
          userId: cleanUserId,
          amount,
          transactionType: "DEBIT",
          description: transactionDescription,
          benefitType: "ORDER_PAYMENT",
        }
      );

      const paymentResult = await client.query(
        `
        SELECT *
        FROM fun_mob_wallet_insert_order_payment(
          $1::varchar,
          $2::numeric,
          $3::numeric,
          $4::integer,
          $5::varchar
        )
        `,
        [
          order.order_id,
          order.actual_amount,
          amount,
          membershipId,
          cleanUserId,
        ]
      );

      const updatedOrderResult = await client.query(
        `
        SELECT *
        FROM fun_mob_wallet_mark_order_paid(
          $1::varchar,
          $2::integer,
          $3::integer
        )
        `,
        [
          cleanUserId,
          order.id,
          membershipId,
        ]
      );

      if (!updatedOrderResult.rows[0]) {
        throw new Error("Order payment status could not be updated");
      }

      if (membershipId !== null) {
        const litresUsed = await Membership.calculateOrderLitres(
          order.item_id,
          order.quantity,
          client
        );

        await Membership.updateMembershipUsage({
          userId: cleanUserId,
          membershipId,
          litresUsed,
          walletUsed: Number(order.wallet_claim || 0),
          orderId: order.order_id,
          client,
        });
      }

      await client.query("COMMIT");

      return {
        order: updatedOrderResult.rows[0],
        wallet: result.wallet,
        transaction: result.transaction,
        payment: paymentResult.rows[0],
        duplicate: false,
      };
    } catch (error) {
      void logException(error);
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },

  // ---------------------------------------------------
  // CREATE REDEEM REQUEST
  // ---------------------------------------------------

  async createRedeemRequest(userId, requestedAmount) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const walletUserId = String(userId || "").trim();

      if (!walletUserId) {
        throw new Error("User ID is required");
      }

      const redeemAmount = Number(requestedAmount);

      if (!Number.isFinite(redeemAmount)) {
        throw new Error("Redeem amount must be a valid number");
      }

      if (redeemAmount < 1000) {
        throw new Error("Minimum redeem amount is ₹1,000");
      }

      const normalizedRedeemAmount =
        Math.round(redeemAmount * 100) / 100;

      const walletResult = await client.query(
        `
        SELECT *
        FROM fun_mob_wallet_lock_redeem_wallet(
          $1::varchar
        )
        `,
        [walletUserId]
      );

      const wallet = walletResult.rows[0];

      if (!wallet) {
        throw new Error("Wallet not found");
      }

      if (!BUSINESS_ROLES.includes(wallet.wallet_type)) {
        throw new Error(
          "Redeem is available only for Vendor or Reseller wallets"
        );
      }

      const walletAmount =
        Math.round(Number(wallet.balance) * 100) / 100;

      if (!Number.isFinite(walletAmount) || walletAmount < 1000) {
        throw new Error(
          "Minimum wallet balance of ₹1,000 is required for redemption"
        );
      }

      if (normalizedRedeemAmount > walletAmount) {
        throw new Error(
          `Redeem amount cannot exceed your wallet balance of ₹${walletAmount.toFixed(2)}`
        );
      }

      const redeemResult = await client.query(
        `
        SELECT *
        FROM fun_mob_wallet_insert_redeem(
          $1::varchar,
          $2::varchar,
          $3::numeric
        )
        `,
        [
          wallet.user_id,
          wallet.wallet_type,
          normalizedRedeemAmount,
        ]
      );

      const redeem = redeemResult.rows[0];

      const newBalance =
        Math.round(
          (walletAmount - normalizedRedeemAmount) * 100
        ) / 100;

      const balanceResult = await client.query(
        `
        SELECT *
        FROM fun_mob_wallet_update_redeem_balance(
          $1::numeric,
          $2::varchar,
          $3::bigint
        )
        `,
        [
          newBalance,
          wallet.user_id,
          wallet.id,
        ]
      );

      if (!balanceResult.rows[0]) {
        throw new Error("Wallet balance update failed");
      }

      await client.query(
        `
        SELECT fun_mob_wallet_insert_redeem_transaction(
          $1::text,
          $2::varchar,
          $3::bigint,
          $4::numeric,
          $5::numeric
        )
        `,
        [
          `Wallet redemption request [redeem_id=${redeem.id}]`,
          wallet.user_id,
          wallet.id,
          normalizedRedeemAmount,
          newBalance,
        ]
      );

      await client.query("COMMIT");

      return {
        redeem,
        walletBalance: newBalance,
      };
    } catch (error) {
      void logException(error);
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },

  // ---------------------------------------------------
  // UPDATE REDEEM STATUS
  // ---------------------------------------------------

  async updateRedeemStatus(redeemId, redeemStatus) {
    const cleanStatus = String(redeemStatus || "")
      .trim()
      .toUpperCase();

    if (!["IN_PROGRESS", "COMPLETED", "REJECTED"].includes(cleanStatus)) {
      throw new Error("Invalid redeem status");
    }

    const result = await pool.query(
      `
      SELECT *
      FROM fun_mob_wallet_update_redeem_status(
        $1::bigint,
        $2::varchar
      )
      `,
      [redeemId, cleanStatus]
    );

    if (!result.rows[0]) {
      throw new Error("Redeem request not found");
    }

    return result.rows[0];
  },

  // ---------------------------------------------------
  // GET LATEST REDEEM
  // ---------------------------------------------------

  async getLatestRedeem(userId) {
    const walletUserId = String(userId || "").trim();

    const result = await pool.query(
      `
      SELECT *
      FROM fun_mob_wallet_get_latest_redeem(
        $1::varchar,
        $2::text[]
      )
      `,
      [walletUserId, BUSINESS_ROLES]
    );

    return result.rows[0] || null;
  },

  // ---------------------------------------------------
  // GET REDEEM TRANSACTIONS
  // ---------------------------------------------------

  async getRedeemTransactions(userId) {
    const walletUserId = String(userId || "").trim();

    const result = await pool.query(
      `
      SELECT *
      FROM fun_mob_wallet_get_redeem_transactions(
        $1::varchar,
        $2::text[]
      )
      `,
      [walletUserId, BUSINESS_ROLES]
    );

    return result.rows;
  },
};

module.exports = Wallet;