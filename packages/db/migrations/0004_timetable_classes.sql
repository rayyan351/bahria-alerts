CREATE TABLE "timetable_classes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"week_day" integer NOT NULL,
	"start_minute" integer NOT NULL,
	"minutes" integer NOT NULL,
	"offered_course_id" text NOT NULL,
	"course_title" text NOT NULL,
	"course_code" text,
	"room" text
);
--> statement-breakpoint
ALTER TABLE "timetable_classes" ADD CONSTRAINT "timetable_classes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "timetable_classes_user_idx" ON "timetable_classes" USING btree ("user_id");