ALTER TABLE public.classes ADD COLUMN learner_context text;

DROP FUNCTION public.create_class_for_institution(uuid, text, text, text);

CREATE FUNCTION "public"."create_class_for_institution"(
  "p_institution_id" uuid,
  "p_name" text,
  "p_class_id" text,
  "p_preferred_language" text DEFAULT 'en',
  p_learner_context text DEFAULT NULL
) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_class public.classes;
  v_primary_invite_token text;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'create_class_for_institution: no authenticated user';
  END IF;

  IF NOT (
    public.is_platform_super_admin()
    OR public.is_institution_admin(p_institution_id)
  ) THEN
    RAISE EXCEPTION 'Only a platform super admin or institution admin may create a class for this institution';
  END IF;

  -- This is an administrative creation, not a teaching assignment — skip
  -- trg_classes_after_insert_owner's usual "creator becomes owner" so the
  -- class starts with no teacher until the primary-teacher invite (below)
  -- is accepted. Local to this transaction only.
  PERFORM set_config('app.skip_owner_trigger', 'true', true);

  INSERT INTO public.classes
    (name, class_id, created_by, status, preferred_language, institution_id, learner_context)
  VALUES
    (p_name, p_class_id, v_caller, 'active', p_preferred_language, p_institution_id, NULLIF(btrim(p_learner_context), ''))
  RETURNING * INTO v_class;

  -- Auto-generate the primary-teacher invite so it's ready to share the
  -- moment the admin sees the "class created" confirmation.
  v_primary_invite_token := public.create_teacher_invite(v_class.id, p_role => 'owner');

  RETURN jsonb_build_object(
    'class', to_jsonb(v_class),
    'primary_invite_token', v_primary_invite_token
  );
END;
$$;

ALTER FUNCTION "public"."create_class_for_institution"("p_institution_id" uuid, "p_name" text, "p_class_id" text, "p_preferred_language" text, p_learner_context text) OWNER TO "postgres";

REVOKE ALL ON FUNCTION "public"."create_class_for_institution"("p_institution_id" uuid, "p_name" text, "p_class_id" text, "p_preferred_language" text, p_learner_context text) FROM PUBLIC, anon;
GRANT ALL ON FUNCTION "public"."create_class_for_institution"("p_institution_id" uuid, "p_name" text, "p_class_id" text, "p_preferred_language" text, p_learner_context text) TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_class_for_institution"("p_institution_id" uuid, "p_name" text, "p_class_id" text, "p_preferred_language" text, p_learner_context text) TO "service_role";
