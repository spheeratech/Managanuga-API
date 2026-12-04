const pool = require("../../db");

const getActiveEventPoster = async () => {
  // Permanently deactivate expired posters
  await pool.query(`
    SELECT public.fun_util_deactivate_expired_event_posters()
  `);

  // Get the latest active poster
  const result = await pool.query(`
    SELECT * FROM public.fun_mob_get_active_event_poster()
  `);

  return result.rows[0] || null;
};

const createEventPoster = async (
  imageUrl,
  endedAt,
  eventName = null,
  eventDescription = null,
  isActive = 1,
  createdBy = null,
) => {
  const result = await pool.query(
    `
    SELECT * FROM public.fun_web_create_event_poster(
      $1, $2, $3, $4, $5, $6
    )
    `,
    [imageUrl, endedAt, isActive, eventName, eventDescription, createdBy],
  );

  return result.rows[0];
};

const getAllEventPosters = async () => {
  await pool.query(`
    SELECT public.fun_util_deactivate_expired_event_posters()
  `);

  const result = await pool.query(`
    SELECT * FROM public.fun_web_get_all_event_posters()
  `);

  return result.rows;
};

const updateEventPoster = async (
  id,
  eventName,
  eventDescription,
  imageUrl,
  endedAt,
  isActive,
  updatedBy,
) => {
  const result = await pool.query(
    `
    SELECT * FROM public.fun_web_update_event_poster(
      $1, $2, $3, $4, $5, $6, $7
    )
    `,
    [eventName, eventDescription, imageUrl, endedAt, isActive, updatedBy, id],
  );

  return result.rows[0] || null;
};

const deleteEventPoster = async (id) => {
  const result = await pool.query(
    `SELECT * FROM public.fun_web_delete_event_poster($1)`,
    [id],
  );

  return result.rows[0] || null;
};

module.exports = {
  getActiveEventPoster,
  createEventPoster,
  getAllEventPosters,
  updateEventPoster,
  deleteEventPoster,
};
