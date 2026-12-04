const { logException } = require("../utils/exceptionLogger.js");
const pool = require("../../db");

// 1. STATES - Dynamic from StateList
const getStates = async () => {
  try {
    const result = await pool.query(
      `SELECT * FROM public.fun_web_get_states()`,
    );

    return result.rows;
  } catch (err) {
    void logException(err);
    console.error("Model getStates error:", err.message);
    return [];
  }
};

// 2. DISTRICTS - Dynamic from lkp_districts
const getDistrictsByState = async (stateId) => {
  try {
    const term = String(stateId ?? "").trim();

    console.log("DISTRICT API - Received stateId:", term);

    if (!term) return [];

    const result = await pool.query(
      `SELECT * FROM public.fun_web_get_districts_by_state($1)`,
      [term],
    );

    console.log("DISTRICT API - Returned:", result.rows.length);
    console.log("DISTRICT API - Sample:", result.rows.slice(0, 5));

    return result.rows;
  } catch (error) {
    void logException(error);
    console.error("getDistrictsByState error:", error.message);
    throw error;
  }
};

// 3. CITIES
const getCitiesByDistrict = async (stateId, distId) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_web_get_cities_by_district($1, $2)`,
    [stateId, distId],
  );

  return result.rows;
};

// 4. PINCODES - Dynamic from lkp_area_pincode

const getPincodesByCity = async (stateId, distId, cityId) => {
  try {
    const stateTerm = String(stateId ?? "").trim();
    const districtTerm = String(distId ?? "").trim();
    const cityTerm = String(cityId ?? "").trim();

    console.log("GET PINCODES - State ID:", stateTerm);
    console.log("GET PINCODES - District ID:", districtTerm);
    console.log("GET PINCODES - City ID:", cityTerm);

    if (!stateTerm || !districtTerm || !cityTerm) {
      return [];
    }

    const result = await pool.query(
      `SELECT * FROM public.fun_web_get_pincodes_by_city($1, $2, $3)`,
      [stateTerm, districtTerm, cityTerm],
    );

    console.log("GET PINCODES - Returned:", result.rows.length);
    console.log("GET PINCODES - Sample:", result.rows.slice(0, 5));

    return result.rows;
  } catch (error) {
    void logException(error);
    console.error("Model getPincodesByCity error:", error.message);
    throw error;
  }
};

// 5. CREATE AREA - Insert into lkp_area_pincode
const createArea = async (areaData) => {
  const { area_name, pincode, city_id, district_id, state_id, created_by } =
    areaData;

  try {
    const result = await pool.query(
      `SELECT * FROM public.fun_web_create_area($1, $2, $3, $4, $5, $6)`,
      [
        area_name,
        Number(pincode),
        city_id,
        district_id,
        state_id,
        created_by || null,
      ],
    );

    return result.rows[0];
  } catch (dbError) {
    if (dbError.code === "MG001") {
      const error = new Error(
        `Pincode ${pincode} already exists in the database.`,
      );

      error.code = "PINCODE_EXISTS";
      error.existingArea = JSON.parse(dbError.detail);

      throw error;
    }

    throw dbError;
  }
};

// 6. GET HUBS
const getHubs = async () => {
  try {
    const result = await pool.query(`SELECT * FROM public.fun_web_get_hubs()`);

    return result.rows;
  } catch (error) {
    void logException(error);
    console.error("Model getHubs error:", error.message);
    throw error;
  }
};

// 7. GET HUB BY ID
const getHubById = async (hubId) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_web_get_hub_by_id($1)`,
    [hubId],
  );

  return result.rows[0] || null;
};

// 8. GENERATE HUB ID
const generateHubId = async (client) => {
  const result = await client.query(
    `SELECT public.fun_web_generate_hub_id() AS hubid`,
  );

  return result.rows[0].hubid;
};

