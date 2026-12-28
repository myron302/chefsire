// client/src/components/RecipeReviews.tsx
import React, { useState, useEffect } from "react";
import { SpoonRating } from "./SpoonRating";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { Badge } from "./ui/badge";
import { ThumbsUp, Camera, X, Loader2 } from "lucide-react";
import { useUser } from "@/contexts/UserContext";
import { IMAGE_UPLOAD_ACCEPT } from "@shared/media-types";
import { PolicyImg } from "@/components/ui/policy-img";
import { MEDIA_PLACEHOLDER } from "@/lib/image-fallback";
import { summarizeRecipeReviews, isRecipeReviewList } from "./recipe-review-summary";

interface ReviewPhoto {
  id: string;
  photoUrl: string;
  caption: string | null;
}

interface ReviewUser {
  id: string;
  username: string;
  displayName: string;
  avatar: string | null;
  royalTitle: string | null;
}

interface Review {
  id: string;
  recipeId: string;
  userId: string;
  rating: number;
  reviewText: string | null;
  helpfulCount: number;
  createdAt: string;
  updatedAt: string;
  user: ReviewUser;
  photos: ReviewPhoto[];
  isHelpful?: boolean;
}

function normalizeReview(rawReview: any): Review {
  const safeRawReview = (rawReview && typeof rawReview === "object") ? rawReview : {};
  const safeUser = (safeRawReview.user && typeof safeRawReview.user === "object")
    ? safeRawReview.user
    : {};

  return {
    ...safeRawReview,
    user: {
      id: typeof safeUser.id === "string" ? safeUser.id : "",
      username: typeof safeUser.username === "string" ? safeUser.username : "Unknown",
      displayName: typeof safeUser.displayName === "string" ? safeUser.displayName : null,
      avatar: typeof safeUser.avatar === "string" ? safeUser.avatar : null,
      royalTitle: typeof safeUser.royalTitle === "string" ? safeUser.royalTitle : null,
    },
    photos: Array.isArray(safeRawReview.photos) ? safeRawReview.photos : [],
  };
}

interface RecipeReviewsProps {
  recipeId: string;
  averageRating?: number;
  reviewCount?: number;
}

export function RecipeReviews({ recipeId }: RecipeReviewsProps) {
  const { user } = useUser();
  // The authorized list and pending requests belong to one recipe and viewer only.
  return <RecipeReviewsForViewer key={JSON.stringify([recipeId, user?.id ?? null])} recipeId={recipeId} />;
}

