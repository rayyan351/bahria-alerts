CREATE TABLE "enrollments" (
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"muted" boolean DEFAULT false NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enrollments_user_id_course_id_pk" PRIMARY KEY("user_id","course_id")
);
--> statement-breakpoint
CREATE TABLE "item_status" (
	"user_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"submitted" boolean NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "item_status_user_id_item_id_pk" PRIMARY KEY("user_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "portal_accounts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"enrollment" text NOT NULL,
	"campus_id" text DEFAULT '2' NOT NULL,
	"sealed_password" text,
	"status" text DEFAULT 'active' NOT NULL,
	"login_failures" integer DEFAULT 0 NOT NULL,
	"survey_locked_at" timestamp with time zone,
	"next_check_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_sign_in_at" timestamp with time zone,
	"last_error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "portal_accounts_enrollment_unique" UNIQUE("enrollment")
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"device_label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_success_at" timestamp with time zone,
	"failures" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "user_id" uuid;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_status" ADD CONSTRAINT "item_status_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_status" ADD CONSTRAINT "item_status_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_accounts" ADD CONSTRAINT "portal_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "enrollments_course_idx" ON "enrollments" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "portal_accounts_next_check_idx" ON "portal_accounts" USING btree ("next_check_at");--> statement-breakpoint
CREATE INDEX "push_subscriptions_user_idx" ON "push_subscriptions" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_user_idx" ON "events" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "events_course_idx" ON "events" USING btree ("course_id");--> statement-breakpoint
-- Data moves (hand-written). The owner's submission flags move to item_status before the column goes.
INSERT INTO "item_status" ("user_id", "item_id", "submitted", "checked_at")
SELECT u."id", i."id", i."owner_submitted", i."last_seen_at" FROM "items" i CROSS JOIN "users" u
WHERE u."is_owner" AND i."owner_submitted" IS NOT NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Owner-only events become personal events of the owner.
UPDATE "events" SET "audience" = 'personal', "user_id" = (SELECT "id" FROM "users" WHERE "is_owner" LIMIT 1) WHERE "audience" = 'owner';--> statement-breakpoint
-- Existing users keep following every known course until their own account lists their courses.
INSERT INTO "enrollments" ("user_id", "course_id") SELECT u."id", c."id" FROM "users" u CROSS JOIN "courses" c ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Global sign-in and survey state is now per account (portal_accounts).
DELETE FROM "app_state" WHERE "key" IN ('paused_login', 'login_failures', 'survey_lock');--> statement-breakpoint
ALTER TABLE "items" DROP COLUMN "owner_submitted";