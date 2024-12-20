CREATE TABLE "trackr_containers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" varchar(256),
	"name" varchar(256),
	"parent" varchar(256)
);
