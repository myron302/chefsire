import React, { useEffect, useRef, useState } from "react";
import type { payments as createSquarePayments } from "@square/web-sdk";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertCircle, CreditCard, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { CHECKOUT_UNAVAILABLE_MESSAGE, isCheckoutUnavailable } from "@shared/checkout-unavailable";

type SquareCard = Awaited<ReturnType<NonNullable<Awaited<ReturnType<typeof createSquarePayments>>>["card"]>>;

interface SquarePaymentFormProps {
  amount: number;
  orderId: string;
  onPaymentSuccess: () => void;
  onPaymentError?: (error: string) => void;
}

export default function SquarePaymentForm({
  amount,
  orderId,
  onPaymentSuccess,
  onPaymentError,
}: SquarePaymentFormProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The server's typed new-commerce refusal: every retry is refused the same way, and no card was charged, so Pay stays off.
  const [checkoutUnavailable, setCheckoutUnavailable] = useState(false);
  const [card, setCard] = useState<SquareCard | null>(null);
  const submitting = useRef(false);
  const { toast } = useToast();

  const cardContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const request = new AbortController();
    let attachedCard: SquareCard | undefined;
    const destroy = () => {
      const instance = attachedCard;
      attachedCard = undefined;
      if (instance) void Promise.resolve(instance.destroy()).catch(() => {});
    };

    async function initializeSquare() {
      try {
        const response = await fetch("/api/payments/square-config", {
          credentials: "include",
          signal: request.signal,
        });
        if (!response.ok) throw new Error("Failed to load payment configuration");
        const { config } = await response.json();
        const { payments } = await import("@square/web-sdk");
        if (request.signal.aborted) return;
        const instance = await payments(config.applicationId, config.locationId);
        if (request.signal.aborted) return;
        if (!instance || !cardContainerRef.current) throw new Error("Square card form is unavailable");

        attachedCard = await instance.card();
        if (request.signal.aborted) {
          destroy();
          return;
        }
        await attachedCard.attach(cardContainerRef.current);
        if (!request.signal.aborted) setCard(attachedCard);
      } catch {
        destroy();
        if (!request.signal.aborted) setError("Failed to load payment form. Please refresh the page.");
      } finally {
        if (!request.signal.aborted) setIsLoading(false);
      }
    }

    void initializeSquare();
    return () => {
      request.abort();
      destroy();
    };
  }, []);

  const handlePayment = async () => {
    if (submitting.current) return;
    if (!card) {
      setError("Payment form not ready. Please try again.");
      return;
    }

    submitting.current = true;
    setIsProcessing(true);
    setError(null);

    try {
      // Tokenize card details
      const tokenResult = await card.tokenize();

      if (tokenResult.status === "OK") {
        // Send token to backend to process payment
        const paymentResponse = await fetch("/api/payments/create-payment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            orderId,
            sourceId: tokenResult.token,
            verificationToken: tokenResult.details?.verificationToken,
          }),
        });

        const paymentData = await paymentResponse.json();

        // Refused before this request sent Square anything (server/routes/payments.ts, a fresh capture only): not a failed payment.
        if (isCheckoutUnavailable(paymentResponse.status, paymentData)) {
          setCheckoutUnavailable(true);
          setError(CHECKOUT_UNAVAILABLE_MESSAGE);
          toast({ title: "Checkout isn't available", description: CHECKOUT_UNAVAILABLE_MESSAGE });
          return;
        }

        if (paymentResponse.ok && paymentData.ok && paymentData.payment?.status === "COMPLETED") {
          toast({
            title: "✓ Payment successful!",
            description: `Your order has been confirmed. Order #${orderId}`,
          });
          onPaymentSuccess();
        } else {
          throw new Error(paymentData.error || "Payment failed");
        }
      } else {
        // Handle tokenization errors
        let errorMessage = "Payment failed. Please check your card details.";

        if (tokenResult.errors && tokenResult.errors.length > 0) {
          errorMessage = tokenResult.errors[0].message || errorMessage;
        }

        throw new Error(errorMessage);
      }
    } catch (err: any) {
      console.error("Payment error:", err);
      const errorMsg = err.message || "Payment failed. Please try again.";
      setError(errorMsg);
      toast({
        title: "Payment failed",
        description: errorMsg,
        variant: "destructive",
      });
      if (onPaymentError) {
        onPaymentError(errorMsg);
      }
    } finally {
      submitting.current = false;
      setIsProcessing(false);
    }
  };

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CreditCard className="h-5 w-5" />
          Payment Information
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Amount Display */}
        <div className="bg-gray-50 p-4 rounded-lg border">
          <div className="flex justify-between items-center">
            <span className="text-sm text-gray-600">Total Amount:</span>
            <span className="text-2xl font-bold text-gray-900">
              ${amount.toFixed(2)}
            </span>
          </div>
        </div>

        {/* Square Card Form */}
        <div ref={cardContainerRef} className="min-h-[100px]" aria-busy={isLoading} />
        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
          </div>
        ) : (
          <>
            {error && (
              <div role={checkoutUnavailable ? "status" : undefined} className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg">
                <AlertCircle className="h-5 w-5 text-red-600 flex-shrink-0 mt-0.5" />
                <p className="text-sm text-red-800">{error}</p>
              </div>
            )}

            <Button
              onClick={handlePayment}
              disabled={isProcessing || !card || checkoutUnavailable}
              className="w-full bg-orange-500 hover:bg-orange-600"
            >
              {isProcessing ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Processing...
                </>
              ) : checkoutUnavailable ? (
                "Checkout unavailable"
              ) : (
                `Pay $${amount.toFixed(2)}`
              )}
            </Button>

            <p className="text-xs text-gray-500 text-center">
              Secure payment powered by Square
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
