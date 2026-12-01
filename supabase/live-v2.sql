-- ============================================================
-- Previsões 2027 — Modo Live v2:
-- 1. Relacionamento e Grávidas exclusivos por grupo (gerenciados pelo Host)
-- 2. Votos definitivos (imutáveis após votar; liberado votar após o Live)
-- 3. Novas previsões personalizadas pós-Live exibem data de criação
-- 4. Votação contínua pós-Live em temas pendentes e novas personalizadas
-- ============================================================

ALTER TABLE public.live_sessions
  ADD COLUMN IF NOT EXISTS finished_at TIMESTAMPTZ;

ALTER TABLE public.group_custom_predictions
  ADD COLUMN IF NOT EXISTS created_after_live BOOLEAN NOT NULL DEFAULT FALSE;

-- --- Host: Gerenciar nomes de Relacionamento e Grávidas do próprio grupo ---

CREATE OR REPLACE FUNCTION public.host_list_group_people(p_group_id BIGINT, p_member_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_host BOOLEAN;
  v_rel JSONB;
  v_preg JSONB;
BEGIN
  SELECT is_host INTO v_is_host
  FROM public.group_members
  WHERE id = p_member_id AND group_id = p_group_id;

  IF COALESCE(v_is_host, FALSE) = FALSE THEN
    RAISE EXCEPTION 'Apenas o host do grupo pode gerenciar os nomes.';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', rp.id, 'name', rp.name, 'section', rp.section, 'sort_order', rp.sort_order)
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
  INTO v_rel
  FROM public.relationship_people rp
  WHERE rp.group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', pp.id, 'name', pp.name, 'sort_order', pp.sort_order)
    ORDER BY pp.sort_order ASC, pp.id ASC
  ), '[]'::jsonb)
  INTO v_preg
  FROM public.pregnancy_people pp
  WHERE pp.group_id = p_group_id;

  RETURN jsonb_build_object('relationship', v_rel, 'pregnancy', v_preg);
END;
$$;

