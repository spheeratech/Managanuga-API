ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS event_key character varying(200);

CREATE UNIQUE INDEX IF NOT EXISTS notifications_user_event_key_unique
  ON public.notifications (user_id, event_key)
  WHERE event_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.fun_mob_create_admin_event_notification(
  p_user_id character varying,
  p_title character varying,
  p_message text,
  p_type character varying,
  p_reference_id integer,
  p_event_key character varying
)
RETURNS TABLE (
  id integer,
  user_id character varying,
  title character varying,
  message text,
  type character varying,
  reference_id integer
)
LANGUAGE plpgsql
AS $$
BEGIN
  IF NULLIF(BTRIM(p_event_key), '') IS NULL THEN
    RAISE EXCEPTION 'event_key is required';
  END IF;

  RETURN QUERY
  INSERT INTO public.notifications AS n (
    user_id,
    title,
    message,
    type,
    reference_id,
    event_key
  )
  VALUES (
    p_user_id,
    p_title,
    p_message,
    p_type,
    p_reference_id,
    p_event_key
  )
  ON CONFLICT (user_id, event_key)
    WHERE event_key IS NOT NULL
  DO NOTHING
  RETURNING
    n.id,
    n.user_id,
    n.title,
    n.message,
    n.type,
    n.reference_id;
END;
$$;
