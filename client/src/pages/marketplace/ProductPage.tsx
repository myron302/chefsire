import { marketplaceCheckoutMethods } from "@shared/marketplace-fulfillment";
import { isSampleProduct, SAMPLE_LISTING_MESSAGE } from "@shared/marketplace-sample";
import { CHECKOUT_AVAILABILITY_NOTICE } from "@shared/checkout-unavailable";
import React, { useState, useEffect } from "react";
import { useLocation, useRoute } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  ArrowLeft,
  Star,
  Store,
  MapPin,
  Truck,
  Download,
  ShoppingCart,
  Heart,
  Share2,
  Eye,
  Package
} from "lucide-react";
import { PRODUCT_PLACEHOLDER, onProductImageError } from "@/lib/image-fallback";
import { PolicyImg } from "@/components/ui/policy-img";

interface ProductData {
  id: number;
  name: string;
  description: string;
  price: string;
  images: string[];
  sellerId: number;
  sellerName: string;
  storeName?: string;
  storeHandle?: string;
  category: string;
  productCategory: string;
  deliveryMethods: string[];
  rating?: number;
  reviewCount?: number;
  location?: string;
  shippingEnabled?: boolean;
  localPickupEnabled?: boolean;
  inStoreOnly?: boolean;
  isDigital?: boolean;
  viewCount?: number;
  favoriteCount?: number;
  tags?: string[];
  digitalFileName?: string;
  digitalFileSize?: number;
  inventory?: number | null;
  isActive?: boolean;
  isExternal?: boolean;
  isSample?: boolean;
  createdAt: string;
}