// 9. CREATE HUB
const createHub = async (hubData) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const { hubName: requestedHubName, pincodes, isActive = 1 } = hubData;

    const activeValue =
      isActive === true || isActive === "true"
        ? 1
        : isActive === false || isActive === "false"
          ? 0
          : Number(isActive);

    if (!pincodes || !Array.isArray(pincodes) || pincodes.length === 0) {
      throw new Error("At least one pincode must be selected");
    }

    const areaName = String(
      pincodes[0].area_name || pincodes[0].name || pincodes[0].areaName || "",
    ).trim();

    const hubName = areaName;

    if (!hubName) {
      throw new Error(
        "Primary pincode area name is missing. Please select a valid pincode.",
      );
    }

    // const areaName = String(pincodes[0].name ?? "").trim();
    // const hubName = areaName || String(requestedHubName ?? "").trim();

    if (!hubName) {
      throw new Error("Hub name or pincode area name is required");
    }

    const primaryPincode = String(pincodes[0].pincode ?? "").trim();

    if (!primaryPincode) {
      throw new Error("Selected pincode is required");
    }

    const nonPrimaryPincodes = pincodes.slice(1);

    const routes = nonPrimaryPincodes.map((routeItem, i) => {
      const routeName =
        routeItem.area_name ||
        routeItem.name ||
        routeItem.areaName ||
        routeItem.city_name ||
        `${hubName} Route ${i + 1}`;

      const routePincode = String(routeItem.pincode).trim();

      return {
        route_name: routeName,
        route_pincode: routePincode,
      };
    });

    const hubResult = await client.query(
      `SELECT * FROM public.fun_web_create_hub($1, $2, $3, $4)`,
      [hubName.trim(), primaryPincode, activeValue, JSON.stringify(routes)],
    );

    await client.query("COMMIT");

    console.log(
      "SUCCESSFULLY COMMITTED HUB TO DATABASE:",
      hubResult.rows[0].id,
    );

    return hubResult.rows[0];
  } catch (error) {
    void logException(error);

    await client.query("ROLLBACK");

    console.error("CREATE HUB TRANSACTION FAILED:", error.message);

    throw error;
  } finally {
    client.release();
  }
};

// 10. UPDATE HUB
const updateHub = async (hubId, hubData) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const { hubName: requestedHubName, pincodes, isActive = 1 } = hubData;

    const activeValue =
      isActive === true || isActive === "true"
        ? 1
        : isActive === false || isActive === "false"
          ? 0
          : Number(isActive);

    if (!pincodes || !Array.isArray(pincodes) || pincodes.length === 0) {
      throw new Error("At least one pincode must be selected");
    }

    // const areaName = String(pincodes[0].name ?? "").trim();
    // const hubName = areaName || String(requestedHubName ?? "").trim();

    const areaName = String(
      pincodes[0].area_name || pincodes[0].name || pincodes[0].areaName || "",
    ).trim();

    const hubName = areaName;

    if (!hubName) {
      throw new Error(
        "Primary pincode area name is missing. Please select a valid pincode.",
      );
    }

    if (!hubName) {
      throw new Error("Hub name or pincode area name is required");
    }

    const primaryPincode = String(pincodes[0].pincode ?? "").trim();

    if (!primaryPincode) {
      throw new Error("Selected pincode is required");
    }

    const nonPrimaryPincodes = pincodes.slice(1);

    const routes = nonPrimaryPincodes.map((routeItem, i) => {
      const routeName =
        routeItem.area_name ||
        routeItem.name ||
        routeItem.areaName ||
        routeItem.city_name ||
        `${hubName} Route ${i + 1}`;

      const routePincode = String(routeItem.pincode ?? "").trim();

      return {
        route_name: routeName,
        route_pincode: routePincode,
      };
    });

    const hubResult = await client.query(
      `SELECT * FROM public.fun_web_update_hub($1, $2, $3, $4, $5)`,
      [hubId, hubName, primaryPincode, activeValue, JSON.stringify(routes)],
    );

    await client.query("COMMIT");

    return hubResult.rows[0];
  } catch (error) {
    void logException(error);

    await client.query("ROLLBACK");

    throw error;
  } finally {
    client.release();
  }
};

// 11. DELETE HUB
const deleteHub = async (hubId) => {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      `SELECT * FROM public.fun_web_delete_hub($1)`,
      [hubId],
    );

    await client.query("COMMIT");

    return result.rows[0] || null;
  } catch (error) {
    void logException(error);

    await client.query("ROLLBACK");

    throw error;
  } finally {
    client.release();
  }
};

module.exports = {
  getStates,
  getDistrictsByState,
  getCitiesByDistrict,
  getPincodesByCity,
  createArea,
  getHubs,
  getHubById,
  createHub,
  updateHub,
  deleteHub,
};
