CREATE TABLE "exam_seating" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"fingerprint" text,
	"tables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"published_at" timestamp with time zone,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "exam_seating_state" CHECK ("exam_seating"."state" IN ('none', 'published'))
);
--> statement-breakpoint
CREATE TABLE "result_semesters" (
	"user_id" uuid NOT NULL,
	"label" text NOT NULL,
	"position" integer NOT NULL,
	"gpa" double precision,
	"cgpa" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_semesters_user_id_label_pk" PRIMARY KEY("user_id","label"),
	CONSTRAINT "result_semesters_gpa_range" CHECK (("result_semesters"."gpa" IS NULL OR "result_semesters"."gpa" BETWEEN 0 AND 4) AND ("result_semesters"."cgpa" IS NULL OR "result_semesters"."cgpa" BETWEEN 0 AND 4))
);
--> statement-breakpoint
ALTER TABLE "result_snapshots" ADD COLUMN "semester" text;--> statement-breakpoint
ALTER TABLE "result_snapshots" ADD COLUMN "credit_hours" real;--> statement-breakpoint
ALTER TABLE "result_snapshots" ADD COLUMN "grade_points" double precision;--> statement-breakpoint
ALTER TABLE "exam_seating" ADD CONSTRAINT "exam_seating_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_semesters" ADD CONSTRAINT "result_semesters_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;