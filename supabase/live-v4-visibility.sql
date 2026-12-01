-- ============================================================
-- Previsões 2027 — Modo Live v4:
-- 1. Toggle do Host: Respostas Anônimas (ON/OFF a qualquer momento)
-- 2. Nova etapa no Modo Live: Votação -> Encerrar votação (Exibir resultado) -> Próxima pergunta
--    - Anônimo ON: mostra apenas quantidade de votos por opção (e X concordam / Y discordam nas personalizadas)
--    - Anônimo OFF: mostra quem votou em quê (nomes) no Live e também exposto pós-Live na aba Votar
-- ============================================================

ALTER TABLE public.groups
  ADD COLUMN IF NOT EXISTS anonymous_votes BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.live_sessions
  ADD COLUMN IF NOT EXISTS is_revealed BOOLEAN NOT NULL DEFAULT FALSE;

-- --- Helper interno: agrega resultados de um item respeitando o modo anônimo ---
CREATE OR REPLACE FUNCTION public.compute_item_results(
  p_group_id BIGINT,
  p_item_type TEXT,
  p_item_id BIGINT,
  p_anonymous BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_breakdown JSONB := '[]'::jsonb;
  v_total_votes INTEGER := 0;
  v_skipped_count INTEGER := 0;
  v_skipped_voters JSONB := '[]'::jsonb;
BEGIN
  SELECT COUNT(*)::INTEGER
  INTO v_total_votes
  FROM public.group_votes gv
  WHERE gv.group_id = p_group_id
    AND gv.item_type = p_item_type
    AND gv.item_id = p_item_id
    AND gv.skipped = FALSE
    AND LENGTH(TRIM(gv.choice)) > 0;

  SELECT COUNT(*)::INTEGER
  INTO v_skipped_count
  FROM public.group_votes gv
  WHERE gv.group_id = p_group_id
    AND gv.item_type = p_item_type
    AND gv.item_id = p_item_id
    AND gv.skipped = TRUE;

  IF p_anonymous THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'choice', agg.display_choice,
        'count', agg.vote_count
      )
      ORDER BY agg.vote_count DESC, agg.display_choice ASC
    ), '[]'::jsonb)
    INTO v_breakdown
    FROM (
      SELECT
        MIN(TRIM(gv.choice)) AS display_choice,
        COUNT(*)::INTEGER AS vote_count
      FROM public.group_votes gv
      WHERE gv.group_id = p_group_id
        AND gv.item_type = p_item_type
        AND gv.item_id = p_item_id
        AND gv.skipped = FALSE
        AND LENGTH(TRIM(gv.choice)) > 0
      GROUP BY LOWER(TRIM(gv.choice))
    ) agg;

    RETURN jsonb_build_object(
      'total_votes', v_total_votes,
      'skipped_count', v_skipped_count,
      'breakdown', v_breakdown
    );
  ELSE
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'choice', agg.display_choice,
        'count', agg.vote_count,
        'voters', agg.voters
      )
      ORDER BY agg.vote_count DESC, agg.display_choice ASC
    ), '[]'::jsonb)
    INTO v_breakdown
    FROM (
      SELECT
        MIN(TRIM(gv.choice)) AS display_choice,
        COUNT(*)::INTEGER AS vote_count,
        COALESCE(jsonb_agg(gm.name ORDER BY gm.name ASC), '[]'::jsonb) AS voters
      FROM public.group_votes gv
      JOIN public.group_members gm ON gm.id = gv.member_id
      WHERE gv.group_id = p_group_id
        AND gv.item_type = p_item_type
        AND gv.item_id = p_item_id
        AND gv.skipped = FALSE
        AND LENGTH(TRIM(gv.choice)) > 0
      GROUP BY LOWER(TRIM(gv.choice))
    ) agg;

    SELECT COALESCE(jsonb_agg(gm.name ORDER BY gm.name ASC), '[]'::jsonb)
    INTO v_skipped_voters
    FROM public.group_votes gv
    JOIN public.group_members gm ON gm.id = gv.member_id
    WHERE gv.group_id = p_group_id
      AND gv.item_type = p_item_type
      AND gv.item_id = p_item_id
      AND gv.skipped = TRUE;

    RETURN jsonb_build_object(
      'total_votes', v_total_votes,
      'skipped_count', v_skipped_count,
      'skipped_voters', v_skipped_voters,
      'breakdown', v_breakdown
    );
  END IF;
END;
$$;

