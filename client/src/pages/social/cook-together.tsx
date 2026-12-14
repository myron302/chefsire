import { useParams } from "wouter";
import CookTogether, { SessionRoom } from "@/components/CookTogether";

export default function CookTogetherPage() {
  const { sessionId } = useParams<{ sessionId?: string }>();
  return sessionId ? <SessionRoom key={sessionId} sessionId={sessionId} /> : <CookTogether />;
}
