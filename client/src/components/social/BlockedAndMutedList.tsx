import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useToast } from "@/hooks/use-toast";

type RelatedMember = { id: string; username: string | null; displayName: string | null; avatar: string | null; since: string };
type Relations = { blocked: RelatedMember[]; muted: RelatedMember[] };

/**
 * Settings > Privacy: the members you have blocked and muted, each with its undo. Only ever the viewer's own lists; the
 * server answers nothing about who has blocked the viewer.
 */
export default function BlockedAndMutedList() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading, isError } = useQuery<Relations>({
    queryKey: ["/api/relations"],
    queryFn: async () => {
      const res = await fetch("/api/relations", { credentials: "include" });
      if (!res.ok) throw new Error(`${res.status}`);
      return res.json();
    },
  });

  const undo = useMutation({
    mutationFn: async ({ kind, member }: { kind: "blocks" | "mutes"; member: RelatedMember }) => {
      const res = await fetch(`/api/relations/${kind}/${encodeURIComponent(member.id)}`, { method: "DELETE", credentials: "include" });
      if (!res.ok) throw new Error("Something went wrong");
      return { kind, member };
    },
    onSuccess: ({ kind, member }) => {
      for (const key of ["/api/relations", "/api/posts", "/api/posts/feed", "/api/posts/explore", "/api/bites"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      const name = member.displayName || member.username || "member";
      toast({ title: kind === "blocks" ? `Unblocked ${name}` : `Unmuted ${name}` });
    },
    onError: () => toast({ title: "Couldn't save that", variant: "destructive" }),
  });

  const section = (title: string, empty: string, members: RelatedMember[], kind: "blocks" | "mutes", action: string) => (
    <div className="space-y-2">
      <h4 className="font-medium text-sm">{title}</h4>
      {members.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {members.map((m) => {
            const name = m.displayName || m.username || "Member";
            return (
              <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar className="h-8 w-8">
                    {m.avatar ? <AvatarImage src={m.avatar} alt={name} /> : null}
                    <AvatarFallback>{name[0]?.toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{name}</p>
                    {m.username && <p className="text-xs text-muted-foreground truncate">@{m.username}</p>}
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={undo.isPending}
                  onClick={() => undo.mutate({ kind, member: m })}
                  data-testid={`button-${kind === "blocks" ? "unblock" : "unmute"}-${m.id}`}
                >
                  {action}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Blocked and muted</CardTitle>
        <CardDescription>
          Blocked members and you can't see each other's posts or follow each other. Muted members' posts stay out of your feed.
          Neither is ever told.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : isError || !data ? (
          <p className="text-sm text-muted-foreground">Couldn't load your lists right now.</p>
        ) : (
          <>
            {section("Blocked", "You haven't blocked anyone.", data.blocked, "blocks", "Unblock")}
            {section("Muted", "You haven't muted anyone.", data.muted, "mutes", "Unmute")}
          </>
        )}
        <p className="text-xs text-muted-foreground">To block or mute someone, open their profile and use the ••• menu.</p>
      </CardContent>
    </Card>
  );
}
