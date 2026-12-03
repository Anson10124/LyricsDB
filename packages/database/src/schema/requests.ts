import type { RequestClient } from "@repo/types";
import {
  bigint,
  pgTable,
  primaryKey,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";

// Longer user agents are cut to this many characters before they're counted
export const REQUEST_USER_AGENT_MAX_LENGTH = 256;

// Running API request counts, one row per kind of client and user agent
export const requestStats = pgTable(
  "request_stats",
  {
    client: varchar("client", { length: 16 }).$type<RequestClient>().notNull(),
    // Empty when the request sent none
    userAgent: varchar("user_agent", { length: REQUEST_USER_AGENT_MAX_LENGTH })
      .default("")
      .notNull(),
    count: bigint("count", { mode: "number" }).default(0).notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.client, table.userAgent] })],
);

export type RequestStatsRow = typeof requestStats.$inferSelect;
export type NewRequestStatsRow = typeof requestStats.$inferInsert;
