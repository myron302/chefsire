import assert from "node:assert/strict";
import { test } from "node:test";
import { isRecipeReviewList, summarizeRecipeReviews } from "./recipe-review-summary.ts";

test("empty successful review list is not rated", () => {
  assert.equal(isRecipeReviewList([]), true);
  assert.deepEqual(summarizeRecipeReviews([]), { count: 0, average: null, buckets: {1:0,2:0,3:0,4:0,5:0} });
});
test("one review yields one review and matching five-spoon count", () => {
  const reviews = [{id:"review-1",rating:5}];
  assert.equal(isRecipeReviewList(reviews), true);
  assert.deepEqual(summarizeRecipeReviews(reviews), { count: 1, average: 5, buckets: {1:0,2:0,3:0,4:0,5:1} });
});
test("multiple reviews use the same list for count, mean and distribution", () => {
  const reviews = [5,5,3,1].map((rating,i) => ({id:String(i),rating}));
  assert.equal(isRecipeReviewList(reviews), true);
  assert.deepEqual(summarizeRecipeReviews(reviews), {count:4,average:3.5,buckets:{1:1,2:0,3:1,4:0,5:2}});
});
test("malformed success payload does not masquerade as an empty or valid list", () => {
  for (const payload of [null,{}, {reviews:[]}, [null], [{id:"x",rating:"5"}], [{id:"x",rating:0}], [{id:"x",rating:6}], [{rating:5}], [{id:"",rating:5}], [{id:"x",rating:2.5}]]) {
    assert.equal(isRecipeReviewList(payload),false);
  }
});
