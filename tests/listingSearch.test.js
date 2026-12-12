const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const Listing = require("../models/listing");
const { index } = require("../controllers/listings");

test("listing search handles repeated and literal query parameters", async (t) => {
  const filters = [];
  t.mock.method(Listing, "find", async (filter) => {
    filters.push(filter);
    return [];
  });
  const app = express();
  app.get("/listings", (req, res, next) => {
    res.render = (_view, data) => res.json(data);
    Promise.resolve(index(req, res)).catch(next);
  });
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ message: err.message }));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.closeAllConnections(); server.close(); });
  await new Promise(resolve => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/listings";
  const repeated = await fetch(url + "?q=one&q=two");
  assert.equal(repeated.status, 400);
  await repeated.json();
  assert.equal(filters.length, 0);
  const literal = await fetch(url + "?q=" + encodeURIComponent("  a.*  "));
  assert.equal(literal.status, 200);
  assert.equal((await literal.json()).q, "a.*");
  assert.equal(filters[0].$or[0].title.$regex, "a\\.\\*");
  const empty = await fetch(url);
  assert.equal(empty.status, 200);
  await empty.json();
  assert.deepEqual(filters[1], {});
});
