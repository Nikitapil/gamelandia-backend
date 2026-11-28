BEGIN;

ALTER TABLE "StarfallGame" ADD COLUMN "winnerId" INTEGER
    REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

WITH winners AS (
    SELECT game."id", player->>'id' AS user_id
    FROM "StarfallGame" AS game
    CROSS JOIN LATERAL jsonb_array_elements(game."state"->'players') AS player
    WHERE game."status" = 'finished' AND player->>'isWinner' = 'true'
)
UPDATE "StarfallGame" AS game
SET "winnerId" = account."id"
FROM winners
JOIN "User" AS account ON account."id"::text = winners.user_id
WHERE game."id" = winners."id";

COMMIT;
