const assert = require("node:assert/strict");
const { test } = require("node:test");
const { ValidationPipe } = require("@nestjs/common");
const { TrackStreamQueryDto } = require("../dist/tracks/dto/track-query.dto.js");

// With the options main.ts gives the global pipe
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});
const accepts = (query) =>
  pipe.transform(query, { type: "query", metatype: TrackStreamQueryDto }).then(
    () => true,
    (err) => {
      assert.equal(err.getStatus(), 400);
      return false;
    },
  );

test("an unknown lyrics format is refused, not answered in another one", async () => {
  for (const format of ["json", "ttml", "lrc", "lrca2", "yrc", "qrc", "eslrc", "ass", "lyl", "lys", "lqe", "TTML"]) {
    assert.equal(await accepts({ format }), true, format);
  }
  for (const format of ["srt", "lrc2", "."]) {
    assert.equal(await accepts({ format }), false, format);
  }
});
