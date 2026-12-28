// client/src/pages/social/create-post.tsx
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Camera,
  Upload,
  Plus,
  Minus,
  X,
  Video,
  GripVertical,
  ChevronLeft,
  ChevronRight,
  Radio,
} from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useUser } from "@/contexts/UserContext";
import { useGoogleMaps } from "@/hooks/useGoogleMaps";
import GoLiveModal from "@/components/GoLiveModal";
import CameraModal from "@/components/CameraModal";
import { uploadMediaUrl } from "@/lib/uploadMedia";
import { MEDIA_UPLOAD_ACCEPT } from "@shared/media-types";
import { buildRecipePostPayload } from "@/lib/recipe-post-payload";

const EMPTY_SELECT = "__empty__";

const AMOUNT_OPTIONS = [
  "1/8",
  "1/4",
  "1/3",
  "1/2",
  "2/3",
  "3/4",
  "1",
  "1 1/2",
  "2",
  "3",
  "4",
  "5",
];

const UNIT_OPTIONS = [
  "tsp",
  "tbsp",
  "cup",
  "oz",
  "lb",
  "g",
  "kg",
  "ml",
  "l",
  "pinch",
  "dash",
  "clove",
  "slice",
  "can",
  "package",
  "bunch",
  "piece",
];

type PostType = "post" | "recipe" | "review" | "bite" | "clip" | "live";
type IngredientRow = { amount: string; unit: string; name: string };
type MediaKind = "image" | "video" | "";
type PostImage = { id: string; url: string };

function buildPostImages(
  imageUrl: string,
  additionalImages: string[] = [],
): PostImage[] {
  return [imageUrl, ...additionalImages]
    .map((url, index) => ({
      id: `${index}-${url}`,
      url: String(url ?? "").trim(),
    }))
    .filter((image) => image.url);
}

function splitPostImages(images: PostImage[]) {
  const [primaryImage, ...otherImages] = images;
  return {
    imageUrl: primaryImage?.url ?? "",
    additionalImages: otherImages.map((image) => image.url),
  };
}

function ingredientRowsToStrings(rows: IngredientRow[]): string[] {
  return rows
    .map((r) =>
      [r.amount, r.unit, r.name]
        .map((x) => String(x ?? "").trim())
        .filter(Boolean)
        .join(" ")
        .trim(),
    )
    .filter(Boolean);
}

function normalizeSteps(steps: string[]): string[] {
  return steps.map((s) => (s ?? "").trim()).filter(Boolean);
}

function isVideoUrl(url: string) {
  const u = (url || "").toLowerCase().trim();
  return (
    u.includes("video") ||
    u.endsWith(".mp4") ||
    u.endsWith(".mov") ||
    u.endsWith(".webm") ||
    u.endsWith(".m4v") ||
    u.endsWith(".ogg")
  );
}

function getCityStateLabelFromPlace(place: any) {
  const comps = place.address_components || [];
  const find = (type: string) =>
    comps.find((c: any) => c.types?.includes(type))?.long_name || "";
  const city =
    find("locality") ||
    find("sublocality") ||
    find("administrative_area_level_2");
  const state = find("administrative_area_level_1");
  const country = find("country");
  const parts = [city, state, country].filter(Boolean);
  return parts.join(", ");
}

function buildReviewCaption(input: {
  businessName: string;
  fullAddress?: string;
  locationLabel?: string;
  rating?: string;
  priceLevel?: string;
  pros?: string;
  cons?: string;
  verdict?: string;
  notes?: string;
  extra?: string;
}) {
  const business = (input.businessName || "").trim();
  const address = (input.fullAddress || "").trim();
  const loc = (input.locationLabel || "").trim();
  const rating = (input.rating || "").trim();
  const priceLevel = (input.priceLevel || "").trim();
  const pros = (input.pros || "").trim();
  const cons = (input.cons || "").trim();
  const verdict = (input.verdict || "").trim();
  const notes = (input.notes || "").trim();
  const extra = (input.extra || "").trim();

  const lines: string[] = [];

  lines.push(`📝 Review: ${business}${address ? `, ${address}` : ""}`);

  if (loc) lines.push(`📍 Location: ${loc}`);
  if (rating) lines.push(`⭐ Rating: ${rating}/5`);
  if (priceLevel) lines.push(`💰 Price: ${"$".repeat(Number(priceLevel))}`);
  if (pros) lines.push(`✅ Pros: ${pros}`);
  if (cons) lines.push(`⚠️ Cons: ${cons}`);
  if (verdict) lines.push(`💡 Verdict: ${verdict}`);
  if (notes) lines.push(`Notes: ${notes}`);

  if (extra) lines.push(extra);

  return lines.join("\n").trim();
}

