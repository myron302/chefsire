// All displayed statistics describe the same full, authorized review list.
type RatingEntry = { rating: number };
export function isRecipeReviewList(value: unknown): value is Array<RatingEntry & { id: string }> {
  return Array.isArray(value) && value.every((entry: unknown) => {
    if (!entry || typeof entry !== "object") return false;
    const { id, rating } = entry as { id?: unknown; rating?: unknown };
    return typeof id === "string" && id.length > 0 &&
      typeof rating === "number" && Number.isInteger(rating) && rating >= 1 && rating <= 5;
  });
}

export function summarizeRecipeReviews(reviews: readonly RatingEntry[]) {
  const buckets: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let total = 0;
  for (const { rating } of reviews) {
    buckets[rating]++;
    total += rating;
  }
  return { count: reviews.length, average: reviews.length ? total / reviews.length : null, buckets };
}
