ALTER TABLE cards ADD COLUMN task_number INTEGER;

UPDATE cards
SET task_number = (
  SELECT COUNT(*)
  FROM cards c2
  JOIN columns col2 ON col2.id = c2.column_id
  JOIN columns col1 ON col1.id = cards.column_id
  WHERE col2.board_id = col1.board_id
    AND (
      c2.created_at < cards.created_at
      OR (c2.created_at = cards.created_at AND c2.id <= cards.id)
    )
);
