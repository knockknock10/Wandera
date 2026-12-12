const { afterEach, beforeEach, describe, it, mock } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const mongoose = require("mongoose");
const Listing = require("../models/listing");
const Review = require("../models/review");
const reviewsRouter = require("../routes/reviews");

describe("review deletion", () => {
  const authorId = new mongoose.Types.ObjectId();
  const otherUserId = new mongoose.Types.ObjectId();
  const listingId = new mongoose.Types.ObjectId().toString();
  const otherListingId = new mongoose.Types.ObjectId().toString();
  const missingListingId = new mongoose.Types.ObjectId().toString();
  const reviewId = new mongoose.Types.ObjectId().toString();
  const otherReviewId = new mongoose.Types.ObjectId().toString();
  let listings, reviews, server, baseUrl;

  beforeEach(async () => {
    listings = new Map([
      [listingId, { _id: listingId, reviews: [reviewId, otherReviewId] }],
      [otherListingId, { _id: otherListingId, reviews: [] }],
    ]);
    reviews = new Map([
      [reviewId, { _id: reviewId, author: authorId }],
      [otherReviewId, { _id: otherReviewId, author: otherUserId }],
    ]);

    // Isolate database I/O while exercising the real router, authorization and controller.
    const detach = (listing, update) => {
      if (!listing) return null;
      listing.reviews = listing.reviews.filter((id) => id !== update.$pull.reviews);
      return listing;
    };
    mock.method(Listing, "findByIdAndUpdate", async (id, update) => detach(listings.get(id), update));
    mock.method(Listing, "findOneAndUpdate", async (filter, update) => {
      const listing = listings.get(filter._id);
      if (!listing || !listing.reviews.includes(filter.reviews)) return null;
      return detach(listing, update);
    });
    mock.method(Review, "findById", async (id) => reviews.get(id) || null);
    mock.method(Review, "findByIdAndDelete", async (id) => {
      const review = reviews.get(id) || null;
      reviews.delete(id);
      return review;
    });

    const app = express();
    app.use((req, res, next) => {
      const userId = req.get("X-Test-User");
      req.user = userId ? { _id: new mongoose.Types.ObjectId(userId) } : null;
      req.isAuthenticated = () => Boolean(req.user);
      req.session = {};
      req.flash = () => {};
      next();
    });
    app.use("/listings/:id/reviews", reviewsRouter);
    app.use((err, req, res, next) => res.status(err.statusCode || 500).send(err.message));
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    mock.restoreAll();
  });

  const remove = (parentId, targetId = reviewId, userId = authorId) => fetch(
    `${baseUrl}/listings/${parentId}/reviews/${targetId}`,
    {
      method: "DELETE",
      redirect: "manual",
      headers: userId ? { "X-Test-User": userId.toString() } : {},
    },
  );

  it("deletes an author's review from its actual listing only", async () => {
    const response = await remove(listingId);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), `/listings/${listingId}`);
    assert.equal(reviews.has(reviewId), false);
    assert.deepEqual(listings.get(listingId).reviews, [otherReviewId]);
    assert.equal(reviews.has(otherReviewId), true);
  });

  for (const [label, parentId] of [["another listing", otherListingId], ["a missing listing", missingListingId]]) {
    it(`rejects a review URL scoped to ${label} without deleting data`, async () => {
      const before = structuredClone([...listings]);
      const response = await remove(parentId);
      assert.equal(response.status, 404);
      assert.equal(reviews.has(reviewId), true);
      assert.deepEqual([...listings], before);
      assert.equal(Review.findByIdAndDelete.mock.callCount(), 0);
    });
  }

  it("preserves author authorization", async () => {
    const response = await remove(listingId, reviewId, otherUserId);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), `/listings/${listingId}`);
    assert.equal(reviews.has(reviewId), true);
    assert.deepEqual(listings.get(listingId).reviews, [reviewId, otherReviewId]);
  });

  it("requires login before deleting a review", async () => {
    const response = await remove(listingId, reviewId, null);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "/login");
    assert.equal(reviews.has(reviewId), true);
  });

  it("keeps the listing intact when the review does not exist", async () => {
    const response = await remove(listingId, new mongoose.Types.ObjectId().toString());
    assert.equal(response.status, 302);
    assert.deepEqual(listings.get(listingId).reviews, [reviewId, otherReviewId]);
    assert.equal(reviews.size, 2);
  });
});
