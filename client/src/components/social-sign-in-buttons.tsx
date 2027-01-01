import { useQuery } from "@tanstack/react-query";
import { FaFacebook, FaTiktok } from "react-icons/fa6";
import { authEntryLink } from "@/lib/auth-entry";
import { googleSignInUrl } from "@/lib/google-signin";

type Providers = { facebook: boolean; tiktok: boolean };

const BUTTON = "flex justify-center items-center gap-2 py-3 px-4 rounded-2xl font-semibold transition-all duration-200 shadow-md hover:shadow-lg";

/** Facebook and TikTok, each shown only when the server has its keys, so a button never leads to a dead end. */
export function SocialSignInButtons({ search }: { search: string }) {
  const { data } = useQuery<Providers>({
    queryKey: ["/api/auth/providers"],
    queryFn: async () => {
      const response = await fetch("/api/auth/providers");
      if (!response.ok) throw new Error("Could not load sign-in methods");
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const link = (path: "/api/auth/facebook" | "/api/auth/tiktok") => {
    const href = authEntryLink(path, search);
    return {
      href,
      // The nonce that lets a genuine sign-in supersede a pending log-out; it is the same for every provider.
      onClick: (e: React.MouseEvent) => { e.preventDefault(); window.location.assign(googleSignInUrl(href)); },
    };
  };

  return (
    <>
      {data?.facebook === true && (
        <a {...link("/api/auth/facebook")} data-testid="button-facebook-signin" className={`${BUTTON} bg-[#1877F2] text-white hover:bg-[#1467d3]`}>
          <FaFacebook className="w-5 h-5" aria-hidden="true" />
          <span>Facebook</span>
        </a>
      )}
      {data?.tiktok === true && (
        <a {...link("/api/auth/tiktok")} data-testid="button-tiktok-signin" className={`${BUTTON} bg-black text-white hover:bg-neutral-800`}>
          <FaTiktok className="w-5 h-5" aria-hidden="true" />
          <span>TikTok</span>
        </a>
      )}
    </>
  );
}