export default function CreatePost() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const { user } = useUser();

  const isGoogleMapsLoaded = useGoogleMaps();

  // Media
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreview, setMediaPreview] = useState<string>("");
  const [mediaKind, setMediaKind] = useState<MediaKind>("");

  // Review autocomplete refs
  const businessInputRef = useRef<HTMLInputElement | null>(null);
  const locationInputRef = useRef<HTMLInputElement | null>(null);

  const [formData, setFormData] = useState({
    postType: "post" as PostType,
    caption: "",
    imageUrl: "",
    additionalImages: [] as string[],
    tags: [""],

    // Recipe fields
    recipeTitle: "",
    ingredients: [{ amount: "", unit: "", name: "" }] as IngredientRow[],
    instructions: [""],
    cookTime: "",
    servings: "",
    difficulty: "Easy",

    // Review fields
    reviewBusinessName: "",
    reviewFullAddress: "",
    reviewLocationLabel: "",
    reviewRating: "5",
    reviewPriceLevel: "" as "" | "1" | "2" | "3" | "4",
    reviewPros: "",
    reviewCons: "",
    reviewVerdict: "",
    reviewNotes: "",
  });

  const [showCamera, setShowCamera] = useState(false);

  const handleCameraCapture = async (dataUrl: string, type: "image" | "video") => {
    const kind: MediaKind = type;
    if (formData.postType === "bite" || formData.postType === "clip") {
      const token = ++biteSelectToken.current;
      setBiteMediaType(type);
      setBiteMediaUrl("");
      setBiteMediaPreview(dataUrl);
      setIsBiteUploading(true);
      try {
        const url = await uploadMediaUrl(dataUrl);
        if (biteSelectToken.current !== token) return;
        setBiteMediaUrl(url);
      } catch {
        if (biteSelectToken.current !== token) return;
        setBiteMediaPreview("");
        setBiteMediaUrl("");
        toast({ variant: "destructive", description: "Upload failed" });
      } finally {
        if (biteSelectToken.current === token) setIsBiteUploading(false);
      }
      return;
    }
    const token = ++imageSelectToken.current;
    setMediaPreview(dataUrl);
    setMediaKind(kind);
    setFormData((prev) => ({ ...prev, imageUrl: "", additionalImages: [] }));
    setIsUploading(true);
    try {
      const url = await uploadMediaUrl(dataUrl);
      if (imageSelectToken.current !== token) return;
      setFormData((prev) => ({ ...prev, imageUrl: url, additionalImages: [] }));
    } catch {
      if (imageSelectToken.current !== token) return;
      setMediaPreview("");
      setMediaKind("");
      setFormData((prev) => ({ ...prev, imageUrl: "", additionalImages: [] }));
      toast({ variant: "destructive", description: "Upload failed" });
    } finally {
      if (imageSelectToken.current === token) setIsUploading(false);
    }
  };

  // Bite / Clip state
  const [biteExpiry, setBiteExpiry] = useState<"24h" | "permanent">("24h");
  const [showGoLive, setShowGoLive] = useState(false);
  const biteFileRef = useRef<HTMLInputElement>(null);
  const [biteMediaUrl, setBiteMediaUrl] = useState("");
  const [biteMediaType, setBiteMediaType] = useState<"image" | "video">(
    "video",
  );
  const [biteSubmitting, setBiteSubmitting] = useState(false);
  const imageSelectToken = useRef(0);
  const biteSelectToken = useRef(0);
  const [biteMediaPreview, setBiteMediaPreview] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [isBiteUploading, setIsBiteUploading] = useState(false);

  const handleBiteFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const token = ++biteSelectToken.current;
    const isVideo = file.type.startsWith("video/");
    setBiteMediaType(isVideo ? "video" : "image");
    setBiteMediaUrl("");
    setBiteMediaPreview("");
    const reader = new FileReader();
    reader.onloadend = () => {
      if (biteSelectToken.current !== token) return;
      setBiteMediaPreview(reader.result as string);
    };
    reader.readAsDataURL(file);
    setIsBiteUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(isVideo ? "/api/upload" : "/api/upload/image", {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error ?? "Upload failed");
      }
      const data = await res.json();
      if (biteSelectToken.current !== token) return;
      setBiteMediaUrl(data.url);
    } catch (err: any) {
      if (biteSelectToken.current !== token) return;
      setBiteMediaPreview("");
      setBiteMediaUrl("");
      toast({ variant: "destructive", description: err.message || "Upload failed" });
    } finally {
      if (biteSelectToken.current === token) setIsBiteUploading(false);
      e.target.value = "";
    }
  };

  const handleBiteSubmit = async () => {
    if (!user?.id || !biteMediaUrl) return;
    setBiteSubmitting(true);
    try {
      const expiresAt =
        biteExpiry === "permanent"
          ? new Date(Date.now() + 100 * 365 * 24 * 60 * 60 * 1000).toISOString()
          : undefined;
      const res = await fetch("/api/bites", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          imageUrl: biteMediaUrl,
          mediaType: biteMediaType,
          caption: formData.caption || undefined,
          expiresAt,
        }),
      });
      if (!res.ok) throw new Error("Failed to create bite");
      await queryClient.invalidateQueries({ queryKey: ["/api/bites/active"] });
      toast({
        description:
          formData.postType === "clip" ? "Clip shared!" : "Bite shared!",
      });
      setLocation("/feed");
    } catch (err: any) {
      toast({ variant: "destructive", description: err.message });
    } finally {
      setBiteSubmitting(false);
    }
  };

  const reviewCaptionPreview = useMemo(() => {
    if (formData.postType !== "review") return "";
    const business = formData.reviewBusinessName.trim();
    if (!business) return "";
    return buildReviewCaption({
      businessName: formData.reviewBusinessName,
      fullAddress: formData.reviewFullAddress,
      locationLabel: formData.reviewLocationLabel,
      rating: formData.reviewRating,
      priceLevel: formData.reviewPriceLevel,
      pros: formData.reviewPros,
      cons: formData.reviewCons,
      verdict: formData.reviewVerdict,
      notes: formData.reviewNotes,
      extra: formData.caption,
    });
  }, [formData]);

  // Wire up Google Places Autocomplete (business + location)
  useEffect(() => {
    if (!isGoogleMapsLoaded) return;
    if (!window.google?.maps?.places) return;

    // Business autocomplete (establishments)
    if (businessInputRef.current) {
      const ac = new google.maps.places.Autocomplete(businessInputRef.current, {
        types: ["establishment"],
        fields: ["name", "formatted_address", "address_components", "geometry"],
      });

      ac.addListener("place_changed", () => {
        const place = ac.getPlace();
        const name = place?.name || "";
        const addr = place?.formatted_address || "";
        const locLabel = place ? getCityStateLabelFromPlace(place) : "";

        setFormData((prev) => ({
          ...prev,
          reviewBusinessName: name || prev.reviewBusinessName,
          reviewFullAddress: addr || prev.reviewFullAddress,
          reviewLocationLabel: locLabel || prev.reviewLocationLabel,
        }));
      });
    }

    // Location autocomplete (cities / regions)
    if (locationInputRef.current) {
      const lac = new google.maps.places.Autocomplete(
        locationInputRef.current,
        {
          types: ["(cities)"],
          fields: [
            "name",
            "formatted_address",
            "address_components",
            "geometry",
          ],
        },
      );

      lac.addListener("place_changed", () => {
        const place = lac.getPlace();
        const locLabel = place ? getCityStateLabelFromPlace(place) : "";
        const name = place?.name || place?.formatted_address || "";

        setFormData((prev) => ({
          ...prev,
          reviewLocationLabel: locLabel || name || prev.reviewLocationLabel,
        }));
      });
    }
  }, [isGoogleMapsLoaded]);

  const createPostMutation = useMutation({
    mutationFn: async () => {
      if (!user?.id) throw new Error("You must be logged in to create a post");

      const isRecipe = formData.postType === "recipe";

      // Tags
      const baseTags = formData.tags.map((t) => t.trim()).filter(Boolean);
      const tags =
        formData.postType === "review"
          ? Array.from(new Set([...baseTags, "review"]))
          : baseTags;

      // Caption (review gets generated template)
      const captionToSend =
        formData.postType === "review"
          ? buildReviewCaption({
              businessName: formData.reviewBusinessName,
              fullAddress: formData.reviewFullAddress,
              locationLabel: formData.reviewLocationLabel,
              rating: formData.reviewRating,
              priceLevel: formData.reviewPriceLevel,
              pros: formData.reviewPros,
              cons: formData.reviewCons,
              verdict: formData.reviewVerdict,
              notes: formData.reviewNotes,
              extra: formData.caption,
            })
          : formData.caption;

      // No userId: the server always makes the authenticated session the post's author.
      const postData: Record<string, unknown> = {
        caption: captionToSend,
        imageUrl: formData.imageUrl,
        additionalImages: formData.additionalImages,
        tags,
        isRecipe,
      };
      // The server creates the post and its recipe together from this one request (POST /api/posts requires
      // `recipe` when isRecipe is true). Sending it separately afterwards made every recipe post fail with
      // "Recipe details are required for recipe posts".
      if (isRecipe) {
        postData.recipe = buildRecipePostPayload({
          title: formData.recipeTitle,
          ingredients: ingredientRowsToStrings(formData.ingredients),
          instructions: normalizeSteps(formData.instructions),
          cookTime: formData.cookTime,
          servings: formData.servings,
          difficulty: formData.difficulty,
          imageUrl: formData.imageUrl,
        });
      }

      const postResponse = await apiRequest("POST", "/api/posts", postData);
      if (!postResponse.ok) {
        const err = await postResponse.json().catch(() => ({}));
        throw new Error(err?.message || "Failed to create post");
      }
      const post = await postResponse.json();

      return post;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/posts"] });
      toast({
        description:
          formData.postType === "recipe"
            ? "Recipe shared successfully!"
            : formData.postType === "review"
              ? "Review posted successfully!"
              : "Post created successfully!",
      });
      setLocation("/feed");
    },
    onError: (error: Error) => {
      toast({
        variant: "destructive",
        description: `Failed to create post: ${error.message}`,
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (formData.postType === "live") {
      setShowGoLive(true);
      return;
    }

    if (formData.postType === "bite" || formData.postType === "clip") {
      if (!biteMediaUrl) {
        toast({
          variant: "destructive",
          description: "Please pick a video or photo",
        });
        return;
      }
      handleBiteSubmit();
      return;
    }

    if (!formData.imageUrl.trim()) {
      toast({
        variant: "destructive",
        description: "Please upload a photo or video",
      });
      return;
    }

    if (formData.postType === "recipe") {
      if (!formData.recipeTitle.trim()) {
        toast({
          variant: "destructive",
          description: "Please add a recipe title",
        });
        return;
      }

      const ingredients = ingredientRowsToStrings(formData.ingredients);
      const instructions = normalizeSteps(formData.instructions);

      if (ingredients.length === 0) {
        toast({
          variant: "destructive",
          description: "Please add at least one ingredient",
        });
        return;
      }
      if (instructions.length === 0) {
        toast({
          variant: "destructive",
          description: "Please add at least one instruction step",
        });
        return;
      }
    }

    if (formData.postType === "review") {
      if (!formData.reviewBusinessName.trim()) {
        toast({
          variant: "destructive",
          description: "Please choose a business",
        });
        return;
      }
      if (!formData.reviewRating.trim()) {
        toast({
          variant: "destructive",
          description: "Please select a rating",
        });
        return;
      }
    }

    createPostMutation.mutate();
  };

  const handleChange = (field: string, value: any) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;

    const invalidFile = files.find(
      (file) =>
        !file.type.startsWith("image/") && !file.type.startsWith("video/"),
    );
    if (invalidFile) {
      toast({
        variant: "destructive",
        description: "Please select image or video files only",
      });
      return;
    }

    const containsVideo = files.some((file) => file.type.startsWith("video/"));
    if (containsVideo && files.length > 1) {
      toast({
        variant: "destructive",
        description:
          "Videos can only be uploaded one at a time. Use images for multi-photo posts.",
      });
      return;
    }

    const token = ++imageSelectToken.current;
    const firstFile = files[0];
    const kind: MediaKind = firstFile.type.startsWith("video/") ? "video" : "image";

    setMediaFile(firstFile);
    setMediaKind(kind);
    setFormData((prev) => ({ ...prev, imageUrl: "", additionalImages: [] }));

    const reader = new FileReader();
    reader.onloadend = () => {
      if (imageSelectToken.current !== token) return;
      setMediaPreview(reader.result as string);
    };
    reader.readAsDataURL(firstFile);

    setIsUploading(true);
    try {
      if (kind === "video") {
        const fd = new FormData();
        fd.append("file", firstFile);
        const res = await fetch("/api/upload", {
          method: "POST",
          credentials: "include",
          body: fd,
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err?.error ?? "Video upload failed");
        }
        const data = await res.json();
        if (imageSelectToken.current !== token) return;
        setFormData((prev) => ({ ...prev, imageUrl: data.url, additionalImages: [] }));
      } else {
        const urls = await Promise.all(
          files.map(async (file) => {
            const fd = new FormData();
            fd.append("file", file);
            const res = await fetch("/api/upload/image", {
              method: "POST",
              credentials: "include",
              body: fd,
            });
            if (!res.ok) {
              const err = await res.json().catch(() => ({}));
              throw new Error(err?.error ?? `Failed to upload ${file.name}`);
            }
            return (await res.json()).url as string;
          }),
        );
        if (imageSelectToken.current !== token) return;
        const [{ imageUrl, additionalImages }] = [
          splitPostImages(urls.map((url, index) => ({ id: `${index}-${url}`, url }))),
        ];
        setFormData((prev) => ({ ...prev, imageUrl, additionalImages }));
      }
    } catch (error: any) {
      if (imageSelectToken.current !== token) return;
      setMediaPreview("");
      setMediaKind("");
      setMediaFile(null);
      setFormData((prev) => ({ ...prev, imageUrl: "", additionalImages: [] }));
      toast({
        variant: "destructive",
        description: error.message || "Failed to upload file",
      });
    } finally {
      if (imageSelectToken.current === token) setIsUploading(false);
      e.target.value = "";
    }
  };

  const clearMedia = () => {
    ++imageSelectToken.current;
    setIsUploading(false);
    setMediaFile(null);
    setMediaPreview("");
    setMediaKind("");
    handleChange("imageUrl", "");
    handleChange("additionalImages", []);
  };

  const orderedImages = buildPostImages(
    formData.imageUrl,
    formData.additionalImages,
  );

  const syncImages = (images: PostImage[]) => {
    const { imageUrl, additionalImages } = splitPostImages(images);
    setFormData((prev) => ({
      ...prev,
      imageUrl,
      additionalImages,
    }));

    if (!imageUrl) {
      setMediaFile(null);
      setMediaPreview("");
      setMediaKind("");
      return;
    }

    setMediaPreview(imageUrl);
    setMediaKind(isVideoUrl(imageUrl) ? "video" : "image");
  };

  const removeImageAt = (index: number) => {
    syncImages(orderedImages.filter((_, imageIndex) => imageIndex !== index));
  };

  const moveImage = (index: number, direction: -1 | 1) => {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= orderedImages.length) return;

    const nextImages = [...orderedImages];
    [nextImages[index], nextImages[nextIndex]] = [
      nextImages[nextIndex],
      nextImages[index],
    ];
    syncImages(nextImages);
  };

  // More gallery images are UPLOADED, like the first ones: the server accepts only ChefSire upload addresses for post
  // images (server/lib/member-media-url), so a pasted outside link would only be refused at submit.
  const addUploadedImagesToGallery = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    if (files.some((file) => !file.type.startsWith("image/"))) {
      toast({ variant: "destructive", description: "Additional gallery items must be images." });
      return;
    }
    // The same selection token as the main upload: clearing or replacing the media while this runs discards its result and
    // leaves the newer upload's loading state alone (Codex, #1807).
    const token = ++imageSelectToken.current;
    setIsUploading(true);
    try {
      const urls = await Promise.all(files.map(async (file) => {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/upload/image", { method: "POST", credentials: "include", body: fd });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err?.error ?? `Failed to upload ${file.name}`);
        }
        return (await res.json()).url as string;
      }));
      if (imageSelectToken.current !== token) return;
      // Appended to the gallery as it is NOW, not as it was when the upload started.
      setFormData((prev) => {
        const current = buildPostImages(prev.imageUrl, prev.additionalImages);
        const added = urls.map((url, index) => ({ id: `${Date.now()}-${index}-${url}`, url }));
        return { ...prev, ...splitPostImages([...current, ...added]) };
      });
    } catch (error: any) {
      if (imageSelectToken.current !== token) return;
      toast({ variant: "destructive", description: error.message || "Failed to upload file" });
    } finally {
      if (imageSelectToken.current === token) setIsUploading(false);
    }
  };

  const addTag = () =>
    setFormData((prev) => ({ ...prev, tags: [...prev.tags, ""] }));

  const removeTag = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      tags: prev.tags.filter((_, i) => i !== index),
    }));
  };

  const updateTag = (index: number, value: string) => {
    setFormData((prev) => ({
      ...prev,
      tags: prev.tags.map((tag, i) => (i === index ? value : tag)),
    }));
  };

  const addIngredient = () => {
    setFormData((prev) => ({
      ...prev,
      ingredients: [...prev.ingredients, { amount: "", unit: "", name: "" }],
    }));
  };

  const removeIngredient = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      ingredients:
        prev.ingredients.length <= 1
          ? prev.ingredients
          : prev.ingredients.filter((_, i) => i !== index),
    }));
  };

  const updateIngredient = (index: number, patch: Partial<IngredientRow>) => {
    setFormData((prev) => ({
      ...prev,
      ingredients: prev.ingredients.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    }));
  };

  const addInstruction = () => {
    setFormData((prev) => ({
      ...prev,
      instructions: [...prev.instructions, ""],
    }));
  };

  const removeInstruction = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      instructions:
        prev.instructions.length <= 1
          ? prev.instructions
          : prev.instructions.filter((_, i) => i !== index),
    }));
  };

  const updateInstruction = (index: number, value: string) => {
    setFormData((prev) => ({
      ...prev,
      instructions: prev.instructions.map((instruction, i) =>
        i === index ? value : instruction,
      ),
    }));
  };

  const bitePreviewSrc = biteMediaPreview || biteMediaUrl;

  return (
    <div className="max-w-2xl mx-auto px-4 py-6">
      <Card className="w-full">
        <CardHeader>
          <CardTitle className="text-2xl font-bold">Create New Post</CardTitle>
        </CardHeader>

        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Post Type */}
            <div className="space-y-2">
              <Label>Post type</Label>
              <Select
                value={formData.postType}
                onValueChange={(v) => {
                  handleChange("postType", v as PostType);
                  if (v === "live") setShowGoLive(true);
                }}
              >
                <SelectTrigger data-testid="select-post-type">
                  <SelectValue placeholder="Choose type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="post">Post</SelectItem>
                  <SelectItem value="recipe">Recipe</SelectItem>
                  <SelectItem value="review">Review</SelectItem>
                  <SelectItem value="bite">Bite (24h story)</SelectItem>
                  <SelectItem value="clip">Clip (video)</SelectItem>
                  <SelectItem value="live">Go Live</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Go Live — direct launch */}
            {formData.postType === "live" && (
              <div className="flex flex-col items-center gap-4 py-8">
                <div className="w-16 h-16 rounded-full bg-red-100 dark:bg-red-950 flex items-center justify-center">
                  <Radio className="w-8 h-8 text-red-500" />
                </div>
                <p className="text-sm text-muted-foreground text-center">
                  Your camera preview will open. Start streaming when you're
                  ready.
                </p>
                <Button
                  type="button"
                  className="w-48 bg-red-600 hover:bg-red-700 text-white font-semibold rounded-full"
                  onClick={() => setShowGoLive(true)}
                >
                  <Radio className="w-4 h-4 mr-2" />
                  Open Camera
                </Button>
              </div>
            )}

            {/* Bite / Clip media picker */}
            {(formData.postType === "bite" || formData.postType === "clip") && (
              <div className="space-y-3">
                <input
                  ref={biteFileRef}
                  type="file"
                  accept={MEDIA_UPLOAD_ACCEPT}
                  className="hidden"
                  onChange={handleBiteFileSelect}
                />
                <div className="w-full aspect-video bg-muted rounded-xl overflow-hidden border-2 border-dashed border-border">
                  {bitePreviewSrc && biteMediaType === "video" ? (
                    <video
                      src={bitePreviewSrc}
                      className="w-full h-full object-cover"
                      controls
                      muted
                      playsInline
                    />
                  ) : bitePreviewSrc ? (
                    <img
                      src={bitePreviewSrc}
                      alt="Preview"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-muted-foreground">
                      <Video className="w-10 h-10" />
                      <span className="text-sm font-medium">
                        Add video or photo
                      </span>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setShowCamera(true)}
                        >
                          <Camera className="w-4 h-4 mr-1" />
                          Camera
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => biteFileRef.current?.click()}
                        >
                          <Upload className="w-4 h-4 mr-1" />
                          Upload
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Expiry toggle */}
                <div className="flex items-center gap-3 p-3 bg-muted/40 rounded-lg">
                  <div className="flex-1">
                    <p className="text-sm font-medium">
                      {biteExpiry === "permanent"
                        ? "Add to Bites profile tab (permanent)"
                        : "Show in Bites row for 24 hours only"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {biteExpiry === "permanent"
                        ? "Stays on your profile Bites tab forever"
                        : "Disappears after 24 hours"}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={biteExpiry === "permanent"}
                    onClick={() =>
                      setBiteExpiry(biteExpiry === "24h" ? "permanent" : "24h")
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${biteExpiry === "permanent" ? "bg-primary" : "bg-input"}`}
                  >
                    <span
                      className={`block h-5 w-5 rounded-full bg-white shadow-lg transition-transform ${biteExpiry === "permanent" ? "translate-x-5" : "translate-x-0"}`}
                    />
                  </button>
                </div>

                {/* Go Live — clips only */}
                {formData.postType === "clip" && (
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full border-red-500 text-red-500 hover:bg-red-50 dark:hover:bg-red-950"
                    onClick={() => setShowGoLive(true)}
                  >
                    <Radio className="w-4 h-4 mr-2" />
                    Go Live Instead
                  </Button>
                )}
              </div>
            )}

            {/* Media Upload — hidden for bite/clip/live */}
            <div
              className={`space-y-2 ${formData.postType === "bite" || formData.postType === "clip" || formData.postType === "live" ? "hidden" : ""}`}
            >
              <Label htmlFor="imageUrl">Photo/Video *</Label>
              <div className="border-2 border-dashed border-border rounded-lg p-8 text-center">
                {mediaPreview ? (
                  <div className="space-y-4">
                    {mediaKind === "video" ? (
                      <video
                        src={mediaPreview}
                        controls
                        className="w-full max-w-md mx-auto h-64 object-cover rounded-lg"
                      />
                    ) : (
                      <img
                        src={mediaPreview}
                        alt="Preview"
                        className="w-full max-w-md mx-auto h-64 object-cover rounded-lg"
                        onError={(e) => {
                          const target = e.target as HTMLImageElement;
                          target.style.display = "none";
                        }}
                      />
                    )}
                    {mediaKind === "image" && orderedImages.length > 0 && (
                      <div className="space-y-3 text-left">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-medium">Photo order</p>
                          <p className="text-xs text-muted-foreground">
                            The first image is the cover photo shown in the
                            feed.
                          </p>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          {orderedImages.map((image, index) => (
                            <div
                              key={image.id}
                              className="flex items-center gap-3 rounded-lg border bg-background p-2"
                            >
                              <GripVertical className="h-4 w-4 text-muted-foreground" />
                              <img
                                src={image.url}
                                alt={`Selected image ${index + 1}`}
                                className="h-16 w-16 rounded-md object-cover"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium">
                                  {index === 0
                                    ? "Cover image"
                                    : `Image ${index + 1}`}
                                </p>
                                <p className="truncate text-xs text-muted-foreground">
                                  {image.url}
                                </p>
                              </div>
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  onClick={() => moveImage(index, -1)}
                                  disabled={isUploading || index === 0}
                                  aria-label={`Move image ${index + 1} earlier`}
                                >
                                  <ChevronLeft className="h-4 w-4" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  onClick={() => moveImage(index, 1)}
                                  disabled={isUploading || index === orderedImages.length - 1}
                                  aria-label={`Move image ${index + 1} later`}
                                >
                                  <ChevronRight className="h-4 w-4" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  onClick={() => removeImageAt(index)}
                                  disabled={isUploading}
                                  aria-label={`Remove image ${index + 1}`}
                                >
                                  <X className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>

                        <div className="flex flex-col gap-2 sm:flex-row">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={isUploading}
                            onClick={() => document.getElementById("gallery-file-input")?.click()}
                          >
                            <Plus className="mr-2 h-4 w-4" />
                            Add image
                          </Button>
                          <input
                            id="gallery-file-input"
                            type="file"
                            accept="image/*"
                            multiple
                            onChange={addUploadedImagesToGallery}
                            className="hidden"
                            data-testid="input-gallery-file"
                          />
                        </div>
                      </div>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={clearMedia}
                    >
                      <X className="h-4 w-4 mr-2" />
                      Remove Media
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-center gap-3 mb-4">
                      <Camera className="h-10 w-10 text-muted-foreground" />
                      <Video className="h-10 w-10 text-muted-foreground" />
                    </div>

                    <p className="text-sm text-muted-foreground mb-4">
                      Take a photo/video or choose from your device
                    </p>

                    <div className="flex flex-col sm:flex-row gap-2 mb-4">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setShowCamera(true)}
                        className="flex-1"
                      >
                        <Camera className="h-4 w-4 mr-2" />
                        Camera
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          document.getElementById("file-input")?.click()
                        }
                        className="flex-1"
                      >
                        <Upload className="h-4 w-4 mr-2" />
                        Upload Media
                      </Button>
                    </div>

                    <input
                      id="file-input"
                      type="file"
                      accept={MEDIA_UPLOAD_ACCEPT}
                      multiple
                      onChange={handleFileSelect}
                      className="hidden"
                      data-testid="input-file"
                    />

                  </>
                )}
              </div>
            </div>

            {/* Review Fields */}
            {formData.postType === "review" && (
              <>
                <Separator />
                <div className="space-y-4">
                  <h3 className="text-lg font-semibold">Review Details</h3>

                  <div className="space-y-2">
                    <Label htmlFor="reviewBusinessName">Business *</Label>
                    <Input
                      id="reviewBusinessName"
                      ref={businessInputRef}
                      placeholder="Search a business (Google Places)…"
                      value={formData.reviewBusinessName}
                      onChange={(e) =>
                        handleChange("reviewBusinessName", e.target.value)
                      }
                    />
                    <p className="text-xs text-muted-foreground">
                      Start typing to use Google Places suggestions.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="reviewFullAddress">Full address</Label>
                      <Input
                        id="reviewFullAddress"
                        placeholder="Auto-filled from selection"
                        value={formData.reviewFullAddress}
                        onChange={(e) =>
                          handleChange("reviewFullAddress", e.target.value)
                        }
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="reviewLocationLabel">
                        Location (City/State)
                      </Label>
                      <Input
                        id="reviewLocationLabel"
                        ref={locationInputRef}
                        placeholder="City, State (Google Places)…"
                        value={formData.reviewLocationLabel}
                        onChange={(e) =>
                          handleChange("reviewLocationLabel", e.target.value)
                        }
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>Rating *</Label>
                      <Select
                        value={formData.reviewRating}
                        onValueChange={(v) => handleChange("reviewRating", v)}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Select rating" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="5">⭐⭐⭐⭐⭐ — 5/5</SelectItem>
                          <SelectItem value="4">⭐⭐⭐⭐ — 4/5</SelectItem>
                          <SelectItem value="3">⭐⭐⭐ — 3/5</SelectItem>
                          <SelectItem value="2">⭐⭐ — 2/5</SelectItem>
                          <SelectItem value="1">⭐ — 1/5</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-2">
                      <Label>Price Level</Label>
                      <div className="flex gap-2 pt-1">
                        {[
                          { value: "1", label: "$" },
                          { value: "2", label: "$$" },
                          { value: "3", label: "$$$" },
                          { value: "4", label: "$$$$" },
                        ].map(({ value, label }) => (
                          <button
                            key={value}
                            type="button"
                            aria-pressed={formData.reviewPriceLevel === value}
                            onClick={() =>
                              handleChange(
                                "reviewPriceLevel",
                                formData.reviewPriceLevel === value
                                  ? ""
                                  : value,
                              )
                            }
                            className={`px-3 py-1.5 rounded border text-sm font-semibold transition-colors ${
                              formData.reviewPriceLevel === value
                                ? "bg-primary text-white border-primary"
                                : "border-input text-muted-foreground hover:border-primary"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <p className="text-xs text-muted-foreground">Optional</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="reviewVerdict">Verdict</Label>
                    <Input
                      id="reviewVerdict"
                      placeholder="e.g., Def recommend"
                      value={formData.reviewVerdict}
                      onChange={(e) =>
                        handleChange("reviewVerdict", e.target.value)
                      }
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="reviewPros">Pros</Label>
                      <Input
                        id="reviewPros"
                        placeholder="e.g., Great flavor; friendly staff"
                        value={formData.reviewPros}
                        onChange={(e) =>
                          handleChange("reviewPros", e.target.value)
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        Separate multiple with a semicolon (;)
                      </p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="reviewCons">Cons</Label>
                      <Input
                        id="reviewCons"
                        placeholder="e.g., Parking; long wait"
                        value={formData.reviewCons}
                        onChange={(e) =>
                          handleChange("reviewCons", e.target.value)
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        Separate multiple with a semicolon (;)
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="reviewNotes">Notes</Label>
                    <Input
                      id="reviewNotes"
                      placeholder="e.g., Try the stewed chicken"
                      value={formData.reviewNotes}
                      onChange={(e) =>
                        handleChange("reviewNotes", e.target.value)
                      }
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="caption">
                      Hashtags / extra lines (optional)
                    </Label>
                    <Textarea
                      id="caption"
                      placeholder={"#jamaican\n#hartford\n..."}
                      value={formData.caption}
                      onChange={(e) => handleChange("caption", e.target.value)}
                      rows={3}
                      className="resize-none"
                    />
                  </div>

                  {reviewCaptionPreview && (
                    <div className="rounded-md border p-3 bg-muted/20">
                      <div className="text-xs font-medium mb-2 text-muted-foreground">
                        Preview
                      </div>
                      <pre className="whitespace-pre-wrap text-sm leading-relaxed">
                        {reviewCaptionPreview}
                      </pre>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Caption (Post/Recipe/Bite/Clip only) */}
            {formData.postType !== "review" && formData.postType !== "live" && (
              <div className="space-y-2">
                <Label htmlFor="caption">Caption</Label>
                <Textarea
                  id="caption"
                  placeholder="Write a caption for your post..."
                  value={formData.caption}
                  onChange={(e) => handleChange("caption", e.target.value)}
                  rows={4}
                  className="resize-none"
                  data-testid="textarea-caption"
                />
              </div>
            )}

            {/* Tags */}
            <div
              className={`space-y-2 ${formData.postType === "bite" || formData.postType === "clip" || formData.postType === "live" ? "hidden" : ""}`}
            >
              <Label>Tags</Label>
              <div className="space-y-2">
                {formData.tags.map((tag, index) => (
                  <div key={index} className="flex items-center space-x-2">
                    <Input
                      placeholder="Enter a tag (e.g., italian, pasta)"
                      value={tag}
                      onChange={(e) => updateTag(index, e.target.value)}
                      data-testid={`input-tag-${index}`}
                    />
                    {formData.tags.length > 1 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => removeTag(index)}
                        data-testid={`button-remove-tag-${index}`}
                      >
                        <Minus className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addTag}
                  className="w-full"
                  data-testid="button-add-tag"
                >
                  <Plus className="h-4 w-4 mr-2" />
                  Add Tag
                </Button>
              </div>
            </div>

            {formData.postType === "recipe" && (
              <>
                <Separator />

                {/* Recipe Details */}
                <div className="space-y-4">
                  <h3 className="text-lg font-semibold">Recipe Details</h3>

                  <div className="space-y-2">
                    <Label htmlFor="recipeTitle">Recipe Title *</Label>
                    <Input
                      id="recipeTitle"
                      placeholder="Enter the recipe name"
                      value={formData.recipeTitle}
                      onChange={(e) =>
                        handleChange("recipeTitle", e.target.value)
                      }
                      data-testid="input-recipe-title"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="cookTime">Cook Time (minutes)</Label>
                      <Input
                        id="cookTime"
                        type="number"
                        inputMode="numeric"
                        placeholder="30"
                        value={formData.cookTime}
                        onChange={(e) =>
                          handleChange("cookTime", e.target.value)
                        }
                        data-testid="input-cook-time"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="servings">Servings</Label>
                      <Input
                        id="servings"
                        type="number"
                        inputMode="numeric"
                        placeholder="4"
                        value={formData.servings}
                        onChange={(e) =>
                          handleChange("servings", e.target.value)
                        }
                        data-testid="input-servings"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="difficulty">Difficulty</Label>
                      <Select
                        value={formData.difficulty}
                        onValueChange={(value) =>
                          handleChange("difficulty", value)
                        }
                      >
                        <SelectTrigger data-testid="select-difficulty">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Easy">Easy</SelectItem>
                          <SelectItem value="Medium">Medium</SelectItem>
                          <SelectItem value="Hard">Hard</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {/* Ingredients */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label>Ingredients *</Label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={addIngredient}
                      >
                        <Plus className="h-4 w-4 mr-2" />
                        Add
                      </Button>
                    </div>

                    <div className="space-y-2">
                      {formData.ingredients.map((row, index) => (
                        <div
                          key={index}
                          className="grid grid-cols-12 gap-2 items-center"
                        >
                          <div className="col-span-4 sm:col-span-3">
                            <Select
                              value={row.amount || EMPTY_SELECT}
                              onValueChange={(v) =>
                                updateIngredient(index, {
                                  amount: v === EMPTY_SELECT ? "" : v,
                                })
                              }
                            >
                              <SelectTrigger
                                className="h-9"
                                data-testid={`select-ingredient-amount-${index}`}
                              >
                                <SelectValue placeholder="Amt" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={EMPTY_SELECT}>—</SelectItem>
                                {AMOUNT_OPTIONS.map((opt) => (
                                  <SelectItem key={opt} value={opt}>
                                    {opt}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="col-span-4 sm:col-span-3">
                            <Select
                              value={row.unit || EMPTY_SELECT}
                              onValueChange={(v) =>
                                updateIngredient(index, {
                                  unit: v === EMPTY_SELECT ? "" : v,
                                })
                              }
                            >
                              <SelectTrigger
                                className="h-9"
                                data-testid={`select-ingredient-unit-${index}`}
                              >
                                <SelectValue placeholder="Unit" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={EMPTY_SELECT}>—</SelectItem>
                                {UNIT_OPTIONS.map((opt) => (
                                  <SelectItem key={opt} value={opt}>
                                    {opt}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="col-span-4 sm:col-span-5">
                            <Input
                              placeholder="Ingredient"
                              value={row.name}
                              onChange={(e) =>
                                updateIngredient(index, {
                                  name: e.target.value,
                                })
                              }
                              className="h-9"
                              data-testid={`input-ingredient-name-${index}`}
                            />
                          </div>

                          <div className="col-span-12 sm:col-span-1 flex justify-end">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => removeIngredient(index)}
                              disabled={formData.ingredients.length <= 1}
                              data-testid={`button-remove-ingredient-${index}`}
                            >
                              <Minus className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Instructions */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label>Instructions *</Label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={addInstruction}
                      >
                        <Plus className="h-4 w-4 mr-2" />
                        Add step
                      </Button>
                    </div>

                    <div className="space-y-2">
                      {formData.instructions.map((instruction, index) => (
                        <div
                          key={index}
                          className="flex items-center space-x-2"
                        >
                          <Input
                            placeholder={`Step ${index + 1}`}
                            value={instruction}
                            onChange={(e) =>
                              updateInstruction(index, e.target.value)
                            }
                            data-testid={`input-instruction-${index}`}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => removeInstruction(index)}
                            disabled={formData.instructions.length <= 1}
                            data-testid={`button-remove-instruction-${index}`}
                          >
                            <Minus className="h-4 w-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* Submit — hidden for Go Live (camera opens directly) */}
            {formData.postType !== "live" && (
              <Button
                type="submit"
                className="w-full"
                disabled={createPostMutation.isPending || biteSubmitting || isUploading || isBiteUploading}
                data-testid="button-submit-post"
              >
                {isUploading || isBiteUploading
                  ? "Uploading..."
                  : createPostMutation.isPending || biteSubmitting
                    ? "Posting..."
                    : formData.postType === "bite"
                      ? "Share Bite"
                      : formData.postType === "clip"
                        ? "Share Clip"
                        : "Post"}
              </Button>
            )}
          </form>
        </CardContent>
      </Card>

      <GoLiveModal open={showGoLive} onOpenChange={setShowGoLive} />
      <CameraModal
        open={showCamera}
        onOpenChange={setShowCamera}
        onCapture={handleCameraCapture}
      />
    </div>
  );
}
