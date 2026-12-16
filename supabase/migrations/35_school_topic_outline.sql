-- 35_school_topic_outline.sql
-- Gives school-level note topics the same "learning objectives" and "in this topic"
-- lists that the tutor-written topics have (see migration 26). Additive; run once.

alter table public.school_topics
  add column if not exists learning_objectives jsonb not null default '[]'::jsonb,
  add column if not exists subtopics jsonb not null default '[]'::jsonb;

alter table public.school_topics drop constraint if exists school_topics_objectives_is_array;
alter table public.school_topics add constraint school_topics_objectives_is_array
  check (jsonb_typeof(learning_objectives) = 'array');

alter table public.school_topics drop constraint if exists school_topics_subtopics_is_array;
alter table public.school_topics add constraint school_topics_subtopics_is_array
  check (jsonb_typeof(subtopics) = 'array');
