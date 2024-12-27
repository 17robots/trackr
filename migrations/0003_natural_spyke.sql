CREATE TABLE "trackr_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" varchar(256),
	"name" varchar(256),
	"trashed" boolean DEFAULT false,
	"type" varchar DEFAULT 'none',
	"model" varchar,
	"order" integer,
	"width" integer DEFAULT 1,
	"height" integer DEFAULT 1
);
