const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Logger } = require("@nestjs/common");
const { StorageService } = require("../dist/storage/storage.service.js");

Logger.overrideLogger(false);

// Invented words
const lyrics = [[[1, 1000, 350, "Zorb "], [1, 1400, 350, "ul"], "one", "zoru"]];

// The service over a bucket kept in memory. Two services on one bucket are two
// processes: the second hasn't got the first one's copies in memory.
function storageOn(files, { down = false } = {}) {
  const service = new StorageService();
  service.bucket = "lyrics-bucket";
  service.s3Client = {
    send: async (command) => {
      if (down) throw new Error("connect ECONNREFUSED");
      const { Bucket, Key, Body } = command.input;
      assert.equal(Bucket, "lyrics-bucket");
      switch (command.constructor.name) {
        case "PutObjectCommand":
          files.set(Key, Body);
          return {};
        case "DeleteObjectCommand":
          files.delete(Key);
          return {};
        default:
          if (!files.has(Key)) throw new Error("NoSuchKey");
          return { Body: { transformToString: async () => files.get(Key) } };
      }
    },
  };
  return service;
}

test("lyrics saved to the bucket are read back unchanged by another process", async () => {
  const files = new Map();
  const path = await storageOn(files).saveLyrics("791f8b9b-9593-46ce-9852-b1801d88a5d1", lyrics);

  assert.equal(path, "lyrics/791f8b9b-9593-46ce-9852-b1801d88a5d1.json");
  assert.deepEqual([...files.keys()], [path]);
  assert.deepEqual(await storageOn(files).getLyrics(path), lyrics);
});

test("a bucket that can't be reached reads as no lyrics, but a save there fails", async () => {
  const service = storageOn(new Map(), { down: true });

  assert.equal(await service.getLyrics("lyrics/a.json"), null);
  // The caller must not store a path to a file that was never written
  await assert.rejects(service.saveLyrics("a", lyrics), /ECONNREFUSED/);
});

test("deleted lyrics are gone from the bucket and from memory", async () => {
  const files = new Map();
  const service = storageOn(files);
  const path = await service.saveLyrics("a", lyrics);
  await service.saveLyrics("b", lyrics);

  await service.deleteLyrics(path);

  assert.deepEqual([...files.keys()], ["lyrics/b.json"]);
  assert.equal(await service.getLyrics(path), null);
});