-- Revoga acesso direto ao helper interno (só usado via RPCs validadas)
REVOKE ALL ON FUNCTION public.compute_item_results(BIGINT, TEXT, BIGINT, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- --- RPC: Host ativa ou desativa Respostas Anônimas a qualquer momento ---
CREATE OR REPLACE FUNCTION public.host_set_anonymous_votes(
  p_group_id BIGINT,
  p_member_id BIGINT,
  p_anonymous BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_host BOOLEAN;
  v_val BOOLEAN := COALESCE(p_anonymous, TRUE);
BEGIN
  SELECT is_host INTO v_is_host
  FROM public.group_members
  WHERE id = p_member_id AND group_id = p_group_id;

  IF COALESCE(v_is_host, FALSE) = FALSE THEN
    RAISE EXCEPTION 'Apenas o host do grupo pode alterar o modo de respostas anônimas.';
  END IF;

  UPDATE public.groups
  SET anonymous_votes = v_val
  WHERE id = p_group_id;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'anonymous_votes', v_val
  );
END;
$$;

-- --- Atualiza host_start_live para resetar is_revealed = FALSE ---
CREATE OR REPLACE FUNCTION public.host_start_live(
  p_group_id BIGINT,
  p_member_id BIGINT,
  p_include_relationship BOOLEAN DEFAULT TRUE,
  p_include_pregnancy BOOLEAN DEFAULT TRUE,
  p_include_world BOOLEAN DEFAULT TRUE,
  p_world_tags TEXT[] DEFAULT NULL,
  p_include_custom BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_host BOOLEAN;
  v_queue JSONB := '[]'::jsonb;
  v_rel_items JSONB := '[]'::jsonb;
  v_preg_items JSONB := '[]'::jsonb;
  v_world_items JSONB := '[]'::jsonb;
  v_phase TEXT;
BEGIN
  SELECT is_host INTO v_is_host
  FROM public.group_members
  WHERE id = p_member_id AND group_id = p_group_id;

  IF COALESCE(v_is_host, FALSE) = FALSE THEN
    RAISE EXCEPTION 'Apenas o host do grupo pode iniciar o Modo Live.';
  END IF;

  IF p_include_relationship THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object('type', 'relationship', 'id', rp.id)
      ORDER BY
        CASE rp.section
          WHEN 'solteiros' THEN 1
          WHEN 'namorando' THEN 2
          WHEN 'noivos' THEN 3
          WHEN 'casados' THEN 4
          ELSE 5
        END,
        rp.sort_order ASC,
        rp.id ASC
    ), '[]'::jsonb)
    INTO v_rel_items
    FROM public.relationship_people rp
    WHERE rp.group_id = p_group_id;
    v_queue := v_queue || v_rel_items;
  END IF;

  IF p_include_pregnancy THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object('type', 'pregnancy', 'id', pp.id)
      ORDER BY pp.sort_order ASC, pp.id ASC
    ), '[]'::jsonb)
    INTO v_preg_items
    FROM public.pregnancy_people pp
    WHERE pp.group_id = p_group_id;
    v_queue := v_queue || v_preg_items;
  END IF;

  IF p_include_world THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object('type', 'world', 'id', wt.id)
      ORDER BY wt.sort_order ASC, wt.id ASC
    ), '[]'::jsonb)
    INTO v_world_items
    FROM public.world_topics wt
    WHERE p_world_tags IS NULL OR ARRAY_LENGTH(p_world_tags, 1) IS NULL OR wt.tag = ANY(p_world_tags);
    v_queue := v_queue || v_world_items;
  END IF;

  IF jsonb_array_length(v_queue) > 0 THEN
    v_phase := 'voting';
  ELSIF p_include_custom THEN
    v_phase := 'custom_submit';
  ELSE
    RAISE EXCEPTION 'Nenhum tema disponível. Cadastre nomes no grupo ou selecione Brasil & Mundo.';
  END IF;

  INSERT INTO public.live_sessions (
    group_id, phase, queue_json, current_index, custom_order_json, custom_index, include_custom, is_revealed, updated_at
  )
  VALUES (
    p_group_id, v_phase, v_queue, 0, '[]'::jsonb, 0, p_include_custom, FALSE, NOW()
  )
  ON CONFLICT (group_id) DO UPDATE SET
    phase = EXCLUDED.phase,
    queue_json = EXCLUDED.queue_json,
    current_index = 0,
    custom_order_json = '[]'::jsonb,
    custom_index = 0,
    include_custom = EXCLUDED.include_custom,
    is_revealed = FALSE,
    updated_at = NOW();

  RETURN jsonb_build_object('ok', TRUE, 'phase', v_phase, 'total_items', jsonb_array_length(v_queue));
END;
$$;

