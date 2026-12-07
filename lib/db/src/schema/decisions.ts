import { pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

// Append-only operator decision log: records how an operator responded to a
// recommendation. Decisions are never executed by the system.
export const decisionsTable = pgTable("decisions", {
  id: serial("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  mode: text("mode").notNull(),
  scenario: text("scenario").notNull(),
  periodTime: text("period_time").notNull(),
  impactId: text("impact_id").notNull(),
  impactName: text("impact_name").notNull(),
  severity: text("severity").notNull(),
  recommendation: text("recommendation").notNull(),
  decision: text("decision").notNull(),
  operator: text("operator").notNull(),
  note: text("note").notNull().default(""),
});

export type Decision = typeof decisionsTable.$inferSelect;
export type InsertDecision = typeof decisionsTable.$inferInsert;
