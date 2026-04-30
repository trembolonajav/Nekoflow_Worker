import { createFileRoute } from "@tanstack/react-router";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import QueuePage from "@/pages/QueuePage";

export const Route = createFileRoute("/queue")({
  component: () => (
    <ProtectedRoute>
      <QueuePage />
    </ProtectedRoute>
  ),
});
