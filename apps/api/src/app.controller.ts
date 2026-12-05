import { Controller, Get, HttpStatus, Res } from "@nestjs/common";
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import type { Response } from "express";
import { AppService, type HealthStatus } from "./app.service";

const healthSchema = (status: string, message: string, database: string) => ({
  type: "object" as const,
  properties: {
    status: { type: "string", example: status },
    message: { type: "string", example: message },
    database: { type: "string", example: database },
    timestamp: { type: "string", example: "2026-08-20T22:31:20.790Z" },
  },
});

@ApiTags("System")
@Controller(["api", ""])
export class AppController {
  constructor(private readonly appService: AppService) {}

  @ApiOperation({
    summary: "API Service Information & Endpoints",
    description:
      "Returns metadata, versioning information, and available endpoint directory.",
  })
  @ApiOkResponse({
    description: "API operational info and service metadata",
    schema: {
      type: "object",
      properties: {
        service: { type: "string", example: "LyricsDB API" },
        version: { type: "string", example: "1.0.0" },
        status: { type: "string", example: "operational" },
        endpoints: { type: "object" },
      },
    },
  })
  @Get()
  getRoot() {
    return this.appService.getInfo();
  }

  @ApiOperation({
    summary: "Health Check",
    description:
      "Whether the API is up and can reach its database. Answers 503 when the database doesn't answer within 3 seconds.",
  })
  @ApiOkResponse({
    description: "The API and its database are working",
    schema: healthSchema("ok", "LyricsDB API is running", "ok"),
  })
  @ApiServiceUnavailableResponse({
    description: "The API is running but can't reach its database",
    schema: healthSchema(
      "error",
      "LyricsDB API can't reach its database",
      "unreachable",
    ),
  })
  @Get("health")
  async getHealth(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthStatus> {
    const health = await this.appService.getHealth();
    // Same body either way, so uptime monitors can read both
    if (health.status !== "ok") res.status(HttpStatus.SERVICE_UNAVAILABLE);
    return health;
  }
}
