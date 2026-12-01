-- ============================================================
-- Previsões 2027 — Modo Live v3: Deadline de alteração de votos
-- Antes do deadline (ou sem deadline): pode alterar palpites livremente.
-- Depois do deadline definido pelo Host: votos já feitos ficam travados!
-- ============================================================

ALTER TABLE public.groups
  ADD COLUMN IF NOT EXISTS vote_deadline TIMESTAMPTZ;

-- RPC: Host define ou limpa a data limite para alterar votos do grupo
CREATE OR REPLACE FUNCTION public.host_set_vote_deadline(
  p_group_id BIGINT,
  p_member_id BIGINT,
  p_deadline TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_host BOOLEAN;
BEGIN
  SELECT is_host INTO v_is_host
  FROM public.group_members
  WHERE id = p_member_id AND group_id = p_group_id;

  IF COALESCE(v_is_host, FALSE) = FALSE THEN
    RAISE EXCEPTION 'Apenas o host do grupo pode definir a data limite.';
  END IF;

  UPDATE public.groups
  SET vote_deadline = p_deadline
  WHERE id = p_group_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'vote_deadline', p_deadline,
    'deadline_passed', (p_deadline IS NOT NULL AND NOW() > p_deadline)
  );
END;
$$;

-- Atualiza submit_live_vote: só bloqueia alterar voto já feito SE o deadline já passou!
CREATE OR REPLACE FUNCTION public.submit_live_vote(
  p_group_id BIGINT,
  p_member_id BIGINT,
  p_item_type TEXT,
  p_item_id BIGINT,
  p_choice TEXT DEFAULT '',
  p_skipped BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_choice TEXT := TRIM(COALESCE(p_choice, ''));
  v_deadline TIMESTAMPTZ;
  v_existing public.group_votes%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id) THEN
    RAISE EXCEPTION 'Participante inválido neste grupo.';
  END IF;
  IF p_item_type NOT IN ('relationship', 'pregnancy', 'world', 'custom') THEN
    RAISE EXCEPTION 'Tipo de previsão inválido.';
  END IF;
  IF NOT p_skipped AND LENGTH(v_clean_choice) = 0 THEN
    RAISE EXCEPTION 'Escolha uma opção ou clique em Pular.';
  END IF;
  IF LENGTH(v_clean_choice) > 240 THEN
    RAISE EXCEPTION 'A resposta deve ter no máximo 240 caracteres.';
  END IF;

  SELECT vote_deadline INTO v_deadline FROM public.groups WHERE id = p_group_id;

  SELECT * INTO v_existing
  FROM public.group_votes
  WHERE group_id = p_group_id
    AND member_id = p_member_id
    AND item_type = p_item_type
    AND item_id = p_item_id;

  IF FOUND
     AND v_existing.skipped = FALSE
     AND LENGTH(v_existing.choice) > 0
     AND v_deadline IS NOT NULL
     AND NOW() > v_deadline THEN
    RAISE EXCEPTION 'O prazo limite para alterar palpites já passou.';
  END IF;

  INSERT INTO public.group_votes (group_id, member_id, item_type, item_id, choice, skipped, updated_at)
  VALUES (
    p_group_id,
    p_member_id,
    p_item_type,
    p_item_id,
    CASE WHEN p_skipped THEN '' ELSE v_clean_choice END,
    p_skipped,
    NOW()
  )
  ON CONFLICT (group_id, member_id, item_type, item_id)
  DO UPDATE SET
    choice = EXCLUDED.choice,
    skipped = EXCLUDED.skipped,
    updated_at = NOW();

  UPDATE public.group_members SET last_seen_at = NOW() WHERE id = p_member_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'choice', CASE WHEN p_skipped THEN '' ELSE v_clean_choice END,
    'skipped', p_skipped
  );
END;
$$;

-- Atualiza get_live_state para retornar vote_deadline e deadline_passed no objeto group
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
      'created_after_live', cp.created_after_live
    )
    INTO v_cur_item
    FROM public.group_custom_predictions cp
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
      'deadline_passed', v_deadline_passed
    ),
    'member', jsonb_build_object('id', v_member.id, 'name', v_member.name, 'is_host', v_member.is_host),
    'session', jsonb_build_object(
      'phase', v_session.phase,
      'current_index', v_session.current_index,
      'total_items', jsonb_array_length(v_session.queue_json),
      'custom_index', v_session.custom_index,
      'custom_total_vote', jsonb_array_length(v_session.custom_order_json),
      'include_custom', v_session.include_custom,
      'finished_at', v_session.finished_at,
      'updated_at', v_session.updated_at
    ),
    'current_item', v_cur_item,
    'my_vote', v_my_vote,
    'answered_count', v_answered_count,
    'members', v_members,
    'custom_submitted_count', v_custom_total,
    'my_custom_predictions', v_my_customs,
    'catalog', v_catalog_counts
  );
END;
$$;

-- Atualiza get_group_voting_board para retornar vote_deadline e deadline_passed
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
BEGIN
  SELECT * INTO v_group FROM public.groups WHERE id = p_group_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grupo não encontrado.'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id) THEN
    RAISE EXCEPTION 'Participante inválido neste grupo.';
  END IF;

  v_deadline_passed := (v_group.vote_deadline IS NOT NULL AND NOW() > v_group.vote_deadline);

  SELECT * INTO v_session FROM public.live_sessions WHERE group_id = p_group_id;
  IF FOUND AND (v_session.phase = 'finished' OR v_session.finished_at IS NOT NULL) THEN
    v_has_finished := TRUE;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', rp.id,
      'name', rp.name,
      'section', rp.section,
      'my_vote', CASE WHEN gv.id IS NOT NULL THEN jsonb_build_object('choice', gv.choice, 'skipped', gv.skipped) ELSE NULL END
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
      'my_vote', CASE WHEN gv.id IS NOT NULL THEN jsonb_build_object('choice', gv.choice, 'skipped', gv.skipped) ELSE NULL END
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
      'my_vote', CASE WHEN gv.id IS NOT NULL THEN jsonb_build_object('choice', gv.choice, 'skipped', gv.skipped) ELSE NULL END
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
        'my_vote', CASE WHEN gv.id IS NOT NULL THEN jsonb_build_object('choice', gv.choice, 'skipped', gv.skipped) ELSE NULL END
      )
      ORDER BY cp.created_after_live DESC, cp.id DESC
    ), '[]'::jsonb)
    INTO v_custom
    FROM public.group_custom_predictions cp
    LEFT JOIN public.group_votes gv
      ON gv.group_id = p_group_id AND gv.member_id = p_member_id AND gv.item_type = 'custom' AND gv.item_id = cp.id
    WHERE cp.group_id = p_group_id;
  END IF;

  RETURN jsonb_build_object(
    'has_finished_live', v_has_finished,
    'phase', COALESCE(v_session.phase, 'lobby'),
    'vote_deadline', v_group.vote_deadline,
    'deadline_passed', v_deadline_passed,
    'relationship', v_rel,
    'pregnancy', v_preg,
    'world', v_world,
    'custom', v_custom
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.host_set_vote_deadline(BIGINT, BIGINT, TIMESTAMPTZ) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
