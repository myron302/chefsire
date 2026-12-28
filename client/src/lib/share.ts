/**
 * Share utility with Web Share API fallback to clipboard
 */

export interface ShareData {
  title?: string;
  text?: string;
  url: string;
}

export interface ShareResult {
  success: boolean;
  method: 'share' | 'clipboard' | 'cancelled' | 'failed';
}

/**
 * Share content using Web Share API if available, otherwise copy to clipboard
 * @param data - Data to share (title, text, url)
 * @returns Promise that resolves to result object with success status and method used
 */
export async function shareContent(data: ShareData): Promise<ShareResult> {
  // Check if Web Share API is available
  if (navigator.share) {
    try {
      await navigator.share({
        title: data.title,
        text: data.text,
        url: data.url,
      });
      return { success: true, method: 'share' };
    } catch (error) {
      // User cancelled or share failed
      if ((error as Error).name === "AbortError") {
        return { success: false, method: 'cancelled' };
      }
      // Fall back to clipboard
      const copied = await copyToClipboard(data.url);
      return copied
        ? { success: true, method: 'clipboard' }
        : { success: false, method: 'failed' };
    }
  }

  // Fallback: Copy URL to clipboard
  const copied = await copyToClipboard(data.url);
  return copied
    ? { success: true, method: 'clipboard' }
    : { success: false, method: 'failed' };
}

/**
 * Copy text to clipboard
 * @param text - Text to copy
 * @returns Promise that resolves to true if copied successfully
 */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }

    // Fallback for older browsers
    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.position = "fixed";
    textArea.style.left = "-999999px";
    textArea.style.top = "-999999px";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();

    const successful = document.execCommand("copy");
    document.body.removeChild(textArea);

    return successful;
  } catch (error) {
    console.error("Failed to copy to clipboard:", error);
    return false;
  }
}

// There is deliberately no getPostShareUrl or getRecipeShareUrl. Both built addresses the app has no page for: /posts/<id>
// opened ChefSire's 404 (GPT, #1536, 2026-12-20 13:36 ET), and /recipes/<id> redirects to the plain recipe list. Feed and
// profile open a post only from in-page state. Build a share link only to a route App.tsx really renders, and only to a page that applies
// the same visibility rules as the place it was shared from; post-share-links.browser.test.ts checks every such link.
