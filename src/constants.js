'use strict';

const crypto = require('node:crypto');

const RELATIONSHIP_SECTIONS = {
  solteiros: {
    key: 'solteiros',
    label: 'Solteiros',
    options: [
      { value: 'vai_namorar', label: 'Vai namorar' },
      { value: 'vai_ficar_solteiro', label: 'Vai ficar solteiro(a)' },
    ],
  },
  namorando: {
    key: 'namorando',
    label: 'Namorando',
    options: [
      { value: 'vai_noivar', label: 'Vai noivar' },
      { value: 'vai_terminar', label: 'Vai terminar' },
    ],
  },
  noivos: {
    key: 'noivos',
    label: 'Noivos',
    options: [
      { value: 'vai_casar', label: 'Vai casar' },
      { value: 'vai_terminar', label: 'Vai terminar' },
    ],
  },
  casados: {
    key: 'casados',
    label: 'Casados',
    options: [
      { value: 'vai_ficar_junto', label: 'Vai ficar junto' },
      { value: 'vai_divorciar', label: 'Vai divorciar' },
    ],
  },
};

const PREGNANCY_OPTIONS = [
  { value: 'vai_engravidar', label: 'Vai engravidar' },
  { value: 'nao_vai_engravidar', label: 'Não vai engravidar' },
];

const STARTER_SEED = {
  relationship: [
    { name: 'Lucas', section: 'solteiros', sort_order: 1 },
    { name: 'Mariana', section: 'solteiros', sort_order: 2 },
    { name: 'Pedro', section: 'solteiros', sort_order: 3 },
    { name: 'Ana & Rafael', section: 'namorando', sort_order: 1 },
    { name: 'Camila & Bruno', section: 'namorando', sort_order: 2 },
    { name: 'Fernanda & Tiago', section: 'noivos', sort_order: 1 },
    { name: 'Juliana & Marcos', section: 'casados', sort_order: 1 },
  ],
  pregnancy: [
    { name: 'Beatriz', sort_order: 1 },
    { name: 'Carla', sort_order: 2 },
    { name: 'Patrícia', sort_order: 3 },
  ],
  world: [
    {
      title: 'Valor do dólar em 31/12/2027',
      tag: 'Economia',
      response_type: 'open',
      options_json: [],
      placeholder: 'Ex: R$ 5,85',
      sort_order: 1,
    },
    {
      title: 'Quem vence a Copa do Brasil 2027?',
      tag: 'Esporte',
      response_type: 'open',
      options_json: [],
      placeholder: 'Digite o time campeão',
      sort_order: 2,
    },
    {
      title: 'Quem vence a Libertadores 2027?',
      tag: 'Esporte',
      response_type: 'options',
      options_json: [
        'Flamengo',
        'Palmeiras',
        'Botafogo',
        'Atlético-MG',
        'Outro time brasileiro',
        'Time estrangeiro',
      ],
      placeholder: '',
      sort_order: 3,
    },
    {
      title: 'Neymar vai ter outro filho em 2027?',
      tag: 'Celebridades',
      response_type: 'options',
      options_json: ['Sim, com certeza', 'Não'],
      placeholder: '',
      sort_order: 4,
    },
  ],
  custom: [
    { text: 'Pelo menos duas pessoas do grupo vão mudar de cidade em 2027' },
    { text: 'Alguém da galera vai entrar na fase fitness e correr uma meia maratona' },
  ],
};

function normalizeNameKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function hashAnonToken(token) {
  return crypto
    .createHash('sha256')
    .update(`previsoes-anon-v1:${String(token)}`)
    .digest('hex');
}

function parseTopicRow(row) {
  let options = [];
  if (Array.isArray(row.options_json)) {
    options = row.options_json;
  } else if (typeof row.options_json === 'string') {
    try {
      options = JSON.parse(row.options_json || '[]');
    } catch {
      options = [];
    }
  }
  return {
    id: Number(row.id),
    title: row.title,
    tag: row.tag,
    response_type: row.response_type,
    options,
    placeholder: row.placeholder || '',
    sort_order: Number(row.sort_order || 0),
    created_at: row.created_at,
  };
}

module.exports = {
  RELATIONSHIP_SECTIONS,
  PREGNANCY_OPTIONS,
  STARTER_SEED,
  normalizeNameKey,
  hashAnonToken,
  parseTopicRow,
};
