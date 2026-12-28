import { Card, CardContent } from "@/components/ui/card";
import { AlertCircle } from "lucide-react";

/**
 * What a visitor sees at an address the app has no page for. Until 2026-12-20 its only sentence was the Replit template's developer
 * note "Did you forget to add the page to the router?", shown to members and to signed-out visitors alike (GPT's live read of
 * `/sitemap.xml`, 2026-12-19). The heading stays, because tests elsewhere recognise a fall-through by it.
 */
export default function NotFound() {
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-gray-50">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6">
          <div className="flex mb-4 gap-2">
            <AlertCircle className="h-8 w-8 text-red-500" aria-hidden="true" />
            <h1 className="text-2xl font-bold text-gray-900">404 Page Not Found</h1>
          </div>

          <p className="mt-4 text-sm text-gray-600">
            We couldn't find that page. The link may be out of date, or the page may have moved.
          </p>
          <p className="mt-4 text-sm">
            <a href="/" className="font-medium text-primary underline underline-offset-4">
              Go to the ChefSire home page
            </a>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
