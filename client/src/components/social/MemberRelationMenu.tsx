import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";

type Relation = { blocking: boolean; muting: boolean };

export const relationQueryKey = (userId: string) => ["/api/relations", userId] as const;

/** Everything that shows posts, bites or follow state has to be re-read after a block or mute changes what the viewer sees. */
function invalidateAfterRelationChange(queryClient: ReturnType<typeof useQueryClient>) {
  for (const key of ["/api/relations", "/api/posts", "/api/posts/feed", "/api/posts/explore", "/api/bites", "/api/follows/status", "/api/users"]) {
    queryClient.invalidateQueries({ queryKey: [key] });
  }
}

/**
 * The "…" menu on another member's profile (and anywhere else a member is shown): Mute and Block, and their undo.
 * Block asks first, because it also ends any follow between the two members; mute is quiet and needs no confirmation.
 * The server never tells a member they were blocked, and neither does this menu: it only reports the viewer's own actions.
 */
export default function MemberRelationMenu({
  userId,
  displayName,
  onBlocked,
  triggerClassName,
}: {
  userId: string;
  displayName: string;
  /** Called after a block succeeds, e.g. to leave a profile that now shows nothing. */
  onBlocked?: () => void;
  triggerClassName?: string;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirmBlock, setConfirmBlock] = useState(false);

  const { data: relation } = useQuery<Relation>({
    queryKey: relationQueryKey(userId),
    queryFn: async () => {
      const res = await fetch(`/api/relations/${encodeURIComponent(userId)}`, { credentials: "include" });
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
  });

  const change = useMutation({
    mutationFn: async ({ kind, on }: { kind: "blocks" | "mutes"; on: boolean }) => {
      const res = await fetch(`/api/relations/${kind}/${encodeURIComponent(userId)}`, {
        method: on ? "PUT" : "DELETE",
        credentials: "include",
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? "Something went wrong");
      return (await res.json()) as Relation;
    },
    onSuccess: (next, { kind, on }) => {
      queryClient.setQueryData(relationQueryKey(userId), next);
      invalidateAfterRelationChange(queryClient);
      const what =
        kind === "blocks"
          ? on ? `Blocked ${displayName}` : `Unblocked ${displayName}`
          : on ? `Muted ${displayName}` : `Unmuted ${displayName}`;
      const detail =
        kind === "blocks"
          ? on ? "You won't see each other's posts, and neither of you can follow the other." : "You can see each other's posts again."
          : on ? "Their posts won't appear in your feed. They won't be told." : "Their posts will appear in your feed again.";
      toast({ title: what, description: detail });
      if (kind === "blocks" && on) onBlocked?.();
    },
    onError: (error: Error) => toast({ title: "Couldn't save that", description: error.message, variant: "destructive" }),
  });

  const blocking = relation?.blocking ?? false;
  const muting = relation?.muting ?? false;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" aria-label={`More options for ${displayName}`} className={triggerClassName} data-testid="button-member-menu">
            <MoreHorizontal className="w-4 h-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {!blocking && (
            <DropdownMenuItem onSelect={() => change.mutate({ kind: "mutes", on: !muting })} data-testid="menu-mute-member">
              {muting ? "Unmute" : "Mute"}
            </DropdownMenuItem>
          )}
          {!blocking && <DropdownMenuSeparator />}
          <DropdownMenuItem
            className={blocking ? undefined : "text-red-600 focus:text-red-600"}
            onSelect={() => (blocking ? change.mutate({ kind: "blocks", on: false }) : setConfirmBlock(true))}
            data-testid="menu-block-member"
          >
            {blocking ? "Unblock" : "Block"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmBlock} onOpenChange={setConfirmBlock}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Block {displayName}?</AlertDialogTitle>
            <AlertDialogDescription>
              You won't see each other's posts or bites, and neither of you will be able to follow the other. Any follow between
              you is removed. They won't be told. You can unblock them any time in Settings.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => change.mutate({ kind: "blocks", on: true })}
              data-testid="button-confirm-block"
            >
              Block
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
