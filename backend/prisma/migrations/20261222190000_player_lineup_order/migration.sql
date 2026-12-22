ALTER TABLE "players"
ADD COLUMN "batting_order" INTEGER NOT NULL DEFAULT 99,
ADD COLUMN "bowling_order" INTEGER;

CREATE INDEX "idx_players_team_batting_order"
ON "players"("team_id", "batting_order");
