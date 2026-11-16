ALTER TABLE "attendance_snapshots" ADD COLUMN "credit_hours" real;--> statement-breakpoint
ALTER TABLE "attendance_snapshots" ADD COLUMN "weekly_hours" real;--> statement-breakpoint
ALTER TABLE "attendance_snapshots" ADD COLUMN "session_hours" real;--> statement-breakpoint
ALTER TABLE "attendance_snapshots" ADD COLUMN "schedule_source" text;--> statement-breakpoint
ALTER TABLE "attendance_snapshots" ADD COLUMN "schedule_checked_at" timestamp with time zone;