-- --- Atualiza host_live_action com 'reveal' (encerrar votação e mostrar resultado) e 'unreveal' ---
CREATE OR REPLACE FUNCTION public.host_live_action(
  p_group_id BIGINT,
  p_member_id BIGINT,
  p_action TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_host BOOLEAN;
  v_session public.live_sessions%ROWTYPE;
  v_qlen INTEGER;
  v_clen INTEGER;
  v_shuffled JSONB;
BEGIN
  SELECT is_host INTO v_is_host
  FROM public.group_members
  WHERE id = p_member_id AND group_id = p_group_id;

  IF COALESCE(v_is_host, FALSE) = FALSE THEN
    RAISE EXCEPTION 'Apenas o host pode controlar o Modo Live.';
  END IF;

  SELECT * INTO v_session FROM public.live_sessions WHERE group_id = p_group_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sessão Live não encontrada.';
  END IF;

  v_qlen := jsonb_array_length(v_session.queue_json);
  v_clen := jsonb_array_length(v_session.custom_order_json);

  IF p_action = 'reveal' THEN
    IF v_session.phase IN ('voting', 'custom_vote') THEN
      UPDATE public.live_sessions
      SET is_revealed = TRUE, updated_at = NOW()
      WHERE group_id = p_group_id;
    END IF;

  ELSIF p_action = 'unreveal' THEN
    IF v_session.phase IN ('voting', 'custom_vote') THEN
      UPDATE public.live_sessions
      SET is_revealed = FALSE, updated_at = NOW()
      WHERE group_id = p_group_id;
    END IF;

  ELSIF p_action = 'next' THEN
    IF v_session.phase = 'voting' THEN
      IF v_session.current_index + 1 < v_qlen THEN
        UPDATE public.live_sessions
        SET current_index = current_index + 1, is_revealed = FALSE, updated_at = NOW()
        WHERE group_id = p_group_id;
      ELSIF v_session.include_custom THEN
        UPDATE public.live_sessions
        SET phase = 'custom_submit', is_revealed = FALSE, updated_at = NOW()
        WHERE group_id = p_group_id;
      ELSE
        UPDATE public.live_sessions
        SET phase = 'finished', is_revealed = FALSE, finished_at = COALESCE(finished_at, NOW()), updated_at = NOW()
        WHERE group_id = p_group_id;
      END IF;
    ELSIF v_session.phase = 'custom_vote' THEN
      IF v_session.custom_index + 1 < v_clen THEN
        UPDATE public.live_sessions
        SET custom_index = custom_index + 1, is_revealed = FALSE, updated_at = NOW()
        WHERE group_id = p_group_id;
      ELSE
        UPDATE public.live_sessions
        SET phase = 'finished', is_revealed = FALSE, finished_at = COALESCE(finished_at, NOW()), updated_at = NOW()
        WHERE group_id = p_group_id;
      END IF;
    END IF;

  ELSIF p_action = 'prev' THEN
    IF v_session.phase = 'voting' AND v_session.current_index > 0 THEN
      UPDATE public.live_sessions
      SET current_index = current_index - 1, is_revealed = FALSE, updated_at = NOW()
      WHERE group_id = p_group_id;
    ELSIF v_session.phase = 'custom_vote' AND v_session.custom_index > 0 THEN
      UPDATE public.live_sessions
      SET custom_index = custom_index - 1, is_revealed = FALSE, updated_at = NOW()
      WHERE group_id = p_group_id;
    END IF;

  ELSIF p_action = 'goto_custom_submit' THEN
    UPDATE public.live_sessions
    SET phase = 'custom_submit', is_revealed = FALSE, updated_at = NOW()
    WHERE group_id = p_group_id;

  ELSIF p_action = 'start_custom_vote' THEN
    SELECT COALESCE(jsonb_agg(cp.id ORDER BY RANDOM()), '[]'::jsonb)
    INTO v_shuffled
    FROM public.group_custom_predictions cp
    WHERE cp.group_id = p_group_id;

    IF jsonb_array_length(v_shuffled) = 0 THEN
      UPDATE public.live_sessions
      SET phase = 'finished', is_revealed = FALSE, finished_at = COALESCE(finished_at, NOW()), custom_order_json = '[]'::jsonb, custom_index = 0, updated_at = NOW()
      WHERE group_id = p_group_id;
    ELSE
      UPDATE public.live_sessions
      SET phase = 'custom_vote', is_revealed = FALSE, custom_order_json = v_shuffled, custom_index = 0, updated_at = NOW()
      WHERE group_id = p_group_id;
    END IF;

  ELSIF p_action = 'finish' THEN
    UPDATE public.live_sessions
    SET phase = 'finished', is_revealed = FALSE, finished_at = COALESCE(finished_at, NOW()), updated_at = NOW()
    WHERE group_id = p_group_id;

  ELSIF p_action = 'back_to_lobby' THEN
    UPDATE public.live_sessions
    SET phase = 'lobby', is_revealed = FALSE, updated_at = NOW()
    WHERE group_id = p_group_id;

  ELSE
    RAISE EXCEPTION 'Ação inválida.';
  END IF;

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- --- Atualiza get_live_state: expõe anonymous_votes, is_revealed e current_results (apenas quando is_revealed = TRUE) ---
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

-- --- Atualiza get_group_voting_board: expõe resultados pós-Live (com nomes se anônimo OFF; só contagens se anônimo ON) ---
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
    -- Evita spoiler da rodada em andamento no Modo Live antes do Host encerrar a votação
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

  -- Se anônimo estiver OFF: sempre expõe votos no board (exceto rodada live ativa não revelada)
  -- Se anônimo estiver ON: expõe somente contagens após o Live (nunca nomes!)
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

GRANT EXECUTE ON FUNCTION public.host_set_anonymous_votes(BIGINT, BIGINT, BOOLEAN) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
