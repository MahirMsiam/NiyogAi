/** One unique phrase per seeded knowledge document; tests search for it to prove who can and cannot retrieve it. */
export type KnowledgeMarker = {
  key: string;
  level: 0 | 1 | 2 | 3 | 4 | 5;
  lang: 'bn' | 'en';
  marker: string;
};

const TOPICS: { key: string; level: KnowledgeMarker['level'] }[] = [
  { key: 'about', level: 0 },
  { key: 'apply', level: 0 },
  { key: 'stages', level: 1 },
  { key: 'viva', level: 1 },
  { key: 'joining', level: 2 },
  { key: 'leave', level: 2 },
  { key: 'field', level: 3 },
  { key: 'expenses', level: 3 },
  { key: 'grades', level: 4 },
  { key: 'succession', level: 5 },
];

export const KNOWLEDGE_MARKERS: KnowledgeMarker[] = TOPICS.flatMap((t) =>
  (['bn', 'en'] as const).map((lang) => ({
    key: t.key,
    level: t.level,
    lang,
    marker: `kbmarker ${t.key} level${t.level} ${lang}`,
  })),
);
