-- Fee emails to students: the schedule when a plan is made, and a reminder 2 days before each due date
ALTER TABLE "FeePlan" ADD COLUMN "scheduleEmailedAt" TIMESTAMP(3);
ALTER TABLE "Instalment" ADD COLUMN "reminderEmailedAt" TIMESTAMP(3);
