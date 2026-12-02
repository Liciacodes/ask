-- AlterTable
-- When a reminder was marked done, from its notification's Done or its card; null while it isn't.
ALTER TABLE "reminders" ADD COLUMN "done_at" TIMESTAMPTZ(3);