export default function ProductPage() {
  const [, setLocation] = useLocation();
  const [match, params] = useRoute("/product/:id");
  const { toast } = useToast();

  const [product, setProduct] = useState<ProductData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedImage, setSelectedImage] = useState(0);
  const [isFavorited, setIsFavorited] = useState(false);
  const [quantity, setQuantity] = useState(1);

  const id = params?.id;

  const fetchProduct = async () => {
    if (!id) return;

    try {
      setLoading(true);
      const response = await fetch(`/api/marketplace/products/${id}`);

      if (!response.ok) {
        if (response.status === 404) {
          toast({
            title: "Product not found",
            description: "This product doesn't exist or has been removed.",
            variant: "destructive"
          });
          setLocation("/marketplace");
          return;
        }
        throw new Error("Failed to fetch product");
      }

      const productData = await response.json();
      setProduct(productData);
    } catch (error) {
      console.error("Error fetching product:", error);
      toast({
        title: "Error",
        description: "Failed to load product. Please try again.",
        variant: "destructive"
      });
      setLocation("/marketplace");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setQuantity(1);
    fetchProduct();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Server checkout accepts 1-100 units and rejects more than available inventory.
  const maxQuantity = Math.max(
    1,
    Math.min(100, product?.inventory !== undefined && product?.inventory !== null ? product.inventory : 100)
  );
  const isOutOfStock = product?.inventory !== undefined && product?.inventory !== null && product.inventory <= 0;
  const isSample = !!product && (product.isSample === true || isSampleProduct(product));
  const canCheckout = !!product && !isSample && !isOutOfStock && marketplaceCheckoutMethods(product).length > 0;

  // Single-product checkout: the existing /checkout page creates the order
  // server-side and collects payment through Square.
  const handleBuyNow = () => {
    if (!product || !canCheckout) return;
    const qty = Math.min(Math.max(1, quantity), maxQuantity);
    setLocation(`/checkout?productId=${encodeURIComponent(String(product.id))}&quantity=${qty}`);
  };

  const handleFavorite = () => {
    setIsFavorited(!isFavorited);
    toast({
      title: isFavorited ? "Removed from favorites" : "Added to favorites",
      description: `${product?.name} has been ${isFavorited ? "removed from" : "added to"} your favorites.`
    });
  };

  const handleShare = () => {
    if (navigator.share) {
      navigator.share({
        title: product?.name,
        text: product?.description,
        url: window.location.href
      });
    } else {
      navigator.clipboard.writeText(window.location.href);
      toast({
        title: "Link copied",
        description: "Product link has been copied to clipboard."
      });
    }
  };

  const getDeliveryIcon = (method: string) => {
    switch (method) {
      case "shipping":
        return <Truck className="w-4 h-4" />;
      case "local_pickup":
        return <MapPin className="w-4 h-4" />;
      case "digital":
        return <Download className="w-4 h-4" />;
      case "in_store":
        return <Store className="w-4 h-4" />;
      default:
        return <Package className="w-4 h-4" />;
    }
  };

  if (!match) return null;

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="max-w-6xl mx-auto px-4 py-8">
          <Skeleton className="h-8 w-32 mb-6" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <Skeleton className="h-96 w-full" />
            <div className="space-y-4">
              <Skeleton className="h-8 w-3/4" />
              <Skeleton className="h-6 w-1/2" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-12 w-full" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!product) return null;

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-6xl mx-auto px-4 py-8">
        <Button
          variant="ghost"
          onClick={() => setLocation("/marketplace")}
          className="mb-6"
        >
          <ArrowLeft className="w-4 h-4 mr-2" />
          Back to Marketplace
        </Button>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Images */}
          <div>
            <Card className="mb-4">
              <CardContent className="p-0">
                <PolicyImg
                  field="product"
                  src={product.images?.[selectedImage]}
                  fallbackSrc={PRODUCT_PLACEHOLDER}
                  onError={onProductImageError}
                  alt={product.name}
                  className="w-full h-96 object-cover rounded-lg"
                />
              </CardContent>
            </Card>

            {product.images?.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-2">
                {product.images.map((image, index) => (
                  <button
                    key={index}
                    onClick={() => setSelectedImage(index)}
                    className={`flex-shrink-0 w-20 h-20 rounded-lg overflow-hidden border-2 ${
                      selectedImage === index ? "border-blue-500" : "border-gray-200"
                    }`}
                  >
                    <PolicyImg
                      field="product"
                      src={image}
                      fallbackSrc={PRODUCT_PLACEHOLDER}
                      alt={`${product.name} ${index + 1}`}
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Product Details */}
          <div>
            <div className="flex justify-between items-start mb-4">
              <div>
                {isSample && (
                  <Badge variant="outline" className="mb-2 border-amber-400 bg-amber-50 text-amber-800">
                    Sample listing
                  </Badge>
                )}
                <h1 className="text-3xl font-bold mb-2">{product.name}</h1>
                <div className="flex items-center gap-4 mb-2">
                  <span className="text-3xl font-bold text-green-600">
                    ${product.price}
                  </span>
                  {product.inventory != null && (
                    <Badge variant={product.inventory > 0 ? "default" : "destructive"}>
                      {product.inventory > 0 ? `${product.inventory} in stock` : "Out of stock"}
                    </Badge>
                  )}
                </div>
              </div>

              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={handleFavorite}>
                  <Heart className={`w-4 h-4 ${isFavorited ? "fill-current text-red-500" : ""}`} />
                </Button>
                <Button size="sm" variant="outline" onClick={handleShare}>
                  <Share2 className="w-4 h-4" />
                </Button>
              </div>
            </div>

            {/* Rating */}
            <div className="flex items-center gap-2 mb-4">
              <div className="flex items-center gap-1">
                <Star className="w-5 h-5 text-yellow-500 fill-current" />
                <span className="font-semibold">{product.rating || 0}</span>
              </div>
              <span className="text-gray-500">
                ({product.reviewCount || 0} reviews)
              </span>
              {typeof product.viewCount === "number" && (
                <div className="flex items-center gap-1 text-gray-500">
                  <Eye className="w-4 h-4" />
                  <span>{product.viewCount}</span>
                </div>
              )}
            </div>

            {/* Seller Info */}
            <Card className="mb-6">
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Store className="w-8 h-8 text-gray-500" />
                    <div>
                      <p className="font-semibold">{product.sellerName}</p>
                      {product.storeName && (
                        <p className="text-sm text-gray-600">{product.storeName}</p>
                      )}
                      {product.location && (
                        <p className="text-sm text-gray-500 flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          {product.location}
                        </p>
                      )}
                    </div>
                  </div>

                  {product.storeHandle && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setLocation(`/store/${product.storeHandle}`)}
                    >
                      Visit Store
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Delivery Methods */}
            <div className="mb-6">
              <h3 className="font-semibold mb-3">Delivery Options</h3>
              <div className="flex flex-wrap gap-2">
                {product.deliveryMethods?.map((method, index) => (
                  <Badge key={index} variant="outline" className="flex items-center gap-1">
                    {getDeliveryIcon(method)}
                    {method.replace("_", " ")}
                  </Badge>
                ))}
              </div>
            </div>

            {/* Description */}
            <div className="mb-6">
              <h3 className="font-semibold mb-3">Description</h3>
              <p className="text-gray-700 whitespace-pre-wrap">{product.description}</p>
            </div>

            {/* Tags */}
            {product.tags && product.tags.length > 0 && (
              <div className="mb-6">
                <h3 className="font-semibold mb-3">Tags</h3>
                <div className="flex flex-wrap gap-2">
                  {product.tags.map((tag, index) => (
                    <Badge key={index} variant="secondary">
                      {tag}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="space-y-3">
              {canCheckout && maxQuantity > 1 && (
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-gray-700">Quantity</span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label="Decrease quantity"
                      disabled={quantity <= 1}
                      onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    >
                      −
                    </Button>
                    <span className="w-8 text-center font-semibold" aria-live="polite">{quantity}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label="Increase quantity"
                      disabled={quantity >= maxQuantity}
                      onClick={() => setQuantity((q) => Math.min(maxQuantity, q + 1))}
                    >
                      +
                    </Button>
                  </div>
                </div>
              )}

              <Button
                className="w-full"
                size="lg"
                onClick={handleBuyNow}
                disabled={!canCheckout}
              >
                <ShoppingCart className="w-5 h-5 mr-2" />
                {isSample ? "Sample Listing" : isOutOfStock ? "Out of Stock" : product.inStoreOnly ? "Available In Store Only" : canCheckout ? "Buy Now" : "Online Checkout Unavailable"}
              </Button>
              {canCheckout && (
                <p className="text-sm text-gray-600" data-checkout-availability-notice>
                  {CHECKOUT_AVAILABILITY_NOTICE}
                </p>
              )}
              {isSample && (
                <p className="text-sm text-gray-600" data-testid="sample-listing-notice">
                  {SAMPLE_LISTING_MESSAGE}
                </p>
              )}

            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