CREATE OR REPLACE FUNCTION public.host_add_relationship_people(
  p_group_id BIGINT,
  p_member_id BIGINT,
  p_section TEXT,
  p_names TEXT[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_host BOOLEAN;
  v_order INTEGER;
  v_raw TEXT;
  v_clean TEXT;
  v_count INTEGER := 0;
BEGIN
  SELECT is_host INTO v_is_host
  FROM public.group_members
  WHERE id = p_member_id AND group_id = p_group_id;

  IF COALESCE(v_is_host, FALSE) = FALSE THEN
    RAISE EXCEPTION 'Apenas o host pode adicionar nomes ao grupo.';
  END IF;

  IF p_section NOT IN ('solteiros', 'namorando', 'noivos', 'casados') THEN
    RAISE EXCEPTION 'Seção inválida.';
  END IF;

  SELECT COALESCE(MAX(sort_order), 0) INTO v_order
  FROM public.relationship_people
  WHERE group_id = p_group_id AND section = p_section;

  FOREACH v_raw IN ARRAY COALESCE(p_names, ARRAY[]::TEXT[]) LOOP
    v_clean := REGEXP_REPLACE(TRIM(COALESCE(v_raw, '')), '\s+', ' ', 'g');
    IF LENGTH(v_clean) > 0 AND LENGTH(v_clean) <= 80 THEN
      v_order := v_order + 1;
      INSERT INTO public.relationship_people (name, section, sort_order, group_id)
      VALUES (v_clean, p_section, v_order, p_group_id);
      v_count := v_count + 1;
    END IF;
  END LOOP;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'Informe pelo menos um nome válido.';
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'inserted_count', v_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.host_delete_relationship_person(
  p_group_id BIGINT,
  p_member_id BIGINT,
  p_person_id BIGINT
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
    RAISE EXCEPTION 'Apenas o host pode remover nomes do grupo.';
  END IF;

  DELETE FROM public.group_votes
  WHERE group_id = p_group_id AND item_type = 'relationship' AND item_id = p_person_id;

  DELETE FROM public.relationship_people
  WHERE id = p_person_id AND group_id = p_group_id;

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION public.host_add_pregnancy_people(
  p_group_id BIGINT,
  p_member_id BIGINT,
  p_names TEXT[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_host BOOLEAN;
  v_order INTEGER;
  v_raw TEXT;
  v_clean TEXT;
  v_count INTEGER := 0;
BEGIN
  SELECT is_host INTO v_is_host
  FROM public.group_members
  WHERE id = p_member_id AND group_id = p_group_id;

  IF COALESCE(v_is_host, FALSE) = FALSE THEN
    RAISE EXCEPTION 'Apenas o host pode adicionar nomes ao grupo.';
  END IF;

  SELECT COALESCE(MAX(sort_order), 0) INTO v_order
  FROM public.pregnancy_people
  WHERE group_id = p_group_id;

  FOREACH v_raw IN ARRAY COALESCE(p_names, ARRAY[]::TEXT[]) LOOP
    v_clean := REGEXP_REPLACE(TRIM(COALESCE(v_raw, '')), '\s+', ' ', 'g');
    IF LENGTH(v_clean) > 0 AND LENGTH(v_clean) <= 80 THEN
      v_order := v_order + 1;
      INSERT INTO public.pregnancy_people (name, sort_order, group_id)
      VALUES (v_clean, v_order, p_group_id);
      v_count := v_count + 1;
    END IF;
  END LOOP;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'Informe pelo menos um nome válido.';
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'inserted_count', v_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.host_delete_pregnancy_person(
  p_group_id BIGINT,
  p_member_id BIGINT,
  p_person_id BIGINT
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
    RAISE EXCEPTION 'Apenas o host pode remover nomes do grupo.';
  END IF;

  DELETE FROM public.group_votes
  WHERE group_id = p_group_id AND item_type = 'pregnancy' AND item_id = p_person_id;

  DELETE FROM public.pregnancy_people
  WHERE id = p_person_id AND group_id = p_group_id;

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- --- Atualizar host_start_live: usa EXCLUSIVAMENTE nomes do próprio grupo! ---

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
    group_id, phase, queue_json, current_index, custom_order_json, custom_index, include_custom, updated_at
  )
  VALUES (
    p_group_id, v_phase, v_queue, 0, '[]'::jsonb, 0, p_include_custom, NOW()
  )
  ON CONFLICT (group_id) DO UPDATE SET
    phase = EXCLUDED.phase,
    queue_json = EXCLUDED.queue_json,
    current_index = 0,
    custom_order_json = '[]'::jsonb,
    custom_index = 0,
    include_custom = EXCLUDED.include_custom,
    updated_at = NOW();

  RETURN jsonb_build_object('ok', TRUE, 'phase', v_phase, 'total_items', jsonb_array_length(v_queue));
END;
$$;

-- --- Atualizar host_live_action: registra finished_at quando encerrar o Live ---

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

  IF p_action = 'next' THEN
    IF v_session.phase = 'voting' THEN
      IF v_session.current_index + 1 < v_qlen THEN
        UPDATE public.live_sessions SET current_index = current_index + 1, updated_at = NOW() WHERE group_id = p_group_id;
      ELSIF v_session.include_custom THEN
        UPDATE public.live_sessions SET phase = 'custom_submit', updated_at = NOW() WHERE group_id = p_group_id;
      ELSE
        UPDATE public.live_sessions
        SET phase = 'finished', finished_at = COALESCE(finished_at, NOW()), updated_at = NOW()
        WHERE group_id = p_group_id;
      END IF;
    ELSIF v_session.phase = 'custom_vote' THEN
      IF v_session.custom_index + 1 < v_clen THEN
        UPDATE public.live_sessions SET custom_index = custom_index + 1, updated_at = NOW() WHERE group_id = p_group_id;
      ELSE
        UPDATE public.live_sessions
        SET phase = 'finished', finished_at = COALESCE(finished_at, NOW()), updated_at = NOW()
        WHERE group_id = p_group_id;
      END IF;
    END IF;
  ELSIF p_action = 'prev' THEN
    IF v_session.phase = 'voting' AND v_session.current_index > 0 THEN
      UPDATE public.live_sessions SET current_index = current_index - 1, updated_at = NOW() WHERE group_id = p_group_id;
    ELSIF v_session.phase = 'custom_vote' AND v_session.custom_index > 0 THEN
      UPDATE public.live_sessions SET custom_index = custom_index - 1, updated_at = NOW() WHERE group_id = p_group_id;
    END IF;
  ELSIF p_action = 'goto_custom_submit' THEN
    UPDATE public.live_sessions SET phase = 'custom_submit', updated_at = NOW() WHERE group_id = p_group_id;
  ELSIF p_action = 'start_custom_vote' THEN
    SELECT COALESCE(jsonb_agg(cp.id ORDER BY RANDOM()), '[]'::jsonb)
    INTO v_shuffled
    FROM public.group_custom_predictions cp
    WHERE cp.group_id = p_group_id;

    IF jsonb_array_length(v_shuffled) = 0 THEN
      UPDATE public.live_sessions
      SET phase = 'finished', finished_at = COALESCE(finished_at, NOW()), custom_order_json = '[]'::jsonb, custom_index = 0, updated_at = NOW()
      WHERE group_id = p_group_id;
    ELSE
      UPDATE public.live_sessions
      SET phase = 'custom_vote', custom_order_json = v_shuffled, custom_index = 0, updated_at = NOW()
      WHERE group_id = p_group_id;
    END IF;
  ELSIF p_action = 'finish' THEN
    UPDATE public.live_sessions
    SET phase = 'finished', finished_at = COALESCE(finished_at, NOW()), updated_at = NOW()
    WHERE group_id = p_group_id;
  ELSIF p_action = 'back_to_lobby' THEN
    UPDATE public.live_sessions SET phase = 'lobby', updated_at = NOW() WHERE group_id = p_group_id;
  ELSE
    RAISE EXCEPTION 'Ação inválida.';
  END IF;

  RETURN jsonb_build_object('ok', TRUE);
END;
$$;

-- --- Atualizar submit_live_vote: VOTO DEFINITIVO (IMUTÁVEL após votar!) ---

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

  -- Verifica se já existe voto definitivo: NÃO permite alterar!
  SELECT * INTO v_existing
  FROM public.group_votes
  WHERE group_id = p_group_id
    AND member_id = p_member_id
    AND item_type = p_item_type
    AND item_id = p_item_id;

  IF FOUND AND v_existing.skipped = FALSE AND LENGTH(v_existing.choice) > 0 THEN
    RAISE EXCEPTION 'Você já votou neste tema e não é possível alterar o palpite.';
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

-- --- Atualizar submit_group_custom_prediction: marca created_after_live ---

CREATE OR REPLACE FUNCTION public.submit_group_custom_prediction(
  p_group_id BIGINT,
  p_member_id BIGINT,
  p_text TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean TEXT := REGEXP_REPLACE(TRIM(COALESCE(p_text, '')), '\s+', ' ', 'g');
  v_session public.live_sessions%ROWTYPE;
  v_after_live BOOLEAN := FALSE;
  v_row public.group_custom_predictions%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id) THEN
    RAISE EXCEPTION 'Participante inválido neste grupo.';
  END IF;
  IF LENGTH(v_clean) < 5 OR LENGTH(v_clean) > 280 THEN
    RAISE EXCEPTION 'Escreva uma previsão entre 5 e 280 caracteres.';
  END IF;

  SELECT * INTO v_session FROM public.live_sessions WHERE group_id = p_group_id;
  IF FOUND AND (v_session.phase = 'finished' OR v_session.finished_at IS NOT NULL) THEN
    v_after_live := TRUE;
  END IF;

  INSERT INTO public.group_custom_predictions (group_id, author_member_id, text, created_after_live)
  VALUES (p_group_id, p_member_id, v_clean, v_after_live)
  RETURNING * INTO v_row;

  UPDATE public.group_members SET last_seen_at = NOW() WHERE id = p_member_id;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'text', v_row.text,
    'created_at', v_row.created_at,
    'created_after_live', v_row.created_after_live
  );
END;
$$;

-- --- Atualizar get_live_state: contagens estritamente por grupo + created_after_live ---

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
BEGIN
  SELECT * INTO v_group FROM public.groups WHERE id = p_group_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Grupo não encontrado.'; END IF;

  SELECT * INTO v_member FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Participante não encontrado neste grupo.'; END IF;

  UPDATE public.group_members SET last_seen_at = NOW() WHERE id = v_member.id;

  INSERT INTO public.live_sessions (group_id, phase) VALUES (p_group_id, 'lobby') ON CONFLICT (group_id) DO NOTHING;
  SELECT * INTO v_session FROM public.live_sessions WHERE group_id = p_group_id;

  SELECT COALESCE(jsonb_agg(DISTINCT wt.tag ORDER BY wt.tag), '[]'::jsonb) INTO v_world_tags FROM public.world_topics wt;

  -- Contagens estritamente deste grupo para Relacionamento e Grávidas!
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
    'group', jsonb_build_object('id', v_group.id, 'code', v_group.code, 'name', v_group.name),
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

-- --- Novo RPC: Painel para votar fora/depois do Live (sempre secreto e voto imutável!) ---

CREATE OR REPLACE FUNCTION public.get_group_voting_board(p_group_id BIGINT, p_member_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.live_sessions%ROWTYPE;
  v_rel JSONB;
  v_preg JSONB;
  v_world JSONB;
  v_custom JSONB;
  v_has_finished BOOLEAN := FALSE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id) THEN
    RAISE EXCEPTION 'Participante inválido neste grupo.';
  END IF;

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

  -- Previsões personalizadas visíveis para votar (sem autor!) fora da fase de envio do Live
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
    'relationship', v_rel,
    'pregnancy', v_preg,
    'world', v_world,
    'custom', v_custom
  );
END;
$$;

-- --- Atualizar get_my_group_summary para incluir created_at e created_after_live ---

CREATE OR REPLACE FUNCTION public.get_my_group_summary(p_group_id BIGINT, p_member_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rel JSONB;
  v_preg JSONB;
  v_world JSONB;
  v_custom_votes JSONB;
  v_my_customs JSONB;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.group_members WHERE id = p_member_id AND group_id = p_group_id) THEN
    RAISE EXCEPTION 'Participante inválido neste grupo.';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('item_id', gv.item_id, 'name', rp.name, 'section', rp.section, 'choice', gv.choice, 'skipped', gv.skipped)
    ORDER BY rp.section, rp.sort_order, rp.id
  ), '[]'::jsonb)
  INTO v_rel
  FROM public.group_votes gv
  JOIN public.relationship_people rp ON rp.id = gv.item_id
  WHERE gv.group_id = p_group_id AND gv.member_id = p_member_id AND gv.item_type = 'relationship';

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('item_id', gv.item_id, 'name', pp.name, 'choice', gv.choice, 'skipped', gv.skipped)
    ORDER BY pp.sort_order, pp.id
  ), '[]'::jsonb)
  INTO v_preg
  FROM public.group_votes gv
  JOIN public.pregnancy_people pp ON pp.id = gv.item_id
  WHERE gv.group_id = p_group_id AND gv.member_id = p_member_id AND gv.item_type = 'pregnancy';

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('item_id', gv.item_id, 'title', wt.title, 'tag', wt.tag, 'choice', gv.choice, 'skipped', gv.skipped)
    ORDER BY wt.sort_order, wt.id
  ), '[]'::jsonb)
  INTO v_world
  FROM public.group_votes gv
  JOIN public.world_topics wt ON wt.id = gv.item_id
  WHERE gv.group_id = p_group_id AND gv.member_id = p_member_id AND gv.item_type = 'world';

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'item_id', gv.item_id,
      'text', cp.text,
      'created_at', cp.created_at,
      'created_after_live', cp.created_after_live,
      'choice', gv.choice,
      'skipped', gv.skipped
    )
    ORDER BY gv.updated_at ASC
  ), '[]'::jsonb)
  INTO v_custom_votes
  FROM public.group_votes gv
  JOIN public.group_custom_predictions cp ON cp.id = gv.item_id AND cp.group_id = p_group_id
  WHERE gv.group_id = p_group_id AND gv.member_id = p_member_id AND gv.item_type = 'custom';

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', cp.id, 'text', cp.text, 'created_at', cp.created_at, 'created_after_live', cp.created_after_live)
    ORDER BY cp.id DESC
  ), '[]'::jsonb)
  INTO v_my_customs
  FROM public.group_custom_predictions cp
  WHERE cp.group_id = p_group_id AND cp.author_member_id = p_member_id;

  RETURN jsonb_build_object(
    'relationship', v_rel,
    'pregnancy', v_preg,
    'world', v_world,
    'custom_votes', v_custom_votes,
    'my_custom_predictions', v_my_customs
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.host_list_group_people(BIGINT, BIGINT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.host_add_relationship_people(BIGINT, BIGINT, TEXT, TEXT[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.host_delete_relationship_person(BIGINT, BIGINT, BIGINT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.host_add_pregnancy_people(BIGINT, BIGINT, TEXT[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.host_delete_pregnancy_person(BIGINT, BIGINT, BIGINT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_group_voting_board(BIGINT, BIGINT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
