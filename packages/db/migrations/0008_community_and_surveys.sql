CREATE TABLE "community_services" (
	"user_id" uuid NOT NULL,
	"activity_key" text NOT NULL,
	"semester" text NOT NULL,
	"organization" text NOT NULL,
	"job_title" text,
	"completed_on" date,
	"hours" real NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "community_services_user_id_activity_key_pk" PRIMARY KEY("user_id","activity_key"),
	CONSTRAINT "community_services_hours" CHECK ("community_services"."hours" >= 0)
);
--> statement-breakpoint
CREATE TABLE "survey_forms" (
	"form_name" text PRIMARY KEY NOT NULL,
	"form_number" integer,
	"questions" jsonb NOT NULL,
	"seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "survey_pending" (
	"user_id" uuid NOT NULL,
	"survey_key" text NOT NULL,
	"semester" text NOT NULL,
	"form_name" text NOT NULL,
	"course_label" text NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "survey_pending_user_id_survey_key_pk" PRIMARY KEY("user_id","survey_key")
);
--> statement-breakpoint
CREATE TABLE "survey_prefs" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'manual' NOT NULL,
	"prefs" jsonb NOT NULL,
	"confirmed_at" timestamp with time zone,
	"stopped_reason" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "survey_prefs_mode" CHECK ("survey_prefs"."mode" IN ('manual', 'auto'))
);
--> statement-breakpoint
CREATE TABLE "survey_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"survey_key" text NOT NULL,
	"form_name" text NOT NULL,
	"course_label" text NOT NULL,
	"preset" text NOT NULL,
	"outcome" text NOT NULL,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "survey_submissions_outcome" CHECK ("survey_submissions"."outcome" IN ('accepted', 'not_accepted', 'unanswerable', 'error'))
);
--> statement-breakpoint
ALTER TABLE "portal_accounts" ADD COLUMN "community_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "community_services" ADD CONSTRAINT "community_services_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_pending" ADD CONSTRAINT "survey_pending_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_prefs" ADD CONSTRAINT "survey_prefs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_submissions" ADD CONSTRAINT "survey_submissions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "survey_submissions_user_idx" ON "survey_submissions" USING btree ("user_id","created_at");