CREATE TABLE IF NOT EXISTS "request_stats" (
  "client" varchar(16) NOT NULL,
  "user_agent" varchar(256) DEFAULT '' NOT NULL,
  "count" bigint DEFAULT 0 NOT NULL,
  "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "request_stats_client_user_agent_pk" PRIMARY KEY ("client", "user_agent")
);
