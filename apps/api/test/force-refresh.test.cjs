const assert = require("node:assert/strict");
const { test } = require("node:test");
const { ValidationPipe } = require("@nestjs/common");
const { TrackStreamQueryDto } = require("../dist/tracks/dto/track-query.dto.js");

// The options main.ts gives the global pipe. enableImplicitConversion turns
// "false" into true before a DTO's own @Transform sees it.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});
const read = (query) => pipe.transform(query, { type: "query", metatype: TrackStreamQueryDto });

test("forceRefresh is only on when the query says so", async () => {
  for (const value of ["true", "1"]) {
    assert.equal((await read({ forceRefresh: value })).forceRefresh, true, value);
  }
  // A refresh asks every provider again and replaces the stored lyrics
  for (const value of ["false", "0", "no", ""]) {
    assert.equal((await read({ forceRefresh: value })).forceRefresh, false, `"${value}"`);
  }
  assert.equal((await read({})).forceRefresh, undefined);
});
