-- Allow the 'investment' classification on entries.
-- schema.sql already lists it, but databases created before it was added
-- still have the old check, which rejects investment entries.
alter table entries drop constraint if exists entries_classification_check;
alter table entries add constraint entries_classification_check
  check (classification in ('need', 'want', 'luxury', 'savings', 'investment'));
