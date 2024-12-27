ALTER TABLE "trackr_containers" ADD COLUMN "trashed" boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE "trackr_containers" DROP COLUMN "parent";