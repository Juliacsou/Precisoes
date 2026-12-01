-- ============================================================
-- Previsões 2027 — Modo Live v5:
-- Expor autor das previsões personalizadas quando anonymous_votes = FALSE
-- (e manter estritamente oculto quando anonymous_votes = TRUE)
-- ============================================================

CREATE OR REPLACE FUNCTION public.get_live_state(p_group_id BIGINT, p_member_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group public.groups%ROWTYPE;
  v_member public.group_members%ROWTYPE;
  v_session public.live_sessions%ROWTYPE;
  v_cur_entry JSONB;
  v_cur_type TEXT;
  v_cur_id BIGINT;
  v_cur_item JSONB := NULL;
  v_my_vote JSONB := NULL;
  v_current_results JSONB := NULL;
  v_members JSONB := '[]'::jsonb;
  v_answered_count INTEGER := 0;
  v_custom_total INTEGER := 0;
  v_my_customs JSONB := '[]'::jsonb;
  v_catalog_counts JSONB;
  v_world_tags JSONB;
  v_deadline_passed BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_group FROM public.groups WHERE id = p_group_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grupo não encontrado.'; END IF;

  SELECT * INTO v_member FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Participante não encontrado neste grupo.'; END IF;

  UPDATE public.group_members SET last_seen_at = NOW() WHERE id = v_member.id;

  INSERT INTO public.live_sessions (group_id, phase) VALUES (p_group_id, 'lobby') ON CONFLICT (group_id) DO NOTHING;
  SELECT * INTO v_session FROM public.live_sessions WHERE group_id = p_group_id;

  v_deadline_passed := (v_group.vote_deadline IS NOT NULL AND NOW() > v_group.vote_deadline);

  SELECT COALESCE(jsonb_agg(DISTINCT wt.tag ORDER BY wt.tag), '[]'::jsonb) INTO v_world_tags FROM public.world_topics wt;

  v_catalog_counts := jsonb_build_object(
    'relationship', (SELECT COUNT(*) FROM public.relationship_people rp WHERE rp.group_id = p_group_id),
    'pregnancy', (SELECT COUNT(*) FROM public.pregnancy_people pp WHERE pp.group_id = p_group_id),
    'world', (SELECT COUNT(*) FROM public.world_topics),
    'world_tags', v_world_tags
  );

  IF v_session.phase = 'voting' AND jsonb_array_length(v_session.queue_json) > v_session.current_index THEN
    v_cur_entry := v_session.queue_json -> v_session.current_index;
    v_cur_type := v_cur_entry ->> 'type';
    v_cur_id := (v_cur_entry ->> 'id')::BIGINT;

    IF v_cur_type = 'relationship' THEN
      SELECT jsonb_build_object('type', 'relationship', 'id', rp.id, 'name', rp.name, 'section', rp.section)
      INTO v_cur_item FROM public.relationship_people rp WHERE rp.id = v_cur_id AND rp.group_id = p_group_id;
    ELSIF v_cur_type = 'pregnancy' THEN
      SELECT jsonb_build_object('type', 'pregnancy', 'id', pp.id, 'name', pp.name)
      INTO v_cur_item FROM public.pregnancy_people pp WHERE pp.id = v_cur_id AND pp.group_id = p_group_id;
    ELSIF v_cur_type = 'world' THEN
      SELECT jsonb_build_object('type', 'world', 'id', wt.id, 'title', wt.title, 'tag', wt.tag, 'response_type', wt.response_type, 'options', wt.options_json, 'placeholder', wt.placeholder)
      INTO v_cur_item FROM public.world_topics wt WHERE wt.id = v_cur_id;
    END IF;
  ELSIF v_session.phase = 'custom_vote' AND jsonb_array_length(v_session.custom_order_json) > v_session.custom_index THEN
    v_cur_type := 'custom';
    v_cur_id := (v_session.custom_order_json ->> v_session.custom_index)::BIGINT;
    SELECT jsonb_build_object(
      'type', 'custom',
      'id', cp.id,
      'text', cp.text,
      'created_at', cp.created_at,
      'created_after_live', cp.created_after_live,
      'author_name', CASE WHEN v_group.anonymous_votes THEN NULL ELSE gm_author.name END
    )
    INTO v_cur_item
    FROM public.group_custom_predictions cp
    LEFT JOIN public.group_members gm_author ON gm_author.id = cp.author_member_id
    WHERE cp.id = v_cur_id AND cp.group_id = p_group_id;
  END IF;

  IF v_cur_type IS NOT NULL AND v_cur_id IS NOT NULL THEN
    SELECT jsonb_build_object('choice', gv.choice, 'skipped', gv.skipped, 'updated_at', gv.updated_at)
    INTO v_my_vote
    FROM public.group_votes gv
    WHERE gv.group_id = p_group_id AND gv.member_id = p_member_id AND gv.item_type = v_cur_type AND gv.item_id = v_cur_id;

    SELECT COUNT(DISTINCT gv.member_id)::INTEGER
    INTO v_answered_count
    FROM public.group_votes gv
    WHERE gv.group_id = p_group_id AND gv.item_type = v_cur_type AND gv.item_id = v_cur_id;

    IF v_session.is_revealed THEN
      v_current_results := public.compute_item_results(p_group_id, v_cur_type, v_cur_id, v_group.anonymous_votes);
    END IF;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', gm.id,
      'name', gm.name,
      'is_host', gm.is_host,
      'is_online', (gm.last_seen_at > NOW() - INTERVAL '25 seconds'),
      'has_answered', CASE
        WHEN v_cur_type IS NOT NULL AND v_cur_id IS NOT NULL THEN
          EXISTS (SELECT 1 FROM public.group_votes gv WHERE gv.group_id = p_group_id AND gv.member_id = gm.id AND gv.item_type = v_cur_type AND gv.item_id = v_cur_id)
        ELSE FALSE
      END
    )
    ORDER BY gm.is_host DESC, gm.name ASC
  ), '[]'::jsonb)
  INTO v_members
  FROM public.group_members gm
  WHERE gm.group_id = p_group_id;

  SELECT COUNT(*)::INTEGER INTO v_custom_total FROM public.group_custom_predictions WHERE group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', cp.id, 'text', cp.text, 'created_at', cp.created_at, 'created_after_live', cp.created_after_live)
    ORDER BY cp.id DESC
  ), '[]'::jsonb)
  INTO v_my_customs
  FROM public.group_custom_predictions cp
  WHERE cp.group_id = p_group_id AND cp.author_member_id = p_member_id;

  RETURN jsonb_build_object(
    'group', jsonb_build_object(
      'id', v_group.id,
      'code', v_group.code,
      'name', v_group.name,
      'vote_deadline', v_group.vote_deadline,
      'deadline_passed', v_deadline_passed,
      'anonymous_votes', v_group.anonymous_votes
    ),
    'member', jsonb_build_object('id', v_member.id, 'name', v_member.name, 'is_host', v_member.is_host),
    'session', jsonb_build_object(
      'phase', v_session.phase,
      'current_index', v_session.current_index,
      'total_items', jsonb_array_length(v_session.queue_json),
      'custom_index', v_session.custom_index,
      'custom_total_vote', jsonb_array_length(v_session.custom_order_json),
      'include_custom', v_session.include_custom,
      'is_revealed', v_session.is_revealed,
      'finished_at', v_session.finished_at,
      'updated_at', v_session.updated_at
    ),
    'current_item', v_cur_item,
    'current_results', v_current_results,
    'my_vote', v_my_vote,
    'answered_count', v_answered_count,
    'members', v_members,
    'custom_submitted_count', v_custom_total,
    'my_custom_predictions', v_my_customs,
    'catalog', v_catalog_counts
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_group_voting_board(p_group_id BIGINT, p_member_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group public.groups%ROWTYPE;
  v_session public.live_sessions%ROWTYPE;
  v_rel JSONB;
  v_preg JSONB;
  v_world JSONB;
  v_custom JSONB;
  v_has_finished BOOLEAN := FALSE;
  v_deadline_passed BOOLEAN := FALSE;
  v_active_type TEXT := NULL;
  v_active_id BIGINT := NULL;
  v_show_board_results BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_group FROM public.groups WHERE id = p_group_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grupo não encontrado.'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id) THEN
    RAISE EXCEPTION 'Participante inválido neste grupo.';
  END IF;

  v_deadline_passed := (v_group.vote_deadline IS NOT NULL AND NOW() > v_group.vote_deadline);

  SELECT * INTO v_session FROM public.live_sessions WHERE group_id = p_group_id;
  IF FOUND THEN
    IF v_session.phase = 'finished' OR v_session.finished_at IS NOT NULL THEN
      v_has_finished := TRUE;
    END IF;
    IF v_session.is_revealed = FALSE THEN
      IF v_session.phase = 'voting' AND jsonb_array_length(v_session.queue_json) > v_session.current_index THEN
        v_active_type := (v_session.queue_json -> v_session.current_index) ->> 'type';
        v_active_id := ((v_session.queue_json -> v_session.current_index) ->> 'id')::BIGINT;
      ELSIF v_session.phase = 'custom_vote' AND jsonb_array_length(v_session.custom_order_json) > v_session.custom_index THEN
        v_active_type := 'custom';
        v_active_id := (v_session.custom_order_json ->> v_session.custom_index)::BIGINT;
      END IF;
    END IF;
  END IF;

  v_show_board_results := (NOT v_group.anonymous_votes) OR v_has_finished;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', rp.id,
      'name', rp.name,
      'section', rp.section,
      'my_vote', CASE WHEN gv.id IS NOT NULL THEN jsonb_build_object('choice', gv.choice, 'skipped', gv.skipped) ELSE NULL END,
      'results', CASE
        WHEN v_show_board_results AND (v_active_type IS DISTINCT FROM 'relationship' OR v_active_id IS DISTINCT FROM rp.id)
          THEN public.compute_item_results(p_group_id, 'relationship', rp.id, v_group.anonymous_votes)
        ELSE NULL
      END
    )
    ORDER BY
      CASE rp.section WHEN 'solteiros' THEN 1 WHEN 'namorando' THEN 2 WHEN 'noivos' THEN 3 WHEN 'casados' THEN 4 ELSE 5 END,
      rp.sort_order ASC, rp.id ASC
  ), '[]'::jsonb)
  INTO v_rel
  FROM public.relationship_people rp
  LEFT JOIN public.group_votes gv
    ON gv.group_id = p_group_id AND gv.member_id = p_member_id AND gv.item_type = 'relationship' AND gv.item_id = rp.id
  WHERE rp.group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', pp.id,
      'name', pp.name,
      'my_vote', CASE WHEN gv.id IS NOT NULL THEN jsonb_build_object('choice', gv.choice, 'skipped', gv.skipped) ELSE NULL END,
      'results', CASE
        WHEN v_show_board_results AND (v_active_type IS DISTINCT FROM 'pregnancy' OR v_active_id IS DISTINCT FROM pp.id)
          THEN public.compute_item_results(p_group_id, 'pregnancy', pp.id, v_group.anonymous_votes)
        ELSE NULL
      END
    )
    ORDER BY pp.sort_order ASC, pp.id ASC
  ), '[]'::jsonb)
  INTO v_preg
  FROM public.pregnancy_people pp
  LEFT JOIN public.group_votes gv
    ON gv.group_id = p_group_id AND gv.member_id = p_member_id AND gv.item_type = 'pregnancy' AND gv.item_id = pp.id
  WHERE pp.group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', wt.id,
      'title', wt.title,
      'tag', wt.tag,
      'response_type', wt.response_type,
      'options', wt.options_json,
      'placeholder', wt.placeholder,
      'my_vote', CASE WHEN gv.id IS NOT NULL THEN jsonb_build_object('choice', gv.choice, 'skipped', gv.skipped) ELSE NULL END,
      'results', CASE
        WHEN v_show_board_results AND (v_active_type IS DISTINCT FROM 'world' OR v_active_id IS DISTINCT FROM wt.id)
          THEN public.compute_item_results(p_group_id, 'world', wt.id, v_group.anonymous_votes)
        ELSE NULL
      END
    )
    ORDER BY wt.sort_order ASC, wt.id ASC
  ), '[]'::jsonb)
  INTO v_world
  FROM public.world_topics wt
  LEFT JOIN public.group_votes gv
    ON gv.group_id = p_group_id AND gv.member_id = p_member_id AND gv.item_type = 'world' AND gv.item_id = wt.id;

  IF COALESCE(v_session.phase, 'lobby') = 'custom_submit' THEN
    v_custom := '[]'::jsonb;
  ELSE
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', cp.id,
        'text', cp.text,
        'created_at', cp.created_at,
        'created_after_live', cp.created_after_live,
        'author_name', CASE WHEN v_group.anonymous_votes THEN NULL ELSE gm_author.name END,
        'my_vote', CASE WHEN gv.id IS NOT NULL THEN jsonb_build_object('choice', gv.choice, 'skipped', gv.skipped) ELSE NULL END,
        'results', CASE
          WHEN v_show_board_results AND (v_active_type IS DISTINCT FROM 'custom' OR v_active_id IS DISTINCT FROM cp.id)
            THEN public.compute_item_results(p_group_id, 'custom', cp.id, v_group.anonymous_votes)
          ELSE NULL
        END
      )
      ORDER BY cp.created_after_live DESC, cp.id DESC
    ), '[]'::jsonb)
    INTO v_custom
    FROM public.group_custom_predictions cp
    LEFT JOIN public.group_members gm_author ON gm_author.id = cp.author_member_id
    LEFT JOIN public.group_votes gv
      ON gv.group_id = p_group_id AND gv.member_id = p_member_id AND gv.item_type = 'custom' AND gv.item_id = cp.id
    WHERE cp.group_id = p_group_id;
  END IF;

  RETURN jsonb_build_object(
    'has_finished_live', v_has_finished,
    'phase', COALESCE(v_session.phase, 'lobby'),
    'vote_deadline', v_group.vote_deadline,
    'deadline_passed', v_deadline_passed,
    'anonymous_votes', v_group.anonymous_votes,
    'relationship', v_rel,
    'pregnancy', v_preg,
    'world', v_world,
    'custom', v_custom
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
