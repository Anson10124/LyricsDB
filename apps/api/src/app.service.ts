import { Inject, Injectable, Logger } from "@nestjs/common";
import { sql, type DatabaseClient } from "@repo/database";
import { DATABASE_CONNECTION } from "./database/database.constants";

// Without an answer by then, the database counts as unreachable. postgres.js
// would otherwise wait up to its 30 s connect timeout.
const DATABASE_CHECK_TIMEOUT_MS = 3000;

export interface HealthStatus {
  status: "ok" | "error";
  message: string;
  database: "ok" | "unreachable";
  timestamp: string;
}

@Injectable()
export class AppService {
  private readonly logger = new Logger(AppService.name);

  constructor(
    @Inject(DATABASE_CONNECTION) private readonly db: DatabaseClient,
  ) {}

  getInfo() {
    return {
      service: "LyricsDB API",
      version: "0.0.1",
      status: "operational",
      endpoints: {
        system: {
          server: "GET /",
          health: "GET /health",
        },
        tracks: {
          getOrSync:
            "GET /api/tracks?platform={spotify|apple|deezer|netease|qq|youtube}&id={id} (or ?url={link})",
          search: "GET /api/tracks/search?q={search_term}&limit={limit}",
          exists:
            "POST /api/tracks/exists { ids: [{ platform, id }] }",
          getById: "GET /api/tracks/{id}",
        },
        lyrics: {
          getByTrackId:
            "GET /api/tracks/{id}/lyrics?format={json|ttml|lrc|...}",
          getOrSyncLyrics:
            "GET /api/lyrics?platform={platform}&id={id}&format={format} (or ?url={link}&format={format})",
          streamLogs:
            "GET /api/lyrics/stream?url={link}&format={format} (Server-Sent Events)",
        },
        resolver: {
          resolve: "GET /api/resolver?url={streaming_link}",
          sample: "GET /api/resolver/sample",
        },
      },
    };
  }

  // Whether the API can answer requests: nearly every endpoint needs the
  // database, so it is asked too
  async getHealth(): Promise<HealthStatus> {
    const databaseOk = await this.databaseAnswers();
    return {
      status: databaseOk ? "ok" : "error",
      message: databaseOk
        ? "LyricsDB API is running"
        : "LyricsDB API can't reach its database",
      database: databaseOk ? "ok" : "unreachable",
      timestamp: new Date().toISOString(),
    };
  }

  private async databaseAnswers(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`no answer within ${DATABASE_CHECK_TIMEOUT_MS} ms`)),
        DATABASE_CHECK_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([this.db.execute(sql`select 1`), timeout]);
      return true;
    } catch (err) {
      this.logger.warn(
        `Health check: database unreachable (${err instanceof Error ? err.message : String(err)})`,
      );
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