function RecipeReviewsForViewer({ recipeId }: Pick<RecipeReviewsProps, "recipeId">) {
  const { user } = useUser();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading");
  const [showReviewForm, setShowReviewForm] = useState(false);
  const [newRating, setNewRating] = useState(5);
  const [newReviewText, setNewReviewText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    async function fetchReviews() {
      try {
        const response = await fetch(`/api/reviews/recipe/${encodeURIComponent(recipeId)}`, {
          credentials: "include",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Review list unavailable");
        const data: unknown = await response.json();
        if (!isRecipeReviewList(data)) throw new Error("Invalid review list");
        if (active) {
          setReviews(data.map(normalizeReview));
          setLoadState("ready");
        }
      } catch (error) {
        if (active) {
          console.error("Error fetching reviews:", error);
          setReviews([]);
          setLoadState("failed");
        }
      }
    }
    void fetchReviews();
    return () => { active = false; controller.abort(); };
  }, [recipeId]);

  const submitReview = async () => {
    if (!user) {
      console.error("❌ No user logged in");
      alert("You must be logged in to submit a review");
      return;
    }

    try {
      setSubmitting(true);

      const requestData = {
        recipeId,
        rating: newRating,
        reviewText: newReviewText.trim() || null,
      };

      console.log("📤 Submitting review:", requestData);

      const response = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(requestData),
      });

      console.log("📥 Response status:", response.status, response.statusText);

      if (response.ok) {
        const successPayloadText = await response.text();
        try {
          if (successPayloadText) JSON.parse(successPayloadText);
        } catch (parseError) {
          console.error("❌ Failed to parse success response JSON:", {
            parseError,
            successPayloadText,
          });
          throw new Error("Server returned an invalid success payload");
        }

        console.log("✅ Review created successfully");
        // Refresh the authoritative list; do not mix a mutation response into its summary.
        setNewRating(5);
        setNewReviewText("");
        setShowReviewForm(false);
        // Trigger a page refresh or emit event to update recipe rating
        window.location.reload();
      } else {
        const rawErrorText = await response.text();
        let parsedErrorData: unknown = { error: "Unknown error" };
        try {
          parsedErrorData = rawErrorText ? JSON.parse(rawErrorText) : { error: "Unknown error" };
        } catch {
          parsedErrorData = {
            error: "Unknown error",
            details: rawErrorText || "No error body returned",
          };
        }
        const errorData = (parsedErrorData && typeof parsedErrorData === "object")
          ? parsedErrorData
          : { error: "Unknown error" };
        console.error("❌ Parsed review error object:", parsedErrorData);
        console.error("❌ Raw review error payload:", rawErrorText || "<empty>");
        console.error("❌ Review submission failed:", {
          status: response.status,
          statusText: response.statusText,
          errorData,
          requestData,
        });

        // Detailed error message
        const errorMsg = `Failed to create review:

Error: ${errorData.error || "Unknown"}
Details: ${errorData.details || "None"}
Code: ${errorData.code || "N/A"}
Constraint: ${errorData.constraint || "N/A"}

Recipe ID: ${requestData.recipeId}
Rating: ${requestData.rating}

Check browser console (F12) for full details.`;

        alert(errorMsg);
      }
    } catch (error) {
      console.error("❌ Error submitting review (network/parse error):", error);
      console.error("Full error:", {
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
      alert(`Failed to submit review: ${error instanceof Error ? error.message : String(error)}\n\nCheck console for details.`);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleHelpful = async (reviewId: string, isCurrentlyHelpful: boolean) => {
    if (!user) return;

    try {
      const method = isCurrentlyHelpful ? "DELETE" : "POST";
      const response = await fetch(`/api/reviews/${reviewId}/helpful`, {
        method,
        credentials: "include",
      });

      if (response.ok) {
        // Update local state
        setReviews(
          reviews.map((r) =>
            r.id === reviewId
              ? {
                  ...r,
                  helpfulCount: r.helpfulCount + (isCurrentlyHelpful ? -1 : 1),
                  isHelpful: !isCurrentlyHelpful,
                }
              : r
          )
        );
      }
    } catch (error) {
      console.error("Error toggling helpful:", error);
    }
  };

  const uploadPhoto = async (reviewId: string, file: File) => {
    try {
      setUploadingPhoto(true);
      const formData = new FormData();
      formData.append("photo", file);

      const response = await fetch(`/api/reviews/${reviewId}/photos`, {
        method: "POST",
        credentials: "include",
        body: formData,
      });

      if (response.ok) {
        const newPhoto = await response.json();
        // Update review with new photo
        setReviews(
          reviews.map((r) =>
            r.id === reviewId ? { ...r, photos: [...r.photos, newPhoto] } : r
          )
        );
      } else {
        alert("Failed to upload photo");
      }
    } catch (error) {
      console.error("Error uploading photo:", error);
      alert("Failed to upload photo");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const userHasReviewed = user && reviews.some((r) => r.userId === user.id);
  const summary = loadState === "ready" ? summarizeRecipeReviews(reviews) : null;

  return (
    <div className="space-y-6">
      {/* Rating Summary */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between">
            <span>Reviews & Ratings</span>
            {user && loadState === "ready" && !userHasReviewed && (
              <Button onClick={() => setShowReviewForm(!showReviewForm)} size="sm">
                Write a Review
              </Button>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {summary ? <div className="flex items-center gap-6">
            <div className="text-center">
              <div className="text-4xl font-bold text-gray-900">
                {summary.average === null ? "Not rated" : summary.average.toFixed(1)}
              </div>
              {summary.average !== null && <SpoonRating value={summary.average} size="lg" className="justify-center mt-2" />}
              <div className="text-sm text-gray-600 mt-1">
                {summary.count} review{summary.count !== 1 ? "s" : ""}
              </div>
            </div>
            <div className="flex-1 space-y-2">
              {[5, 4, 3, 2, 1].map((stars) => {
                const count = summary.buckets[stars];
                const percentage = summary.count > 0 ? (count / summary.count) * 100 : 0;
                return (
                  <div key={stars} className="flex items-center gap-2">
                    <span className="text-sm w-12">{stars} 🥄</span>
                    <div className="flex-1 bg-gray-200 rounded-full h-2">
                      <div
                        className="bg-yellow-500 h-2 rounded-full transition-all"
                        style={{ width: `${percentage}%` }}
                      />
                    </div>
                    <span className="text-sm text-gray-600 w-8">{count}</span>
                  </div>
                );
              })}
            </div>
          </div> : <p role="status" className="text-sm text-gray-600">{loadState === "loading" ? "Loading ratings…" : "Ratings unavailable"}</p>}
        </CardContent>
      </Card>

      {/* Review Form */}
      {showReviewForm && user && loadState === "ready" && (
        <Card>
          <CardHeader>
            <CardTitle>Write Your Review</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-2">Your Rating</label>
              <SpoonRating
                value={newRating}
                interactive
                onChange={setNewRating}
                size="xl"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">
                Your Review (Optional)
              </label>
              <Textarea
                value={newReviewText}
                onChange={(e) => setNewReviewText(e.target.value)}
                placeholder="Share your experience with this recipe..."
                rows={4}
                className="w-full"
              />
            </div>
            <div className="flex gap-2">
              <Button onClick={submitReview} disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  "Submit Review"
                )}
              </Button>
              <Button variant="outline" onClick={() => setShowReviewForm(false)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Reviews List */}
      <div className="space-y-4">
        {loadState === "loading" ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : loadState === "failed" ? (
          <Card><CardContent className="py-8 text-center text-gray-500">Reviews could not be loaded.</CardContent></Card>
        ) : reviews.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-gray-500">
              No reviews yet. Be the first to review this recipe!
            </CardContent>
          </Card>
        ) : (
          reviews.map((review) => (
            <Card key={review.id}>
              <CardContent className="pt-6">
                <div className="flex gap-4">
                  <Avatar>
                    <AvatarImage src={review.user.avatar || undefined} />
                    <AvatarFallback>
                      {review.user.displayName?.charAt(0) || review.user.username.charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex-1 space-y-2">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="font-semibold">
                          {review.user.displayName || review.user.username}
                          {review.user.royalTitle && (
                            <Badge variant="secondary" className="ml-2">
                              {review.user.royalTitle}
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <SpoonRating value={review.rating} size="sm" />
                          <span className="text-xs text-gray-500">
                            {new Date(review.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                      </div>
                    </div>

                    {review.reviewText && (
                      <p className="text-gray-700 leading-relaxed">{review.reviewText}</p>
                    )}

                    {/* Review Photos */}
                    {review.photos.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 mt-3">
                        {review.photos.map((photo) => (
                          <div key={photo.id} className="relative aspect-square">
                            <PolicyImg
                              field="reviewPhoto"
                              src={photo.photoUrl}
                              fallbackSrc={MEDIA_PLACEHOLDER}
                              alt={photo.caption || "Review photo"}
                              className="w-full h-full object-cover rounded-lg"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Photo upload for own review */}
                    {user && review.userId === user.id && (
                      <div className="mt-3">
                        <label className="cursor-pointer">
                          <input
                            type="file"
                            accept={IMAGE_UPLOAD_ACCEPT}
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) uploadPhoto(review.id, file);
                            }}
                            disabled={uploadingPhoto}
                          />
                          <Button variant="outline" size="sm" disabled={uploadingPhoto}>
                            <Camera className="w-4 h-4 mr-2" />
                            {uploadingPhoto ? "Uploading..." : "Add Photo"}
                          </Button>
                        </label>
                      </div>
                    )}

                    {/* Helpful button */}
                    {user && review.userId !== user.id && (
                      <div className="mt-3">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => toggleHelpful(review.id, review.isHelpful || false)}
                          className={review.isHelpful ? "text-blue-600" : ""}
                        >
                          <ThumbsUp className={`w-4 h-4 mr-2 ${review.isHelpful ? "fill-current" : ""}`} />
                          Helpful ({review.helpfulCount})
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
